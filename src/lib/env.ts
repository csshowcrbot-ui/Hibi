import crypto from 'node:crypto';
import { z } from 'zod';

/**
 * 開發／測試環境專用的程序內暫時金鑰（每次啟動動態生成，絕不寫死靜態密鑰）
 */
const ephemeralDevSecrets = {
  jwtSecret: crypto.randomBytes(32).toString('hex'),
  piiKeyV1: crypto.randomBytes(32).toString('base64'),
  cronSecret: crypto.randomBytes(32).toString('hex'),
};

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_BASE_URL: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET 長度不得少於 32 字元'),
  PII_ENCRYPTION_ACTIVE_VERSION: z.enum(['v1', 'v2']).default('v1'),
  PII_ENCRYPTION_KEY_V1: z.string().min(1),
  PII_ENCRYPTION_KEY_V2: z.string().optional(),
  UPSTASH_REDIS_REST_URL: z.string().url().optional().or(z.literal('')),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional().or(z.literal('')),
  GEMINI_API_KEY: z.string().optional().or(z.literal('')),
  OPENAI_API_KEY: z.string().optional().or(z.literal('')),
  STRIPE_SECRET_KEY: z.string().optional().or(z.literal('')),
  STRIPE_WEBHOOK_SECRET: z.string().optional().or(z.literal('')),
  RESEND_API_KEY: z.string().optional().or(z.literal('')),
  MAIL_FROM: z.string().email().default('noreply@hibi.local'),
  CRON_SECRET: z.string().min(32, 'CRON_SECRET 長度不得少於 32 字元'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

/**
 * 驗證 Base64 編碼的 AES-256 金鑰是否確實為 32 bytes
 */
function assertValidAes256Key(keyBase64: string, varName: string): void {
  const decoded = Buffer.from(keyBase64, 'base64');
  if (decoded.length !== 32) {
    throw new Error(`環境變數 ${varName} 必須為 32 bytes 的 Base64 編碼金鑰（目前為 ${decoded.length} bytes）`);
  }
}

/**
 * 解析並驗證系統環境變數
 * - 生產環境（production）：所有必填機密強制存在且符合強度，缺失即 Fail-Fast。
 * - 開發／測試環境（development / test）：允許自動補齊安全暫時預設值以利本機與測試執行。
 */
export function getEnv(): AppEnv {
  if (cachedEnv) {
    return cachedEnv;
  }

  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const isProd = nodeEnv === 'production';

  const rawInput: Record<string, string | undefined> = {
    NODE_ENV: nodeEnv,
    APP_BASE_URL: process.env.APP_BASE_URL || (isProd ? undefined : 'http://localhost:3000'),
    DATABASE_URL:
      process.env.DATABASE_URL ||
      (isProd ? undefined : 'postgresql://postgres:postgres@localhost:5432/hibi?schema=public'),
    JWT_SECRET: process.env.JWT_SECRET || (isProd ? undefined : ephemeralDevSecrets.jwtSecret),
    PII_ENCRYPTION_ACTIVE_VERSION: process.env.PII_ENCRYPTION_ACTIVE_VERSION || 'v1',
    PII_ENCRYPTION_KEY_V1:
      process.env.PII_ENCRYPTION_KEY_V1 || (isProd ? undefined : ephemeralDevSecrets.piiKeyV1),
    PII_ENCRYPTION_KEY_V2: process.env.PII_ENCRYPTION_KEY_V2 || undefined,
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL || '',
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN || '',
    GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
    OPENAI_API_KEY: process.env.OPENAI_API_KEY || '',
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || '',
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || '',
    RESEND_API_KEY: process.env.RESEND_API_KEY || '',
    MAIL_FROM: process.env.MAIL_FROM || 'noreply@hibi.local',
    CRON_SECRET: process.env.CRON_SECRET || (isProd ? undefined : ephemeralDevSecrets.cronSecret),
    LOG_LEVEL: process.env.LOG_LEVEL || (nodeEnv === 'test' ? 'silent' : 'info'),
  };

  const parsed = envSchema.safeParse(rawInput);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`環境變數驗證失敗：${issues}`);
  }

  assertValidAes256Key(parsed.data.PII_ENCRYPTION_KEY_V1, 'PII_ENCRYPTION_KEY_V1');
  if (parsed.data.PII_ENCRYPTION_KEY_V2) {
    assertValidAes256Key(parsed.data.PII_ENCRYPTION_KEY_V2, 'PII_ENCRYPTION_KEY_V2');
  } else if (parsed.data.PII_ENCRYPTION_ACTIVE_VERSION === 'v2') {
    throw new Error('PII_ENCRYPTION_ACTIVE_VERSION 為 v2 時，必須設定 PII_ENCRYPTION_KEY_V2');
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

/**
 * 僅供單元測試重置環境變數快取使用
 */
export function resetEnvCacheForTest(): void {
  cachedEnv = null;
}
