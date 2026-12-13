# Eventra: Campus Events Platform

Campus event management with intelligent entry: event publishing, poster-to-event extraction, QR ticketing, offline-capable gate scanning, live communication, a per-event AI assistant, analytics and administration.

> **Status:** all eleven modules are implemented on AWS Lambda + DynamoDB + Cognito + KMS + SES + S3 + Bedrock, with a web app, a scanner PWA and a landing page. The backend is tested in-memory and against DynamoDB Local. **The stack has not been deployed from this repository yet.** Everything below that needs AWS (real Cognito, KMS signing, SES, Bedrock) is unverified until it is.

## Apps

| App | Path | What it is | Dev URL |
| --- | --- | --- | --- |
| API | `backend/` | Fastify modular monolith, runs as one Lambda (`src/lambda.ts`) or a Node server | http://localhost:3000 |
| Web app | `gatepass/web` | Attendees, organisers, faculty, volunteers and admins | http://localhost:5173 |
| Scanner | `gatepass/scanner` | Gate PWA: online + offline QR validation, sync | http://localhost:5174 |
| Landing page | `frontend/` | Eventra marketing site (Home/About), links into the web app | http://localhost:5180 |

`gatepass/ui` holds the shared components and the Eventra design tokens (same palette, fonts and shapes as the landing page).

## Modules

| # | Module | Backend | Notes |
| --- | --- | --- | --- |
| 01 | Authentication & roles | `modules/auth` | Sign-up/verify/sign-in/reset run browser-to-Cognito; API: profile, campus details, role grants (audited) |
| 02 | Organizer profiles & following | `modules/organizers` | Profiles, logos, verification badges, follow/unfollow with preferences |
| 03 | Event management & publishing | `modules/events` | Draft → submit → admin approval → publish → cancel; discovery, schedule, ticket types, eligibility, posters, CSV import, change alerts |
| 04 | AI poster scanner | `modules/poster-ai` | OCR + extraction on Bedrock, source-text check, field review, confirm-only updates, poster versions |
| 05 | Registration & QR tickets | `modules/ticketing` | Per-type capacity, waitlist with promotion, KMS-signed QR, email, offline tickets, revocation |
| 06 | Gates & attendance | `modules/gates` | Gate capacity, ticket-type allocation, volunteers, device enrolment/revocation, online/offline scans, conflicts, manual entry, headcount, certificates, audit log |
| 07 | Communication & notifications | `modules/notifications` | Announcements, in-app + email by preference, follower notices, event room (chat, Q&A, polls) |
| 08 | Event AI assistant | `modules/event-assistant` | Per-event knowledge from confirmed sources only, cited answers, unknowns forwarded to organisers → FAQ |
| 09 | Dashboards & analytics | `modules/analytics` | Role dashboards, reports, CSV exports. DynamoDB-backed in the Lambda; PostgreSQL rollups when `DATABASE_URL` is set |
| 10 | Administration & moderation | `modules/administration` | Approvals, moderation, suspensions, reports, audit log, activity |
| 11 | Security & operations | `middleware/`, `infrastructure/` | Validation, rate limits, least-privilege IAM, KMS key protection, alarms, PITR backups |

Not implemented: the chat WebSocket upgrade (`GET /v1/events/{id}/chat/ws`); the room uses the REST endpoints with 5 s polling. `/v1/auth/*` stays unimplemented by design (Cognito handles it in the browser).

## Run it locally

Requires Node 22+. Without AWS settings the API runs with safe defaults: public routes work, protected routes answer 401, and AWS-backed routes answer 501.

```bash
# 1. API
cd backend
npm ci
cp .env.example .env            # no secrets inside; AWS values stay empty for a local run
npm run verify                  # repo checks, import cycles, typecheck, tests
npm run dev                     # http://localhost:3000/health

# 2. Web app and scanner (separate terminals)
cd gatepass
npm ci
cp web/.env.example web/.env && cp scanner/.env.example scanner/.env
npm run dev:web                 # http://localhost:5173
npm run dev:scanner             # http://localhost:5174

# 3. Landing page
cd frontend
npm ci
cp .env.example .env            # VITE_APP_URL points at the web app
npm run dev                     # http://localhost:5180
```

The full product needs the AWS stack: sign-in uses Cognito, and tickets need KMS and SES. Run the stack-backed tests against DynamoDB Local by setting `DDB_LOCAL_DIR` to an extracted [DynamoDB Local](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.html) folder: `DDB_LOCAL_DIR=/path/to/ddb npm test`.

## Deploy and demo

1. **Deploy** with SAM; see [`infrastructure/sam/README.md`](infrastructure/sam/README.md). New parameters:
   - `BedrockExtractionModelId`: a vision-capable model or inference profile for poster AI.
   - `BedrockAssistantModelId`: the model for the assistant.
   - `CampusTimezone`: for example `Asia/Kolkata`.

   Leave either model id empty to turn that feature off. The assistant then answers from approved FAQs only and says so.
2. **Point the apps at the stack.** Set these from the stack outputs:
   - `gatepass/web/.env` and `gatepass/scanner/.env`: `VITE_API_BASE_URL`, `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_CLIENT_ID`.
   - `frontend/.env`: `VITE_APP_URL`.

   Then build and host the apps (`amplify.yml` covers all three).
3. **Users.** Sign up in the web app with a college email. Then grant roles, for example:
   ```bash
   cd backend
   COGNITO_USER_POOL_ID=<id> AWS_REGION=<region> npx tsx scripts/manage-roles.ts grant you@college.edu admin organizer
   ```
   After that, admins can manage roles under **Admin → Roles**.
4. **Demo data** (made-up). Find the organiser's user id on their profile page, then run:
   ```bash
   cd backend
   DDB_TABLE_NAME=<table> AWS_REGION=<region> DEMO_ORGANIZER_SUB=<user id> npx tsx scripts/seed-demo.ts
   ```

**Demo path**
1. The organiser creates an event, either from the form or with **Create from a poster**.
2. They submit it, an admin approves it in **Admin**, and the organiser publishes.
3. A student finds it under **Events**, checks eligibility in their profile, picks a ticket type and registers. The QR ticket shows under **My tickets** and arrives by email.
4. The organiser enrols a scanner phone from the gate card. The scanner admits the ticket, and the live headcount and **Dashboard** update.
5. Organisers post announcements, run the event room, and answer questions the assistant couldn't. They download attendance and no-show CSVs, and issue certificates.

## Documentation

| Document | Purpose |
| --- | --- |
| [ARCHITECTURE](docs/architecture/ARCHITECTURE.md) | Boundaries, request pipeline, events, decisions |
| [MODULES](docs/modules/MODULES.md) | The 11 modules: scope, boundaries, data |
| [API_SPECIFICATION](docs/api/API_SPECIFICATION.md) | Conventions + generated OpenAPI in `docs/api/openapi/` (`x-implementation-status` per operation) |
| [AWS_ARCHITECTURE](docs/architecture/AWS_ARCHITECTURE.md) | Service choices and responsibilities |
| [SECURITY](docs/security/SECURITY.md) | Permissions, ticket signing, devices, offline limits, isolation |
| [DEVELOPMENT_GUIDE](docs/development/DEVELOPMENT_GUIDE.md) | Adding routes/handlers/modules, testing rules |
| [ENVIRONMENT_SETUP](docs/development/ENVIRONMENT_SETUP.md) | Tooling, environment variables, local database |
