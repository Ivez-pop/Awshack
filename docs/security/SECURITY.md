# Security architecture

Scope: the design for all modules plus what the code enforces today. "Enforced" means covered by a test in this repository; everything else is design.

## Principals and roles

Principals: **user** (one or more roles) and **scanner device** (credential bound to one gate of one event). Roles: `student`, `organizer`, `volunteer`, `faculty`, `admin`.

### Permission matrix

Rows are capabilities, columns are roles. ● = allowed, ◐ = allowed with a condition (see note), blank = denied.

| Capability | Student | Organizer | Volunteer | Faculty | Admin |
| --- | :-: | :-: | :-: | :-: | :-: |
| Browse public events/organizers | ● | ● | ● | ● | ● |
| Register for events, view own tickets | ● | ● | ● | ● | ◐¹ |
| Follow organizers, chat/Q&A/polls (vote), ask assistant | ● | ● | ● | ● | ● |
| Create organizer profile, create events | | ● | | | |
| Edit/publish/cancel an event, manage FAQs, announcements, polls | | ◐² | | | ● |
| Upload poster, review and confirm extraction | | ◐² | | | ● |
| Manage gates, assign volunteers, issue enrolment codes | | ◐² | ◐³ | | ● |
| Scan / manual attendance | | ◐⁴ | ◐⁴ | | |
| Live headcount, scan conflicts | | ◐² | ◐³ | ◐⁵ | ● |
| Attendance CSV | | ◐² | | ◐⁵ | ● |
| Event analytics and CSV reports | | ◐² | | ◐⁵ | ● |
| Approve/reject events and organizer verification, suspend users, read audit logs | | | | | ● |
| File a report | ● | ● | ● | ● | ● |

¹ Admins register through the same flows if they hold the role. ² Only for events of organizers they belong to (`organizer_members`). ³ Only for gates they are assigned to. ⁴ Organizer for own events; volunteer for assigned gates. ⁵ Faculty scope (departmental or assigned events) is an open policy decision; the API contract allows faculty, the resolver must narrow it.

The matrix is implemented as `RouteSpec.auth` per operation; `backend/tests/contract/routes.test.ts` and `backend/tests/modules/administration` assert parts of it (all `/admin` routes admin-only; scan endpoints device-only).

### Event ownership boundaries

A user may manage an event only if they belong to its organizer. Routes declare `ownership: { resource, param }`; the pipeline calls `OwnershipResolver.canManage(principal, resource, id)` **after** role and validation checks. If no resolver is configured the route answers 501 rather than skipping the check (tested). Admin exemption applies only to routes that list `admin`. Resources: event, organizer, gate (via its event), registration/ticket (holder or event manager), poster extraction (via its event or creator), device (via gate → event). Cross-organizer access answers 403 (tested through the pipeline with a stub resolver).

## Authentication and sessions

Cognito issues tokens (design). Access tokens are short-lived; refresh tokens rotate and their hashes are stored (`user_sessions`) so sessions can be listed and revoked. Suspension revokes all sessions and is checked on every request via the principal loader. The web app keeps the access token in memory only. Password policy minimum length 12. Login, reset, verification and enrolment endpoints have stricter rate limits (tested). Reset requests always return 202 to avoid account enumeration. Auth events (`login`, `login_failed`, `password_reset`, `role_granted`, …) go to `audit_logs` category `auth`.

## Ticket signing and verification

- Token: `base64url(payload).base64url(signature)`, payload `{v, kid, tid, eid, tt, exp}`, **Ed25519** signature over the encoded payload segment (no canonicalisation ambiguity).
- The private key lives in AWS KMS (non-exportable; key policy template in `infrastructure/aws/policies`). The API calls `Sign`; scanners hold **public keys only**, so a compromised scanner cannot forge tickets.
- Verification (`verifyTicketToken`, tested): rejects malformed input, unknown `kid` (own-property lookup, so `constructor`-style ids fail), bad signature, expired (`exp` exclusive), wrong event, wrong payload shape.
- The token carries no PII. Validity beyond signature/expiry (revocation, duplicates, gate allocation) is checked against server state online, or against a synced snapshot offline.
- Rotation: new `kid`, old public key retained until its last ticket expires; compromise response = mark key `revoked`, reissue tickets, push new snapshot.
- Screenshots and sharing: a valid token can be copied. Mitigations by design: one-entry-at-a-time duplicate detection, per-event short expiry, optional rotating display token (not specified; would need a time-bound token variant).

## Scanner device trust

1. Organizer/volunteer creates a one-time enrolment code for a gate (hash stored, short expiry, single use, rate-limited exchange).
2. Device generates a keypair, sends its public key and the code, receives an opaque device token (hash stored; bound to event + gate; revocable).
3. Device endpoints accept only the `deviceToken` scheme and only for that event/gate; user tokens are rejected on them and vice versa (tested).
4. Sync batches can be signed with the device key (`deviceBatchSignature`) so the server can attribute and detect tampering; verification is specified, not implemented.
5. A lost device is revoked (`DELETE /v1/scanner-devices/{deviceId}`); its queued scans are still accepted for audit but flagged.

Limit: nothing prevents a rooted device from lying about its own offline decisions; the server re-validates every scan on sync and records `local_result` next to the server result.

## Offline synchronisation and the limits of duplicate detection

Offline scanners verify signature, expiry and event locally and queue scans with client-generated `scanId` (idempotent upload; replays are harmless — tested at the DB level).

**What cannot be guaranteed when multiple gates are offline:**

