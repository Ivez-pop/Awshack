# AWS architecture

**Status: design only.** Nothing is provisioned, no IaC exists, and no AWS SDK is a dependency yet. Choices follow the requirements in this repository; each lists alternatives. Verify service limits, regional availability and key/algorithm names against current AWS documentation before building.

## Topology

```
Users ─ CloudFront ─ S3 (web, scanner static assets)
Users/Scanners ─ HTTPS ─ ALB (+ AWS WAF) ─ ECS Fargate: backend (modular monolith) ─ RDS/Aurora PostgreSQL (Multi-AZ)
                                                │   │   │        └ RDS Proxy not needed (long-lived pool)
                         Cognito ◄──────────────┘   │   └─ Secrets Manager, KMS, CloudWatch
                         S3 uploads ─ EventBridge/SQS ─ Lambda workers (poster pipeline, email, exports, knowledge refresh) ─ Textract, Bedrock, SES
```

## Service decisions

| Need | Choice | Responsibility | Why / alternatives |
| --- | --- | --- | --- |
| Identity | **Amazon Cognito** user pool | Credential storage, email verification, password reset, tokens, MFA option | Avoids storing passwords. Roles stay in our DB (`user_roles`), not Cognito groups, because multi-role, suspension and ownership logic live in SQL; the API loads roles per request/session. Alt: self-hosted auth (more code and risk), Auth0 (cost, extra vendor). College-domain restriction is enforced in a pre-sign-up trigger *and* the API. |
| Compute (API) | **ECS Fargate** | Runs the `backend` container | Needs WebSockets (live rooms), a warm DB pool, transactional workloads. Alt: Lambda + API Gateway — fine for REST, awkward for WebSockets and DB connection counts (needs RDS Proxy); viable if chat moves to API Gateway WebSocket. App Runner is a simpler alternative with fewer controls. |
| API front door | **ALB + AWS WAF** | TLS termination, WAF managed rules, coarse rate rules | App-level limits remain authoritative (per-route, per-user later). Alt: API Gateway (usage plans, request validation) if going serverless. |
| Database | **Aurora PostgreSQL** (or RDS PostgreSQL) | System of record; atomic capacity, FKs, pgvector | Requirements are relational and transactional (capacity, idempotent scans, composite-FK isolation). DynamoDB rejected: multi-row atomic invariants, analytics joins and isolation constraints would move into application code. Aurora Serverless v2 for spiky event-day load; RDS single-AZ for development. |
| Files | **Amazon S3** | Posters, banners, logos, certificates, CSV exports | Presigned PUT with size/type limits; bucket blocks public access; SSE-KMS; versioning for posters; lifecycle rules. |
| OCR | **Amazon Textract** | Text from JPEG/PNG/PDF | Native support for the three formats, no model hosting. Alt: Bedrock multimodal models reading the image directly (could replace OCR; loses separate OCR confidences and source-text tracking, which the design requires). Keep behind `OcrEngine`. |
| Extraction / assistant / embeddings | **Amazon Bedrock** | Structured extraction (`FieldExtractor`), answer generation (`AnswerGenerator`), embeddings (`Embedder`) | One shared foundation model; per-event data via RAG, never per-event training. IAM-scoped to approved model ids; invocation logging off for prompt content unless required. Model ids are configuration (`BEDROCK_*_MODEL_ID`). |
| Vector store | **pgvector in the same PostgreSQL** | Chunk embeddings, filtered by `event_id` | One datastore, transactional with knowledge versions, FK-enforced isolation. Alt: OpenSearch/Bedrock Knowledge Bases (scale; weaker per-event relational guarantees). |
| Email | **Amazon SES** | Tickets, verification (via Cognito), announcements | Verified domain, DKIM/SPF/DMARC, bounce+complaint events to SNS → `notification_deliveries`. Start in sandbox exit procedure early. |
| Events/async | **EventBridge + SQS** | Domain events from outbox, retries, DLQs | Decouples fan-out (notifications, knowledge refresh, analytics rollups). Alt: SNS only; Step Functions for the poster pipeline if orchestration grows. |
| Real-time | In-process hub on Fargate, or **API Gateway WebSocket** | Live rooms | Decision deferred to implementation: single-task hub is simplest; scale-out needs a pub/sub backplane (ElastiCache) or API Gateway WebSocket + Lambda. |
| Ticket signing | **AWS KMS** asymmetric key | `Sign` for QR tokens; public key published | Private key non-exportable; key policy limits signing to the API role. Ed25519 key support in KMS must be confirmed for the target region; fallback is ECDSA P-256 (also supported by WebCrypto) — only `ticket-token.ts` and `ticket_signing_keys` constraints change. Rotation = new `kid`; old public keys stay until their tickets expire. |
| Secrets | **Secrets Manager** (+ SSM Parameter Store for non-secret config) | DB credentials with rotation, third-party keys if any | Task role reads only its secrets. Nothing secret in env files or images. |
| At-rest encryption | **KMS** CMKs | RDS, S3, SQS, Secrets Manager, CloudWatch Logs | Separate keys per data class (data, ticket signing) to keep policies minimal. |
| Observability | **CloudWatch** Logs/Metrics/Alarms (+ X-Ray optional) | Structured JSON logs (pino), `/health`+`/ready` target checks, alarms on 5xx, p95 latency, DLQ depth, DB CPU/connections, SES bounce rate | Error monitoring: CloudWatch alarms + log-based metrics; Sentry is an alternative. |
| Backup/DR | RDS automated backups + PITR, cross-region snapshot copy, S3 versioning | RPO/RTO targets to be set by the institution | Restore drill is part of the roadmap. |

