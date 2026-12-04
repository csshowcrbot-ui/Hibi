import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../../next.config';
import {
  ApiClientError,
  apiClient,
  clearAccessToken,
  getAccessToken,
  setAccessToken,
} from '@/lib/api-client';

const ROOT_DIR = path.resolve(__dirname, '../..');

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('TASK-302：前端 P01–P11 核心頁面路由、Security Headers 與核心旅程閉環', () => {
  beforeEach(() => {
    clearAccessToken();
  });

  afterEach(() => {
    clearAccessToken();
    vi.unstubAllGlobals();
  });

  it('應完整存在 P01–P11 所有核心頁面與版面殼層檔案', () => {
    const requiredPages = [
      // P01 認證與引導
      'src/app/page.tsx',
      'src/app/auth/register/page.tsx',
      'src/app/auth/login/page.tsx',
      'src/app/auth/verify-email/page.tsx',
      'src/app/onboarding/page.tsx',
      // P02 賣家工作台
      'src/app/app/dashboard/page.tsx',
      // P03 / P04 公開免登入開團下單與查單回報頁
      'src/app/c/[campaignSlug]/page.tsx',
      'src/app/o/[orderToken]/page.tsx',
      // P05 開團管理
      'src/app/app/campaigns/page.tsx',
      'src/app/app/campaigns/new/page.tsx',
      'src/app/app/campaigns/[id]/page.tsx',
      // P06 AI 文案與客服工作室
      'src/app/app/ai-studio/page.tsx',
      // P07 LINE +1 喊單解析工作台
      'src/app/app/campaigns/[id]/parse/page.tsx',
      // P08 末五碼智慧對帳催款面板
      'src/app/app/campaigns/[id]/reconcile/page.tsx',
      // P09 方案訂閱與結帳回跳輪詢
      'src/app/app/billing/page.tsx',
      'src/app/app/billing/result/page.tsx',
      // P10 商家設定與手動匿名化
      'src/app/app/settings/page.tsx',
      // P11 SYS_ADMIN 百萬償債毛利與 FinOps 監控台
      'src/app/admin/finops/page.tsx',
      'src/app/admin/finops/layout.tsx',
    ];

    for (const relPath of requiredPages) {
      const fullPath = path.join(ROOT_DIR, relPath);
      expect(fs.existsSync(fullPath), `缺少頁面檔案：${relPath}`).toBe(true);
    }
  });

  it('SEC-12 / SEC-07：next.config.ts 應強制設定全站安全標頭與 /o/:orderToken 專屬 no-referrer / no-store 標頭', async () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    expect(typeof nextConfig.headers).toBe('function');

    const rules = await nextConfig.headers!();
    const globalRule = rules.find((r) => r.source === '/:path*');
    const orderPageRule = rules.find((r) => r.source === '/o/:path*');
    const orderApiRule = rules.find((r) => r.source === '/api/v1/public/orders/:path*');

    expect(globalRule).toBeDefined();
    const globalMap = new Map(globalRule!.headers.map((h) => [h.key, h.value]));
    expect(globalMap.get('Strict-Transport-Security')).toContain('max-age=63072000');
    expect(globalMap.get('X-Content-Type-Options')).toBe('nosniff');
    expect(globalMap.get('X-Frame-Options')).toBe('DENY');
    expect(globalMap.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(globalMap.get('Permissions-Policy')).toContain('camera=()');

    expect(orderPageRule).toBeDefined();
    const orderPageMap = new Map(orderPageRule!.headers.map((h) => [h.key, h.value]));
    expect(orderPageMap.get('Referrer-Policy')).toBe('no-referrer');
    expect(orderPageMap.get('Cache-Control')).toBe('no-store, private');

    expect(orderApiRule).toBeDefined();
    const orderApiMap = new Map(orderApiRule!.headers.map((h) => [h.key, h.value]));
    expect(orderApiMap.get('Referrer-Policy')).toBe('no-referrer');
    expect(orderApiMap.get('Cache-Control')).toBe('no-store, private');
  });

  it('應完整走通「賣家註冊登入 → 開團 → 買家免登入下單 → 遮罩查單與回報末五碼 → 賣家智慧對帳核銷 → Paywall 升級結帳輪詢」核心旅程閉環', async () => {
    const calls: Array<{ url: string; method: string; headers: Headers; body: string | null }> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === 'string' ? init.body : null;
      calls.push({ url, method, headers, body });

      if (url === '/api/v1/auth/login' && method === 'POST') {
        return makeJsonResponse({
          data: {
            accessToken: 'jwt-memory-token-001',
            expiresInSeconds: 900,
            user: {
              id: 'usr-1',
              role: 'MERCHANT_OWNER',
              tenantId: 'tnt-1',
              emailVerified: true,
              onboardingCompleted: true,
            },
          },
        });
      }

      if (url === '/api/v1/campaigns' && method === 'POST') {
        return makeJsonResponse({
          data: {
            id: 'cmp-1',
            slug: 'hibi-strawberry-2026',
            title: '冬季大湖草莓團',
            status: 'ACTIVE',
            publicUrl: 'https://hibi.tw/c/hibi-strawberry-2026',
          },
        }, 201);
      }

      if (url === '/api/v1/public/campaigns/hibi-strawberry-2026' && method === 'GET') {
        return makeJsonResponse({
          data: {
            campaign: {
              id: 'cmp-1',
              slug: 'hibi-strawberry-2026',
              title: '冬季大湖草莓團',
              description: '產地直送',
              status: 'ACTIVE',
              deadlineAt: '2026-12-31T23:59:59+08:00',
              shippingFeeTwd: 120,
              freeShippingThresholdTwd: 1500,
              paymentInstructions: '中國信託 (822) 轉帳後請回報末五碼',
              items: [
                { id: 'item-1', name: '大湖草莓禮盒', spec: '1斤', priceTwd: 450, remainingStock: 20, sortOrder: 1 },
              ],
            },
            merchant: {
              name: '小日團購',
              contactHandle: '@hibi_shop',
              showBranding: true,
            },
          },
        });
      }

      if (url === '/api/v1/public/campaigns/hibi-strawberry-2026/orders' && method === 'POST') {
        expect(headers.get('Idempotency-Key')).toBeTruthy();
        return makeJsonResponse({
          data: {
            orderId: 'ord-1',
            orderNumber: 'HB202612040001',
            orderToken: 'AbCdEfGhIjKlMnOpQrStUvWx',
            orderQueryUrl: '/o/AbCdEfGhIjKlMnOpQrStUvWx',
            subtotalTwd: 900,
            shippingFeeTwd: 120,
            totalAmountTwd: 1020,
            paymentInstructions: '中國信託 (822) 轉帳後請回報末五碼',
          },
        }, 201);
      }

      if (url === '/api/v1/public/orders/AbCdEfGhIjKlMnOpQrStUvWx' && method === 'GET') {
        return makeJsonResponse({
          data: {
            orderNumber: 'HB202612040001',
            status: 'PENDING_PAYMENT',
            campaignTitle: '冬季大湖草莓團',
            merchantName: '小日團購',
            showBranding: true,
            buyerNickname: '小美',
            buyerNameMasked: '王*美',
            buyerPhoneMasked: '0912-***-678',
            subtotalTwd: 900,
            shippingFeeTwd: 120,
            totalAmountTwd: 1020,
            paymentInstructions: '中國信託 (822) 轉帳後請回報末五碼',
            items: [{ itemName: '大湖草莓禮盒', spec: '1斤', unitPriceTwd: 450, quantity: 2, lineTotalTwd: 900 }],
            paymentReport: null,
            canEditPaymentReport: true,
            createdAt: '2026-12-04T12:00:00Z',
          },
        });
      }

      if (url === '/api/v1/public/orders/AbCdEfGhIjKlMnOpQrStUvWx/payment-report' && method === 'POST') {
        return makeJsonResponse({
          data: {
            orderNumber: 'HB202612040001',
            status: 'REPORTED',
            paymentReport: {
              transferDate: '2026-12-04',
              reportedAmountTwd: 1020,
              accountLast5: '54321',
              revisionCount: 0,
              reportedAt: '2026-12-04T12:05:00Z',
            },
          },
        });
      }

      if (url === '/api/v1/campaigns/cmp-1/reconcile/match' && method === 'POST') {
        expect(headers.get('Authorization')).toBe('Bearer jwt-memory-token-001');
        return makeJsonResponse({
          data: {
            summary: { matchedCount: 1, discrepancyCount: 0, pendingPaymentCount: 0 },
            matched: [
              {
                orderId: 'ord-1',
                orderNumber: 'HB202612040001',
                buyerNickname: '小美',
                expectedAmountTwd: 1020,
                reportedLast5: '54321',
                reportedAmountTwd: 1020,
                bankTxDate: '2026-12-04',
                bankAmountTwd: 1020,
                bankLast5: '54321',
              },
            ],
            discrepancies: [],
            pendingPayment: [],
          },
        });
      }

      if (url === '/api/v1/campaigns/cmp-1/reconcile/confirm' && method === 'POST') {
        return makeJsonResponse({
          data: {
            confirmedCount: 1,
            confirmedOrderIds: ['ord-1'],
            confirmedAt: '2026-12-04T12:10:00Z',
          },
        });
      }

      if (url === '/api/v1/ai/copywriting' && method === 'POST') {
        return makeJsonResponse({
          error: {
            code: 'QUOTA_EXCEEDED',
            message: 'AI 點數額度已用盡，請升級方案或加值點數包',
          },
        }, 402);
      }

      if (url === '/api/v1/billing/checkout' && method === 'POST') {
        return makeJsonResponse({
          data: {
            transactionId: 'tx-1001',
            provider: 'STRIPE',
            checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_123',
            amountTwd: 590,
            expiresAt: '2026-12-04T13:00:00Z',
          },
        });
      }

      if (url === '/api/v1/billing/checkout/tx-1001/status' && method === 'GET') {
        return makeJsonResponse({
          data: {
            transactionId: 'tx-1001',
            itemType: 'STARTER_MONTHLY',
            amountTwd: 590,
            status: 'PAID',
            paidAt: '2026-12-04T12:15:00Z',
            updatedSubscription: {
              planTier: 'STARTER',
              billingCycle: 'MONTHLY',
              status: 'ACTIVE',
              currentPeriodEnd: '2027-01-04T12:15:00Z',
            },
            updatedQuota: {
              planAiRemaining: 300,
              addonAiRemaining: 0,
              planAiTotal: 300,
            },
          },
        });
      }

      throw new Error(`未預期的請求：${method} ${url}`);
    });

    vi.stubGlobal('fetch', fetchMock);

    // 1. 賣家登入並確認 Access Token 僅存記憶體
    const loginRes = await apiClient.auth.login({
      email: 'merchant@hibi.tw',
      password: 'StrongPassword!2026',
    });
    expect(loginRes.data.user.role).toBe('MERCHANT_OWNER');
    expect(getAccessToken()).toBe('jwt-memory-token-001');

    // 2. 賣家建立開團（P05）
    const campaignRes = await apiClient.campaigns.create({
      title: '冬季大湖草莓團',
      deadlineAt: '2026-12-31T23:59:59+08:00',
      shippingFeeTwd: 120,
      freeShippingThresholdTwd: 1500,
      paymentInstructions: '中國信託 (822) 轉帳後請回報末五碼',
      items: [{ name: '大湖草莓禮盒', spec: '1斤', priceTwd: 450, stockLimit: 20 }],
    });
    expect(campaignRes.data.slug).toBe('hibi-strawberry-2026');

    // 3. 買家免登入瀏覽公開開團並下單（P03）
    const publicCampaign = await apiClient.publicApi.getCampaign('hibi-strawberry-2026');
    expect(publicCampaign.data.merchant.showBranding).toBe(true);

    const orderRes = await apiClient.publicApi.createOrder('hibi-strawberry-2026', {
      buyerNickname: '小美',
      buyerName: '王小美',
      buyerPhone: '0912345678',
      deliveryInfo: '台北市大安區測試門市',
      acceptedPrivacy: true,
      items: [{ campaignItemId: 'item-1', quantity: 2 }],
    });
    expect(orderRes.data.orderToken.length).toBeGreaterThanOrEqual(24);
    expect(orderRes.data.totalAmountTwd).toBe(1020);

    // 4. 買家免登入查單（P04 遮罩 PII）與回報末五碼
    const orderDetail = await apiClient.publicApi.getOrder(orderRes.data.orderToken);
    expect(orderDetail.data.buyerPhoneMasked).toBe('0912-***-678');
    expect(orderDetail.data.buyerNameMasked).toBe('王*美');

    const reportRes = await apiClient.publicApi.submitPaymentReport(orderRes.data.orderToken, {
      transferDate: '2026-12-04',
      accountLast5: '54321',
      reportedAmountTwd: 1020,
    });
    expect(reportRes.data.status).toBe('REPORTED');
    expect(reportRes.data.paymentReport.accountLast5).toBe('54321');

    // 5. 賣家智慧對帳與批次核銷（P08）
    const matchRes = await apiClient.reconcile.matchText('cmp-1', {
      rawStatementText: '2026/12/04,轉帳入帳,1020,*****54321',
    });
    expect(matchRes.data.summary.matchedCount).toBe(1);

    const confirmRes = await apiClient.reconcile.confirm('cmp-1', {
      orderIds: ['ord-1'],
    });
    expect(confirmRes.data.confirmedCount).toBe(1);

    // 6. AI 額度耗盡觸發 Paywall（402 QUOTA_EXCEEDED）→ 結帳（P09a）→ 輪詢確認開通（P09b）
    await expect(
      apiClient.ai.generateCopywriting({
        productName: '大湖草莓',
        priceTwd: 450,
        features: '產地直送香甜多汁',
        tone: 'WARM',
        channels: ['LINE_GROUP'],
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof ApiClientError && err.code === 'QUOTA_EXCEEDED' && err.status === 402);

    const checkoutRes = await apiClient.billing.createCheckout({ itemType: 'STARTER_MONTHLY' });
    expect(checkoutRes.data.checkoutUrl).toMatch(/^https:\/\//);

    const statusRes = await apiClient.billing.getCheckoutStatus(checkoutRes.data.transactionId);
    expect(statusRes.data.status).toBe('PAID');
    expect(statusRes.data.updatedSubscription?.planTier).toBe('STARTER');

    // 驗證總計所有閉環請求均已送出
    expect(calls.length).toBe(11);
  });

  it('遇到 401 時應自動以 Single-Flight 靜默換發 Access Token 並重試原請求', async () => {
    setAccessToken('expired-jwt-token');
    let dashboardCalls = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/v1/dashboard/summary') {
        dashboardCalls += 1;
        if (dashboardCalls === 1) {
          return makeJsonResponse({ error: { code: 'UNAUTHORIZED', message: 'Token 已過期' } }, 401);
        }
        return makeJsonResponse({
          data: {
            merchantName: '小日團購',
            planTier: 'FREE',
            emailVerified: true,
            onboardingCompleted: true,
            finopsMode: 'NORMAL',
            metrics: {
              monthlyConfirmedRevenueTwd: 12000,
              activeCampaignsCount: 2,
              pendingPaymentOrdersCount: 3,
              reportedPendingReconcileCount: 1,
            },
            quota: {
              planAiRemaining: 8,
              planAiTotal: 10,
              addonAiRemaining: 0,
              activeCampaignsUsed: 2,
              activeCampaignsLimit: 3,
              monthlyOrdersUsed: 15,
              monthlyOrdersLimit: 50,
            },
            recentCampaigns: [],
          },
        });
      }
      if (url === '/api/v1/auth/refresh') {
        return makeJsonResponse({
          data: { accessToken: 'refreshed-jwt-token-002', expiresInSeconds: 900 },
        });
      }
      throw new Error(`未預期的請求：${url}`);
    });

    vi.stubGlobal('fetch', fetchMock);

    const res = await apiClient.dashboard.getSummary();
    expect(res.data.merchantName).toBe('小日團購');
    expect(getAccessToken()).toBe('refreshed-jwt-token-002');
    expect(dashboardCalls).toBe(2);
  });
});
