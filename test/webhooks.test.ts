import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DiOTPError, WebhookSignatureError, computeSignature, verifyWebhook } from '../src/index.js'

const SECRET = 'whsec_testsecret'
const NOW = 1_795_000_000

// Matches services/webhooks.py: hmac(secret, f"{timestamp}.{body}", sha256).hexdigest()
const sign = (ts: string, body: string, secret = SECRET) =>
  createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')

const BODY = JSON.stringify({
  event: 'otp.delivered',
  created_at: '2026-11-16T10:00:03+00:00',
  request_id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  channel: 'sms',
  status: 'delivered',
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW * 1000)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('verifyWebhook: valid', () => {
  it('accepts a Node-style headers object (any case) and returns the event', () => {
    const ts = String(NOW)
    const event = verifyWebhook(
      BODY,
      { 'x-diorbit-signature': sign(ts, BODY), 'X-Diorbit-Timestamp': ts, 'x-diorbit-event': 'otp.delivered' },
      SECRET,
    )
    expect(event).toEqual({
      event: 'otp.delivered',
      createdAt: '2026-11-16T10:00:03+00:00',
      requestId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      channel: 'sms',
      status: 'delivered',
      data: JSON.parse(BODY),
    })
  })

  it('accepts a Fetch Headers object', () => {
    const ts = String(NOW)
    const headers = new Headers({ 'X-Diorbit-Signature': sign(ts, BODY), 'X-Diorbit-Timestamp': ts })
    expect(verifyWebhook(BODY, headers, SECRET).event).toBe('otp.delivered')
  })

  it('accepts header arrays, using the first value', () => {
    const ts = String(NOW)
    expect(
      verifyWebhook(BODY, { 'x-diorbit-signature': [sign(ts, BODY)], 'x-diorbit-timestamp': [ts] }, SECRET).event,
    ).toBe('otp.delivered')
  })

  it('accepts signature and timestamp passed directly, timestamp as number or string', () => {
    const ts = String(NOW)
    expect(verifyWebhook(BODY, sign(ts, BODY), NOW, SECRET).requestId).toBe('7c9e6679-7425-40de-944b-e07fc1f90ae7')
    expect(verifyWebhook(BODY, sign(ts, BODY), ts, SECRET).requestId).toBe('7c9e6679-7425-40de-944b-e07fc1f90ae7')
  })

  it('accepts a Buffer body', () => {
    const ts = String(NOW)
    expect(verifyWebhook(Buffer.from(BODY), sign(ts, BODY), ts, SECRET).event).toBe('otp.delivered')
  })

  it('accepts an uppercase signature', () => {
    const ts = String(NOW)
    expect(verifyWebhook(BODY, sign(ts, BODY).toUpperCase(), ts, SECRET).event).toBe('otp.delivered')
  })

  it('handles otp.verified with no channel or status', () => {
    const ts = String(NOW)
    const body = JSON.stringify({ event: 'otp.verified', created_at: 'x', request_id: 'r1' })
    const event = verifyWebhook(body, sign(ts, body), ts, SECRET)
    expect(event.event).toBe('otp.verified')
    expect(event).not.toHaveProperty('channel')
    expect(event).not.toHaveProperty('status')
  })

  it('maps a missing request_id to null', () => {
    const ts = String(NOW)
    const body = JSON.stringify({ event: 'otp.failed', created_at: 'x', request_id: null, status: 'failed' })
    expect(verifyWebhook(body, sign(ts, body), ts, SECRET).requestId).toBeNull()
  })

  it('accepts a timestamp at the edge of the tolerance', () => {
    const ts = String(NOW - 300)
    expect(verifyWebhook(BODY, sign(ts, BODY), ts, SECRET).event).toBe('otp.delivered')
  })

  it('computeSignature matches the server format', () => {
    expect(computeSignature(SECRET, '123', BODY)).toBe(sign('123', BODY))
  })
})

describe('verifyWebhook: invalid', () => {
  const ts = String(NOW)
  const bad = (fn: () => unknown, message: RegExp) => {
    let caught: unknown
    try {
      fn()
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(WebhookSignatureError)
    expect(caught).toBeInstanceOf(DiOTPError)
    expect((caught as WebhookSignatureError).code).toBe('invalid_signature')
    expect((caught as Error).message).toMatch(message)
  }

  it('rejects a wrong signature of the right length', () => {
    bad(() => verifyWebhook(BODY, sign(ts, BODY, 'whsec_other'), ts, SECRET), /does not match/)
  })

  it('rejects a signature of the wrong length', () => {
    bad(() => verifyWebhook(BODY, 'abc', ts, SECRET), /does not match/)
  })

  it('rejects a tampered body', () => {
    bad(() => verifyWebhook(BODY.replace('delivered', 'failed'), sign(ts, BODY), ts, SECRET), /does not match/)
  })

  it('rejects a signature made for a different timestamp', () => {
    bad(() => verifyWebhook(BODY, sign(String(NOW - 1), BODY), ts, SECRET), /does not match/)
  })

  it('rejects missing headers', () => {
    bad(() => verifyWebhook(BODY, { 'x-diorbit-timestamp': ts }, SECRET), /X-Diorbit-Signature/)
    bad(() => verifyWebhook(BODY, { 'x-diorbit-signature': sign(ts, BODY) }, SECRET), /X-Diorbit-Timestamp/)
    bad(() => verifyWebhook(BODY, new Headers(), SECRET), /X-Diorbit-Signature/)
  })

  it('rejects a non-numeric timestamp', () => {
    bad(() => verifyWebhook(BODY, sign('abc', BODY), 'abc', SECRET), /not a Unix timestamp/)
  })

  it('rejects a missing secret, bad tolerance, bad body or bad headers', () => {
    bad(() => verifyWebhook(BODY, sign(ts, BODY), ts, ''), /secret/)
    bad(() => verifyWebhook(BODY, sign(ts, BODY), ts, SECRET, -1), /toleranceSeconds/)
    // @ts-expect-error wrong type on purpose
    bad(() => verifyWebhook({ a: 1 }, sign(ts, BODY), ts, SECRET), /rawBody/)
    // @ts-expect-error wrong type on purpose
    bad(() => verifyWebhook(BODY, null, SECRET), /headers/)
  })

  it('rejects a validly signed body that is not JSON or not an object', () => {
    bad(() => verifyWebhook('not json', sign(ts, 'not json'), ts, SECRET), /not valid JSON/)
    bad(() => verifyWebhook('[1]', sign(ts, '[1]'), ts, SECRET), /not a JSON object/)
  })
})

describe('verifyWebhook: stale', () => {
  it('rejects a timestamp older than the tolerance', () => {
    const ts = String(NOW - 301)
    expect(() => verifyWebhook(BODY, sign(ts, BODY), ts, SECRET)).toThrow(/tolerance/)
  })

  it('rejects a timestamp too far in the future', () => {
    const ts = String(NOW + 301)
    expect(() => verifyWebhook(BODY, sign(ts, BODY), ts, SECRET)).toThrow(WebhookSignatureError)
  })

  it('honours a custom tolerance', () => {
    const ts = String(NOW - 100)
    expect(() => verifyWebhook(BODY, sign(ts, BODY), ts, SECRET, 60)).toThrow(/60s tolerance/)
    expect(verifyWebhook(BODY, sign(ts, BODY), ts, SECRET, 120).event).toBe('otp.delivered')
    const headers = { 'x-diorbit-signature': sign(ts, BODY), 'x-diorbit-timestamp': ts }
    expect(() => verifyWebhook(BODY, headers, SECRET, 60)).toThrow(WebhookSignatureError)
  })
})
