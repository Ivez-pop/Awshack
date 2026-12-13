import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { KMSClient } from '@aws-sdk/client-kms';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import type { Config } from './config';
import type { AppDeps } from './app';
import { createCognitoAuth } from './shared/aws/cognito-auth';
import { createOwnershipResolver } from './shared/aws/ownership';
import { KmsTicketSigner, SesTicketMailer } from './modules/ticketing';
import { AnalyticsAccess, AnalyticsService, PgAnalyticsRepository, createAnalyticsHandlers } from './modules/analytics';
import type { Db } from './database/types';
import { GateFlowStore } from './shared/aws/store';
import { createGateFlowHandlers } from './modules/gates/gate-flow';
import { createRegistrationHandlers } from './modules/ticketing/registration-flow';
import { RegistrationStore } from './shared/aws/registrations';
import { CognitoUserDirectory } from './shared/aws/user-directory';
import { AdminStore } from './shared/aws/admin';
import { createAdminHandlers } from './modules/administration/admin-flow';
import { assetUrlFor, createEventsHandlers, eventView } from './modules/events/events-flow';
import { createAuthHandlers } from './modules/auth/auth-flow';
import { createDdbAnalyticsHandlers } from './modules/analytics/ddb-flow';
import type { ExportItem } from './modules/analytics/ddb-flow';
import { CloudWatchClient } from '@aws-sdk/client-cloudwatch';
import { CloudWatchActivity } from './shared/aws/activity-metrics';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ProfileStore } from './shared/aws/profiles';
import { NotificationStore } from './shared/aws/notifications';
import { Notifier } from './modules/notifications/notifier';
import { createNotificationHandlers } from './modules/notifications/notifications-flow';
import { AiStore } from './shared/aws/ai-store';
import { BedrockAnswerGenerator, BedrockFieldExtractor, BedrockOcr, bedrockClient } from './shared/aws/bedrock';
import { envCredentials, presignS3Url } from './shared/aws/s3-presign';
import { createPosterHandlers } from './modules/poster-ai/poster-flow';
import { createAssistantHandlers, rebuildKnowledge } from './modules/event-assistant/assistant-flow';
import { OrganizerStore } from './shared/aws/organizer-store';
import { createS3LogoStorage } from './shared/aws/s3-logos';
import { createOrganizerHandlers, linkEventsToOrganizer } from './modules/organizers';

/**
 * Composition root: builds adapters from configuration. Without the AWS settings it returns nothing, so the app keeps
 * its safe defaults (no auth provider => protected routes answer 401; flow routes answer 501).
 */
