import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DiOTP, InvalidCodeError, NetworkError, ServerError, ValidationError } from '../src/index.js'
import { backoffDelay } from '../src/client.js'
import { API_KEY, SEND_OK, VERIFY_OK, envelope, mockFetch } from './helpers.js'

const reset = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })

beforeEach(() => {
  // Full jitter with random() = 0 means no wait, so the tests run instantly.
  vi.spyOn(Math, 'random').mockReturnValue(0)
})
afterEach(() => {
  vi.restoreAllMocks()
})

const make = (f: typeof fetch, maxRetries?: number) =>
  new DiOTP({ apiKey: API_KEY, fetch: f, ...(maxRetries === undefined ? {} : { maxRetries }) })

describe('backoff', () => {
  it('is exponential from 0.5s, factor 2, capped at 8s, with full jitter', () => {
    const top = () => 0.999999
    expect(backoffDelay(0, top)).toBeCloseTo(500, 0)
    expect(backoffDelay(1, top)).toBeCloseTo(1000, 0)
    expect(backoffDelay(2, top)).toBeCloseTo(2000, 0)
    expect(backoffDelay(3, top)).toBeCloseTo(4000, 0)
    expect(backoffDelay(4, top)).toBeCloseTo(8000, 0)
    expect(backoffDelay(10, top)).toBeCloseTo(8000, 0)
    expect(backoffDelay(3, () => 0)).toBe(0)
    expect(backoffDelay(1, () => 0.5)).toBe(500)
  })

  it('waits between attempts', async () => {
    vi.useFakeTimers()
    try {
      vi.spyOn(Math, 'random').mockReturnValue(0.5)
      const m = mockFetch({ status: 500, body: envelope('internal') }, { body: SEND_OK })
      const p = make(m.fetch).sendOtp({ to: '9876543210' })
      await vi.advanceTimersByTimeAsync(0)
      expect(m.calls).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(249)
      expect(m.calls).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(2)
      await expect(p).resolves.toMatchObject({ requestId: SEND_OK.request_id })
      expect(m.calls).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('default retry policy (send, me, usage)', () => {
  it('retries a network error, then succeeds', async () => {
    const m = mockFetch(reset(), { body: SEND_OK })
    await expect(make(m.fetch).sendOtp({ to: '9876543210' })).resolves.toMatchObject({ channel: 'sms' })
    expect(m.calls).toHaveLength(2)
  })

  it('retries 5xx, then succeeds', async () => {
    const m = mockFetch({ status: 500 }, { status: 503, body: envelope('sending_unavailable') }, { body: SEND_OK })
    await make(m.fetch).sendOtp({ to: '9876543210' })
    expect(m.calls).toHaveLength(3)
  })

  it('reuses the same Idempotency-Key on every retry of one send', async () => {
    const m = mockFetch(reset(), { status: 503, body: envelope('sending_unavailable') }, { body: SEND_OK })
    await make(m.fetch).sendOtp({ to: '9876543210' })
    const keys = m.calls.map((c) => c.headers['idempotency-key'])
    expect(keys).toHaveLength(3)
    expect(new Set(keys).size).toBe(1)
    expect(keys[0]).toBeTruthy()
  })

  it('reuses a caller-supplied Idempotency-Key on retries', async () => {
    const m = mockFetch({ status: 502 }, { body: SEND_OK })
    await make(m.fetch).sendOtp({ to: '9876543210', idempotencyKey: 'k-1' })
    expect(m.calls.map((c) => c.headers['idempotency-key'])).toEqual(['k-1', 'k-1'])
  })

  it('gives up after maxRetries and throws the last error', async () => {
    const m = mockFetch({ status: 503, body: envelope('sending_unavailable', 'try later', 'rid_last') })
    const err = await make(m.fetch).sendOtp({ to: '9876543210' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServerError)
    expect((err as ServerError).requestId).toBe('rid_last')
    expect(m.calls).toHaveLength(3) // 1 + maxRetries (2)
  })

  it('throws NetworkError after exhausting retries on network errors', async () => {
    const m = mockFetch(reset())
    const err = await make(m.fetch, 1).me().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NetworkError)
    expect((err as NetworkError).code).toBe('network_error')
    expect((err as NetworkError).message).toContain('fetch failed')
    expect((err as NetworkError).cause).toBeInstanceOf(TypeError)
    expect(m.calls).toHaveLength(2)
  })

  it('wraps a non-Error rejection as NetworkError', async () => {
    const f = vi.fn(async () => {
      throw 'boom'
    }) as unknown as typeof fetch
    const err = await make(f, 0).me().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NetworkError)
    expect((err as NetworkError).message).toContain('boom')
  })

  it('honours a custom maxRetries', async () => {
    const m = mockFetch({ status: 500 })
    await make(m.fetch, 5).usage().catch(() => undefined)
    expect(m.calls).toHaveLength(6)
  })

  it('maxRetries 0 disables retries', async () => {
    const m = mockFetch(reset(), { body: SEND_OK })
    await expect(make(m.fetch, 0).sendOtp({ to: '9876543210' })).rejects.toBeInstanceOf(NetworkError)
    expect(m.calls).toHaveLength(1)
  })

  it.each([400, 401, 402, 403, 404, 409, 410, 422, 429])('never retries a %i', async (status) => {
    const m = mockFetch({ status, body: envelope('whatever') }, { body: SEND_OK })
    await expect(make(m.fetch).sendOtp({ to: '9876543210' })).rejects.toBeDefined()
    expect(m.calls).toHaveLength(1)
  })
})

describe('verify retry policy', () => {
  it('retries a network error', async () => {
    const m = mockFetch(reset(), { body: VERIFY_OK })
    await expect(make(m.fetch).verifyOtp({ requestId: 'r', code: '1234' })).resolves.toMatchObject({ verified: true })
    expect(m.calls).toHaveLength(2)
  })

  it.each([502, 503, 504])('retries %i', async (status) => {
    const m = mockFetch({ status }, { body: VERIFY_OK })
    await make(m.fetch).verifyOtp({ requestId: 'r', code: '1234' })
    expect(m.calls).toHaveLength(2)
  })

  it.each([500, 501, 505])('does not retry %i', async (status) => {
    const m = mockFetch({ status }, { body: VERIFY_OK })
    await expect(make(m.fetch).verifyOtp({ requestId: 'r', code: '1234' })).rejects.toBeInstanceOf(ServerError)
    expect(m.calls).toHaveLength(1)
  })

  it('does not retry a wrong code', async () => {
    const m = mockFetch({ status: 400, body: envelope('invalid_code') }, { body: VERIFY_OK })
    await expect(make(m.fetch).verifyOtp({ requestId: 'r', code: '1234' })).rejects.toBeInstanceOf(InvalidCodeError)
    expect(m.calls).toHaveLength(1)
  })

  it('does not retry a validation error', async () => {
    const m = mockFetch({ status: 422, body: envelope('invalid_request') })
    await expect(make(m.fetch).verifyOtp({ requestId: 'r', code: '1' })).rejects.toBeInstanceOf(ValidationError)
    expect(m.calls).toHaveLength(1)
  })
})
