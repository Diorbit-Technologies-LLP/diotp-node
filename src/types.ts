/** How a code is sent. WhatsApp must be switched on for the account first. */
export type Channel = 'sms' | 'whatsapp'

/** trial and pending_review are test mode; live sends anywhere; suspended is paused. */
export type AccountStatus = 'trial' | 'pending_review' | 'live' | 'suspended'

export interface DiOTPOptions {
  /** Your API key. Defaults to the DIOTP_API_KEY environment variable. */
  apiKey?: string
  /** Defaults to https://api-diotp.diorbit.com/v1. */
  baseUrl?: string
  /** Timeout for each HTTP attempt, in milliseconds. Defaults to 10000. */
  timeout?: number
  /** Automatic retries on network errors and 5xx responses. Defaults to 2; 0 disables retries. */
  maxRetries?: number
  /** A fetch implementation. Defaults to the global fetch (Node.js 18 and later). */
  fetch?: typeof fetch
}

export interface SendOtpParams {
  /** The mobile number, digits only, 6 to 15. For India, the 10-digit number without +91. */
  to: string
  /** The country calling code, without +. The API defaults to 91. */
  countryCode?: number
  /** The API defaults to 'sms'. */
  channel?: Channel
  /** A free label for your own reporting, such as login, signup or payment. The API defaults to 'login'. */
  purpose?: string
  /** Optional id of a ready-made template from the Templates page. Omit it to use the account default. */
  template?: string
  /**
   * Sent as the Idempotency-Key header (up to 128 characters). Defaults to a new UUID v4 per call.
   * The same key is reused across this call's automatic retries, so a retry never sends twice.
   */
  idempotencyKey?: string
}

export interface SendResult {
  /** The id of this OTP request. Pass it to verifyOtp. */
  requestId: string
  /** The channel the code was sent on. */
  channel: Channel
  /** When the code stops working (ISO 8601): five minutes after sending. */
  expiresAt: string
}

export interface VerifyOtpParams {
  /** The requestId returned by sendOtp. */
  requestId: string
  /** The code the user typed, as a string of 4 to 10 characters. */
  code: string
}

export interface VerifyResult {
  requestId: string
  /** Always true: any other outcome throws. */
  verified: true
  /** When the code was verified (ISO 8601). */
  verifiedAt: string
}

export interface Account {
  client: { id: number; name: string; status: AccountStatus }
  key: { id: number; name: string; lastFour: string }
}

export interface Usage {
  /** The month, as YYYY-MM. */
  period: string
  /** Sends attempted in the month. */
  attempts: number
  /** Sends accepted for delivery. */
  accepted: number
  /** Messages charged. */
  billableUnits: number
  /** The amount charged in rupees, as a decimal string such as "16.00". Kept a string on purpose. */
  amount: string
}

export type WebhookEventType = 'otp.sent' | 'otp.delivered' | 'otp.failed' | 'otp.verified'

export interface WebhookEvent {
  event: WebhookEventType
  /** When the event was created (ISO 8601). */
  createdAt: string
  /** The OTP request the event is about. Can be null on a delivery receipt the API could not match. */
  requestId: string | null
  /** Present on otp.sent, otp.delivered and otp.failed. */
  channel?: Channel
  /** Present on otp.delivered ('delivered') and otp.failed ('failed'). */
  status?: 'delivered' | 'failed'
  /** The parsed JSON body exactly as received, including any fields not listed above. */
  data: Record<string, unknown>
}
