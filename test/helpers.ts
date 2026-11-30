import { vi } from 'vitest'

export interface Call {
  url: string
  method: string
  headers: Record<string, string>
  body: unknown
}

export type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | Error

/** A fetch mock that answers with the given replies in order and records every call. */
export function mockFetch(...replies: Reply[]) {
  const calls: Call[] = []
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries())
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    })
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)]
    if (reply === undefined) throw new Error('no reply configured')
    if (reply instanceof Error) throw reply
    const body = reply.body === undefined ? '' : typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body)
    return new Response(body, { status: reply.status ?? 200, headers: reply.headers })
  })
  return { fetch: fn as unknown as typeof fetch, calls }
}

export const envelope = (code: string, message = 'something went wrong', requestId = 'req_123') => ({
  error: { code, message, request_id: requestId },
})

export const SEND_OK = {
  request_id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  channel: 'sms',
  expires_at: '2026-11-16T10:05:00+00:00',
}

export const VERIFY_OK = {
  request_id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  verified: true,
  verified_at: '2026-11-16T10:01:12+00:00',
}

export const API_KEY = 'dio_testkeyABCDEFGHIJKLMNOPQRSTUVWXa1b2'
