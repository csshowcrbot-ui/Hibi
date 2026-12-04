import Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BILLING_CATALOG,
  processVerifiedWebhookEvent,
  verifyStripeWebhookRawBody,
  WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS,
} from '@/lib/billing';
import { resetEnvCacheForTest } from '@/lib/env';
import { AppError } from '@/lib/errors';

const prismaMock = vi.hoisted(() => ({
  auditLog: {
    create: vi.fn(),
  },
  $transaction: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  prisma: prismaMock,
}));

import { POST as webhookPost } from '@/app/api/v1/webhooks/payments/[provider]/route';

const ORIGINAL_ENV = { ...process.env };
const TEST_WEBHOOK_SECRET = 'whsec_test_hibi_stripe_webhook_secret_2026';

describe('SEC-11：Stripe Webhook HMAC-SHA256 驗簽、300 秒防重放與後端權威定價（src/lib/billing.ts）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NODE_ENV = 'test';
    process.env.STRIPE_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
    resetEnvCacheForTest();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    resetEnvCacheForTest();
  });

  it('BILLING_CATALOG 應嚴格鎖定後端權威定價（絕不信任前端金額）', () => {
    expect(BILLING_CATALOG.STARTER_MONTHLY.amountTwd).toBe(590);
    expect(BILLING_CATALOG.STARTER_YEARLY.amountTwd).toBe(5900);
    expect(BILLING_CATALOG.PRO_MONTHLY.amountTwd).toBe(1490);
    expect(BILLING_CATALOG.PRO_YEARLY.amountTwd).toBe(14900);
    expect(BILLING_CATALOG.EARLY_BIRD_YEARLY.amountTwd).toBe(3990);
    expect(BILLING_CATALOG.ADDON_200.amountTwd).toBe(290);
    expect(BILLING_CATALOG.ADDON_200.addonCredits).toBe(200);
    expect(WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS).toBe(300);
  });

  it('合法 HMAC-SHA256 簽章且於 300 秒視窗內之 Stripe Webhook 應通過驗簽並解析事件', () => {
    const payload = JSON.stringify({
      id: 'evt_valid_2026_001',
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_12345',
          metadata: {
            transactionId: 'tx-111',
            tenantId: 'tenant-111',
            itemType: 'ADDON_200',
          },
        },
      },
    });

    const header = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: TEST_WEBHOOK_SECRET,
      timestamp: Math.floor(Date.now() / 1000),
    });

    const verified = verifyStripeWebhookRawBody(payload, header);
    expect(verified).toMatchObject({
      provider: 'stripe',
      providerEventId: 'evt_valid_2026_001',
      eventType: 'checkout.session.completed',
      transactionId: 'tx-111',
      tenantId: 'tenant-111',
      itemType: 'ADDON_200',
      isPaymentSucceeded: true,
    });
  });

  it('Raw Body 遭竄改、簽章無效或時間戳超過 300 秒（重放攻擊）時，必須拋出 400 INVALID_SIGNATURE', () => {
    const payload = JSON.stringify({
      id: 'evt_replay_001',
      object: 'event',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_replay' } },
    });

    // 1. 簽章無效（竄改 Raw Body）
    const validHeader = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: TEST_WEBHOOK_SECRET,
    });
    const tamperedPayload = payload.replace('cs_replay', 'cs_hacked');
    expect(() => verifyStripeWebhookRawBody(tamperedPayload, validHeader)).toThrow(AppError);
    try {
      verifyStripeWebhookRawBody(tamperedPayload, validHeader);
    } catch (err) {
      expect((err as AppError).code).toBe('INVALID_SIGNATURE');
      expect((err as AppError).statusCode).toBe(400);
    }

    // 2. 重放攻擊：時間戳超過 300 秒（305 秒前）
    const expiredTimestamp = Math.floor(Date.now() / 1000) - 305;
    const expiredHeader = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: TEST_WEBHOOK_SECRET,
      timestamp: expiredTimestamp,
    });
    try {
      verifyStripeWebhookRawBody(payload, expiredHeader);
      expect.unreachable('超過 300 秒之重放 Webhook 不應通過驗簽');
    } catch (err) {
      expect((err as AppError).code).toBe('INVALID_SIGNATURE');
      expect((err as AppError).statusCode).toBe(400);
    }

    // 3. 缺失簽章標頭
    try {
      verifyStripeWebhookRawBody(payload, null);
      expect.unreachable('缺少簽章標頭不應通過驗簽');
    } catch (err) {
      expect((err as AppError).code).toBe('INVALID_SIGNATURE');
    }
  });

  it('Webhook 端點遇無效簽章應回 400 INVALID_SIGNATURE 並寫入 WEBHOOK_SIGNATURE_INVALID 審計日誌', async () => {
    prismaMock.auditLog.create.mockResolvedValueOnce({ id: 'audit-sig-invalid' });

    const req = new Request('http://localhost/api/v1/webhooks/payments/stripe', {
      method: 'POST',
      headers: {
        'stripe-signature': 't=1700000000,v1=deadbeef',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: 'evt_forged', type: 'checkout.session.completed' }),
    });

    const res = await webhookPost(req, {
      params: Promise.resolve({ provider: 'stripe' }),
    });

    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: { code: string } };
    expect(json.error.code).toBe('INVALID_SIGNATURE');
    expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'WEBHOOK_SIGNATURE_INVALID',
          status: 'DENIED',
        }),
      }),
    );
  });

  it('相同 providerEventId 重複推送應透過 webhook_events 唯一鍵冪等去重且不重複入帳', async () => {
    prismaMock.$transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        $queryRaw: vi.fn().mockResolvedValue([]), // ON CONFLICT DO NOTHING 回傳空陣列
      }),
    );

    const ack = await processVerifiedWebhookEvent({
      provider: 'stripe',
      providerEventId: 'evt_dup_001',
      eventType: 'checkout.session.completed',
      transactionId: 'tx-1',
      providerTxId: 'cs_1',
      tenantId: 'tenant-1',
      itemType: 'ADDON_200',
      feeTwd: 20,
      isPaymentSucceeded: true,
    });

    expect(ack).toEqual({
      received: true,
      deduplicated: true,
    });
  });
});
