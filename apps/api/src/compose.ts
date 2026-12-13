import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { KMSClient } from '@aws-sdk/client-kms';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import type { Config } from '@cep/config';
import type { AppDeps } from './app';
import { createCognitoAuth } from './aws/cognito-auth';
import { KmsTicketSigner } from './aws/kms-signer';
import { createOwnershipResolver } from './aws/ownership';
import { SesTicketMailer } from './aws/ses-mailer';
import { GateFlowStore } from './aws/store';
import { createGateFlowHandlers } from './handlers/gate-flow';

/**
 * Composition root: builds adapters from configuration. Without the AWS settings it returns nothing, so the app keeps
 * its safe defaults (no auth provider => protected routes answer 401; flow routes answer 501).
 */
export function compose(config: Config): Pick<AppDeps, 'auth' | 'ownership' | 'readiness' | 'handlers'> {
  const { DDB_TABLE_NAME: table, COGNITO_USER_POOL_ID: pool, COGNITO_CLIENT_ID: client, TICKET_SIGNING_KMS_KEY_ID: kmsKey, SES_FROM_ADDRESS: from } = config;
  if (!table || !pool || !client || !kmsKey || !from) return {};
  const store = new GateFlowStore(DynamoDBDocumentClient.from(new DynamoDBClient({ region: config.AWS_REGION }), { marshallOptions: { removeUndefinedValues: true } }), table);
  const signer = new KmsTicketSigner(new KMSClient({ region: config.AWS_REGION }), kmsKey);
  const mailer = new SesTicketMailer(new SESv2Client({ region: config.AWS_REGION }), from);
  return {
    auth: createCognitoAuth({ userPoolId: pool, clientId: client, store }),
    ownership: createOwnershipResolver(store),
    handlers: createGateFlowHandlers({ store, signer, mailer, ticketTtlDays: config.TICKET_TTL_DAYS }),
  };
}
