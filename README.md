# VoyaGo API Gateway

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

`proto/` holds copies of each downstream service's contract. Keep them in sync with
`VoyaGo-Infra/scripts/check-protos.sh`.