export function compose(config: Config, db?: Db): Pick<AppDeps, 'auth' | 'ownership' | 'readiness' | 'handlers'> {
  const { DDB_TABLE_NAME: table, COGNITO_USER_POOL_ID: pool, COGNITO_CLIENT_ID: client, TICKET_SIGNING_KMS_KEY_ID: kmsKey, SES_FROM_ADDRESS: from } = config;
  if (!table || !pool || !client || !kmsKey || !from) return {};
  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: config.AWS_REGION }), { marshallOptions: { removeUndefinedValues: true } });
  const store = new GateFlowStore(ddb, table);
  const organizers = new OrganizerStore(ddb, table);
  const signer = new KmsTicketSigner(new KMSClient({ region: config.AWS_REGION }), kmsKey);
  const admin = new AdminStore(ddb, table);
  const users = new CognitoUserDirectory(new CognitoIdentityProviderClient({ region: config.AWS_REGION }), pool);
  const profiles = new ProfileStore(ddb, table);
  const registrations = new RegistrationStore(ddb, table);
  const assets = config.POSTER_BUCKET && config.AWS_REGION ? { bucket: config.POSTER_BUCKET, region: config.AWS_REGION } : undefined;
  const mailer = new SesTicketMailer(new SESv2Client({ region: config.AWS_REGION }), from);
  const notifications = new NotificationStore(ddb, table);
  const notifier = new Notifier({ store: notifications, events: store, registrations, users, mailer, followers: (id) => organizers.listFollowers(id) });
  const notify = notifier.hook;
  const ai = new AiStore(ddb, table);
  const bedrock = config.AWS_REGION && (config.BEDROCK_EXTRACTION_MODEL_ID || config.BEDROCK_ASSISTANT_MODEL_ID) ? bedrockClient(config.AWS_REGION) : null;
  const posterBytes = async (o: { bucket: string; key: string }) => {
    const r = await fetch(presignS3Url({ method: 'GET', bucket: o.bucket, key: o.key, region: config.AWS_REGION!, creds: envCredentials(), expiresInSeconds: 60 }));
    if (!r.ok) throw new Error(`poster download failed (${r.status})`);
    return new Uint8Array(await r.arrayBuffer());
  };
  const assistantDeps = {
    ai, events: store, announcements: notifications,
    generator: bedrock && config.BEDROCK_ASSISTANT_MODEL_ID ? new BedrockAnswerGenerator(bedrock, config.BEDROCK_ASSISTANT_MODEL_ID) : undefined,
    notify: (ids: string[], n: { title: string; body: string; eventId: string }) => notifier.send(ids, { category: 'chat_mention', ...n }),
  };
  const flow = createGateFlowHandlers({ store, signer, mailer, ticketTtlDays: config.TICKET_TTL_DAYS });
  const organizerHandlers = createOrganizerHandlers({
    store: organizers, eventStatus: async (id) => (await store.getEvent(id))?.status ?? null,
    logos: config.POSTER_BUCKET && config.AWS_REGION ? createS3LogoStorage({ bucket: config.POSTER_BUCKET, region: config.AWS_REGION }) : undefined,
  });
  return {
    auth: createCognitoAuth({ userPoolId: pool, clientId: client, store, suspensions: admin }),
    ownership: createOwnershipResolver(store, organizers, { poster_extraction: async (id) => (await ai.getExtraction(id))?.userId ?? null }),
    handlers: {
      ...flow,
      ...createRegistrationHandlers({
        store, signer, mailer, ticketTtlDays: config.TICKET_TTL_DAYS,
        registrations,
        users, profiles, assetUrl: assetUrlFor(assets), notify,
      }),
      ...createEventsHandlers({ store, assets, notify }),
      ...createAuthHandlers({ users, profiles, admin }),
      ...createAdminHandlers({
        admin, store, users, notify,
        activity: new CloudWatchActivity(new CloudWatchClient({ region: config.AWS_REGION }), { userPoolId: pool, clientId: client, functionName: process.env.AWS_LAMBDA_FUNCTION_NAME }),
        counts: async (fromIso) => {
          const evs = await store.listEvents();
          const per = await Promise.all(evs.map(async (e) => ({
            registrations: (await registrations.listForEvent(e.eventId)).filter((r) => r.createdAt >= fromIso).length,
            scans: (await store.listScans(e.eventId)).filter((x) => x.receivedAt >= fromIso).length,
          })));
          return { registrations: per.reduce((n, p) => n + p.registrations, 0), scans: per.reduce((n, p) => n + p.scans, 0) };
        },
      }),
      ...createNotificationHandlers({ store: notifications, events: store, registrations, users, notifier, admin }),
      ...createAssistantHandlers(assistantDeps),
      ...createPosterHandlers({
        ai, events: store, timezone: config.CAMPUS_TIMEZONE, bucket: assets,
        ocr: bedrock && config.BEDROCK_EXTRACTION_MODEL_ID ? new BedrockOcr(bedrock, config.BEDROCK_EXTRACTION_MODEL_ID, posterBytes) : undefined,
        extractor: bedrock && config.BEDROCK_EXTRACTION_MODEL_ID ? new BedrockFieldExtractor(bedrock, config.BEDROCK_EXTRACTION_MODEL_ID) : undefined,
        // confirmed poster fields changed the event: rebuild that event's knowledge now
        onConfirmed: async (eventId) => { const e = await store.getEvent(eventId); if (e) await rebuildKnowledge(assistantDeps, e); },
      }),
      // Module 9: PostgreSQL rollups where a database is configured, otherwise computed from the DynamoDB table (the Lambda build).
      ...(db
        ? createAnalyticsHandlers(new AnalyticsService(new AnalyticsAccess(db), new PgAnalyticsRepository(db)))
        : createDdbAnalyticsHandlers({
          store, registrations, profiles, organizers, ai, openReports: async () => (await admin.listReports({ limit: 100, status: 'open' })).items.length,
          exports: assets && {
            put: async (key, csv) => {
              const r = await fetch(presignS3Url({ method: 'PUT', bucket: assets.bucket, key, region: assets.region, creds: envCredentials(), expiresInSeconds: 60, headers: { 'content-type': 'text/csv' } }), { method: 'PUT', headers: { 'content-type': 'text/csv' }, body: csv });
              if (!r.ok) throw new Error(`report upload failed (${r.status})`);
            },
            save: async (x) => { await ddb.send(new PutCommand({ TableName: table, Item: { PK: `EXPORT#${x.id}`, SK: 'META', ...x } })); },
            get: async (id) => ((await ddb.send(new GetCommand({ TableName: table, Key: { PK: `EXPORT#${id}`, SK: 'META' } }))).Item as ExportItem | undefined) ?? null,
            downloadUrl: (key) => presignS3Url({ method: 'GET', bucket: assets.bucket, key, region: assets.region, creds: envCredentials(), expiresInSeconds: 3600 }),
          },
        })),
      ...organizerHandlers,
      // the event also records its organizer, so discovery can filter by it and the event page can link to the profile
      'events.create': async (ctx) => {
        const created = (await linkEventsToOrganizer(flow['events.create']!, organizers)(ctx)) as { id: string; organizerId: string };
        if (created.organizerId === (ctx.principal as { userId: string }).userId) return created; // no organizer profile: nothing to link
        const e = await store.updateEvent(created.id, { organizerId: created.organizerId });
        return typeof e === 'string' ? created : eventView(e);
      },
      // verification decisions are the only badge grant: keep them in the admin audit log
      'administration.decideOrganizerVerification': async (ctx) => {
        const r = await organizerHandlers['administration.decideOrganizerVerification']!(ctx);
        const p = ctx.principal as { userId: string };
        await admin.recordAudit({ action: `organizer_verification.${(ctx.body as { decision: string }).decision}`, actorUserId: p.userId, targetType: 'organizer_verification', targetId: ctx.params.verificationId!, at: new Date().toISOString() });
        return r;
      },
    },
  };
}
