/**
 * Error classes thrown by the SDK.
 *
 * Every error the SDK throws is a DiOTPError, so one `instanceof DiOTPError` check catches them all.
 * Branch on `code` (it never changes); use the class or `status` as a fallback.
 *
 * Layout:
 *
 *   DiOTPError
 *   ├── ConfigurationError        no API key, bad option (thrown by the constructor)
 *   ├── AuthenticationError       401 unauthorized
 *   ├── PermissionError           403 account_suspended (and any other 403)
 *   ├── InsufficientBalanceError  402 insufficient_balance (and any other 402)
 *   ├── TrialError                test-mode errors: 402 trial_used_up, 403 trial_restricted, 429 test_limit
 *   ├── ValidationError           422 invalid_request, template_not_available (and any other 400 or 422)
 *   ├── InvalidCodeError          400 invalid_code (the code the user typed does not match)
 *   ├── NotFoundError             404 not_found
 *   ├── ConflictError             409 already_verified, not_pending, idempotency_key_reused, channel_not_enabled
 *   ├── ExpiredError              410 expired
 *   ├── RateLimitError            429 resend_cooldown, phone_hourly_limit, phone_daily_limit,
 *   │                             api_key_minute_limit, rate_limited, too_many_attempts
 *   ├── ServerError               5xx, including 503 sending_unavailable
 *   ├── NetworkError              no response: timeout, DNS failure, connection reset
 *   └── WebhookSignatureError     verifyWebhook rejected a payload
 *
 * TrialError is a sibling of RateLimitError and PermissionError, not a child: test-mode errors
 * need a different response (go live, or use your own number) from a real rate limit.
 */

export interface DiOTPErrorInit {
  /** The machine-readable error code, such as `invalid_code`. */
  code: string
  /** The HTTP status, or null when there was no HTTP response. */
  status: number | null
  /** The error envelope's request_id, or the X-Request-Id response header. */
  requestId?: string | null
}

/** The base class of every error the SDK throws. */
export class DiOTPError extends Error {
  /** The machine-readable error code, such as `invalid_code`. Stable: branch on this. */
  readonly code: string
  /** The HTTP status, or null when there was no HTTP response. */
  readonly status: number | null
  /** The id of the HTTP request. Quote it to support. */
  readonly requestId: string | null

  constructor(message: string, init: DiOTPErrorInit, options?: { cause?: unknown }) {
    super(message, options)
    this.name = new.target.name
    this.code = init.code
    this.status = init.status
    this.requestId = init.requestId ?? null
  }
}

/** Thrown by the constructor when the client is not configured, for example with no API key. */
export class ConfigurationError extends DiOTPError {
  constructor(message: string) {
    super(message, { code: 'configuration_error', status: null })
  }
}

/** 401: the API key is missing, wrong or revoked. */
export class AuthenticationError extends DiOTPError {}

/** 403: the account may not do this, for example `account_suspended`. */
export class PermissionError extends DiOTPError {}

/** 402 `insufficient_balance`: the prepaid wallet cannot cover the message. */
export class InsufficientBalanceError extends DiOTPError {}

/**
 * Test mode: 402 `trial_used_up`, 403 `trial_restricted` or 429 `test_limit`.
 * Go live from the dashboard, or send to the number verified at sign-up.
 */
export class TrialError extends DiOTPError {}

/** 422 (or another 400): a field is missing or malformed. The message names the field. */
export class ValidationError extends DiOTPError {}

/** 400 `invalid_code`: the code does not match. Each wrong try uses one of the five attempts. */
export class InvalidCodeError extends DiOTPError {}

/** 404 `not_found`: the request_id is unknown to your account. */
export class NotFoundError extends DiOTPError {}

/** 409: the request conflicts with the current state. */
export class ConflictError extends DiOTPError {}

/** 410 `expired`: the code is more than five minutes old. Send a new one. */
export class ExpiredError extends DiOTPError {}

/** 429: a limit was reached. The SDK never retries these automatically. */
export class RateLimitError extends DiOTPError {
  /**
   * Seconds to wait, from the Retry-After response header, or null when the header is absent.
   * The API does not send Retry-After today, so expect null.
   */
  readonly retryAfter: number | null

  constructor(message: string, init: DiOTPErrorInit & { retryAfter?: number | null }) {
    super(message, init)
    this.retryAfter = init.retryAfter ?? null
  }
}

/** 5xx: the API could not complete the request, for example 503 `sending_unavailable`. */
export class ServerError extends DiOTPError {}

/** No HTTP response arrived: timeout, DNS failure or connection reset. */
export class NetworkError extends DiOTPError {
  constructor(message: string, options?: { cause?: unknown; code?: string }) {
    super(message, { code: options?.code ?? 'network_error', status: null }, { cause: options?.cause })
  }
}

/** verifyWebhook rejected the payload: bad signature, stale timestamp or malformed input. */
export class WebhookSignatureError extends DiOTPError {
  constructor(message: string) {
    super(message, { code: 'invalid_signature', status: null })
  }
}

type ErrorClass = new (message: string, init: DiOTPErrorInit) => DiOTPError

const BY_CODE: Record<string, ErrorClass> = {
  unauthorized: AuthenticationError,
  insufficient_balance: InsufficientBalanceError,
  trial_used_up: TrialError,
  trial_restricted: TrialError,
  test_limit: TrialError,
  account_suspended: PermissionError,
  not_found: NotFoundError,
  already_verified: ConflictError,
  not_pending: ConflictError,
  idempotency_key_reused: ConflictError,
  channel_not_enabled: ConflictError,
  expired: ExpiredError,
  invalid_request: ValidationError,
  template_not_available: ValidationError,
  invalid_code: InvalidCodeError,
  resend_cooldown: RateLimitError,
  phone_hourly_limit: RateLimitError,
  phone_daily_limit: RateLimitError,
  api_key_minute_limit: RateLimitError,
  rate_limited: RateLimitError,
  too_many_attempts: RateLimitError,
  sending_unavailable: ServerError,
}

function classForStatus(status: number): ErrorClass {
  if (status >= 500) return ServerError
  switch (status) {
    case 400:
    case 422:
      return ValidationError
    case 401:
      return AuthenticationError
    case 402:
      return InsufficientBalanceError
    case 403:
      return PermissionError
    case 404:
      return NotFoundError
    case 409:
      return ConflictError
    case 410:
      return ExpiredError
    case 429:
      return RateLimitError
    default:
      return DiOTPError
  }
}

/**
 * Builds the error for a non-2xx response. Known codes map to their class; unknown codes map by
 * status to the closest class and keep the raw code.
 */
export function errorFromResponse(input: {
  status: number
  code?: string | null
  message?: string | null
  requestId?: string | null
  retryAfter?: number | null
}): DiOTPError {
  const code = input.code || `http_${input.status}`
  const message = input.message || `request failed with HTTP ${input.status}`
  const init = { code, status: input.status, requestId: input.requestId ?? null }
  const Cls = BY_CODE[code] ?? classForStatus(input.status)
  if (Cls === RateLimitError) {
    return new RateLimitError(message, { ...init, retryAfter: input.retryAfter ?? null })
  }
  return new Cls(message, init)
}
