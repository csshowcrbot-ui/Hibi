import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEnvCacheForTest } from '@/lib/env';

const privacyMock = vi.hoisted(() => ({
  anonymizeExpiredBuyerPii: vi.fn(),
}));

vi.mock('@/lib/privacy', () => privacyMock);

import { POST as cronAnonymizePost } from '@/app/api/v1/cron/anonymize/route';

const ORIGINAL_ENV = { ...process.env };
const TEST_CRON_SECRET = 'super-secret-cron-bearer-token-at-least-32-chars-2026';

describe('SEC-12：Cron 180 天匿名化端點 CRON_SECRET 強制驗證（src/app/api/v1/cron/anonymize/route.ts）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NODE_ENV = 'test';
    process.env.CRON_SECRET = TEST_CRON_SECRET;
    resetEnvCacheForTest();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    resetEnvCacheForTest();
  });

  it('缺失 Authorization 標頭、格式非 Bearer 或密鑰錯誤時，一律回傳 401 UNAUTHORIZED 且不執行匿名化', async () => {
    const unauthorizedHeaders: Array<Record<string, string>> = [
      {},
      { authorization: '' },
      { authorization: `Basic ${TEST_CRON_SECRET}` },
      { authorization: 'Bearer wrong-short-secret' },
      { authorization: `Bearer ${'x'.repeat(TEST_CRON_SECRET.length)}` },
    ];

    for (const headers of unauthorizedHeaders) {
      const req = new Request('http://localhost/api/v1/cron/anonymize', {
        method: 'POST',
        headers,
      });

      const res = await cronAnonymizePost(req);
      expect(res.status).toBe(401);
      const json = (await res.json()) as { error: { code: string } };
      expect(json.error.code).toBe('UNAUTHORIZED');
    }

    expect(privacyMock.anonymizeExpiredBuyerPii).not.toHaveBeenCalled();
  });

  it('提供正確 Authorization: Bearer <CRON_SECRET> 時，應回傳 200 並執行匿名化排程', async () => {
    const expectedSummary = {
      retentionDays: 180,
      cutoffIso: '2026-06-07T00:00:00.000Z',
      anonymizedCampaignCount: 2,
      anonymizedOrderCount: 15,
      executedAt: '2026-12-04T00:00:00.000Z',
    };
    privacyMock.anonymizeExpiredBuyerPii.mockResolvedValueOnce(expectedSummary);

    const req = new Request('http://localhost/api/v1/cron/anonymize', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${TEST_CRON_SECRET}`,
        'x-forwarded-for': '127.0.0.1',
      },
    });

    const res = await cronAnonymizePost(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: typeof expectedSummary };
    expect(json.data).toEqual(expectedSummary);
    expect(privacyMock.anonymizeExpiredBuyerPii).toHaveBeenCalledTimes(1);
  });
});
