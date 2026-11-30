import { createHmac, timingSafeEqual } from 'node:crypto'
import { WebhookSignatureError } from './errors.js'
import type { WebhookEvent } from './types.js'

export const SIGNATURE_HEADER = 'X-Diorbit-Signature'
export const TIMESTAMP_HEADER = 'X-Diorbit-Timestamp'
export const DEFAULT_TOLERANCE_SECONDS = 300

/** The raw request body, exactly as received. Do not parse and re-serialise it before verifying. */
export type RawBody = string | Uint8Array

/**
 * Request headers: a Fetch `Headers` object, or a plain object such as Node's `req.headers`
 * (header names are matched case-insensitively).
 */
export type WebhookHeaders =
  | { get(name: string): string | null }
  | Record<string, string | string[] | undefined>

function readHeader(headers: WebhookHeaders, name: string): string | undefined {
  if (typeof (headers as { get?: unknown }).get === 'function') {
    return (headers as { get(name: string): string | null }).get(name) ?? undefined
  }
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(headers as Record<string, string | string[] | undefined>)) {
    if (key.toLowerCase() === wanted) return Array.isArray(value) ? value[0] : value
  }
  return undefined
}

/** Lowercase hex HMAC-SHA256 of `${timestamp}.${rawBody}`, keyed with the webhook secret. */
export function computeSignature(secret: string, timestamp: string, rawBody: RawBody): string {
  const hmac = createHmac('sha256', secret)
  hmac.update(`${timestamp}.`)
  hmac.update(rawBody)
  return hmac.digest('hex')
}

/**
 * Checks a webhook from DiOTP and returns the parsed event.
 *
 * Pass the raw body, then either the request headers or the X-Diorbit-Signature and
 * X-Diorbit-Timestamp values, then your endpoint's signing secret (whsec_...). Throws
 * WebhookSignatureError when the signature does not match, the timestamp is more than
 * `toleranceSeconds` (default 300) away from now, or the input is malformed.
 */
export function verifyWebhook(
  rawBody: RawBody,
  headers: WebhookHeaders,
  secret: string,
  toleranceSeconds?: number,
): WebhookEvent
export function verifyWebhook(
  rawBody: RawBody,
  signature: string,
  timestamp: string | number,
  secret: string,
  toleranceSeconds?: number,
): WebhookEvent
export function verifyWebhook(
  rawBody: RawBody,
  headersOrSignature: WebhookHeaders | string,
  ...rest: [string, number?] | [string | number, string, number?]
): WebhookEvent {
  let signature: string | undefined
  let timestamp: string | undefined
  let secret: unknown
  let tolerance: unknown

  if (typeof headersOrSignature === 'string') {
    signature = headersOrSignature
    timestamp = rest[0] === undefined ? undefined : String(rest[0])
    secret = rest[1]
    tolerance = rest[2]
  } else {
    if (headersOrSignature === null || typeof headersOrSignature !== 'object') {
      throw new WebhookSignatureError('headers must be an object')
    }
    signature = readHeader(headersOrSignature, SIGNATURE_HEADER)
    timestamp = readHeader(headersOrSignature, TIMESTAMP_HEADER)
    secret = rest[0]
    tolerance = rest[1]
  }

  const toleranceSeconds = tolerance === undefined ? DEFAULT_TOLERANCE_SECONDS : tolerance
  if (typeof toleranceSeconds !== 'number' || !Number.isFinite(toleranceSeconds) || toleranceSeconds < 0) {
    throw new WebhookSignatureError('toleranceSeconds must be a non-negative number')
  }
  if (typeof secret !== 'string' || secret === '') {
    throw new WebhookSignatureError('the webhook secret is missing')
  }
  if (typeof rawBody !== 'string' && !(rawBody instanceof Uint8Array)) {
    throw new WebhookSignatureError('rawBody must be the raw request body as a string or Buffer')
  }
  if (!signature) throw new WebhookSignatureError(`missing ${SIGNATURE_HEADER}`)
  if (!timestamp) throw new WebhookSignatureError(`missing ${TIMESTAMP_HEADER}`)

  timestamp = timestamp.trim()
  if (!/^\d+$/.test(timestamp)) throw new WebhookSignatureError(`${TIMESTAMP_HEADER} is not a Unix timestamp`)
  const now = Math.floor(Date.now() / 1000)
  if (Math.abs(now - Number(timestamp)) > toleranceSeconds) {
    throw new WebhookSignatureError(`${TIMESTAMP_HEADER} is outside the ${toleranceSeconds}s tolerance`)
  }

  const expected = Buffer.from(computeSignature(secret, timestamp, rawBody), 'utf8')
  const received = Buffer.from(signature.trim().toLowerCase(), 'utf8')
  // timingSafeEqual throws on different lengths, so check the length first.
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    throw new WebhookSignatureError('signature does not match')
  }

  let data: unknown
  try {
    data = JSON.parse(typeof rawBody === 'string' ? rawBody : Buffer.from(rawBody).toString('utf8'))
  } catch {
    throw new WebhookSignatureError('the signed body is not valid JSON')
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new WebhookSignatureError('the signed body is not a JSON object')
  }
  const body = data as Record<string, unknown>
  const event: WebhookEvent = {
    event: body.event as WebhookEvent['event'],
    createdAt: body.created_at as string,
    requestId: (body.request_id as string | null | undefined) ?? null,
    data: body,
  }
  if (body.channel !== undefined) event.channel = body.channel as WebhookEvent['channel']
  if (body.status !== undefined) event.status = body.status as WebhookEvent['status']
  return event
}
