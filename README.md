# DiOTP Node.js SDK

[![npm version](https://img.shields.io/npm/v/@diorbit/diotp.svg)](https://www.npmjs.com/package/@diorbit/diotp)
[![CI](https://github.com/Diorbit-Technologies-LLP/diotp-node/actions/workflows/ci.yml/badge.svg)](https://github.com/Diorbit-Technologies-LLP/diotp-node/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/Diorbit-Technologies-LLP/diotp-node.svg)](https://github.com/Diorbit-Technologies-LLP/diotp-node/blob/main/LICENSE)

The official Node.js client for the [DiOTP](https://diotp.diorbit.com) OTP API. Send a one-time code by SMS or WhatsApp and verify what your user typed, with typed errors, safe retries and a webhook signature helper.

- Node.js 18 or later. Zero runtime dependencies (uses the built-in `fetch`).
- ESM and CommonJS, with TypeScript types included.
- Keep your API key on your server. Never ship it in a browser or mobile app.

## Install

```bash
npm install @diorbit/diotp
```

## Quickstart

```js
import { DiOTP } from '@diorbit/diotp'

const diotp = new DiOTP() // reads DIOTP_API_KEY

const { requestId } = await diotp.sendOtp({ to: '9876543210' })

// Later, with the code your user typed:
const result = await diotp.verifyOtp({ requestId, code: '482913' })
console.log(result.verified) // true
```

CommonJS works too: `const { DiOTP } = require('@diorbit/diotp')`.

`sendOtp` resolves to `{ requestId, channel, expiresAt }`. Store `requestId` against the user's session and pass it to `verifyOtp` when they type the code. `verifyOtp` resolves only when the code matched; every other outcome throws (see [Error handling](#error-handling)). A code is valid for five minutes and allows five attempts.

### All methods

| Method | API call | Resolves to |
|---|---|---|
| `sendOtp({ to, countryCode?, channel?, purpose?, template?, idempotencyKey? })` | `POST /otp/send` | `{ requestId, channel, expiresAt }` |
| `verifyOtp({ requestId, code })` | `POST /otp/verify` | `{ requestId, verified: true, verifiedAt }` |
| `resendOtp(params)` | `POST /otp/send` (helper) | `{ requestId, channel, expiresAt }` |
| `me()` | `GET /me` | `{ client: { id, name, status }, key: { id, name, lastFour } }` |
| `usage(period?)` | `GET /usage` | `{ period, attempts, accepted, billableUnits, amount }` |
| `isTestMode()` | `GET /me` | `boolean` |
| `verifyWebhook(rawBody, headers, secret, toleranceSeconds?)` | none | the parsed event |

`sendOtp` fields: `to` is the mobile number, digits only, 6 to 15 (for India, the 10-digit number without +91). `countryCode` defaults to 91, `channel` to `'sms'` (or `'whatsapp'` once switched on for your account) and `purpose` to `'login'`. `template` is an optional template id from the Templates page in the dashboard.

`usage().amount` is a decimal string such as `"16.00"`. It stays a string so no precision is lost; use a decimal library if you do arithmetic on it.

### Resending a code

`resendOtp` is a convenience helper, not a separate endpoint. There is no resend endpoint: it calls `POST /otp/send` again with a **new** Idempotency-Key, so a new code is sent and you get a new `requestId`. Verify against the new one.

The API allows one code to the same number every 30 seconds. Call `resendOtp` sooner and it throws `RateLimitError` with code `resend_cooldown`, so show your user a 30-second timer before the resend button works. A number can also receive at most three codes an hour and ten a day.

## Configuration

```js
const diotp = new DiOTP({
  apiKey: process.env.DIOTP_API_KEY, // default: the DIOTP_API_KEY environment variable
  baseUrl: 'https://api-diotp.diorbit.com/v1', // default
  timeout: 10_000, // per attempt, in milliseconds; default 10 seconds
  maxRetries: 2, // automatic retries on network errors and 5xx; 0 disables them
  fetch: globalThis.fetch, // optional custom fetch implementation
})
```

If no API key is passed and `DIOTP_API_KEY` is not set, the constructor throws a `ConfigurationError`.

The SDK never logs your API key and never puts it in an error message. `String(diotp)`, `JSON.stringify(diotp)` and `console.log(diotp)` show it masked as `dio_...` plus the last four characters.

Every request sends `Authorization: Bearer <key>` and `User-Agent: diotp-node/1.0.0`.

## Error handling

Every error the SDK throws extends `DiOTPError`, with these fields:

- `code`: the stable, machine-readable code, such as `invalid_code`. Branch on this.
- `status`: the HTTP status, or `null` when no response arrived.
- `message`: a sentence for your logs. Its wording can change; do not show it to end users.
- `requestId`: the id of the HTTP request (from the error body or the `X-Request-Id` header). Quote it to support.

```js
import { DiOTP, DiOTPError, InvalidCodeError, ExpiredError, RateLimitError } from '@diorbit/diotp'

try {
  await diotp.verifyOtp({ requestId, code })
} catch (err) {
  if (err instanceof InvalidCodeError) {
    // Wrong code: let the user try again (five attempts per code).
  } else if (err instanceof ExpiredError || err.code === 'too_many_attempts' || err.code === 'not_pending') {
    // This request is over: send a new code.
  } else if (err instanceof RateLimitError) {
    // err.retryAfter is seconds from Retry-After, or null (the API does not send it today).
  } else if (err instanceof DiOTPError) {
    console.error(err.code, err.status, err.requestId)
  } else {
    throw err
  }
}
```

| Class | Status | Codes |
|---|---|---|
| `AuthenticationError` | 401 | `unauthorized` |
| `InsufficientBalanceError` | 402 | `insufficient_balance` |
| `PermissionError` | 403 | `account_suspended` |
| `TrialError` | 402, 403, 429 | `trial_used_up`, `trial_restricted`, `test_limit` |
| `InvalidCodeError` | 400 | `invalid_code` |
| `NotFoundError` | 404 | `not_found` |
| `ConflictError` | 409 | `already_verified`, `not_pending`, `idempotency_key_reused`, `channel_not_enabled` |
| `ExpiredError` | 410 | `expired` |
| `ValidationError` | 422 | `invalid_request`, `template_not_available` |
| `RateLimitError` | 429 | `resend_cooldown`, `phone_hourly_limit`, `phone_daily_limit`, `api_key_minute_limit`, `rate_limited`, `too_many_attempts` |
| `ServerError` | 5xx | `sending_unavailable` |
| `NetworkError` | none | `network_error`, `timeout` |
| `ConfigurationError` | none | `configuration_error` |
| `WebhookSignatureError` | none | `invalid_signature` |

`TrialError` groups the test-mode errors in one class, whatever their status, because they all need the same fix: send to your own verified number, or go live. It is a sibling of `PermissionError` and `RateLimitError`, so `instanceof RateLimitError` is false for `test_limit`.

A code the SDK does not know yet maps by status to the closest class (for example any 409 to `ConflictError`) and keeps its raw `code`. The full list of codes, causes and fixes is at [diotp.diorbit.com/docs/errors](https://diotp.diorbit.com/docs/errors).

## Retries

The SDK retries a failed request automatically, up to `maxRetries` times (default 2), with exponential backoff and full jitter: a random wait of up to 0.5s, 1s, 2s and so on, capped at 8s.

- **Retried:** network errors (timeout, DNS failure, connection reset) and 5xx responses.
- **Never retried:** any 4xx, including 429. A rate limit will not clear in a few hundred milliseconds; handle `RateLimitError` in your app instead.
- **`sendOtp` is safe to retry.** Each call gets one Idempotency-Key (a new UUID v4 unless you pass `idempotencyKey`) and every retry of that call reuses it, so the API returns the first result instead of sending a second message.
- **`verifyOtp` retries less.** The API counts every verify attempt against the five allowed, so `verifyOtp` is retried only on network errors and 502, 503 and 504, never on other 5xx responses.

Set `maxRetries: 0` to turn retries off. `timeout` applies to each attempt separately.

## Webhooks

DiOTP can POST events to your server: `otp.sent`, `otp.delivered`, `otp.failed` and `otp.verified`. Each request carries `X-Diorbit-Signature` (the lowercase hex HMAC-SHA256 of `` `${timestamp}.${rawBody}` `` keyed with your endpoint's signing secret) and `X-Diorbit-Timestamp` (Unix seconds).

`verifyWebhook` checks the signature in constant time, rejects timestamps more than `toleranceSeconds` (default 300) from now, and returns the parsed event. Anything else throws `WebhookSignatureError`. Always pass the **raw** body, before any JSON parsing.

```js
import express from 'express'
import { verifyWebhook, WebhookSignatureError } from '@diorbit/diotp'

const app = express()

app.post('/webhooks/diotp', express.raw({ type: 'application/json' }), (req, res) => {
  try {
    const event = verifyWebhook(req.body, req.headers, process.env.DIOTP_WEBHOOK_SECRET)
    // event: { event, createdAt, requestId, channel?, status?, data }
    if (event.event === 'otp.delivered') {
      // ...
    }
    res.sendStatus(200)
  } catch (err) {
    if (err instanceof WebhookSignatureError) return res.sendStatus(400)
    throw err
  }
})
```

`headers` can be Node's `req.headers` or a Fetch `Headers` object. You can also pass the two values yourself: `verifyWebhook(rawBody, signature, timestamp, secret, toleranceSeconds?)`. The event's `data` field holds the full parsed body. `channel` is present on `otp.sent`, `otp.delivered` and `otp.failed`; `status` (`delivered` or `failed`) on `otp.delivered` and `otp.failed`.

Answer with a 2xx quickly. DiOTP retries a failed delivery several times with growing delays, so make your handler safe to run twice for the same event.

## Sandbox / test mode

Every new account starts in test mode. It is the real API, not a fake sandbox: real codes go out on the real network, with the same responses and rate limits as live sending. The one rule is that codes go only to the mobile number you verified at sign-up.

In test mode you may see these errors, all thrown as `TrialError`:

- `trial_restricted` (403): the number or country code is not the one you verified at sign-up.
- `trial_used_up` (402): your free test messages are used up. Ask to go live from the dashboard.
- `test_limit` (429): a live account switched back to test mode has used its daily free test messages.

`isTestMode()` calls `GET /me` and returns `true` when `client.status` is `trial` or `pending_review`. A live account switched to test mode from the dashboard still reports `live`, so `isTestMode()` returns `false` for it; check the dashboard to see which mode it is in.

```js
if (await diotp.isTestMode()) {
  console.log('Test mode: codes go only to the number verified at sign-up.')
}
```

Going live changes nothing in your code: the same API key and calls start sending to any number.

## Documentation

Full API documentation: [https://diotp.diorbit.com/docs](https://diotp.diorbit.com/docs)

## Licence

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 Diorbit Technologies LLP.
