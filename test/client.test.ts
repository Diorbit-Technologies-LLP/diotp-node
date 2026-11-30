import { inspect } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AuthenticationError,
  ConfigurationError,
  DiOTP,
  DiOTPError,
  NetworkError,
  ServerError,
  USER_AGENT,
  maskApiKey,
  verifyWebhook,
} from '../src/index.js'
import { API_KEY, SEND_OK, VERIFY_OK, envelope, mockFetch } from './helpers.js'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function client(f: typeof fetch, extra: Record<string, unknown> = {}) {
  return new DiOTP({ apiKey: API_KEY, fetch: f, ...extra })
}

describe('construction', () => {
  const saved = process.env.DIOTP_API_KEY
  beforeEach(() => {
    delete process.env.DIOTP_API_KEY
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.DIOTP_API_KEY
    else process.env.DIOTP_API_KEY = saved
  })

  it('takes the key from the argument', async () => {
    const m = mockFetch({ body: SEND_OK })
    await client(m.fetch).sendOtp({ to: '9876543210' })
    expect(m.calls[0]?.headers.authorization).toBe(`Bearer ${API_KEY}`)
  })

  it('falls back to DIOTP_API_KEY', async () => {
    process.env.DIOTP_API_KEY = 'dio_fromenvironmentzzzz'
    const m = mockFetch({ body: SEND_OK })
    await new DiOTP({ fetch: m.fetch }).sendOtp({ to: '9876543210' })
    expect(m.calls[0]?.headers.authorization).toBe('Bearer dio_fromenvironmentzzzz')
  })

  it('prefers the argument over the environment', async () => {
    process.env.DIOTP_API_KEY = 'dio_fromenvironmentzzzz'
    const m = mockFetch({ body: SEND_OK })
    await client(m.fetch).sendOtp({ to: '9876543210' })
    expect(m.calls[0]?.headers.authorization).toBe(`Bearer ${API_KEY}`)
  })

  it('throws a ConfigurationError with no key', () => {
    expect(() => new DiOTP()).toThrow(ConfigurationError)
    expect(() => new DiOTP()).toThrow(/DIOTP_API_KEY/)
    expect(() => new DiOTP({ apiKey: '   ' })).toThrow(ConfigurationError)
    try {
      new DiOTP()
    } catch (e) {
      expect(e).toBeInstanceOf(DiOTPError)
      expect((e as DiOTPError).code).toBe('configuration_error')
      expect((e as DiOTPError).status).toBeNull()
    }
  })

  it('rejects bad options', () => {
    expect(() => new DiOTP({ apiKey: API_KEY, timeout: 0 })).toThrow(ConfigurationError)
    expect(() => new DiOTP({ apiKey: API_KEY, timeout: Number.NaN })).toThrow(ConfigurationError)
    expect(() => new DiOTP({ apiKey: API_KEY, maxRetries: -1 })).toThrow(ConfigurationError)
    expect(() => new DiOTP({ apiKey: API_KEY, maxRetries: 1.5 })).toThrow(ConfigurationError)
  })

  it('throws when no fetch is available', () => {
    const original = globalThis.fetch
    // @ts-expect-error simulate a runtime without fetch
    delete globalThis.fetch
    try {
      expect(() => new DiOTP({ apiKey: API_KEY })).toThrow(/fetch/)
    } finally {
      globalThis.fetch = original
    }
  })

  it('has sensible defaults', () => {
    const c = new DiOTP({ apiKey: API_KEY })
    expect(c.baseUrl).toBe('https://api-diotp.diorbit.com/v1')
    expect(c.timeout).toBe(10_000)
    expect(c.maxRetries).toBe(2)
  })

  it('strips a trailing slash from baseUrl', async () => {
    const m = mockFetch({ body: SEND_OK })
    await client(m.fetch, { baseUrl: 'http://localhost:8000/v1/' }).sendOtp({ to: '9876543210' })
    expect(m.calls[0]?.url).toBe('http://localhost:8000/v1/otp/send')
  })

  it('exposes verifyWebhook as a static', () => {
    expect(DiOTP.verifyWebhook).toBe(verifyWebhook)
  })
})