1. **Cross-gate duplicates are detected late.** Gate A and gate B, both offline, can both admit the same ticket. This is only discovered at sync, as an `offline_double_entry` conflict. Entry has already happened.
2. **Revocation lag.** A ticket revoked after a device's last snapshot is still accepted offline; flagged at sync.
3. **Clock skew.** `scanned_at` is the device clock. Ordering "who was first" across devices is approximate; the server uses `received_at` as a tiebreak and does not claim exact ordering. Devices with wrong clocks also mis-evaluate expiry.
4. **Capacity per gate/event** is not enforceable offline; headcount is eventually consistent and may exceed capacity until sync.
5. **Mitigations (design):** allocate disjoint ticket types per gate (wrong-gate check offline), re-sync snapshots frequently when connectivity exists, per-device conflict reports, and operating procedure for manual resolution. They reduce but do not remove 1–4.

The future scanner client must document this; `backend/tests/pending` lists the integration tests that will exercise these cases.

## File upload security

Presigned S3 PUT limited to JPEG/PNG/PDF (logos: JPEG/PNG), size ≤ 10 MB (2 MB logos), random keys under `uploads/`, no public bucket access. After upload: verify magic bytes against the declared type, malware/content scan (`event_posters.scan_status`; scanner choice open), PDFs capped in pages, no extraction until status is `clean`. Files are served through signed URLs or CloudFront OAC, never from the API origin. The OCR text and model output are untrusted data: extraction output is validated (tested) and never rendered as HTML. CSV import: size cap, header allow-list, per-row validation, dry-run default; exports escape formula prefixes (tested).

## Event-specific AI knowledge isolation

1. **Data:** composite FKs keep documents and chunks inside one event; no source kind for raw extractions (tested in SQL).
2. **Code:** `KnowledgeStore` methods take `eventId`; there is no cross-event search method; the retrieval query filters `event_id` and the active version.
3. **Database:** optional RLS scoped by `app.event_id` as defence in depth (not tested yet).
4. **Prompt:** only retrieved passages of that event are given to the model; conversation history is per (event, user).
5. **Ingestion gate:** `isIngestible` allows confirmed event details and approved announcements/FAQs only (tested). Unknown answers are returned as unknown and forwarded, never guessed.
6. **Prompt injection:** passages and user text are data. Organizer-authored FAQs/announcements can still contain adversarial text; the model has no tools and no access to other data, so the blast radius is a wrong answer about one event.

## Rate limiting

Global per-IP limit plus per-route limits on credential, enrolment and assistant endpoints (tested; in-memory store, so limits are per API instance — move to a shared store or WAF rules before running multiple tasks). `trustProxy` is off by default; enable only behind the load balancer so client IPs are not spoofable. Authenticated per-user limits are a planned refinement.

## Audit logging

Append-only `audit_logs` (triggers block UPDATE/DELETE/TRUNCATE; tested). Written in the same transaction as the action for admin operations (suspension, approval, role changes, moderation). Auth events and scan overrides (manual attendance with reason, conflict resolution) are logged. Reading is admin-only (`GET /v1/admin/audit-logs`). Production: also ship to CloudWatch/S3 object lock for tamper evidence beyond DB admins.

## Secret management

No secrets in the repository, images or `backend/.env.example` (`backend/scripts/verify-repo.ts` scans for keys, private-key blocks and credentialed URLs). Runtime secrets from Secrets Manager via the task role; configuration holds only references. Local development uses a trust-auth Postgres on localhost. Logs redact `authorization` and cookie headers. DB credentials rotate through Secrets Manager.

## Other controls

Input validation at every boundary (zod; tested). Central error envelope with no internal detail leakage (tested). Security headers via helmet (tested), CORS allow-list, 1 MB body limit, request ids not trusted from clients. TLS everywhere, KMS-encrypted storage. Least-privilege IAM per workload (templates). Health: `/health` (liveness) and `/ready` (dependencies).

## Known gaps

No identity, KMS, S3, SES, Textract or Bedrock adapters exist, so none of the corresponding controls run yet. Faculty scope policy undecided. Dependency and container scanning, SAST, pen-testing and threat-model review are not set up. No CSRF concern today (bearer tokens in headers), revisit if cookies are introduced.

## Serverless gate flow: how identity and ownership are derived

- **Users:** only a Cognito *access* token is accepted. `aws-jwt-verify` checks signature (JWKS), issuer, expiry, `client_id` and `token_use`. `userId` = `sub`; roles = `cognito:groups` intersected with the known roles. Tests cover expired, forged, wrong-pool, wrong-client and id-token cases (`backend/tests/api/cognito-auth.test.ts`) using a real verifier with a test JWKS.
- **Devices:** `dev_…` tokens (256-bit random) are stored hashed; event and gate come from the stored record, never from the request. A scan is always attributed to the device's own gate and event.
- **Ownership:** an event belongs to the `sub` that created it. Gates resolve through their event. Every ownership route runs after authentication and role checks; unknown resource types are denied. Tests show that a second organizer, a student, a device token on a user route and a spoofed `organizerId`/header all fail.
- **Not modelled:** account suspension, volunteer gate assignment, faculty read access to attendance (only the owner or an admin can read), ticket revocation (the offline snapshot's revocation list is always empty), email domain enforcement at sign-up.
- **Offline expiry:** synced offline scans are judged at `min(device scan time, server time)`, so a device clock set into the future cannot extend expiry; a device clock set into the past can still make an expired ticket look valid at scan time. The device is enrolled and revocable, but its clock is not independently trusted or verifiable.
- **Device token at rest:** the scanner keeps its token in IndexedDB (origin-scoped, readable by any script on that origin). Treat the scanner origin as high-trust; revocation endpoint exists in the contract but is not implemented in this flow.
