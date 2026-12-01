import { z } from 'zod'

/**
 * Server configuration, validated once and cached. Never read at module scope so that
 * `next build` works without secrets; `instrumentation.ts` validates it at boot and exits
 * the process when it is invalid. Error messages never include secret values.
 */

export const APP_ENVS = ['development', 'test', 'staging', 'production'] as const
export type AppEnv = (typeof APP_ENVS)[number]

const MIN_SECRET_BYTES = 32
const PLACEHOLDER_PATTERN = /change[-_ ]?me|replace[-_ ]?me|example|placeholder|xxxxx/i

const secret = (name: string) =>
  z
    .string({ error: `${name} is required` })
    .refine((v) => Buffer.byteLength(v, 'utf8') >= MIN_SECRET_BYTES, {
      message: `${name} must be at least ${MIN_SECRET_BYTES} bytes (generate with: openssl rand -base64 48)`,
    })
    .refine((v) => !PLACEHOLDER_PATTERN.test(v), {
      message: `${name} looks like a placeholder; generate a random value`,
    })

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined))

const dbSchema = z.object({
  POSTGRES_HOST: z.string().min(1, 'POSTGRES_HOST is required'),
  POSTGRES_PORT: z.coerce.number().int().min(1).max(65535).default(5432),
  POSTGRES_DB: z.string().min(1, 'POSTGRES_DB is required'),
  POSTGRES_USER: z.string().min(1, 'POSTGRES_USER is required'),
  POSTGRES_PASSWORD: z.string().default(''),
  POSTGRES_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  POSTGRES_SSL: z.enum(['disable', 'require']).default('disable'),
})

export type DbConfig = z.infer<typeof dbSchema>

const appSchema = dbSchema
  .extend({
    APP_ENV: z.enum(APP_ENVS, { error: `APP_ENV must be one of ${APP_ENVS.join(', ')}` }),
    APP_URL: z.url({ error: 'APP_URL must be an absolute URL' }),
    SESSION_SECRET: secret('SESSION_SECRET'),
    RATE_LIMIT_KEY_SECRET: secret('RATE_LIMIT_KEY_SECRET'),
    RATE_LIMIT_BACKEND: z.enum(['upstash', 'memory']).default('upstash'),
    UPSTASH_REDIS_REST_URL: optionalString,
    UPSTASH_REDIS_REST_TOKEN: optionalString,
    TRUSTED_IP_HEADER: optionalString.transform((v) => v?.toLowerCase()),
  })
  .superRefine((cfg, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message })
    let url: URL | null = null
    try {
      url = new URL(cfg.APP_URL)
    } catch {
      /* reported by z.url() */
    }
    if (url && url.origin !== cfg.APP_URL.replace(/\/$/, '')) {
      issue('APP_URL', 'APP_URL must be a bare origin (scheme://host[:port]) without path, query or hash')
    }
    if (cfg.SESSION_SECRET === cfg.RATE_LIMIT_KEY_SECRET) {
      issue('RATE_LIMIT_KEY_SECRET', 'RATE_LIMIT_KEY_SECRET must be different from SESSION_SECRET')
    }
    const deployed = cfg.APP_ENV === 'staging' || cfg.APP_ENV === 'production'
    if (deployed) {
      if (url && url.protocol !== 'https:') issue('APP_URL', `APP_URL must use https in ${cfg.APP_ENV}`)
      if (cfg.RATE_LIMIT_BACKEND !== 'upstash') {
        issue('RATE_LIMIT_BACKEND', `RATE_LIMIT_BACKEND=memory is only allowed in development/test`)
      }
      if (!cfg.TRUSTED_IP_HEADER) {
        issue('TRUSTED_IP_HEADER', `TRUSTED_IP_HEADER is required in ${cfg.APP_ENV} (header set by the reverse proxy)`)
      }
    }
    if (cfg.RATE_LIMIT_BACKEND === 'upstash') {
      if (!cfg.UPSTASH_REDIS_REST_URL) issue('UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_URL is required')
      else if (!/^https:\/\//.test(cfg.UPSTASH_REDIS_REST_URL)) {
        issue('UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_URL must be an https URL')
      }
      if (!cfg.UPSTASH_REDIS_REST_TOKEN) issue('UPSTASH_REDIS_REST_TOKEN', 'UPSTASH_REDIS_REST_TOKEN is required')
    }
  })
  .transform((cfg) => ({ ...cfg, APP_URL: new URL(cfg.APP_URL).origin }))

export type AppConfig = z.infer<typeof appSchema>

type Env = Record<string, string | undefined>

function formatIssues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
}

export function parseDbConfig(env: Env = process.env): DbConfig {
  const result = dbSchema.safeParse(env)
  if (!result.success) throw new Error(`Invalid database configuration: ${formatIssues(result.error)}`)
  return result.data
}

export function parseConfig(env: Env = process.env): AppConfig {
  const result = appSchema.safeParse(env)
  if (!result.success) throw new Error(`Invalid configuration: ${formatIssues(result.error)}`)
  return result.data
}

let cached: AppConfig | null = null

export function getConfig(): AppConfig {
  if (!cached) {
    cached = parseConfig()
    // Pin Auth.js to the canonical origin so it never derives URLs from Host/X-Forwarded-Host.
    if (process.env.AUTH_URL && new URL(process.env.AUTH_URL).origin !== cached.APP_URL) {
      throw new Error('Invalid configuration: AUTH_URL, if set, must equal APP_URL')
    }
    process.env.AUTH_URL = cached.APP_URL
  }
  return cached
}

/** Test seam. */
export function resetConfigForTests() {
  cached = null
}

/** Boot-time check (instrumentation.ts): refuse to start with an invalid configuration. */
export function enforceConfigAtBoot() {
  try {
    getConfig()
  } catch (error) {
    console.error(`[config] ${error instanceof Error ? error.message : 'invalid configuration'}`)
    process.exit(1)
  }
}
