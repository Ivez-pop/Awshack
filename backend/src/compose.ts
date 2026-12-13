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
import { assetUrlFor, createEventsHandlers } from './modules/events/events-flow';
import { createAuthHandlers } from './modules/auth/auth-flow';
import { createDdbAnalyticsHandlers } from './modules/analytics/ddb-flow';
import { ProfileStore } from './shared/aws/profiles';

/**
 * Composition root: builds adapters from configuration. Without the AWS settings it returns nothing, so the app keeps
 * its safe defaults (no auth provider => protected routes answer 401; flow routes answer 501).
 */
export function compose(config: Config, db?: Db): Pick<AppDeps, 'auth' | 'ownership' | 'readiness' | 'handlers'> {
  const { DDB_TABLE_NAME: table, COGNITO_USER_POOL_ID: pool, COGNITO_CLIENT_ID: client, TICKET_SIGNING_KMS_KEY_ID: kmsKey, SES_FROM_ADDRESS: from } = config;
  if (!table || !pool || !client || !kmsKey || !from) return {};
  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: config.AWS_REGION }), { marshallOptions: { removeUndefinedValues: true } });
  const store = new GateFlowStore(ddb, table);
  const signer = new KmsTicketSigner(new KMSClient({ region: config.AWS_REGION }), kmsKey);
  const admin = new AdminStore(ddb, table);
  const users = new CognitoUserDirectory(new CognitoIdentityProviderClient({ region: config.AWS_REGION }), pool);
  const profiles = new ProfileStore(ddb, table);
  const registrations = new RegistrationStore(ddb, table);
  const assets = config.POSTER_BUCKET && config.AWS_REGION ? { bucket: config.POSTER_BUCKET, region: config.AWS_REGION } : undefined;
  const mailer = new SesTicketMailer(new SESv2Client({ region: config.AWS_REGION }), from);
  return {
    auth: createCognitoAuth({ userPoolId: pool, clientId: client, store, suspensions: admin }),
    ownership: createOwnershipResolver(store),
    handlers: {
      ...createGateFlowHandlers({ store, signer, mailer, ticketTtlDays: config.TICKET_TTL_DAYS }),
      ...createRegistrationHandlers({
        store, signer, mailer, ticketTtlDays: config.TICKET_TTL_DAYS,
        registrations,
        users, profiles, assetUrl: assetUrlFor(assets),
      }),
      ...createEventsHandlers({ store, assets }),
      ...createAuthHandlers({ users, profiles, admin }),
      ...createAdminHandlers({ admin, store, users }),
      // Module 9: PostgreSQL rollups where a database is configured, otherwise computed from the DynamoDB table (the Lambda build).
      ...(db
        ? createAnalyticsHandlers(new AnalyticsService(new AnalyticsAccess(db), new PgAnalyticsRepository(db)))
        : createDdbAnalyticsHandlers({ store, registrations, profiles, openReports: async () => (await admin.listReports({ limit: 100, status: 'open' })).items.length })),
    },
  };
}