describe('API key masking', () => {
  it('masks the key in toString, JSON and inspect', () => {
    const c = new DiOTP({ apiKey: API_KEY })
    for (const text of [String(c), JSON.stringify(c), inspect(c), inspect(c, { showHidden: true, depth: 5 })]) {
      expect(text).not.toContain(API_KEY)
      expect(text).toContain('dio_...a1b2')
    }
    expect(Object.keys(c)).not.toContain('apiKey')
  })

  it('maskApiKey keeps only the last four characters', () => {
    expect(maskApiKey('dio_abcdefgh1234')).toBe('dio_...1234')
  })

  it('never puts the key in an error', async () => {
    const m = mockFetch({ status: 401, body: envelope('unauthorized', 'invalid api key') })
    const err = await client(m.fetch).me().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AuthenticationError)
    expect(`${String(err)} ${JSON.stringify(err)} ${inspect(err)}`).not.toContain(API_KEY)
  })
})

describe('sendOtp', () => {
  it('posts the body in API field names and returns camelCase', async () => {
    const m = mockFetch({ body: SEND_OK })
    const result = await client(m.fetch).sendOtp({
      to: '9876543210',
      countryCode: 91,
      channel: 'whatsapp',
      purpose: 'signup',
      template: 'tpl_login',
    })
    expect(result).toEqual({
      requestId: SEND_OK.request_id,
      channel: 'sms',
      expiresAt: SEND_OK.expires_at,
    })
    const call = m.calls[0]
    if (call === undefined) throw new Error('no call recorded')
    expect(call.method).toBe('POST')
    expect(call.url).toBe('https://api-diotp.diorbit.com/v1/otp/send')
    expect(call.body).toEqual({
      to: '9876543210',
      country_code: 91,
      channel: 'whatsapp',
      purpose: 'signup',
      template: 'tpl_login',
    })
    expect(call.headers['content-type']).toBe('application/json')
    expect(call.headers['user-agent']).toBe(USER_AGENT)
    expect(USER_AGENT).toBe('diotp-node/1.0.0')
  })

  it('sends only the fields given, leaving defaults to the API', async () => {
    const m = mockFetch({ body: SEND_OK })
    await client(m.fetch).sendOtp({ to: '9876543210' })
    expect(m.calls[0]?.body).toEqual({ to: '9876543210' })
  })

  it('generates a UUID v4 Idempotency-Key per call', async () => {
    const m = mockFetch({ body: SEND_OK })
    const c = client(m.fetch)
    await c.sendOtp({ to: '9876543210' })
    await c.sendOtp({ to: '9876543210' })
    const [a, b] = m.calls.map((x) => x.headers['idempotency-key'])
    expect(a).toMatch(UUID_V4)
    expect(b).toMatch(UUID_V4)
    expect(a).not.toBe(b)
  })

  it('uses the caller Idempotency-Key when given', async () => {
    const m = mockFetch({ body: SEND_OK })
    await client(m.fetch).sendOtp({ to: '9876543210', idempotencyKey: 'order-42' })
    expect(m.calls[0]?.headers['idempotency-key']).toBe('order-42')
    expect(m.calls[0]?.body).toEqual({ to: '9876543210' })
  })
})

describe('resendOtp', () => {
  it('posts to /otp/send with a new Idempotency-Key, ignoring the one passed', async () => {
    const m = mockFetch({ body: SEND_OK })
    const c = client(m.fetch)
    await c.resendOtp({ to: '9876543210', idempotencyKey: 'order-42' })
    await c.resendOtp({ to: '9876543210', idempotencyKey: 'order-42' })
    expect(m.calls.map((x) => x.url)).toEqual([
      'https://api-diotp.diorbit.com/v1/otp/send',
      'https://api-diotp.diorbit.com/v1/otp/send',
    ])
    const [a, b] = m.calls.map((x) => x.headers['idempotency-key'])
    expect(a).toMatch(UUID_V4)
    expect(b).toMatch(UUID_V4)
    expect(a).not.toBe(b)
  })
})

