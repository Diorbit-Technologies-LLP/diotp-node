# Contributing

Thanks for helping improve the DiOTP Node.js SDK.

## Setup

You need Node.js 18 or later.

```bash
git clone https://github.com/Diorbit-Technologies-LLP/diotp-node.git
cd diotp-node
npm ci
```

## Checks

Run these before opening a pull request. CI runs the same on Node.js 18, 20 and 22.

```bash
npm run lint       # ESLint
npm run typecheck  # tsc --noEmit
npm test           # Vitest with coverage (at least 90% of lines)
npm run build      # ESM, CommonJS and type definitions into dist/
```

`npm run check` runs all four.

## Guidelines

- The SDK has no runtime dependencies. Please keep it that way.
- Match the API exactly as documented at https://diotp.diorbit.com/docs and in the OpenAPI spec. Do not add endpoints or fields the API does not have.
- Add tests for every change in behaviour. HTTP is mocked; tests never call the real API.
- Never log or print an API key, including in tests and error messages.
- Add a line to `CHANGELOG.md` under an `Unreleased` heading.

## Reporting bugs

Open an issue at https://github.com/Diorbit-Technologies-LLP/diotp-node/issues with the SDK version, Node.js version, what you expected and what happened. Include the `requestId` from the error if there is one. Never paste your API key.

For security problems, follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## Releasing (maintainers)

1. Update `version` in `package.json` and `src/version.ts`, and move the changelog entries under the new version.
2. Commit, then tag: `git tag v1.2.3 && git push origin v1.2.3`.
3. The release workflow checks that the tag matches `package.json`, runs the tests, builds and publishes to npm with provenance.
