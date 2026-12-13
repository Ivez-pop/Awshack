import { createHash, createHmac } from 'node:crypto';

export interface AwsCredentials { accessKeyId: string; secretAccessKey: string; sessionToken?: string }

const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest();
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * SigV4 query-string presign for one S3 object (virtual-hosted style, unsigned payload). Hand-rolled to avoid pulling in the S3
 * SDK for three calls; checked against the AWS documentation example in tests/shared/s3-logos.test.ts.
 */
export function presignS3Url(o: {
  method: 'GET' | 'PUT' | 'HEAD'; bucket: string; key: string; region: string; creds: AwsCredentials; expiresInSeconds: number;
  headers?: Record<string, string>; now?: Date; host?: string;
}): string {
  const amzDate = (o.now ?? new Date()).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const host = o.host ?? `${o.bucket}.s3.${o.region}.amazonaws.com`;
  const headers: Record<string, string> = { host, ...Object.fromEntries(Object.entries(o.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v.trim()])) };
  const names = Object.keys(headers).sort();
  const scope = `${date}/${o.region}/s3/aws4_request`;
  const query: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${o.creds.accessKeyId}/${scope}`, 'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(o.expiresInSeconds), 'X-Amz-SignedHeaders': names.join(';'),
    ...(o.creds.sessionToken ? { 'X-Amz-Security-Token': o.creds.sessionToken } : {}),
  };
  const canonicalQuery = Object.keys(query).sort().map((k) => `${enc(k)}=${enc(query[k]!)}`).join('&');
  const path = `/${o.key.split('/').map(enc).join('/')}`;
  const canonical = [o.method, path, canonicalQuery, names.map((n) => `${n}:${headers[n]}\n`).join(''), names.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha(canonical)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${o.creds.secretAccessKey}`, date), o.region), 's3'), 'aws4_request');
  return `https://${host}${path}?${canonicalQuery}&X-Amz-Signature=${hmac(signingKey, toSign).toString('hex')}`;
}

/** Credentials come from the Lambda execution role (environment variables injected by the runtime). */
export const envCredentials = (): AwsCredentials => {
  const { AWS_ACCESS_KEY_ID: accessKeyId, AWS_SECRET_ACCESS_KEY: secretAccessKey, AWS_SESSION_TOKEN: sessionToken } = process.env;
  if (!accessKeyId || !secretAccessKey) throw new Error('AWS credentials are not available in the environment.');
  return { accessKeyId, secretAccessKey, sessionToken };
};
