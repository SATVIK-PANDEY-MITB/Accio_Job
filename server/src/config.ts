import { z } from 'zod';

try { process.loadEnvFile('.env'); } catch { /* .env is optional: production uses real environment variables */ }

const csvNumbers = z.string().transform((s) => s.split(',').map(Number)).pipe(z.array(z.number().positive()).length(4));

/** A blank line in .env means "not set", not a price of zero. */
const price = z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().min(0).optional());

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(8787),
  /** Postgres URL. When empty outside production, an embedded Postgres (PGlite) is used. */
  DATABASE_URL: z.string().default(''),
  PGLITE_DIR: z.string().default('.pgdata'),
  /** Public origin, used for CORS, share links and the MCP settings page. */
  PUBLIC_URL: z.string().default(''),
  CORS_ORIGINS: z.string().default(''),
  /** LLM used by Genie: anthropic | openai (any OpenAI-compatible URL) | rules (offline parser, no LLM). */
  LLM_PROVIDER: z.enum(['anthropic', 'openai', 'rules']).default('rules'),
  LLM_MODEL: z.string().default(''),
  LLM_API_KEY: z.string().default(''),
  LLM_BASE_URL: z.string().default(''),
  LLM_INPUT_USD_PER_MTOK: price,
  LLM_OUTPUT_USD_PER_MTOK: price,
  /** Used when the main provider errors before producing anything. */
  LLM_FALLBACK_PROVIDER: z.enum(['anthropic', 'openai', 'rules', 'none']).default('rules'),
  LLM_FALLBACK_MODEL: z.string().default(''),
  LLM_FALLBACK_API_KEY: z.string().default(''),
  LLM_FALLBACK_BASE_URL: z.string().default(''),
  CONFIRMATION_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  /** Seconds after placement at which an order becomes ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED. */
  ORDER_STAGE_SECONDS: csvNumbers.default([20, 90, 180, 300]),
  RATE_LIMIT_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(overrides: Partial<Record<keyof Config, string>> = {}): Config {
  const parsed = Env.safeParse({ ...process.env, ...overrides });
  if (!parsed.success) throw new Error(`Invalid environment: ${z.prettifyError(parsed.error)}`);
  const cfg = parsed.data;
  if (cfg.NODE_ENV === 'production' && !cfg.DATABASE_URL) throw new Error('DATABASE_URL is required in production');
  // Render tells every service its own address, so it does not have to be typed in.
  cfg.PUBLIC_URL ||= process.env.RENDER_EXTERNAL_URL ?? '';
  return cfg;
}
