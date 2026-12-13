/** Where organizer logos live. The S3 adapter is shared/aws/s3-logos.ts. */
export interface LogoStorage {
  /** Signed PUT: the signature pins content-type and content-length, so S3 rejects any other type or size. */
  presignUpload(key: string, contentType: string, sizeBytes: number, expiresInSeconds: number): Promise<{ url: string; headers: Record<string, string> }>;
  presignDownload(key: string, expiresInSeconds: number): Promise<string>;
  /** null when the object does not exist. */
  head(key: string): Promise<{ sizeBytes: number; contentType: string } | null>;
}
