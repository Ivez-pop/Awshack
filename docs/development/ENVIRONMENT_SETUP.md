# Environment setup

## Requirements

- Node.js 22+ (`.nvmrc`), npm 10+
- Docker (only for a local PostgreSQL); not needed for `npm test`
- No AWS account is needed for anything in this repository today

## Install and verify

```bash
npm install
npm run verify
```

## Configuration

Copy `.env.example` to `.env` (git-ignored). The API reads the environment through `packages/config` and **fails at startup** naming any invalid variable. `.env.example` lists every configuration key (checked by `scripts/verify-repo.ts`).

| Variable | Required | Purpose |
| --- | --- | --- |
| `COLLEGE_EMAIL_DOMAINS` | yes | Comma-separated domains accepted for registration |
| `PLATFORM_NAME` | no | Display/product name (default "Campus Events Platform") |
| `NODE_ENV`, `LOG_LEVEL` | no | Runtime mode and log level |
| `API_HOST`, `API_PORT` | no | Bind address (default 127.0.0.1:3000) |
| `CORS_ORIGINS` | production | Allowed browser origins |
| `TRUST_PROXY` | no | `true` only behind a trusted load balancer |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_SECONDS` | no | Global rate limit |
| `DATABASE_URL` | no (enables DB readiness + migrations) | Local: `postgres://postgres@localhost:5432/campus_events` |
| `DATABASE_SECRET_ARN`, `AWS_REGION`, `POSTER_BUCKET`, `TICKET_SIGNING_KMS_KEY_ID`, `SES_FROM_ADDRESS`, `BEDROCK_*_MODEL_ID` | no | AWS **references** for future adapters; credentials always come from the runtime role |
| `VITE_API_BASE_URL`, `VITE_PLATFORM_NAME` | no | Web and scanner build-time values; public, never secrets |

Never put credentials, tokens or private keys in `.env`, `.env.example`, code or docs.

## Local database

```bash
docker compose up -d postgres        # trust auth, bound to 127.0.0.1 only
export DATABASE_URL=postgres://postgres@localhost:5432/campus_events
npm run db:migrate
```
`0002_vector.sql` requires pgvector; use an image that includes it (e.g. `pgvector/pgvector:pg17`) or skip that file until the assistant is built.

## Running

```bash
npm run dev:api        # http://localhost:3000/health  ; protected routes return 401 (no identity adapter yet)
npm run dev:web        # http://localhost:5173         ; dev-only "Preview as…" menu fakes a client session
npm run dev:scanner    # http://localhost:5174
```

Specified endpoints respond `501 NOT_IMPLEMENTED`; the web pages show this explicitly.

## AWS

Nothing to configure yet. When infrastructure exists, use SSO/role-based credentials; do not create long-lived access keys.

## Troubleshooting

- `Invalid configuration: COLLEGE_EMAIL_DOMAINS` — set it in `.env`.
- OpenAPI test fails — run `npm run openapi` and commit the output.
- Cycle check fails — `madge` prints the cycle; move shared types down to `packages/types`.

## Serverless gate flow: extra variables and test setup

| Variable | Purpose |
| --- | --- |
| `DDB_TABLE_NAME`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `TICKET_SIGNING_KMS_KEY_ID`, `SES_FROM_ADDRESS` | All five must be set for the gate-flow handlers to be registered; otherwise those routes answer 501 and protected routes 401. SAM sets them on the Lambda. |
| `TICKET_TTL_DAYS` | Lifetime of issued tickets (default 30) |

Running the DynamoDB integration tests needs Java and DynamoDB Local:

```bash
curl -L https://d1ni2b6xgvw0s0.cloudfront.net/v2.x/dynamodb_local_latest.tar.gz | tar xz -C ~/dynamodb-local
DDB_LOCAL_DIR=~/dynamodb-local npm test
```
Without `DDB_LOCAL_DIR` the file `apps/api/test/gate-flow.test.ts` is **skipped** (reported as skipped, not passed).
