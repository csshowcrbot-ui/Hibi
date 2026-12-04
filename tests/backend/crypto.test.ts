import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildPiiAad,
  decryptPii,
  encryptPii,
  generateOrderToken,
  generateSecureToken,
  hashPassword,
  maskEmail,
  maskName,
  maskPhone,
  sha256Hex,
  timingSafeCompare,
  verifyPassword,
} from '@/lib/crypto';
import { resetEnvCacheForTest } from '@/lib/env';

const ORIGINAL_ENV = { ...process.env };

function makeAes256KeyBase64(): string {
  return crypto.randomBytes(32).toString('base64');
}

describe('SEC-03 / SEC-06：AES-256-GCM 欄位級加密、金鑰輪替與高熵 Token（src/lib/crypto.ts）', () => {
  const keyV1 = makeAes256KeyBase64();
  const keyV2 = makeAes256KeyBase64();

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.PII_ENCRYPTION_ACTIVE_VERSION = 'v1';
    process.env.PII_ENCRYPTION_KEY_V1 = keyV1;
    delete process.env.PII_ENCRYPTION_KEY_V2;
    resetEnvCacheForTest();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    resetEnvCacheForTest();
  });

  it('應使用 AES-256-GCM 加密 PII 並產出 v1:<iv>:<tag>:<cipher> 格式且每次產生獨立隨機 IV', () => {
    const aad = buildPiiAad('tenant-111', 'order-222');
    const plaintext = '王小明 / 0912345678 / 台北市信義區松仁路100號';

    const cipher1 = encryptPii(plaintext, aad);
    const cipher2 = encryptPii(plaintext, aad);

    expect(cipher1).not.toBe(cipher2);
    expect(cipher1).not.toContain('王小明');
    expect(cipher1).not.toContain('0912345678');

    const parts1 = cipher1.split(':');
    const parts2 = cipher2.split(':');
    expect(parts1).toHaveLength(4);
    expect(parts1[0]).toBe('v1');
    expect(parts1[1]).not.toBe(parts2[1]); // 獨立 96-bit IV
    expect(Buffer.from(parts1[1]!, 'base64')).toHaveLength(12);
    expect(Buffer.from(parts1[2]!, 'base64')).toHaveLength(16);

    expect(decryptPii(cipher1, aad)).toBe(plaintext);
    expect(decryptPii(cipher2, aad)).toBe(plaintext);
  });

  it('AAD 不符、跨列密文置換或 Auth Tag／密文遭竄改時，解密必須失敗', () => {
    const aadOrderA = buildPiiAad('tenant-aaa', 'order-001');
    const aadOrderB = buildPiiAad('tenant-aaa', 'order-002');
    const aadOtherTenant = buildPiiAad('tenant-bbb', 'order-001');

    const encrypted = encryptPii('0988123456', aadOrderA);

    // 跨訂單置換攻擊
    expect(() => decryptPii(encrypted, aadOrderB)).toThrow();
    // 跨租戶置換攻擊
    expect(() => decryptPii(encrypted, aadOtherTenant)).toThrow();
    // 省略 AAD 攻擊
    expect(() => decryptPii(encrypted)).toThrow();

    // 竄改 Auth Tag
    const [ver, iv, tag, body] = encrypted.split(':');
    const tamperedTagBuf = Buffer.from(tag!, 'base64');
    tamperedTagBuf[0] = (tamperedTagBuf[0]! ^ 0xff) & 0xff;
    const tamperedTagPayload = `${ver}:${iv}:${tamperedTagBuf.toString('base64')}:${body}`;
    expect(() => decryptPii(tamperedTagPayload, aadOrderA)).toThrow();

    // 竄改密文本體
    const tamperedBodyBuf = Buffer.from(body!, 'base64');
    tamperedBodyBuf[0] = (tamperedBodyBuf[0]! ^ 0x01) & 0xff;
    const tamperedBodyPayload = `${ver}:${iv}:${tag}:${tamperedBodyBuf.toString('base64')}`;
    expect(() => decryptPii(tamperedBodyPayload, aadOrderA)).toThrow();

    // 格式錯誤
    expect(() => decryptPii('invalid-payload', aadOrderA)).toThrow();
  });

  it('金鑰輪替至 v2 後，應以 v2 加密新資料並向下相容解密舊 v1 密文', () => {
    const aad = buildPiiAad('tenant-rot', 'order-rot');
    const v1Cipher = encryptPii('舊版本買家個資', aad);
    expect(v1Cipher.startsWith('v1:')).toBe(true);

    // 切換啟動版本為 v2，同時保留 v1 金鑰供歷史資料解密
    process.env.PII_ENCRYPTION_ACTIVE_VERSION = 'v2';
    process.env.PII_ENCRYPTION_KEY_V2 = keyV2;
    resetEnvCacheForTest();

    const v2Cipher = encryptPii('新版本買家個資', aad);
    expect(v2Cipher.startsWith('v2:')).toBe(true);

    expect(decryptPii(v1Cipher, aad)).toBe('舊版本買家個資');
    expect(decryptPii(v2Cipher, aad)).toBe('新版本買家個資');
  });

  it('高熵 orderToken 應達 >=144-bit（24 字元 base64url）且 SHA-256 雜湊為 64 碼十六進位', () => {
    const tokens = new Set<string>();
    for (let i = 0; i < 100; i += 1) {
      const token = generateOrderToken();
      expect(token).toMatch(/^[A-Za-z0-9_-]{24}$/);
      // 18 bytes = 144 bits
      expect(Buffer.from(token, 'base64url').byteLength).toBeGreaterThanOrEqual(18);
      tokens.add(token);
    }
    expect(tokens.size).toBe(100);

    const sampleToken = generateOrderToken();
    const hash = sha256Hex(sampleToken);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(sha256Hex(sampleToken));
    expect(hash).not.toBe(sha256Hex(generateOrderToken()));

    const secureToken = generateSecureToken(32);
    expect(Buffer.from(secureToken, 'base64url').byteLength).toBe(32);
  });

  it('timingSafeCompare 應正確比對相等與不相等字串（含不同長度）', () => {
    expect(timingSafeCompare('secret-token-123', 'secret-token-123')).toBe(true);
    expect(timingSafeCompare('secret-token-123', 'secret-token-124')).toBe(false);
    expect(timingSafeCompare('short', 'much-longer-secret')).toBe(false);
  });

  it('Argon2id 密碼雜湊應產出 $argon2id$ 並正確驗證真偽密碼', async () => {
    const rawPassword = 'HibiSecure!2026#Password';
    const hashed = await hashPassword(rawPassword);

    expect(hashed.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hashed, rawPassword)).toBe(true);
    expect(await verifyPassword(hashed, 'WrongPassword!2026#')).toBe(false);
    expect(await verifyPassword('corrupted-hash-value', rawPassword)).toBe(false);
  });

  it('PII 遮罩函式應正確遮蔽姓名、台灣手機與 Email', () => {
    expect(maskName('王小明')).toBe('王*明');
    expect(maskName('王明')).toBe('王*');
    expect(maskName('王')).toBe('*');
    expect(maskPhone('0912345678')).toBe('0912-***-678');
    expect(maskPhone('0912-345-678')).toBe('0912-***-678');
    expect(maskEmail('alice@example.com')).toBe('al***@example.com');
  });
});
