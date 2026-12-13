# Graph Report - Awshack  (2026-12-13)

## Corpus Check
- 159 files · ~118,632 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 5 file(s) not represented in the graph (top: (none) 4, .example 1)

## Summary
- 1245 nodes · 2145 edges · 81 communities
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 31 edges (avg confidence: 0.88)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- OpenAPI Generator
- Auth Sessions
- Events Repository
- Cognito Auth Flow
- SAM Template Outputs
- Backend Package Deps
- Fastify App Wiring
- Config and Compose
- Poster AI Ports
- Poster AI Schemas
- SQL Core Schema
- DynamoDB Gate Store
- IAM Policy Statements
- Route Registration and Errors
- Admin and Analytics Docs
- Auth Schemas
- Gate Ports and Repos
- Smoke Test Script
- Gate Schemas
- Notification Ports
- Notification Schemas
- Organizers Repository
- API and DB Design Docs
- SAM Resource Props
- DynamoDB Table Def
- Analytics and Chat Tables
- Backend Architecture Docs
- CSV Export and Analytics
- TypeScript Config
- Gate Flow Handlers
- Registration and Certificate Tables
- QR Ticket Token
- AWS Architecture Docs
- Auth and Assistant Routes
- Assistant Eligibility
- Runtime Dependencies
- Admin Schemas
- Assistant Schemas
- Gates and Ticketing Docs
- Ticketing Service
- S3 Bucket Config
- Cognito Client Config
- Audit Log and Reports
- Attendance and Device Tables
- Announcements and Polls Tables
- Events Routes and Module Index
- Organizer Schemas
- Ticketing Schemas
- Lambda Env Variables
- NPM Scripts
- Registration Repository
- Docker Compose DB
- API CORS and Throttling
- DynamoDB Local Tests
- Postgres Client
- Analytics Schemas
- Organizer and Poster Routes
- Lambda Function Props
- Participant CSV Import
- Ticket Email MIME
- Password Policy
- Event Assistant Docs
- KMS Signer
- Gate Routes
- Platform Schemas
- Notifications Docs
- Poster AI Docs
- Organizer Tables
- Cognito User Pool Config
- HTTP API Event
- Security Architecture Docs
- KMS Signer Tests
- Postgres Tests
- Poster Tables
- S3 Lifecycle
- KMS Key Alias
- Account Recovery
- API Log Group
- Poster Bucket
- SES Sender Identity
- User Pool Resource

## God Nodes (most connected - your core abstractions)
1. `users` - 34 edges
2. `GateFlowStore` - 32 edges
3. `events` - 31 edges
4. `zod` - 30 edges
5. `vitest` - 29 edges
6. `createGateFlowHandlers()` - 20 edges
7. `Resources` - 17 edges
8. `Campus Events Platform` - 17 edges
9. `AppError` - 16 edges
10. `ev()` - 15 edges

## Surprising Connections (you probably didn't know these)
- `Amazon Textract` --references--> `Module 04 AI Poster Scanner`  [INFERRED]
  docs/architecture/AWS_ARCHITECTURE.md → backend/src/modules/poster-ai/README.md
- `Modules document` --references--> `Module 04 AI Poster Scanner`  [INFERRED]
  docs/modules/MODULES.md → backend/src/modules/poster-ai/README.md
- `Atomic registration capacity claim` --references--> `Module 05 Registration & Smart QR Ticketing`  [EXTRACTED]
  docs/database/DATABASE_DESIGN.md → backend/src/modules/ticketing/README.md
- `Modules document` --references--> `Module 05 Registration & Smart QR Ticketing`  [INFERRED]
  docs/modules/MODULES.md → backend/src/modules/ticketing/README.md
- `Modules document` --references--> `Module 06 Smart Gate Management & Attendance`  [INFERRED]
  docs/modules/MODULES.md → backend/src/modules/gates/README.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Serverless gate flow stack** — readme_gate_flow, docs_database_database_design_dynamodb_single_table, docs_security_security_cognito_identity_derivation, docs_security_security_ticket_signing, docs_architecture_aws_architecture_ses [EXTRACTED 0.85]
