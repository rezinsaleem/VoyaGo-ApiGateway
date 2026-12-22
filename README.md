# VoyaGo API Gateway

[![CI](https://github.com/rezinsaleem/VoyaGo-ApiGateway/actions/workflows/ci.yml/badge.svg)](https://github.com/rezinsaleem/VoyaGo-ApiGateway/actions/workflows/ci.yml)

The single entry point for the VoyaGo client. It exposes REST endpoints under `/api/*` and a
Socket.IO server, checks access tokens through the Auth Service, and forwards requests over
gRPC to the User, Ride and Chat services. It also handles S3 uploads and creates Razorpay orders.

Architecture, the full stack and the roadmap are documented in
[VoyaGo-Infra](https://github.com/rezinsaleem/VoyaGo-Infra).

## Run locally

```bash
cp .env.example .env   # see comments in the file
npm install
npm run dev            # http://localhost:5000, health at /health
```

| Script                                  | What it does                                |
| --------------------------------------- | ------------------------------------------- |
| `npm run dev`                           | Watch mode with tsx                         |
| `npm run build` / `npm start`           | Compile to `dist/` / run the compiled build |
| `npm run typecheck` · `lint` · `format` | Type check, ESLint, Prettier                |
| `npm test`                              | Vitest suite (see below)                    |

`proto/` holds copies of each downstream service's contract. Keep them in sync with
`VoyaGo-Infra/scripts/check-protos.sh`.

## Tests

```bash
npm test
```

No database needed: the real Express app runs with faked gRPC clients and Razorpay API. Covers authentication and ownership checks, error mapping (no internals leak), request ids, ride privacy, payment verification, per-client rate limits behind a proxy, and that the OpenAPI spec is valid and documents every route.

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs type check, lint, format check,
tests, build and a Docker image build on every push and pull request.

## API reference

With the gateway running, open **http://localhost:5000/docs** (Swagger UI) or fetch
`/docs/openapi.json`. The spec lives in [`src/docs/openapi.ts`](src/docs/openapi.ts) and a test
fails if a route is added without documenting it.
