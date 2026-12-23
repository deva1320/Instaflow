import 'dotenv/config';
import { z } from 'zod';

/**
 * Resolves the public backend base URL with trailing slashes stripped.
 * Uses process.env.BACKEND_URL first and never falls back to localhost in production.
 */
export function resolveBackendBaseUrl(): string {
  const configured =
    process.env.BACKEND_URL?.trim() ||
    process.env.APP_BASE_URL?.trim() ||
    process.env.RENDER_EXTERNAL_URL?.trim();

  if (configured) {
    const stripped = configured.replace(/\/+$/, '');
    if (
      process.env.NODE_ENV === 'production' &&
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(stripped)
    ) {
      return 'https://kreactive-konect-api.onrender.com';
    }
    return stripped;
  }

  if (process.env.NODE_ENV === 'production') {
    return 'https://kreactive-konect-api.onrender.com';
  }

  return 'http://localhost:4000';
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default('0.0.0.0'),
  BACKEND_URL: z.string().url().optional(),
  APP_BASE_URL: z.string().url().optional(),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3000,http://localhost:5173,http://localhost:8443'),

  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://instaflow:instaflow_dev_password@localhost:5432/instaflow?schema=public'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters long')
    .default('dev-only-jwt-secret-change-in-production-32chars'),
  JWT_EXPIRES_IN: z.string().default('7d'),

  TOKEN_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'TOKEN_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)')
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),

  META_GRAPH_BASE_URL: z.string().url().default('https://graph.instagram.com/v27.0'),
  META_OAUTH_URL: z.string().url().default('https://www.facebook.com/dialog/oauth'),
  META_TOKEN_URL: z
    .string()
    .url()
    .default('https://graph.facebook.com/v27.0/oauth/access_token'),
  META_LOGIN_CONFIG_ID: z.string().default('1153184350677690'),
  META_APP_ID: z.string().default('3294725427384165'),
  META_APP_SECRET: z.string().default(''),
  IG_BUSINESS_ACCOUNT_ID: z.string().optional().default(''),
  META_REDIRECT_URI: z
    .string()
    .url()
    .default('https://kreactive-konect-api.onrender.com/api/instagram/callback'),
  META_WEBHOOK_VERIFY_TOKEN: z.string().default('instaflow_webhook_verify_token'),
  META_WEBHOOK_MAX_AGE_SECONDS: z.coerce.number().int().positive().default(300),

  DM_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(750),
  DM_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(3_600_000),
  WEBHOOK_DEDUP_TTL_SECONDS: z.coerce.number().int().positive().default(86_400),

  S3_BUCKET: z.string().optional().default(''),
  S3_REGION: z.string().optional().default('auto'),
  S3_ENDPOINT: z.string().optional().default(''),
  S3_ACCESS_KEY_ID: z.string().optional().default(''),
  S3_SECRET_ACCESS_KEY: z.string().optional().default(''),
  S3_PUBLIC_BASE_URL: z.string().optional().default(''),
  UPLOAD_MAX_FILE_SIZE_MB: z.coerce.number().int().positive().default(50),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Environment validation failed. Check your .env file.');
}

const resolvedBackendUrl = resolveBackendBaseUrl();

export const env = {
  ...parsed.data,
  BACKEND_URL: resolvedBackendUrl,
  APP_BASE_URL: resolvedBackendUrl,
  corsOriginList: Array.from(
    new Set([
      parsed.data.FRONTEND_URL,
      ...parsed.data.CORS_ORIGINS.split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ]),
  ),
  isS3Configured: Boolean(
    parsed.data.S3_BUCKET &&
    parsed.data.S3_ACCESS_KEY_ID &&
    parsed.data.S3_SECRET_ACCESS_KEY,
  ),
};