- **Poster-to-event pipeline ports** — backend_src_modules_poster_ai_readme_module, backend_src_modules_poster_ai_readme_ocrengine, backend_src_modules_poster_ai_readme_fieldextractor, backend_src_modules_poster_ai_readme_confirmedeventupdater [EXTRACTED 0.95]

## Communities (81 total, 0 thin omitted)

### Community 0 - "OpenAPI Generator"
Cohesion: 0.06
Nodes (27): document(), errorRef(), generate(), implemented, operation(), schemaOf(), client, dir (+19 more)

### Community 1 - "Auth Sessions"
Cohesion: 0.07
Nodes (7): SessionRepository, User, UserRepository, AuthService, IdentityProvider, SessionTokens, Role

### Community 2 - "Events Repository"
Cohesion: 0.07
Nodes (21): EventRepository, AssetUploadBody, CancelEventBody, CreateEventBody, EligibilitySchema, EventSchema, ListEventsQuery, ParticipantImportBody (+13 more)

### Community 3 - "Cognito Auth Flow"
Cohesion: 0.11
Nodes (25): aws-jwt-verify@^5.2.1, AuthRequest, Body, bearer(), createCognitoAuth(), DEVICE_TOKEN_PREFIX, DeviceItem, Direction (+17 more)

### Community 4 - "SAM Template Outputs"
Cohesion: 0.06
Nodes (30): Value, AWSTemplateFormatVersion, Description, Type, Description, Type, Description, Default (+22 more)

### Community 5 - "Backend Package Deps"
Cohesion: 0.09
Nodes (29): description, devDependencies, @electric-sql/pglite@^0.6.3, esbuild@^0.28.2, madge@^8.0.0, nodemon@^3.1.14, tsx@^4.23.16, @types/aws-lambda@^8.10.165 (+21 more)

### Community 6 - "Fastify App Wiring"
Cohesion: 0.17
Nodes (20): fastify@^5.12.9, AppDeps, buildApp(), Config, AuthProvider, noAuthProvider, OwnershipResolver, ReadinessCheck (+12 more)

### Community 7 - "Config and Compose"
Cohesion: 0.13
Nodes (13): compose(), ConfigSchema, csv, loadConfig(), optionalStr, createPgDb(), handler(), init() (+5 more)

### Community 8 - "Poster AI Ports"
Cohesion: 0.12
Nodes (11): ConfirmedEventUpdater, ExtractedFieldCandidate, FieldExtractor, OcrEngine, OcrResult, Extraction, ExtractionRepository, detectIssues() (+3 more)

### Community 9 - "Poster AI Schemas"
Cohesion: 0.10
Nodes (23): ConfirmExtractionBody, ExtractedField, ExtractionIssue, ExtractionSchema, PosterUploadBody, PosterVersionCompareQuery, PosterVersionDiff, PosterVersionSchema (+15 more)

### Community 10 - "SQL Core Schema"
Cohesion: 0.13
Nodes (23): audit_logs, audit_logs_actor_idx, audit_logs_idx, audit_logs_no_truncate, audit_logs_no_update, event_knowledge_chunks, event_knowledge_chunks_event_idx, event_knowledge_documents (+15 more)

### Community 11 - "DynamoDB Gate Store"
Cohesion: 0.17
Nodes (3): ev(), GateFlowStore, isCondFail()

### Community 12 - "IAM Policy Statements"
Cohesion: 0.09
Nodes (25): Statement, Version, Statement, Version, Properties, Type, Bucket, Description (+17 more)

### Community 13 - "Route Registration and Errors"
Cohesion: 0.14
Nodes (18): checkAuth(), parse(), registerModules(), AppError, notImplemented(), STATUS, Handler, HandlerContext (+10 more)

