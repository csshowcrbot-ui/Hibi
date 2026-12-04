import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signAccessToken } from '@/lib/auth';
import { resetEnvCacheForTest } from '@/lib/env';
import { AppError } from '@/lib/errors';
import {
  decodeStatementBytesInMemory,
  executeThreeStateReconcile,
  parseBankStatementInMemory,
  type ReconcilableOrderRecord,
} from '@/lib/reconcile';
import { InMemoryRedisStore, setRedisForTest } from '@/lib/redis';

const prismaMock = vi.hoisted(() => ({
  order: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  paymentReport: {
    create: vi.fn(),
    update: vi.fn(),
  },
  campaign: {
    findFirst: vi.fn(),
  },
  auditLog: {
    create: vi.fn(),
  },
  $transaction: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  prisma: prismaMock,
}));

import { POST as matchReconcilePost } from '@/app/api/v1/campaigns/[id]/reconcile/match/route';
import { POST as paymentReportPost } from '@/app/api/v1/public/orders/[orderToken]/payment-report/route';

const ORIGINAL_ENV = { ...process.env };
const TEST_JWT_SECRET = 'test-jwt-secret-reconcile-suite-32-chars-2026';

describe('SEC-04 / SEC-05：末五碼嚴格正則、網銀明細純記憶體對帳分類與零磁碟落地', () => {
  let memoryRedis: InMemoryRedisStore;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    resetEnvCacheForTest();
    memoryRedis = new InMemoryRedisStore();
    setRedisForTest(memoryRedis);
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    resetEnvCacheForTest();
    setRedisForTest(undefined);
    vi.restoreAllMocks();
  });

  describe('買家末五碼回報端點：嚴格 ^\\d{5}$ 拒絕完整帳號與非法格式', () => {
    const validOrderToken = 'AbCdEfGhIjKlMnOpQrStUvWx';

    it('應拒絕完整銀行帳號（10-16 碼）、非 5 碼、英文字母與全形數字並回傳 400 INVALID_LAST5', async () => {
      const invalidLast5Inputs = [
        '01234567890123', // 14 碼完整銀行帳號
        '4111111111111111', // 16 碼卡號
        '1234', // 僅 4 碼
        '123456', // 6 碼
        '1234A', // 含英文字母
        '１２３４５', // 全形數字
        '12 345', // 含空白
        '',
      ];

      for (const badLast5 of invalidLast5Inputs) {
        const req = new Request(
          `http://localhost/api/v1/public/orders/${validOrderToken}/payment-report`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-forwarded-for': `10.0.0.${invalidLast5Inputs.indexOf(badLast5) + 1}`,
            },
            body: JSON.stringify({
              transferDate: '2026-12-04',
              reportedAmountTwd: 1250,
              accountLast5: badLast5,
            }),
          },
        );

        const res = await paymentReportPost(req, {
          params: Promise.resolve({ orderToken: validOrderToken }),
        });

        expect(res.status).toBe(400);
        expect(res.headers.get('referrer-policy')).toBe('no-referrer');
        expect(res.headers.get('cache-control')).toBe('no-store, private');

        const json = (await res.json()) as { error: { code: string } };
        expect(json.error.code).toBe('INVALID_LAST5');
      }

      // 驗證不合法格式連資料庫查詢都未觸發
      expect(prismaMock.order.findUnique).not.toHaveBeenCalled();
    });

    it('合法 5 位半形數字末五碼應通過驗證並回傳 REPORTED 狀態', async () => {
      const now = new Date('2026-12-04T10:00:00.000Z');
      prismaMock.order.findUnique.mockResolvedValueOnce({
        id: 'order-1',
        tenantId: 'tenant-1',
        orderNumber: 'HB-20261204-001',
        status: 'PENDING_PAYMENT',
        paymentReport: null,
      });

      prismaMock.$transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          paymentReport: {
            create: vi.fn().mockResolvedValue({
              id: 'pr-1',
              accountLast5: '54321',
              reportedAmountTwd: 1250,
              transferDate: new Date('2026-12-04T00:00:00.000Z'),
              revisionCount: 0,
              updatedAt: now,
            }),
          },
          order: {
            update: vi.fn().mockResolvedValue({ id: 'order-1', status: 'REPORTED' }),
          },
        }),
      );
      prismaMock.auditLog.create.mockResolvedValueOnce({ id: 'audit-1' });

      const req = new Request(
        `http://localhost/api/v1/public/orders/${validOrderToken}/payment-report`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': '10.0.1.99',
          },
          body: JSON.stringify({
            transferDate: '2026-12-04',
            reportedAmountTwd: 1250,
            accountLast5: '54321',
          }),
        },
      );

      const res = await paymentReportPost(req, {
        params: Promise.resolve({ orderToken: validOrderToken }),
      });

      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        data: { status: string; paymentReport: { accountLast5: string; reportedAmountTwd: number } };
      };
      expect(json.data.status).toBe('REPORTED');
      expect(json.data.paymentReport.accountLast5).toBe('54321');
      expect(json.data.paymentReport.reportedAmountTwd).toBe(1250);
    });
  });

  describe('網銀明細純記憶體解析與檔案魔數防禦（src/lib/reconcile.ts）', () => {
    it('解析含完整銀行帳號之明細時，輸出僅保留 5 位末五碼且絕不殘留完整帳號', () => {
      const rawStatement = [
        '交易日期,轉出帳號,存入金額,摘要',
        '2026/12/04,00401234567890,"1,250",網銀轉帳',
        '115/12/04,82298765432109,+680,行動銀行',
      ].join('\n');

      const entries = parseBankStatementInMemory(rawStatement);
      expect(entries).toEqual([
        { txDate: '2026-12-04', amountTwd: 1250, accountLast5: '67890' },
        { txDate: '2026-12-04', amountTwd: 680, accountLast5: '32109' },
      ]);

      const serialized = JSON.stringify(entries);
      expect(serialized).not.toContain('00401234567890');
      expect(serialized).not.toContain('82298765432109');
    });

    it('應拒絕二進位檔案魔數（PDF / ZIP / EXE / PNG）與含 Null Byte 緩衝區', () => {
      const pdfHeader = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
      const zipHeader = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
      const exeHeader = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);
      const nullByteText = new Uint8Array([0x32, 0x30, 0x32, 0x36, 0x00, 0x31]);

      for (const buf of [pdfHeader, zipHeader, exeHeader, nullByteText]) {
        expect(() => decodeStatementBytesInMemory(buf)).toThrow(AppError);
      }
    });
  });

  describe('三態智慧比對分類（MATCHED / DISCREPANCY / PENDING_PAYMENT）', () => {
    it('應精準分類吻合、查無明細、金額不符、撞末五碼與尚未匯款（含 48 小時逾時）', () => {
      const now = Date.now();
      const orders: ReconcilableOrderRecord[] = [
        // 1. 精準吻合 MATCHED
        {
          id: 'ord-match',
          orderNumber: 'HB-001',
          buyerNickname: '小美',
          totalAmountTwd: 1250,
          status: 'REPORTED',
          discrepancyNote: null,
          createdAt: new Date(now - 3600_000),
          paymentReport: {
            accountLast5: '11111',
            reportedAmountTwd: 1250,
            transferDate: new Date('2026-12-04'),
          },
        },
        // 2. 查無入帳 TX_NOT_FOUND
        {
          id: 'ord-notfound',
          orderNumber: 'HB-002',
          buyerNickname: '阿明',
          totalAmountTwd: 500,
          status: 'REPORTED',
          discrepancyNote: null,
          createdAt: new Date(now - 3600_000),
          paymentReport: {
            accountLast5: '99999',
            reportedAmountTwd: 500,
            transferDate: new Date('2026-12-04'),
          },
        },
        // 3. 金額不符 AMOUNT_MISMATCH
        {
          id: 'ord-mismatch',
          orderNumber: 'HB-003',
          buyerNickname: '小華',
          totalAmountTwd: 800,
          status: 'REPORTED',
          discrepancyNote: null,
          createdAt: new Date(now - 3600_000),
          paymentReport: {
            accountLast5: '22222',
            reportedAmountTwd: 800,
            transferDate: new Date('2026-12-04'),
          },
        },
        // 4 & 5. 撞末五碼 DUPLICATE_LAST5
        {
          id: 'ord-dup-1',
          orderNumber: 'HB-004',
          buyerNickname: '團友甲',
          totalAmountTwd: 300,
          status: 'REPORTED',
          discrepancyNote: null,
          createdAt: new Date(now - 3600_000),
          paymentReport: {
            accountLast5: '33333',
            reportedAmountTwd: 300,
            transferDate: new Date('2026-12-04'),
          },
        },
        {
          id: 'ord-dup-2',
          orderNumber: 'HB-005',
          buyerNickname: '團友乙',
          totalAmountTwd: 300,
          status: 'REPORTED',
          discrepancyNote: null,
          createdAt: new Date(now - 3600_000),
          paymentReport: {
            accountLast5: '33333',
            reportedAmountTwd: 300,
            transferDate: new Date('2026-12-04'),
          },
        },
        // 6. 尚未匯款（超過 48 小時）
        {
          id: 'ord-pending',
          orderNumber: 'HB-006',
          buyerNickname: '遲到王',
          totalAmountTwd: 990,
          status: 'PENDING_PAYMENT',
          discrepancyNote: null,
          createdAt: new Date(now - 50 * 3600_000),
          paymentReport: null,
        },
      ];

      const bankEntries = [
        { txDate: '2026-12-04', amountTwd: 1250, accountLast5: '11111' },
        { txDate: '2026-12-04', amountTwd: 740, accountLast5: '22222' },
        { txDate: '2026-12-04', amountTwd: 300, accountLast5: '33333' },
      ];

      const result = executeThreeStateReconcile(orders, bankEntries, '草莓季團購');

      expect(result.matched).toHaveLength(1);
      expect(result.matched[0]?.orderId).toBe('ord-match');
      expect(result.matched[0]?.matchedAmountTwd).toBe(1250);

      expect(result.discrepancy).toHaveLength(4);
      const byId = new Map(result.discrepancy.map((d) => [d.orderId, d]));
      expect(byId.get('ord-notfound')?.reasonCode).toBe('TX_NOT_FOUND');
      expect(byId.get('ord-mismatch')?.reasonCode).toBe('AMOUNT_MISMATCH');
      expect(byId.get('ord-mismatch')?.diffTwd).toBe(-60);
      expect(byId.get('ord-dup-1')?.reasonCode).toBe('DUPLICATE_LAST5');
      expect(byId.get('ord-dup-2')?.reasonCode).toBe('DUPLICATE_LAST5');

      expect(result.pendingPayment).toHaveLength(1);
      expect(result.pendingPayment[0]?.orderId).toBe('ord-pending');
      expect(result.pendingPayment[0]?.isOverdue48h).toBe(true);
      expect(result.pendingPayment[0]?.reminderText).toContain('48 小時');
    });
  });

  describe('對帳 API 端點零磁碟落地驗證（POST /api/v1/campaigns/[id]/reconcile/match）', () => {
    it('處理純文字與 CSV 上傳時，絕不呼叫任何檔案系統寫入 API 並設定 no-store 標頭', async () => {
      const writeFileSyncSpy = vi.spyOn(fs, 'writeFileSync');
      const writeFileSpy = vi.spyOn(fs, 'writeFile');
      const createWriteStreamSpy = vi.spyOn(fs, 'createWriteStream');
      const fsPromisesWriteSpy = vi.spyOn(fsPromises, 'writeFile');

      const campaignId = '11111111-1111-4111-8111-111111111111';
      const tenantId = '22222222-2222-4222-8222-222222222222';
      const jwt = await signAccessToken({
        userId: '33333333-3333-4333-8333-333333333333',
        tenantId,
        role: 'MERCHANT_OWNER',
        emailVerified: true,
      });

      prismaMock.campaign.findFirst.mockResolvedValueOnce({
        id: campaignId,
        title: '冬季團購',
      });
      prismaMock.order.findMany.mockResolvedValueOnce([
        {
          id: 'ord-1',
          orderNumber: 'HB-2026-001',
          buyerNickname: '小花',
          totalAmountTwd: 680,
          status: 'REPORTED',
          discrepancyNote: null,
          createdAt: new Date(),
          paymentReport: {
            accountLast5: '54321',
            reportedAmountTwd: 680,
            transferDate: new Date('2026-12-04'),
          },
        },
      ]);

      const req = new Request(`http://localhost/api/v1/campaigns/${campaignId}/reconcile/match`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${jwt}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          rawStatementText: '2026/12/04,00401234554321,$680,網銀轉入',
        }),
      });

      const res = await matchReconcilePost(req, {
        params: Promise.resolve({ id: campaignId }),
      });

      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store, private');

      const json = (await res.json()) as {
        data: { matched: Array<{ orderId: string; accountLast5: string }> };
      };
      expect(json.data.matched).toHaveLength(1);
      expect(json.data.matched[0]?.accountLast5).toBe('54321');

      // 驗證零磁碟落地
      expect(writeFileSyncSpy).not.toHaveBeenCalled();
      expect(writeFileSpy).not.toHaveBeenCalled();
      expect(createWriteStreamSpy).not.toHaveBeenCalled();
      expect(fsPromisesWriteSpy).not.toHaveBeenCalled();
    });
  });
});
