import { randomUUID } from 'node:crypto'
import { ConfigurationError, DiOTPError, NetworkError, ServerError, errorFromResponse } from './errors.js'
import type {
  Account,
  DiOTPOptions,
  SendOtpParams,
  SendResult,
  Usage,
  VerifyOtpParams,
  VerifyResult,
} from './types.js'
import { DEFAULT_BASE_URL, USER_AGENT } from './version.js'
import { verifyWebhook } from './webhooks.js'

export const DEFAULT_TIMEOUT_MS = 10_000
export const DEFAULT_MAX_RETRIES = 2

const BACKOFF_BASE_MS = 500
const BACKOFF_CAP_MS = 8_000
const INSPECT = Symbol.for('nodejs.util.inspect.custom')

/** Which failures a request may be retried on. */
type RetryPolicy = 'default' | 'verify'

interface RequestSpec {
  method: 'GET' | 'POST'
  path: string
  body?: Record<string, unknown>
  headers?: Record<string, string>
  retry?: RetryPolicy
}

/** Full-jitter exponential backoff: a random delay in [0, min(8s, 0.5s * 2^attempt)). */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  return random() * Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt)
}

/** Masks an API key for display: `dio_...` and the last four characters. */
export function maskApiKey(key: string): string {
  return `dio_...${key.slice(-4)}`
}

function retryable(error: DiOTPError, policy: RetryPolicy): boolean {
  if (error instanceof NetworkError) return true
  if (error.status === null) return false
  if (policy === 'verify') return error.status === 502 || error.status === 503 || error.status === 504
  return error.status >= 500
}