### Community 14 - "Admin and Analytics Docs"
Cohesion: 0.11
Nodes (24): Module 10 README: Administration & Moderation, Module 10 Administration & Moderation, Tables owned by administration: reports, audit_logs, Module 09 README: Dashboards & Analytics, Module 09 Dashboards & Analytics, Tables owned by analytics: analytics_events, analytics_event_daily, report_exports, toCsv formula-injection-safe CSV, Module 01 README: Authentication & Role Management (+16 more)

### Community 15 - "Auth Schemas"
Cohesion: 0.10
Nodes (20): EmailBody, LoginBody, PasswordResetConfirmBody, ProfileSchema, RefreshBody, RegisterBody, RoleEnum, RoleParams (+12 more)

### Community 16 - "Gate Ports and Repos"
Cohesion: 0.11
Nodes (7): TicketCheck, TicketVerifier, DeviceRepository, GateRepository, Outcome, Scan, ScanRepository

### Community 17 - "Smoke Test Script"
Cohesion: 0.12
Nodes (17): API, big(), call(), claims, CLIENT, devicePublicKey, EMAIL, idp() (+9 more)

### Community 18 - "Gate Schemas"
Cohesion: 0.10
Nodes (20): CertificateSchema, CreateGateBody, DeviceConfigSchema, DeviceCredentialSchema, EnrollDeviceBody, EnrollmentCodeSchema, GateSchema, GateTicketTypesBody (+12 more)

### Community 19 - "Notification Ports"
Cohesion: 0.12
Nodes (7): EmailSender, RealtimeHub, ChatRepository, NotificationRepository, notificationsModule, org, ownEvent

### Community 20 - "Notification Schemas"
Cohesion: 0.10
Nodes (20): AnnouncementSchema, AnswerQuestionBody, AskQuestionBody, ChatMessageSchema, CreateAnnouncementBody, CreatePollBody, ListMessagesQuery, ListNotificationsQuery (+12 more)

### Community 21 - "Organizers Repository"
Cohesion: 0.11
Nodes (5): FollowRepository, Organizer, OrganizerRepository, OrganizerDomainEvent, OrganizerService

### Community 22 - "API and DB Design Docs"
Cohesion: 0.11
Nodes (20): AuditLog append-only, API specification, Response and error envelope conventions, Scan idempotency on scanId, WebSocket live-room protocol (not in OpenAPI), pgvector vector store, Database design, Atomic registration capacity claim (+12 more)

### Community 23 - "SAM Resource Props"
Cohesion: 0.14
Nodes (20): Type, Properties, Type, Properties, Type, Properties, Type, Properties (+12 more)

### Community 24 - "DynamoDB Table Def"
Cohesion: 0.10
Nodes (20): AttributeName, AttributeType, DeletionPolicy, Properties, Type, UpdateReplacePolicy, AttributeName, KeyType (+12 more)

### Community 25 - "Analytics and Chat Tables"
Cohesion: 0.12
Nodes (19): analytics_event_daily, analytics_events, analytics_events_idx, assistant_conversations, assistant_messages, assistant_messages_conv_idx, chat_messages, chat_messages_room_idx (+11 more)

### Community 26 - "Backend Architecture Docs"
Cohesion: 0.13
Nodes (16): Backend README, Fastify + TypeScript modular monolith, npm run verify, x-implementation-status (implemented vs specified), Generated OpenAPI 3.1 documents, Architecture, Module boundaries: ports and domain events, Outbox events relayed to EventBridge (+8 more)

### Community 27 - "CSV Export and Analytics"
Cohesion: 0.14
Nodes (6): toCsv(), AnalyticsRepository, ExportRepository, analyticsModule, ownEvent, exportAttendance()

### Community 28 - "TypeScript Config"
Cohesion: 0.11
Nodes (17): compilerOptions, isolatedModules, lib, module, moduleResolution, noEmit, noFallthroughCasesInSwitch, noImplicitOverride (+9 more)

