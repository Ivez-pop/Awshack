import { z } from 'zod';

const csv = z.string().transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean));
const optionalStr = z.string().optional().transform((s) => (s ? s : undefined));

/**
 * Server configuration. Holds references (ARNs, bucket names, model ids) only.
 * Secrets are fetched at runtime from AWS Secrets Manager using the task/function role.
 */
export const ConfigSchema = z.object({
  PLATFORM_NAME: z.string().min(1).default('Campus Events Platform'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  CORS_ORIGINS: csv.default([]),
  TRUST_PROXY: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
  RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).default(60),
  COLLEGE_EMAIL_DOMAINS: csv.refine((d) => d.length > 0, 'at least one domain required'),
  DDB_TABLE_NAME: optionalStr,
  COGNITO_USER_POOL_ID: optionalStr,
  COGNITO_CLIENT_ID: optionalStr,
  TICKET_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  DATABASE_URL: optionalStr,
  DATABASE_SECRET_ARN: optionalStr,
  AWS_REGION: optionalStr,
  POSTER_BUCKET: optionalStr,
  TICKET_SIGNING_KMS_KEY_ID: optionalStr,
  SES_FROM_ADDRESS: optionalStr,
  BEDROCK_EXTRACTION_MODEL_ID: optionalStr,
  BEDROCK_ASSISTANT_MODEL_ID: optionalStr,
  BEDROCK_EMBEDDING_MODEL_ID: optionalStr,
  /** IANA zone poster dates and times are read in. */
  CAMPUS_TIMEZONE: z.string().default('UTC').refine((tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }, 'Unknown IANA time zone'),
}).refine((c) => c.NODE_ENV !== 'production' || c.CORS_ORIGINS.length > 0, {
  message: 'CORS_ORIGINS must be set in production', path: ['CORS_ORIGINS'],
});

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`);
  }
  return parsed.data;
}