function parseRetryAfter(value: string | null): number | null {
  if (value === null || value.trim() === '') return null
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds
  const date = Date.parse(value)
  if (Number.isNaN(date)) return null
  return Math.max(0, Math.ceil((date - Date.now()) / 1000))
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * The DiOTP API client.
 *
 * ```ts
 * const diotp = new DiOTP() // reads DIOTP_API_KEY
 * const { requestId } = await diotp.sendOtp({ to: '9876543210' })
 * await diotp.verifyOtp({ requestId, code: '482913' })
 * ```
 */
export class DiOTP {
  /** Verify a webhook signature. The same function as the top-level `verifyWebhook` export. */
  static readonly verifyWebhook = verifyWebhook

  readonly #apiKey: string
  readonly baseUrl: string
  readonly timeout: number
  readonly maxRetries: number
  readonly #fetch: typeof fetch

  constructor(options: DiOTPOptions = {}) {
    const apiKey = options.apiKey ?? process.env.DIOTP_API_KEY
    if (typeof apiKey !== 'string' || apiKey.trim() === '') {
      throw new ConfigurationError(
        'No DiOTP API key: pass { apiKey } to new DiOTP() or set the DIOTP_API_KEY environment variable.',
      )
    }
    const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS
    if (!Number.isFinite(timeout) || timeout <= 0) {
      throw new ConfigurationError('timeout must be a positive number of milliseconds.')
    }
    const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES
    if (!Number.isInteger(maxRetries) || maxRetries < 0) {
      throw new ConfigurationError('maxRetries must be a whole number, 0 or more.')
    }
    const fetchImpl = options.fetch ?? globalThis.fetch
    if (typeof fetchImpl !== 'function') {
      throw new ConfigurationError('No fetch implementation: use Node.js 18 or later, or pass { fetch }.')
    }
    this.#apiKey = apiKey.trim()
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.timeout = timeout
    this.maxRetries = maxRetries
    this.#fetch = fetchImpl
  }

  /**
   * Sends a one-time code (POST /otp/send).
   *
   * A new UUID v4 Idempotency-Key is generated unless you pass `idempotencyKey`, and the same key
   * is reused on every automatic retry of this call, so a retry never sends a second message.
   */
  async sendOtp(params: SendOtpParams): Promise<SendResult> {
    const raw = await this.#request<{ request_id: string; channel: SendResult['channel']; expires_at: string }>({
      method: 'POST',
      path: '/otp/send',
      body: sendBody(params),
      headers: { 'Idempotency-Key': params.idempotencyKey ?? randomUUID() },
    })
    return { requestId: raw.request_id, channel: raw.channel, expiresAt: raw.expires_at }
  }

  /**
   * Sends a NEW code to the same number. This is a convenience over POST /otp/send: there is no
   * resend endpoint.
   *
   * It always uses a new Idempotency-Key (any `idempotencyKey` you pass is ignored), so it really
   * sends again. The API allows one code to the same number every 30 seconds; call this sooner and
   * it throws RateLimitError with code `resend_cooldown`. Show your user a 30-second timer.
   * The new code has a new requestId; verify against that one.
   */
  async resendOtp(params: SendOtpParams): Promise<SendResult> {
    return this.sendOtp({ ...params, idempotencyKey: randomUUID() })
  }

  /**
   * Checks the code the user typed (POST /otp/verify). Resolves only when the code matched;
   * every other outcome throws (InvalidCodeError, ExpiredError, ConflictError, RateLimitError...).
   *
   * The API counts every verify attempt (five per request), so this call is retried only on
   * network errors and 502, 503 and 504, never on other 5xx responses.
   */
  async verifyOtp(params: VerifyOtpParams): Promise<VerifyResult> {
    const raw = await this.#request<{ request_id: string; verified: true; verified_at: string }>({
      method: 'POST',
      path: '/otp/verify',
      body: { request_id: params.requestId, code: params.code },
      retry: 'verify',
    })
    return { requestId: raw.request_id, verified: raw.verified, verifiedAt: raw.verified_at }
  }

  /** The account and API key behind this client (GET /me). */
  async me(): Promise<Account> {
    const raw = await this.#request<{
      client: Account['client']
      key: { id: number; name: string; last_four: string }
    }>({ method: 'GET', path: '/me' })
    return {
      client: { id: raw.client.id, name: raw.client.name, status: raw.client.status },
      key: { id: raw.key.id, name: raw.key.name, lastFour: raw.key.last_four },
    }
  }

  /** Usage for a month (GET /usage). `period` is YYYY-MM; the API defaults to the current month. */
  async usage(period?: string): Promise<Usage> {
    const query = period === undefined ? '' : `?period=${encodeURIComponent(period)}`
    const raw = await this.#request<{
      period: string
      attempts: number
      accepted: number
      billable_units: number
      amount: string
    }>({ method: 'GET', path: `/usage${query}` })
    return {
      period: raw.period,
      attempts: raw.attempts,
      accepted: raw.accepted,
      billableUnits: raw.billable_units,
      amount: raw.amount,
    }
  }

  /**
   * True when the account is in test mode: client.status is `trial` or `pending_review`.
   * In test mode codes go only to the number verified at sign-up.
   *
   * A live account switched to test mode from the dashboard still reports `live`, so this returns
   * false for it; its sends past the daily allowance throw TrialError `test_limit`.
   */
  async isTestMode(): Promise<boolean> {
    const { client } = await this.me()
    return client.status === 'trial' || client.status === 'pending_review'
  }

  toString(): string {
    return `DiOTP(apiKey=${maskApiKey(this.#apiKey)}, baseUrl=${this.baseUrl})`
  }

  toJSON(): Record<string, unknown> {
    return {
      apiKey: maskApiKey(this.#apiKey),
      baseUrl: this.baseUrl,
      timeout: this.timeout,
      maxRetries: this.maxRetries,
    }
  }

  [INSPECT](): string {
    return this.toString()
  }

  async #request<T>(spec: RequestSpec): Promise<T> {
    const policy = spec.retry ?? 'default'
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.#attempt<T>(spec)
      } catch (error) {
        if (!(error instanceof DiOTPError) || attempt >= this.maxRetries || !retryable(error, policy)) {
          throw error
        }
        await sleep(backoffDelay(attempt))
      }
    }
  }

  async #attempt<T>(spec: RequestSpec): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#apiKey}`,
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
      ...spec.headers,
    }
    let body: string | undefined
    if (spec.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(spec.body)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeout)
    let response: Response
    let text: string
    try {
      response = await this.#fetch(`${this.baseUrl}${spec.path}`, {
        method: spec.method,
        headers,
        body,
        signal: controller.signal,
      })
      text = await response.text()
    } catch (cause) {
      if (controller.signal.aborted) {
        throw new NetworkError(`request timed out after ${this.timeout}ms`, { cause, code: 'timeout' })
      }
      const reason = cause instanceof Error ? cause.message : String(cause)
      throw new NetworkError(`could not reach the DiOTP API: ${reason}`, { cause })
    } finally {
      clearTimeout(timer)
    }

    let json: unknown = undefined
    if (text !== '') {
      try {
        json = JSON.parse(text)
      } catch {
        json = undefined
      }
    }

    if (!response.ok) {
      const envelope =
        json !== null && typeof json === 'object' && 'error' in json
          ? ((json as { error: unknown }).error as Record<string, unknown> | null)
          : null
      const str = (v: unknown) => (typeof v === 'string' ? v : null)
      throw errorFromResponse({
        status: response.status,
        code: str(envelope?.code),
        message: str(envelope?.message),
        requestId: str(envelope?.request_id) ?? response.headers.get('x-request-id'),
        retryAfter: parseRetryAfter(response.headers.get('retry-after')),
      })
    }

    if (json === undefined || json === null || typeof json !== 'object') {
      throw new ServerError('the DiOTP API returned a response that is not JSON', {
        code: 'invalid_response',
        status: response.status,
        requestId: response.headers.get('x-request-id'),
      })
    }
    return json as T
  }
}

function sendBody(params: SendOtpParams): Record<string, unknown> {
  const body: Record<string, unknown> = { to: params.to }
  if (params.countryCode !== undefined) body.country_code = params.countryCode
  if (params.channel !== undefined) body.channel = params.channel
  if (params.purpose !== undefined) body.purpose = params.purpose
  if (params.template !== undefined) body.template = params.template
  return body
}