### Community 29 - "Gate Flow Handlers"
Cohesion: 0.18
Nodes (15): b64(), createGateFlowHandlers(), createEvent(), deviceConfig(), enrollDevice(), enrollmentCode(), gateView(), offlineSnapshot() (+7 more)

### Community 30 - "Registration and Certificate Tables"
Cohesion: 0.12
Nodes (17): certificates, certificates_user_idx, gate_ticket_types, registrations, registrations_event_status_idx, registrations_idem_uq, registrations_one_live_per_user, registrations_user_idx (+9 more)

### Community 31 - "QR Ticket Token"
Cohesion: 0.20
Nodes (13): enc, fromB64u(), importEd25519PublicKey(), parsePayload(), signTicketToken(), TicketTokenFailure, TicketTokenPayload, TicketTokenResult (+5 more)

### Community 32 - "AWS Architecture Docs"
Cohesion: 0.15
Nodes (15): IdentityProvider port (Cognito planned), AWS architecture, Amazon Cognito, EventBridge + SQS, Secrets Manager, Serverless gate-flow deployment (HTTP API + Lambda + DynamoDB), Full-platform target: ALB + ECS Fargate + Aurora PostgreSQL, Amazon Textract (+7 more)

### Community 33 - "Auth and Assistant Routes"
Cohesion: 0.16
Nodes (11): admin, authModule, strict, eventAssistantModule, org, ownEvent, org, ownEvent (+3 more)

### Community 34 - "Assistant Eligibility"
Cohesion: 0.22
Nodes (6): IngestCandidate, isIngestible(), AnswerGenerator, Embedder, KnowledgeSourceKind, KnowledgeStore

### Community 35 - "Runtime Dependencies"
Cohesion: 0.14
Nodes (14): dependencies, @aws-sdk/client-sesv2@^3.1189.0, @fastify/aws-lambda@^6.4.2, @fastify/cors@^11.4.3, @fastify/helmet@^13.2.1, @fastify/rate-limit@^11.3.0, qrcode@^1.5.4, zod@^4.6.7 (+6 more)

### Community 36 - "Admin Schemas"
Cohesion: 0.14
Nodes (13): ActivitySummary, AuditLogEntry, AuditLogQuery, DecisionBody, FileReportBody, ListReportsQuery, ModerateEventBody, PendingItem (+5 more)

### Community 37 - "Assistant Schemas"
Cohesion: 0.14
Nodes (13): AnswerUnansweredBody, AskAssistantBody, AssistantAnswer, FaqBody, FaqSchema, FeedbackBody, KnowledgeVersion, UnansweredQuestion (+5 more)

### Community 38 - "Gates and Ticketing Docs"
Cohesion: 0.16
Nodes (13): Module 06 README: Smart Gate Management & Attendance, Module 06 Smart Gate Management & Attendance, Tables owned by gates: gates, scanner_devices, scan_events, attendance_records, conflicts, certificates, TicketVerifier port, Module 05 README: Registration & Smart QR Ticketing, Module 05 Registration & Smart QR Ticketing, Tables owned by ticketing: registrations, waitlist_entries, tickets, ticket_signing_keys, TicketSigner port (KMS) (+5 more)

### Community 39 - "Ticketing Service"
Cohesion: 0.25
Nodes (5): TicketingService, TicketMailer, TicketSigner, SesTicketMailer, SignBytes

### Community 40 - "S3 Bucket Config"
Cohesion: 0.14
Nodes (14): ServerSideEncryptionConfiguration, Rules, Properties, BucketEncryption, OwnershipControls, PublicAccessBlockConfiguration, VersioningConfiguration, BlockPublicAcls (+6 more)

### Community 41 - "Cognito Client Config"
Cohesion: 0.14
Nodes (14): AccessTokenValidity, EnableTokenRevocation, ExplicitAuthFlows, GenerateSecret, IdTokenValidity, PreventUserExistenceErrors, RefreshTokenValidity, TokenValidityUnits (+6 more)

