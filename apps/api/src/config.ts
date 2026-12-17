import { z } from 'zod';

const RuntimeSchema = z.enum(['local', 'supabase']);

/** Compose passes `${VAR:-}` as '' — treat an empty optional setting as "not set". */
const unsetIfEmpty = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema);

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  ARS_RUNTIME: RuntimeSchema.default('local'),
  API_PORT: z.coerce.number().int().default(4000),
  API_HOST: z.string().default('127.0.0.1'),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  LOCAL_JWT_SECRET: z.string().default('dev-only-insecure-secret-change-me'),
  MAX_UPLOAD_BYTES: z.coerce
    .number()
    .int()
    .default(10 * 1024 * 1024),
  // Global rate-limit ceiling (requests / minute / IP). Overridable for tuning and tests; the
  // NODE_ENV==='test' default stays high (see RATE_LIMIT_MAX_EFFECTIVE) so existing suites are
  // unaffected unless a test sets this explicitly (BE-3).
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),

  DATABASE_URL: z.string().optional(),
  LOCAL_STORAGE_DIR: z.string().default('.storage'),

  SUPABASE_URL: z.string().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_JWT_SECRET: z.string().optional(),
  SUPABASE_STORAGE_BUCKET: z.string().default('resumes'),

  AI_PROVIDER: z.enum(['mock', 'anthropic', 'openai']).default('mock'),
  EMBEDDING_PROVIDER: z.enum(['mock', 'openai']).default('mock'),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().default(384),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default('claude-opus-4-8'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  OPENAI_EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),

  VIRUS_SCANNER: z.enum(['mock', 'clamav']).default('mock'),
  CLAMAV_HOST: z.string().default('127.0.0.1'),
  CLAMAV_PORT: z.coerce.number().int().default(3310),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  // Durable job queue: drain inline (deterministic, dev/test) vs. background worker (prod).
  JOBS_INLINE: z.enum(['true', 'false']).optional(),
  METRICS_PROVIDER: z.enum(['noop', 'console', 'otel']).default('noop'),

  // Outgoing mail (partner outreach). `mock` only logs; `smtp` sends through the company
  // mailbox (お名前.com メール). The password lives only in the server .env.
  MAIL_PROVIDER: unsetIfEmpty(z.enum(['mock', 'smtp']).default('mock')),
  SMTP_HOST: unsetIfEmpty(z.string().optional()),
  SMTP_PORT: unsetIfEmpty(z.coerce.number().int().positive().default(465)),
  SMTP_SECURE: unsetIfEmpty(z.enum(['true', 'false']).optional()),
  SMTP_USER: unsetIfEmpty(z.string().optional()),
  SMTP_PASS: unsetIfEmpty(z.string().optional()),
  MAIL_FROM: unsetIfEmpty(z.string().default('東陽ソフト株式会社 <recruit@toyousoft.co.jp>')),
  MAIL_REPLY_TO: unsetIfEmpty(z.string().optional()),
  // Seconds between two outreach mails, so the mailbox is never used as a burst sender.
  MAIL_SEND_INTERVAL_SECONDS: unsetIfEmpty(z.coerce.number().min(0).max(3600).default(20)),
  // Sender details printed at the end of every outreach mail (特定電子メール法 表示義務).
  MAIL_SENDER_COMPANY: unsetIfEmpty(z.string().default('東陽ソフト株式会社')),
  MAIL_SENDER_ADDRESS: unsetIfEmpty(
    z.string().default('〒105-0004 東京都港区新橋5-35-10 新橋アネックスビル4階B-3号室'),
  ),
  MAIL_SENDER_TEL: unsetIfEmpty(z.string().default('03-5654-6086')),
  // Public site URL used in mail links; defaults to the first WEB_ORIGIN entry.
  PUBLIC_WEB_URL: unsetIfEmpty(z.string().url().optional()),
});

export type AppConfig = z.infer<typeof EnvSchema> & {
  isProduction: boolean;
  corsOrigins: string[];
  jobsInline: boolean;
  /** Effective global rate-limit ceiling after applying the test default + explicit overrides. */
  rateLimitMax: number;
  /** Site origin used to build links in outgoing mail (no trailing slash). */
  publicWebUrl: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.parse(env);
  const isProduction = parsed.NODE_ENV === 'production';

  // FR-02.4: production must not silently skip virus scanning.
  if (isProduction && parsed.ARS_RUNTIME === 'supabase' && parsed.VIRUS_SCANNER === 'mock') {
    throw new Error(
      'Refusing to start: VIRUS_SCANNER=mock is not allowed in production. Configure a real scanner (e.g. clamav).',
    );
  }
  if (parsed.ARS_RUNTIME === 'supabase' && !parsed.DATABASE_URL) {
    throw new Error('ARS_RUNTIME=supabase requires DATABASE_URL.');
  }
  if (isProduction && parsed.LOCAL_JWT_SECRET === 'dev-only-insecure-secret-change-me') {
    if (parsed.ARS_RUNTIME === 'local') {
      throw new Error('Refusing to start production with the default LOCAL_JWT_SECRET.');
    }
  }

  // Tests run with a deliberately huge ceiling so unrelated suites never trip the limiter; a test
  // that wants to exercise throttling sets RATE_LIMIT_MAX explicitly, which takes precedence.
  const explicitRateLimit = env.RATE_LIMIT_MAX !== undefined;
  const rateLimitMax =
    parsed.NODE_ENV === 'test' && !explicitRateLimit ? 100000 : parsed.RATE_LIMIT_MAX;

  if (
    parsed.MAIL_PROVIDER === 'smtp' &&
    (!parsed.SMTP_HOST || !parsed.SMTP_USER || !parsed.SMTP_PASS)
  ) {
    throw new Error('MAIL_PROVIDER=smtp requires SMTP_HOST, SMTP_USER and SMTP_PASS.');
  }

  const corsOrigins = parsed.WEB_ORIGIN.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    ...parsed,
    isProduction,
    corsOrigins,
    publicWebUrl: (parsed.PUBLIC_WEB_URL ?? corsOrigins[0] ?? 'http://localhost:5173').replace(
      /\/+$/,
      '',
    ),
    jobsInline:
      parsed.JOBS_INLINE !== undefined
        ? parsed.JOBS_INLINE === 'true'
        : parsed.ARS_RUNTIME === 'local',
    rateLimitMax,
  };
}
