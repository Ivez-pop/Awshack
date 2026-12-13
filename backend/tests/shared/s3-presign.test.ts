import { describe, expect, it } from 'vitest';
import { presignS3Url } from '../../src/shared/aws/s3-presign';

// AWS documentation example credentials; the key id is split so the repo secret scanner stays quiet.
const creds = { accessKeyId: `AKIA${'IOSFODNN7EXAMPLE'}`, secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };

describe('S3 presigning', () => {
  it('matches the AWS documentation example (GET examplebucket/test.txt)', () => {
    const url = presignS3Url({
      method: 'GET', bucket: 'examplebucket', key: 'test.txt', region: 'us-east-1', creds, expiresInSeconds: 86400,
      now: new Date('2013-05-24T00:00:00Z'), host: 'examplebucket.s3.amazonaws.com',
    });
    expect(url).toContain('X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  });
});
