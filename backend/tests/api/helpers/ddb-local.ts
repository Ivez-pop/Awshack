import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { CreateTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

/** Set DDB_LOCAL_DIR to a folder containing DynamoDBLocal.jar (download from AWS). Without it the DynamoDB tests are skipped. */
export const DDB_LOCAL_DIR = process.env.DDB_LOCAL_DIR;

const freePort = () => new Promise<number>((res, rej) => {
  const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); });
  s.on('error', rej);
});

export async function startDynamoLocal(): Promise<{ doc: DynamoDBDocumentClient; table: string; stop: () => void }> {
  const port = await freePort();
  const proc: ChildProcess = spawn('java', [`-Djava.library.path=${DDB_LOCAL_DIR}/DynamoDBLocal_lib`, '-jar', `${DDB_LOCAL_DIR}/DynamoDBLocal.jar`, '-inMemory', '-port', String(port)], { stdio: 'ignore' });
  const client = new DynamoDBClient({ endpoint: `http://127.0.0.1:${port}`, region: 'us-east-1', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } });
  const table = 'gate-flow-test';
  for (let i = 0; ; i++) {
    try {
      await client.send(new CreateTableCommand({
        TableName: table, BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: ['PK', 'SK', 'GSI1PK', 'GSI1SK'].map((AttributeName) => ({ AttributeName, AttributeType: 'S' as const })),
        KeySchema: [{ AttributeName: 'PK', KeyType: 'HASH' }, { AttributeName: 'SK', KeyType: 'RANGE' }],
        GlobalSecondaryIndexes: [{ IndexName: 'GSI1', KeySchema: [{ AttributeName: 'GSI1PK', KeyType: 'HASH' }, { AttributeName: 'GSI1SK', KeyType: 'RANGE' }], Projection: { ProjectionType: 'ALL' } }],
      }));
      break;
    } catch (e) {
      if (i > 60) throw e;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  return { doc: DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } }), table, stop: () => { proc.kill(); } };
}
