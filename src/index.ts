export { DiOTP, DEFAULT_MAX_RETRIES, DEFAULT_TIMEOUT_MS, maskApiKey } from './client.js'
export {
  AuthenticationError,
  ConfigurationError,
  ConflictError,
  DiOTPError,
  ExpiredError,
  InsufficientBalanceError,
  InvalidCodeError,
  NetworkError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  ServerError,
  TrialError,
  ValidationError,
  WebhookSignatureError,
} from './errors.js'
export type { DiOTPErrorInit } from './errors.js'
export {
  DEFAULT_TOLERANCE_SECONDS,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  computeSignature,
  verifyWebhook,
} from './webhooks.js'
export type { RawBody, WebhookHeaders } from './webhooks.js'
export type {
  Account,
  AccountStatus,
  Channel,
  DiOTPOptions,
  SendOtpParams,
  SendResult,
  Usage,
  VerifyOtpParams,
  VerifyResult,
  WebhookEvent,
  WebhookEventType,
} from './types.js'
export { DEFAULT_BASE_URL, USER_AGENT, VERSION } from './version.js'
