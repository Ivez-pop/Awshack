// AWS Lambda entry (API Gateway HTTP API, payload v2). The same Fastify app as the local server, wrapped by @fastify/aws-lambda.
import awsLambdaFastify from '@fastify/aws-lambda';
import type { PromiseHandler } from '@fastify/aws-lambda';
import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import { loadConfig } from '@cep/config';
import { buildApp } from './app';
import { compose } from './compose';

type Proxy = PromiseHandler<APIGatewayProxyEventV2>;
let proxy: Promise<Proxy> | undefined;

/** The app is built once per container (cold start) and reused across invocations. */
const init = (): Promise<Proxy> => (proxy ??= (async () => {
  const config = loadConfig();
  const app = await buildApp({ config: { ...config, TRUST_PROXY: true }, ...compose(config) });
  await app.ready();
  return awsLambdaFastify(app) as unknown as Proxy;
})().catch((e) => { proxy = undefined; throw e; })); // do not cache a failed init

export const handler = async (event: APIGatewayProxyEventV2, context: Context) => (await init())(event, context);