### Community 42 - "Audit Log and Reports"
Cohesion: 0.23
Nodes (6): AuditEntry, AuditLog, ReportRepository, admin, administrationModule, AUDIT_CATEGORIES

### Community 43 - "Attendance and Device Tables"
Cohesion: 0.18
Nodes (13): attendance_event_idx, attendance_gate_idx, attendance_records, attendance_registration_idx, device_enrollment_codes, gate_assignments, gate_assignments_user_idx, gates (+5 more)

### Community 44 - "Announcements and Polls Tables"
Cohesion: 0.18
Nodes (13): event_announcements, event_announcements_event_idx, event_question_upvotes, event_questions, faculty_profiles, notification_preferences, poll_options, poll_votes (+5 more)

### Community 45 - "Events Routes and Module Index"
Cohesion: 0.26
Nodes (6): eventsModule, own, owner, modules, platformModule, routes

### Community 46 - "Organizer Schemas"
Cohesion: 0.17
Nodes (11): CreateOrganizerBody, FollowerSchema, FollowerStats, FollowingSchema, FollowPreferencesBody, ListOrganizersQuery, LogoUploadBody, OrganizerSchema (+3 more)

### Community 47 - "Ticketing Schemas"
Cohesion: 0.17
Nodes (11): ListRegistrationsQuery, OfflineSnapshotSchema, RegisterForEventBody, RegistrationSchema, RevokeTicketBody, TicketSchema, VerificationKeysSchema, VerifyTicketBody (+3 more)

### Community 48 - "Lambda Env Variables"
Cohesion: 0.17
Nodes (12): Variables, COGNITO_CLIENT_ID, COGNITO_USER_POOL_ID, COLLEGE_EMAIL_DOMAINS, CORS_ORIGINS, DDB_TABLE_NAME, LOG_LEVEL, NODE_ENV (+4 more)

### Community 49 - "NPM Scripts"
Cohesion: 0.18
Nodes (11): scripts, build, build:lambda, check:cycles, db:migrate, dev, openapi, start (+3 more)

### Community 50 - "Registration Repository"
Cohesion: 0.18
Nodes (4): RegisterOutcome, Registration, RegistrationRepository, TicketRepository

### Community 51 - "Docker Compose DB"
Cohesion: 0.18
Nodes (10): POSTGRES_DB, POSTGRES_HOST_AUTH_METHOD, environment, image, ports, volumes, services, postgres (+2 more)

### Community 52 - "API CORS and Throttling"
Cohesion: 0.18
Nodes (11): AllowHeaders, AllowMethods, AllowOrigins, MaxAge, ThrottlingBurstLimit, ThrottlingRateLimit, Properties, Type (+3 more)

### Community 53 - "DynamoDB Local Tests"
Cohesion: 0.22
Nodes (7): @aws-sdk/client-dynamodb@^3.1189.0, @aws-sdk/lib-dynamodb@^3.1189.0, DDB_LOCAL_DIR, freePort(), startDynamoLocal(), @aws-sdk/client-dynamodb, @aws-sdk/lib-dynamodb

### Community 54 - "Postgres Client"
Cohesion: 0.22
Nodes (4): pg@^8.23.1, wrap(), Db, pg

### Community 55 - "Analytics Schemas"
Cohesion: 0.20
Nodes (9): CreateExportBody, DashboardSchema, ExportSchema, MetricParams, MetricQuery, MetricSeries, EXPORT_STATUSES, EXPORT_TYPES (+1 more)

### Community 56 - "Organizer and Poster Routes"
Cohesion: 0.20
Nodes (8): organizersModule, own, owner, org, ownEvent, ownExtraction, posterAiModule, SignedUploadUrl

### Community 57 - "Lambda Function Props"
Cohesion: 0.20
Nodes (10): Properties, LogGroup, Architectures, CodeUri, Environment, Handler, LoggingConfig, MemorySize (+2 more)

