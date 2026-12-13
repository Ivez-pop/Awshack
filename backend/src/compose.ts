import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { KMSClient } from '@aws-sdk/client-kms';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import type { Config } from './config';
import type { AppDeps } from './app';
import { createCognitoAuth } from './shared/aws/cognito-auth';
import { createOwnershipResolver } from './shared/aws/ownership';
import { KmsTicketSigner, SesTicketMailer } from './modules/ticketing';
import { AnalyticsAccess, AnalyticsService, PgAnalyticsRepository, createAnalyticsHandlers } from './modules/analytics';
import type { Db } from './database/types';
import { EventAccess } from './shared/event-access';
import {
  CommsAccess, InboxService, NotificationWorker, RoomsService, SesEmailSender, createNotificationHandlers,
} from './modules/notifications';
import { GateFlowStore } from './shared/aws/store';
import { createGateFlowHandlers } from './modules/gates/gate-flow';

/**
 * Composition root: builds adapters from configuration. Without the AWS settings it returns nothing, so the app keeps
 * its safe defaults (no auth provider => protected routes answer 401; flow routes answer 501).
 */
export function compose(config: Config, db?: Db): Pick<AppDeps, 'auth' | 'ownership' | 'readiness' | 'handlers'> & { notificationWorker?: NotificationWorker } {
  const { DDB_TABLE_NAME: table, COGNITO_USER_POOL_ID: pool, COGNITO_CLIENT_ID: client, TICKET_SIGNING_KMS_KEY_ID: kmsKey, SES_FROM_ADDRESS: from } = config;
  if (!table || !pool || !client || !kmsKey || !from) return {};
  const store = new GateFlowStore(DynamoDBDocumentClient.from(new DynamoDBClient({ region: config.AWS_REGION }), { marshallOptions: { removeUndefinedValues: true } }), table);
  const signer = new KmsTicketSigner(new KMSClient({ region: config.AWS_REGION }), kmsKey);
  const ses = new SESv2Client({ region: config.AWS_REGION });
  const mailer = new SesTicketMailer(ses, from);
  // Module 7 keeps its data in PostgreSQL; its worker (outbox fan-out, email retries) is started by server.ts.
  const notificationWorker = db ? new NotificationWorker(db, new SesEmailSender(ses, from)) : undefined;
  return {
    auth: createCognitoAuth({ userPoolId: pool, clientId: client, store }),
    ownership: createOwnershipResolver(store),
    handlers: {
      ...createGateFlowHandlers({ store, signer, mailer, ticketTtlDays: config.TICKET_TTL_DAYS }),
      // Module 9 reads PostgreSQL, so it is only wired where a database is configured (not in the Lambda build).
      ...(db ? createAnalyticsHandlers(new AnalyticsService(new AnalyticsAccess(db), new PgAnalyticsRepository(db))) : {}),
      ...(db ? createNotificationHandlers(new InboxService(db, new EventAccess(db)), new RoomsService(db, new CommsAccess(db), notificationWorker)) : {}),
    },
    notificationWorker,
  };
}
