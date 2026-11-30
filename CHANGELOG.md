# Changelog

All notable changes to this package are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this package uses [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-11-30

### Added

- `DiOTP` client with `sendOtp`, `verifyOtp`, `resendOtp` (a helper over `POST /otp/send`), `me`, `usage` and `isTestMode`.
- API key from the constructor or the `DIOTP_API_KEY` environment variable, masked in every string form.
- Typed error classes for every documented error code, all extending `DiOTPError`.
- Automatic retries with exponential backoff and full jitter on network errors and 5xx, with a narrower policy for `verifyOtp`, and one Idempotency-Key reused across the retries of a send.
- `verifyWebhook` for checking `X-Diorbit-Signature` webhooks.
- ESM, CommonJS and TypeScript type definitions. Node.js 18 or later, no runtime dependencies.

[1.0.0]: https://github.com/Diorbit-Technologies-LLP/diotp-node/releases/tag/v1.0.0