## Network and permissions (design)

Private subnets for Fargate and database; VPC endpoints for S3, Secrets Manager, KMS, Bedrock, Textract avoid NAT for most traffic. Security groups: ALB → API → DB only. IAM roles per workload: API task role, worker role, migrator role; templates in `infrastructure/aws/policies/`. No long-lived IAM users or access keys.

## Cost and operations notes

Event-day traffic is spiky (registration opening, gate entry). Fargate service autoscaling on CPU/requests; Aurora Serverless v2 ACU range; SES and Bedrock are usage-billed (rate-limit the assistant, cap tokens per request). Budgets and alarms should exist before the first deployment.

## Not decided yet

Region and data-residency requirements; IaC tool (CDK vs Terraform); WebSocket hub placement; MFA policy; retention periods; whether faculty/admin sign-in federates with the college IdP (SAML/OIDC via Cognito federation).

## Serverless gate-flow deployment (implemented as a template, not deployed)

The tables above describe the full-platform target (Fargate + PostgreSQL). For the gate flow only, the repository also contains a **different, serverless deployment** (`infrastructure/sam/template.yaml`), chosen deliberately:

| Concern | Serverless gate flow | Why / trade-off |
| --- | --- | --- |
| Compute | One Lambda running the same Fastify app (`@fastify/aws-lambda`) behind an API Gateway **HTTP API**, catch-all route | Same route table, validation and error envelope as locally. No gateway authorizer: public, user and device routes share one table, so auth is in the app. In-memory rate limits are per Lambda container; the gateway throttle (25 rps, burst 50) is the outer bound. |
| Data | **DynamoDB**, one table, on-demand, PITR, TTL | Scan admission needs one atomic decision per ticket: `TransactWriteItems` with conditional updates (ticket state, gate counter, scan record). Single-item conditions, no joins. Other modules' PostgreSQL schema is untouched and unused here. |
| Identity | **Cognito** user pool (admin-created users, groups = roles), access token verified in-app with `aws-jwt-verify` | Roles come from `cognito:groups`; user id from `sub`. Suspension and per-user revocation beyond token expiry/`EnableTokenRevocation` are not modelled. |
| Signing | **KMS** asymmetric Ed25519 key; function may only `Sign` and `GetPublicKey` | Unverified against real KMS (see `infrastructure/sam/README.md`). |
| Email | **SES** raw email with inline QR PNG; `ses:SendEmail` limited to the verified identity and `ses:FromAddress` | Sandbox until production access is granted. |
| Files | Private S3 bucket (SSE, versioning, TLS-only, `uploads/*` only for the function) | Provisioned for posters; the gate flow itself does not use it yet. |

Not in this template: WAF, custom domain, CloudFront hosting for web/scanner, alarms and dashboards, Cognito pre-sign-up domain restriction, DynamoDB backups beyond PITR, multi-region.
