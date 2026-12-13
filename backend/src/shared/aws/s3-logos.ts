import { envCredentials, presignS3Url } from './s3-presign';
import type { AwsCredentials } from './s3-presign';
import type { LogoStorage } from '../../modules/organizers/ports';

export { presignS3Url };

export function createS3LogoStorage(o: { bucket: string; region: string; creds?: () => AwsCredentials; fetch?: typeof fetch }): LogoStorage {
  const creds = o.creds ?? envCredentials;
  const doFetch = o.fetch ?? fetch;
  return {
    async presignUpload(key, contentType, sizeBytes, expiresInSeconds) {
      const url = presignS3Url({ method: 'PUT', bucket: o.bucket, key, region: o.region, creds: creds(), expiresInSeconds, headers: { 'content-type': contentType, 'content-length': String(sizeBytes) } });
      return { url, headers: { 'content-type': contentType } }; // browsers set content-length themselves
    },
    async presignDownload(key, expiresInSeconds) {
      return presignS3Url({ method: 'GET', bucket: o.bucket, key, region: o.region, creds: creds(), expiresInSeconds });
    },
    async head(key) {
      const r = await doFetch(presignS3Url({ method: 'HEAD', bucket: o.bucket, key, region: o.region, creds: creds(), expiresInSeconds: 60 }), { method: 'HEAD' });
      if (r.status === 404 || r.status === 403) return null; // S3 answers 403 for a missing key when the caller lacks s3:ListBucket
      if (!r.ok) throw new Error(`S3 HEAD failed (${r.status})`);
      return { sizeBytes: Number(r.headers.get('content-length')), contentType: r.headers.get('content-type') ?? '' };
    },
  };
}