### Community 58 - "Participant CSV Import"
Cohesion: 0.33
Nodes (6): importParticipants(), MAX_PARTICIPANT_ROWS, parseCsv(), parseParticipants(), RowSchema, RFC-4180

### Community 59 - "Ticket Email MIME"
Cohesion: 0.36
Nodes (6): buildTicketMime(), clean(), esc(), hdr(), wrap(), base

### Community 60 - "Password Policy"
Cohesion: 0.22
Nodes (9): MinimumLength, RequireLowercase, RequireNumbers, RequireSymbols, RequireUppercase, PasswordPolicy, Statement, Version (+1 more)

### Community 61 - "Event Assistant Docs"
Cohesion: 0.29
Nodes (8): Module 08 README: Event-Specific AI Assistant, isIngestible knowledge gate, KnowledgeStore (always takes eventId), Module 08 Event-Specific AI Assistant, Tables owned by event-assistant: knowledge versions/documents/chunks, faqs, conversations, Amazon Bedrock, Event-specific knowledge isolation (RLS, composite FKs), Poster extraction is suggestion until confirmed

### Community 62 - "KMS Signer"
Cohesion: 0.32
Nodes (4): FlowDeps, KmsTicketSigner, rawFromSpki(), CryptoKey

### Community 63 - "Gate Routes"
Cohesion: 0.29
Nodes (6): gatesModule, ops, org, ownEvent, ownGate, scan

### Community 64 - "Platform Schemas"
Cohesion: 0.29
Nodes (5): Event, HealthSchema, ReadinessSchema, IsoDateTime, zod

### Community 65 - "Notifications Docs"
Cohesion: 0.29
Nodes (7): Module 07 README: Event Communication & Notifications, EmailSender port (SES), Module 07 Event Communication & Notifications, RealtimeHub port, Tables owned by notifications: notifications, chat, polls, announcements, Real-time live rooms via RealtimeHub, Amazon SES

### Community 66 - "Poster AI Docs"
Cohesion: 0.29
Nodes (7): Module 04 README: AI Poster Scanner, ConfirmedEventUpdater port (events), FieldExtractor port (Bedrock), Module 04 AI Poster Scanner, OcrEngine port (Textract), Tables owned by poster-ai: poster_extractions and fields/issues, validateCandidates (drops fields whose source text is not in OCR text)

### Community 67 - "Organizer Tables"
Cohesion: 0.29
Nodes (7): organizer_followers, organizer_followers_user_idx, organizer_members, organizer_members_user_idx, organizer_verifications, organizer_verifications_one_pending, organizers

### Community 68 - "Cognito User Pool Config"
Cohesion: 0.29
Nodes (7): AllowAdminCreateUserOnly, AdminCreateUserConfig, AutoVerifiedAttributes, DeletionProtection, UsernameAttributes, UserPoolName, Properties

### Community 69 - "HTTP API Event"
Cohesion: 0.29
Nodes (7): Properties, Type, Any, ApiId, Events, Method, Path

### Community 70 - "Security Architecture Docs"
Cohesion: 0.40
Nodes (6): Request pipeline (rate limit, authn, role, validation, ownership, handler, envelope), Amazon S3, Security architecture, Event ownership via OwnershipResolver, Rate limiting (in-memory per instance), File upload security (presigned PUT, scan, untrusted OCR)

### Community 71 - "KMS Signer Tests"
Cohesion: 0.40
Nodes (3): @aws-sdk/client-kms@^3.1189.0, SPKI_PREFIX, @aws-sdk/client-kms

### Community 72 - "Postgres Tests"
Cohesion: 0.40
Nodes (3): client, log, pool

### Community 73 - "Poster Tables"
Cohesion: 0.40
Nodes (5): event_posters, event_posters_version_uq, poster_extraction_fields, poster_extraction_issues, poster_extractions

