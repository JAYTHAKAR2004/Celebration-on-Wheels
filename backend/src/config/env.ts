import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  // Application
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),
  API_VERSION: z.string().default('v1'),
  API_PREFIX: z.string().default('/api'),
  FRONTEND_URL: z.string().default('http://localhost:5173'),

  // Database
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  // JWT
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_EXPIRY: z.string().default('15m'),
  JWT_REFRESH_EXPIRY: z.string().default('7d'),

  // Bcrypt
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),

  // Email (Optional: when unconfigured, email delivery is honestly reported as disabled)
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  EMAIL_FROM: z.string().default('Celebration on Wheels <noreply@celebrationonwheels.com>'),
  EMAIL_REPLY_TO: z.string().default('support@celebrationonwheels.com'),

  // Razorpay (Optional: required for live Razorpay order/webhook verification)
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),

  // WhatsApp Business Cloud API (Optional)
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_BUSINESS_ACCOUNT_ID: z.string().optional(),
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: z.string().optional(),

  // Brand
  BRAND_NAME: z.string().default('પ્રસંગ'),
  BRAND_CITY: z.string().default('Ahmedabad, Gujarat, India'),
  BRAND_WHATSAPP_DISPLAY: z.string().default('+91 93161 38553'),
  BRAND_WHATSAPP_NUMBER: z.string().default('919316138553'),
  BRAND_UPI_ID: z.string().default('tirthjani622@okaxis'),
  BRAND_ADVANCE_PERCENT: z.coerce.number().default(30),

  // Admin
  ADMIN_PASSCODE: z.string().default('COW2026'),
  SEED_ADMIN_EMAIL: z.string().email().optional(),
  SEED_ADMIN_PASSWORD: z.string().optional(),
  SEED_ADMIN_PHONE: z
    .string()
    .regex(/^[6-9]\d{9}$/, 'SEED_ADMIN_PHONE must be a valid 10-digit Indian mobile number')
    .optional(),

  // Rate Limiting
  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(900000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().default(100),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().default(20),

  // Socket.IO (comma-separated allowed origins; falls back to FRONTEND_URL when omitted)
  SOCKET_CORS_ORIGIN: z.string().optional(),

  // File Upload
  MAX_FILE_SIZE: z.coerce.number().default(5242880),
  UPLOAD_DIR: z.string().default('./uploads'),
});

export type EnvConfig = z.infer<typeof envSchema>;

let envConfig: EnvConfig | null = null;

export function getEnvConfig(): EnvConfig {
  if (!envConfig) {
    const result = envSchema.safeParse(process.env);
    if (!result.success) {
      console.error('❌ Environment validation failed:');
      console.error(result.error.flatten().fieldErrors);
      throw new Error('Invalid environment configuration');
    }
    envConfig = result.data;
  }
  return envConfig;
}

export function resetEnvConfigCache(): void {
  envConfig = null;
}

export function validateEnv(): void {
  getEnvConfig();
  if (process.env.NODE_ENV !== 'test') {
    console.log('✅ Environment configuration validated');
  }
}

function parseOriginList(raw: string | undefined): string[] {
  if (!raw) return [];
  const normalized = raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => s.length > 0 && s !== '*');
  return Array.from(new Set(normalized));
}

export function getCorsOrigins(): string[] {
  const config = getEnvConfig();
  return parseOriginList(config.FRONTEND_URL);
}

export function getSocketCorsOrigins(): string[] {
  const config = getEnvConfig();
  const explicit = parseOriginList(config.SOCKET_CORS_ORIGIN);
  return explicit.length > 0 ? explicit : getCorsOrigins();
}

export function isOriginAllowed(
  origin: string | undefined,
  allowedOrigins: string[]
): boolean {
  // Allow non-browser / server-to-server requests (e.g., Razorpay webhooks, health checks)
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  return allowedOrigins.includes(normalized);
}