describe('verifyOtp', () => {
  it('posts request_id and code and returns camelCase', async () => {
    const m = mockFetch({ body: VERIFY_OK })
    const result = await client(m.fetch).verifyOtp({ requestId: VERIFY_OK.request_id, code: '482913' })
    expect(result).toEqual({ requestId: VERIFY_OK.request_id, verified: true, verifiedAt: VERIFY_OK.verified_at })
    expect(m.calls[0]?.url).toBe('https://api-diotp.diorbit.com/v1/otp/verify')
    expect(m.calls[0]?.body).toEqual({ request_id: VERIFY_OK.request_id, code: '482913' })
    expect(m.calls[0]?.headers['idempotency-key']).toBeUndefined()
  })
})

describe('me', () => {
  it('returns the account', async () => {
    const m = mockFetch({
      body: { client: { id: 42, name: 'Example Store', status: 'live' }, key: { id: 7, name: 'Prod', last_four: 'a1b2' } },
    })
    expect(await client(m.fetch).me()).toEqual({
      client: { id: 42, name: 'Example Store', status: 'live' },
      key: { id: 7, name: 'Prod', lastFour: 'a1b2' },
    })
    expect(m.calls[0]?.method).toBe('GET')
    expect(m.calls[0]?.url).toBe('https://api-diotp.diorbit.com/v1/me')
    expect(m.calls[0]?.headers['content-type']).toBeUndefined()
  })
})

describe('usage', () => {
  const USAGE = { period: '2026-11', attempts: 42, accepted: 40, billable_units: 40, amount: '16.00' }

  it('passes the period and keeps amount a string', async () => {
    const m = mockFetch({ body: USAGE })
    const usage = await client(m.fetch).usage('2026-11')
    expect(usage).toEqual({ period: '2026-11', attempts: 42, accepted: 40, billableUnits: 40, amount: '16.00' })
    expect(typeof usage.amount).toBe('string')
    expect(m.calls[0]?.url).toBe('https://api-diotp.diorbit.com/v1/usage?period=2026-11')
  })

  it('omits the period when not given', async () => {
    const m = mockFetch({ body: USAGE })
    await client(m.fetch).usage()
    expect(m.calls[0]?.url).toBe('https://api-diotp.diorbit.com/v1/usage')
  })
})

describe('isTestMode', () => {
  it.each([
    ['trial', true],
    ['pending_review', true],
    ['live', false],
    ['suspended', false],
  ])('status %s gives %s', async (status, expected) => {
    const m = mockFetch({ body: { client: { id: 1, name: 'x', status }, key: { id: 1, name: 'k', last_four: 'abcd' } } })
    expect(await client(m.fetch).isTestMode()).toBe(expected)
  })
})

describe('responses that are not JSON', () => {
  it('turns a 2xx non-JSON body into a ServerError', async () => {
    const m = mockFetch({ status: 200, body: '<html>', headers: { 'X-Request-Id': 'rid9' } })
    const err = await client(m.fetch).me().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServerError)
    expect((err as ServerError).code).toBe('invalid_response')
    expect((err as ServerError).requestId).toBe('rid9')
  })

  it('turns an empty 2xx body into a ServerError', async () => {
    const m = mockFetch({ status: 200 })
    await expect(client(m.fetch).me()).rejects.toBeInstanceOf(ServerError)
  })
})

describe('timeout', () => {
  it('aborts a slow request and throws NetworkError with code timeout', async () => {
    const slow = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        }),
    ) as unknown as typeof fetch
    const err = await client(slow, { timeout: 20, maxRetries: 0 })
      .me()
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NetworkError)
    expect((err as NetworkError).code).toBe('timeout')
    expect((err as NetworkError).message).toContain('20ms')
  })
})

describe('version', () => {
  it('matches package.json', async () => {
    const { readFile } = await import('node:fs/promises')
    const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
    const { VERSION } = await import('../src/index.js')
    expect(VERSION).toBe(pkg.version)
  })
})