### Community 74 - "S3 Lifecycle"
Cohesion: 0.40
Nodes (5): Rules, LifecycleConfiguration, AbortIncompleteMultipartUpload, Id, Status

### Community 75 - "KMS Key Alias"
Cohesion: 0.40
Nodes (5): AliasName, TargetKeyId, TicketSigningKeyAlias, Properties, Type

### Community 76 - "Account Recovery"
Cohesion: 0.50
Nodes (4): RecoveryMechanisms, AccountRecoverySetting, Name, Priority

### Community 77 - "API Log Group"
Cohesion: 0.50
Nodes (4): Properties, Type, RetentionInDays, ApiLogGroup

### Community 78 - "Poster Bucket"
Cohesion: 0.50
Nodes (4): DeletionPolicy, Type, UpdateReplacePolicy, PosterBucket

### Community 79 - "SES Sender Identity"
Cohesion: 0.50
Nodes (4): EmailIdentity, SenderIdentity, Properties, Type

### Community 80 - "User Pool Resource"
Cohesion: 0.50
Nodes (4): UserPool, DeletionPolicy, Type, UpdateReplacePolicy

## Knowledge Gaps
- **41 isolated node(s):** `RFC-4180`, `Module 01 README: Authentication & Role Management`, `Tables owned by auth: users, user_roles, student/faculty_profiles, user_sessions`, `Module 02 README: Organizer Profiles & Social Networking`, `Tables owned by organizers: organizers, organizer_members, verifications, followers` (+36 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 555 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `zod` connect `Platform Schemas` to `OpenAPI Generator`, `Auth Sessions`, `Events Repository`, `Cognito Auth Flow`, `Backend Package Deps`, `Config and Compose`, `Poster AI Ports`, `Poster AI Schemas`, `Route Registration and Errors`, `Auth Schemas`, `Gate Ports and Repos`, `Gate Schemas`, `Notification Schemas`, `Organizers Repository`, `CSV Export and Analytics`, `Auth and Assistant Routes`, `Runtime Dependencies`, `Admin Schemas`, `Assistant Schemas`, `Organizer Schemas`, `Ticketing Schemas`, `Registration Repository`, `Analytics Schemas`, `Participant CSV Import`?**
  _High betweenness centrality (0.085) - this node is a cross-community bridge._
- **What connects `RFC-4180`, `Module 01 README: Authentication & Role Management`, `Tables owned by auth: users, user_roles, student/faculty_profiles, user_sessions` to the rest of the system?**
  _41 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `OpenAPI Generator` be split into smaller, more focused modules?**
  _Cohesion score 0.055272108843537414 - nodes in this community are weakly interconnected._
- **Why does `vitest` connect `OpenAPI Generator` to `Auth and Assistant Routes`, `Assistant Eligibility`, `Cognito Auth Flow`, `Events Repository`, `Backend Package Deps`, `Fastify App Wiring`, `Config and Compose`, `Postgres Tests`, `Poster AI Ports`, `Audit Log and Reports`, `KMS Signer Tests`, `Ticket Email MIME`, `Events Routes and Module Index`, `Auth Schemas`, `Participant CSV Import`, `CSV Export and Analytics`, `QR Ticket Token`, `Gate Routes`?**
  _High betweenness centrality (0.050) - this node is a cross-community bridge._
- **Should `Auth Sessions` be split into smaller, more focused modules?**
  _Cohesion score 0.07301587301587302 - nodes in this community are weakly interconnected._
- **Why does `createGateFlowHandlers()` connect `Gate Flow Handlers` to `Cognito Auth Flow`, `Config and Compose`, `Participant CSV Import`, `CSV Export and Analytics`, `QR Ticket Token`?**
  _High betweenness centrality (0.021) - this node is a cross-community bridge._
- **Should `Events Repository` be split into smaller, more focused modules?**
  _Cohesion score 0.07226890756302522 - nodes in this community are weakly interconnected._