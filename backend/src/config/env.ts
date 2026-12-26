import dotenv from 'dotenv';
import { resolve } from 'node:path';
import { z } from 'zod';

// Both npm scripts and the compiled backend read the project-root environment file.
const envFile = resolve(process.cwd(), '.env');
dotenv.config({ path: envFile });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().refine(value => /^mongodb(?:\+srv)?:\/\//i.test(value), 'must use mongodb:// or mongodb+srv://'),
  JWT_SECRET: z.string().min(32, 'must contain at least 32 characters'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATASET_DIR: z.string().default('./data/source/twiggy_genie_v1'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().trim().min(1).default('gemini-3.8-flash'),
  GEMINI_FALLBACK_MODELS: z.string().default('').transform(value => [...new Set(value.split(',').map(model => model.trim()).filter(Boolean))]),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(20000),
  MCP_SERVER_URL: z.preprocess(value => typeof value === 'string' && value.trim() === '' ? undefined : value, z.string().url().optional()),
  FRONTEND_URL: z.string().default('').transform(parseAllowedOrigins)
});

function parseAllowedOrigins(raw: string): string[] {
  const entries = raw.split(',').map(item => item.trim()).filter(Boolean);
  const normalized: string[] = [];
  for (const entry of entries) {
    if (entry === '*') throw new Error('FRONTEND_URL must not use wildcard "*"');
    const url = new URL(entry);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('FRONTEND_URL must use http:// or https://');
    normalized.push(url.origin);
  }
  return [...new Set(normalized)];
}

export function parseEnvironment(source: NodeJS.ProcessEnv, expectedEnvFile = envFile) {
  const mongoUri = source.MONGODB_URI?.trim();
  if (!mongoUri) {
    throw new Error(`MONGODB_URI is required. Set it in the project-root .env file (${expectedEnvFile}) or in the process environment.`);
  }
  const parsed = schema.safeParse({ ...source, MONGODB_URI: mongoUri });
  if (!parsed.success) {
    const mongoIssue = parsed.error.issues.find(issue => issue.path[0] === 'MONGODB_URI');
    if (mongoIssue) throw new Error(`Invalid MONGODB_URI: ${mongoIssue.message}`);
    throw new Error(`Invalid environment configuration: ${parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  return parsed.data;
}

export const env = parseEnvironment(process.env);
