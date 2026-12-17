import type { Logger } from 'pino';
import { createEmbeddingProvider, createLlmProvider } from './adapters/ai/index.js';
import type { EmbeddingProvider, LlmProvider } from './adapters/ai/index.js';
import { resilientEmbedding, resilientLlm } from './adapters/ai/resilient.js';
import { createAuthAdapter, createTokenService } from './adapters/auth/index.js';
import type { AuthAdapter, TokenService } from './adapters/auth/index.js';
import { createMailer, type Mailer } from './adapters/mail/index.js';
import { createStorageAdapter } from './adapters/storage/index.js';
import type { StorageAdapter } from './adapters/storage/index.js';
import { createVirusScanner } from './adapters/virusscan/index.js';
import type { VirusScanner } from './adapters/virusscan/index.js';
import type { AppConfig } from './config.js';
import { createDb } from './db/index.js';
import type { Db } from './db/types.js';
import { registerJobHandlers } from './jobs/handlers.js';
import { JobQueue } from './jobs/queue.js';
import { createLogger } from './logger.js';
import { createMetrics, type Metrics } from './observability/metrics.js';
import { RealtimeBus } from './realtime.js';

/** Everything the services + routes need. Swappable for deterministic tests. */
export interface Deps {
  config: AppConfig;
  log: Logger;
  db: Db;
  auth: AuthAdapter;
  tokens: TokenService;
  storage: StorageAdapter;
  scanner: VirusScanner;
  llm: LlmProvider;
  embeddings: EmbeddingProvider;
  bus: RealtimeBus;
  jobs: JobQueue;
  metrics: Metrics;
  mailer: Mailer;
}

export async function buildDeps(config: AppConfig, overrides: Partial<Deps> = {}): Promise<Deps> {
  const log = overrides.log ?? createLogger(config);
  const db = overrides.db ?? (await createDb(config));
  const metrics = overrides.metrics ?? createMetrics(config, log);
  const deps: Deps = {
    config,
    log,
    db,
    metrics,
    auth: overrides.auth ?? createAuthAdapter(config, db),
    tokens: overrides.tokens ?? createTokenService(config),
    storage: overrides.storage ?? createStorageAdapter(config),
    scanner: overrides.scanner ?? createVirusScanner(config),
    llm: overrides.llm ?? resilientLlm(createLlmProvider(config), metrics, log),
    embeddings:
      overrides.embeddings ?? resilientEmbedding(createEmbeddingProvider(config), metrics, log),
    bus: overrides.bus ?? new RealtimeBus(),
    jobs: overrides.jobs ?? new JobQueue(db, log, { inline: config.jobsInline }),
    mailer: overrides.mailer ?? createMailer(config, log),
  };
  registerJobHandlers(deps);
  return deps;
}
