import { describe, expect, it } from 'vitest'
import {
  AuthenticationError,
  ConflictError,
  DiOTP,
  DiOTPError,
  ExpiredError,
  InsufficientBalanceError,
  InvalidCodeError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  ServerError,
  TrialError,
  ValidationError,
} from '../src/index.js'
import { errorFromResponse } from '../src/errors.js'
import { API_KEY, envelope, mockFetch } from './helpers.js'

type Cls = abstract new (...args: never[]) => DiOTPError

// Every code a customer account can receive (openapi.json and the /docs/errors table).
const KNOWN: [number, string, Cls][] = [
  [400, 'invalid_code', InvalidCodeError],
  [401, 'unauthorized', AuthenticationError],
  [402, 'trial_used_up', TrialError],
  [402, 'insufficient_balance', InsufficientBalanceError],
  [403, 'trial_restricted', TrialError],
  [403, 'account_suspended', PermissionError],
  [404, 'not_found', NotFoundError],
  [409, 'already_verified', ConflictError],
  [409, 'not_pending', ConflictError],
  [409, 'idempotency_key_reused', ConflictError],
  [409, 'channel_not_enabled', ConflictError],
  [410, 'expired', ExpiredError],
  [422, 'invalid_request', ValidationError],
  [422, 'template_not_available', ValidationError],
  [429, 'resend_cooldown', RateLimitError],
  [429, 'phone_hourly_limit', RateLimitError],
  [429, 'phone_daily_limit', RateLimitError],
  [429, 'api_key_minute_limit', RateLimitError],
  [429, 'rate_limited', RateLimitError],
  [429, 'too_many_attempts', RateLimitError],
  [429, 'test_limit', TrialError],
  [503, 'sending_unavailable', ServerError],
]

describe('error mapping from real responses', () => {
  it.each(KNOWN)('%i %s maps to its class', async (status, code, Cls) => {
    const m = mockFetch({ status, body: envelope(code, `message for ${code}`, 'rid_abc') })
    const c = new DiOTP({ apiKey: API_KEY, fetch: m.fetch, maxRetries: 0 })
    const err = await c.sendOtp({ to: '9876543210' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Cls)
    expect(err).toBeInstanceOf(DiOTPError)
    expect(err).toBeInstanceOf(Error)
    const e = err as DiOTPError
    expect(e.code).toBe(code)
    expect(e.status).toBe(status)
    expect(e.message).toBe(`message for ${code}`)
    expect(e.requestId).toBe('rid_abc')
    expect(e.name).toBe(Cls.name)
  })
})

describe('unknown codes map by status and keep the raw code', () => {
  it.each([
    [400, ValidationError],
    [401, AuthenticationError],
    [402, InsufficientBalanceError],
    [403, PermissionError],
    [404, NotFoundError],
    [409, ConflictError],
    [410, ExpiredError],
    [422, ValidationError],
    [429, RateLimitError],
    [500, ServerError],
    [502, ServerError],
    [418, DiOTPError],
  ] as [number, Cls][])('%i', (status, Cls) => {
    const err = errorFromResponse({ status, code: 'brand_new_code', message: 'm', requestId: 'r' })
    expect(err).toBeInstanceOf(Cls)
    expect(err.code).toBe('brand_new_code')
    expect(err.status).toBe(status)
  })

  it('418 is a plain DiOTPError, not a subclass', () => {
    expect(errorFromResponse({ status: 418, code: 'teapot' }).constructor).toBe(DiOTPError)
  })
})

describe('error bodies without the envelope', () => {
  it('uses http_<status>, a default message and the X-Request-Id header', async () => {
    const m = mockFetch({ status: 502, body: 'Bad Gateway', headers: { 'X-Request-Id': 'hdr_rid' } })
    const c = new DiOTP({ apiKey: API_KEY, fetch: m.fetch, maxRetries: 0 })
    const err = (await c.me().catch((e: unknown) => e)) as DiOTPError
    expect(err).toBeInstanceOf(ServerError)
    expect(err.code).toBe('http_502')
    expect(err.message).toBe('request failed with HTTP 502')
    expect(err.requestId).toBe('hdr_rid')
  })

  it('falls back to the header when the envelope has no request_id', async () => {
    const m = mockFetch({
      status: 404,
      body: { error: { code: 'not_found', message: 'unknown request_id' } },
      headers: { 'X-Request-Id': 'hdr_rid' },
    })
    const c = new DiOTP({ apiKey: API_KEY, fetch: m.fetch })
    const err = (await c.verifyOtp({ requestId: 'x', code: '1234' }).catch((e: unknown) => e)) as DiOTPError
    expect(err).toBeInstanceOf(NotFoundError)
    expect(err.requestId).toBe('hdr_rid')
  })

  it('handles an error body of null, and no request id at all', async () => {
    const m = mockFetch({ status: 401, body: { error: null } })
    const c = new DiOTP({ apiKey: API_KEY, fetch: m.fetch })
    const err = (await c.me().catch((e: unknown) => e)) as DiOTPError
    expect(err).toBeInstanceOf(AuthenticationError)
    expect(err.code).toBe('http_401')
    expect(err.requestId).toBeNull()
  })
})

describe('RateLimitError.retryAfter', () => {
  const run = async (headers?: Record<string, string>) => {
    const m = mockFetch({ status: 429, body: envelope('resend_cooldown'), headers })
    const c = new DiOTP({ apiKey: API_KEY, fetch: m.fetch })
    const err = (await c.sendOtp({ to: '9876543210' }).catch((e: unknown) => e)) as RateLimitError
    expect(err).toBeInstanceOf(RateLimitError)
    return { err, calls: m.calls.length }
  }

  it('is null when the header is absent (the API does not send it today)', async () => {
    const { err } = await run()
    expect(err.retryAfter).toBeNull()
  })

  it('reads seconds from Retry-After', async () => {
    expect((await run({ 'Retry-After': '30' })).err.retryAfter).toBe(30)
  })

  it('reads an HTTP date from Retry-After', async () => {
    const when = new Date(Date.now() + 60_000).toUTCString()
    const { err } = await run({ 'Retry-After': when })
    expect(err.retryAfter).toBeGreaterThanOrEqual(58)
    expect(err.retryAfter).toBeLessThanOrEqual(61)
  })

  it('is null for a garbage Retry-After', async () => {
    expect((await run({ 'Retry-After': 'soon' })).err.retryAfter).toBeNull()
    expect((await run({ 'Retry-After': ' ' })).err.retryAfter).toBeNull()
  })

  it('is never retried automatically', async () => {
    expect((await run()).calls).toBe(1)
  })

  it('defaults retryAfter to null when built directly', () => {
    expect(new RateLimitError('m', { code: 'rate_limited', status: 429 }).retryAfter).toBeNull()
  })
})
