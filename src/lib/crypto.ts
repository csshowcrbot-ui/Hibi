import crypto from 'node:crypto';
import { hash as argon2Hash, verify as argon2Verify, type Options as Argon2Options } from '@node-rs/argon2';
import { getEnv } from './env';

/**
 * Argon2id 密碼雜湊參數（對齊 docs/SDD_SECURITY.md §2.1）
 * algorithm: 2 (Argon2id)、memoryCost: 64MB (65536 KiB)、timeCost: 3、parallelism: 4
 */
const ARGON2_OPTIONS: Argon2Options = {
  algorithm: 2,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
};

const AES_ALGORITHM = 'aes-256-gcm';
const AES_IV_BYTES = 12; // 96-bit 隨機 IV
const AES_TAG_BYTES = 16; // 128-bit Authentication Tag

/**
 * 依密鑰版本取得 32-byte AES-256 金鑰 Buffer
 */
function getPiiKeyByVersion(version: string): Buffer {
  const env = getEnv();
  let keyBase64: string | undefined;

  if (version === 'v1') {
    keyBase64 = env.PII_ENCRYPTION_KEY_V1;
  } else if (version === 'v2') {
    keyBase64 = env.PII_ENCRYPTION_KEY_V2;
  }

  if (!keyBase64) {
    throw new Error(`找不到對應版本的 PII 加密金鑰：${version}`);
  }

  const keyBuf = Buffer.from(keyBase64, 'base64');
  if (keyBuf.length !== 32) {
    throw new Error(`PII 加密金鑰 ${version} 長度不正確`);
  }
  return keyBuf;
}

/**
 * 組合買家 PII 加密用之額外關聯驗證資料（AAD），防範跨列密文置換攻擊
 */
export function buildPiiAad(tenantId: string, orderId: string): string {
  return `${tenantId}:${orderId}`;
}

/**
 * 使用 AES-256-GCM 進行欄位級加密（對齊 docs/SDD_SECURITY.md §4.3）
 * 輸出格式：`v1:<base64_iv>:<base64_auth_tag>:<base64_ciphertext>`
 * 每次呼叫強制產生獨立 12-byte 隨機 IV，並支援選擇性 AAD 綁定（建議傳入 `tenantId:orderId`）。
 */
export function encryptPii(plaintext: string, aad?: string): string {
  const env = getEnv();
  const version = env.PII_ENCRYPTION_ACTIVE_VERSION;
  const key = getPiiKeyByVersion(version);
  const iv = crypto.randomBytes(AES_IV_BYTES);

  const cipher = crypto.createCipheriv(AES_ALGORITHM, key, iv, {
    authTagLength: AES_TAG_BYTES,
  });

  if (aad) {
    cipher.setAAD(Buffer.from(aad, 'utf8'));
  }

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${version}:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * 解密 AES-256-GCM 欄位級密文
 * 依據密文前綴版本（v1 / v2）選取對應金鑰並驗證 Auth Tag 與 AAD。
 */
export function decryptPii(payload: string, aad?: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4) {
    throw new Error('無效的加密資料格式');
  }

  const [version, ivB64, tagB64, cipherB64] = parts;
  if (!version || !ivB64 || !tagB64 || cipherB64 === undefined) {
    throw new Error('加密資料欄位不完整');
  }

  const key = getPiiKeyByVersion(version);
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(cipherB64, 'base64');

  if (iv.length !== AES_IV_BYTES || authTag.length !== AES_TAG_BYTES) {
    throw new Error('無效的 IV 或驗證標籤長度');
  }

  const decipher = crypto.createDecipheriv(AES_ALGORITHM, key, iv, {
    authTagLength: AES_TAG_BYTES,
  });

  if (aad) {
    decipher.setAAD(Buffer.from(aad, 'utf8'));
  }
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * 產生高熵公開訂單查詢 Token（144-bit CSPRNG，24 字元 base64url）
 * 對齊 docs/SDD_SECURITY.md §3.1
 */
export function generateOrderToken(): string {
  return crypto.randomBytes(18).toString('base64url');
}

/**
 * 產生一般加密安全隨機 Token（預設 256-bit，供 Refresh Token / Email Verify Token 使用）
 */
export function generateSecureToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

/**
 * 計算字串的 SHA-256 十六進位小寫雜湊（64 字元）
 */
export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

/**
 * 常數時間字串比對（防時序攻擊，供 CRON_SECRET / HMAC 驗簽使用）
 */
export function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * 使用 Argon2id 雜湊使用者密碼
 */
export async function hashPassword(password: string): Promise<string> {
  return argon2Hash(password, ARGON2_OPTIONS);
}

/**
 * 驗證使用者密碼是否與 Argon2id 雜湊相符
 */
export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await argon2Verify(passwordHash, password, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}

/**
 * 遮罩買家真實姓名（對齊 docs/SDD_SECURITY.md §3.2）
 * - 3 字以上：保留首尾字，例：「王小明」→「王*明」、「陳歐陽華」→「陳**華」
 * - 2 字：保留姓氏，例：「王明」→「王*」
 * - 1 字：回傳「*」
 */
export function maskName(name: string): string {
  const trimmed = name.trim();
  const chars = Array.from(trimmed);
  if (chars.length === 0) {
    return '';
  }
  if (chars.length === 1) {
    return '*';
  }
  if (chars.length === 2) {
    return `${chars[0]}*`;
  }
  const first = chars[0] ?? '';
  const last = chars[chars.length - 1] ?? '';
  return `${first}${'*'.repeat(chars.length - 2)}${last}`;
}

/**
 * 遮罩買家手機號碼（對齊 docs/SDD_SECURITY.md §3.2）
 * - 台灣手機 10 碼（09xxxxxxxx）：格式化為 `0912-***-678`
 * - 其他格式：保留前 3 碼與後 3 碼，中間以 `***` 取代
 */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10 && digits.startsWith('09')) {
    return `${digits.slice(0, 4)}-***-${digits.slice(7)}`;
  }
  if (digits.length >= 6) {
    return `${digits.slice(0, 3)}***${digits.slice(-3)}`;
  }
  return '***';
}

/**
 * 遮罩電子郵件地址（例：`alice@example.com` → `a***@example.com`）
 */
export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0) {
    return '***';
  }
  const localPart = trimmed.slice(0, atIndex);
  const domainPart = trimmed.slice(atIndex);
  const visiblePrefix = localPart.length <= 2 ? localPart.slice(0, 1) : localPart.slice(0, 2);
  return `${visiblePrefix}***${domainPart}`;
}
