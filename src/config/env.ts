import 'dotenv/config';
import { z } from 'zod';

/** Treats an empty string (e.g. `KEY=` in a .env file) as "not set". */
const optional = z.preprocess((v) => (v === '' ? undefined : v), z.string().optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  PORT: z.coerce.number().int().positive().default(5000),
  // Number of reverse proxies in front of the gateway (e.g. 1 behind Caddy/nginx or a
  // load balancer). Needed so rate limits and logs see the client's IP, not the proxy's.
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),

  // Downstream gRPC services, as host:port
  USER_SERVICE_ADDR: z.string().min(1).default('localhost:50001'),
  AUTH_SERVICE_ADDR: z.string().min(1).default('localhost:50002'),
  RIDE_SERVICE_ADDR: z.string().min(1).default('localhost:50003'),
  CHAT_SERVICE_ADDR: z.string().min(1).default('localhost:50004'),

  JWT_ACCESS_SECRET: z.string().min(16, 'must be at least 16 characters'),

  // Requests per IP per 15 minutes on login / OTP / password-reset endpoints
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),

  // Third-party integrations: optional so the stack boots without them;
  // the feature that needs one fails with a clear error when it is used.
  RAZORPAY_KEY_ID: optional,
  RAZORPAY_KEY_SECRET: optional,
  AWS_S3_REGION: optional,
  AWS_S3_BUCKET: optional,
  AWS_ACCESS_KEY_ID: optional,
  AWS_SECRET_ACCESS_KEY: optional,
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;

/** Returns the value or throws a descriptive error naming the missing variable. */
export function requireEnv<K extends keyof Env>(key: K, feature: string): NonNullable<Env[K]> {
  const value = env[key];
  if (value === undefined || value === null) {
    throw new Error(`${feature} is not configured: set ${String(key)}`);
  }
  return value as NonNullable<Env[K]>;
}
