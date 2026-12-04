import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { LOGGER_REDACT_PATHS } from '@/lib/logger';

describe('SEC-12：Pino 日誌敏感欄位遮罩（Redaction）防外洩 PII／Token（src/lib/logger.ts）', () => {
  it('LOGGER_REDACT_PATHS 應涵蓋所有核心 PII、密碼、Token、帳號與原始明細／對話欄位', () => {
    const requiredFields = [
      'password',
      'accessToken',
      'refreshToken',
      'orderToken',
      'authorization',
      'cookie',
      'buyerName',
      'buyerPhone',
      'buyerAddress',
      'deliveryInfo',
      'email',
      'bankAccount',
      'rawStatementText',
      'rawChatText',
      'req.headers.authorization',
      'req.headers.cookie',
    ];

    for (const field of requiredFields) {
      expect(LOGGER_REDACT_PATHS).toContain(field);
    }
  });

  it('實際寫入含 PII、密碼、JWT、Cookie 與網銀明細之日誌時，輸出絕不可外洩任何明文', () => {
    const chunks: string[] = [];
    const memoryStream = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk.toString('utf8'));
        callback();
      },
    });

    const testLogger = pino(
      {
        level: 'info',
        redact: {
          paths: LOGGER_REDACT_PATHS,
          remove: false,
          censor: '[REDACTED]',
        },
      },
      memoryStream,
    );

    const sensitiveSecrets = {
      password: 'TopSecretPassword!999',
      accessToken: 'eyJhbGciOiJIUzI1NiJ9.secretpayload.signature',
      refreshToken: 'rt_ultra_secret_refresh_token',
      orderToken: 'OrderTokenSecret144BitVal',
      buyerName: '陳大明真實姓名',
      buyerPhone: '0987654321',
      buyerAddress: '台北市大安區忠孝東路四段999號',
      deliveryInfo: '7-11 忠孝門市 0987654321',
      email: 'merchant.secret@hibi.tw',
      bankAccount: '0040123456789012',
      rawStatementText: '2026/12/04 0040123456789012 +1250',
      rawChatText: '小美：草莓大福+2 0987654321',
      authHeader: 'Bearer super-secret-jwt-header',
      cookieHeader: 'hibi_rt=secret-cookie-val',
    };

    testLogger.info(
      {
        password: sensitiveSecrets.password,
        accessToken: sensitiveSecrets.accessToken,
        refreshToken: sensitiveSecrets.refreshToken,
        orderToken: sensitiveSecrets.orderToken,
        buyerName: sensitiveSecrets.buyerName,
        buyerPhone: sensitiveSecrets.buyerPhone,
        buyerAddress: sensitiveSecrets.buyerAddress,
        deliveryInfo: sensitiveSecrets.deliveryInfo,
        email: sensitiveSecrets.email,
        bankAccount: sensitiveSecrets.bankAccount,
        rawStatementText: sensitiveSecrets.rawStatementText,
        rawChatText: sensitiveSecrets.rawChatText,
        nested: {
          buyerPhone: sensitiveSecrets.buyerPhone,
          orderToken: sensitiveSecrets.orderToken,
        },
        req: {
          headers: {
            authorization: sensitiveSecrets.authHeader,
            cookie: sensitiveSecrets.cookieHeader,
          },
        },
        safeField: 'order-12345',
      },
      '測試敏感資料遮罩',
    );

    const rawOutput = chunks.join('');
    expect(rawOutput.length).toBeGreaterThan(0);

    // 確認所有敏感明文皆完全不出現於日誌輸出中
    for (const secretValue of Object.values(sensitiveSecrets)) {
      expect(rawOutput).not.toContain(secretValue);
    }

    const parsed = JSON.parse(rawOutput.trim()) as Record<string, unknown>;
    expect(parsed.password).toBe('[REDACTED]');
    expect(parsed.accessToken).toBe('[REDACTED]');
    expect(parsed.orderToken).toBe('[REDACTED]');
    expect(parsed.buyerName).toBe('[REDACTED]');
    expect(parsed.buyerPhone).toBe('[REDACTED]');
    expect(parsed.bankAccount).toBe('[REDACTED]');
    expect(parsed.rawStatementText).toBe('[REDACTED]');
    expect((parsed.nested as Record<string, unknown>).buyerPhone).toBe('[REDACTED]');
    expect(
      ((parsed.req as Record<string, unknown>).headers as Record<string, unknown>).authorization,
    ).toBe('[REDACTED]');
    expect(parsed.safeField).toBe('order-12345');
  });
});
