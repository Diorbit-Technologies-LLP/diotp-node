# Security policy

## Reporting a vulnerability

Please email **otp-support@diorbit.com** with the details. Do not open a public GitHub issue, pull request or discussion for a security vulnerability.

Include what you found, how to reproduce it and the SDK version. We will acknowledge your report, keep you updated while we investigate, and credit you in the release notes if you wish.

## Supported versions

Security fixes are released for the latest 1.x version.

## Handling API keys

- Keep your DiOTP API key on your server, in an environment variable or a secret manager. Never put it in a browser, mobile app or source control.
- The SDK never logs the key and masks it as `dio_...` plus the last four characters in any string form.
- If a key leaks, revoke it from API keys in the DiOTP dashboard and create a new one.
