import type {
  AdminFinopsOverviewResponse,
  AdminTopTenantUsageDto,
  PlanTier,
} from '@contracts/types/api';
import { requireAuth, requireRole } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import { getDailyAiCostUsd, getFinopsConfig, getUtcDateKey } from '@/lib/finops';

const PAYMENT_GATEWAY_FEE_RATE = 0.03;
const STARTER_MRR_TWD = 590;
const PRO_MRR_TWD = 1490;
const EARLY_BIRD_MONTHLY_EQUIV_TWD = Math.round(3990 / 12);

function parsePlanTier(raw: string | undefined | null): PlanTier {
  if (raw === 'STARTER' || raw === 'PRO') {
    return raw;
  }
  return 'FREE';
}

/**
 * GET /api/v1/admin/finops/overview
 * 取得百萬償債進度、MRR、毛利率與今日 AI 成本監控（P11，限 SYS_ADMIN，零買家 PII）
 */
export async function GET(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['SYS_ADMIN']);

    const dateKey = getUtcDateKey();
    const startOfDay = new Date(`${dateKey}T00:00:00.000Z`);
    const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);

    const [
      config,
      todayCostUsd,
      paidTransactionsAgg,
      totalAiCostAgg,
      activeSubscriptions,
      todayUsageByTenant,
    ] = await Promise.all([
      getFinopsConfig(),
      getDailyAiCostUsd(dateKey),
      prisma.billingTransaction.aggregate({
        _sum: { amountTwd: true },
        where: { status: 'PAID' },
      }),
      prisma.aiGeneration.aggregate({
        _sum: { estimatedCostUsd: true },
        where: { status: 'SUCCESS' },
      }),
      prisma.subscription.findMany({
        where: {
          status: 'ACTIVE',
          planTier: { in: ['STARTER', 'PRO'] },
        },
        select: {
          planTier: true,
          billingCycle: true,
        },
      }),
      prisma.aiGeneration.groupBy({
        by: ['tenantId'],
        where: {
          createdAt: {
            gte: startOfDay,
            lt: endOfDay,
          },
        },
        _count: { id: true },
        _sum: { estimatedCostUsd: true },
        orderBy: {
          _sum: { estimatedCostUsd: 'desc' },
        },
        take: 10,
      }),
    ]);

    const totalRevenueTwd = Number(paidTransactionsAgg._sum.amountTwd ?? 0);
    const totalAiCostUsd = Number(totalAiCostAgg._sum.estimatedCostUsd ?? 0);
    const totalAiCostTwd = Math.round(totalAiCostUsd * config.usdToTwdRate);
    const gatewayFeeTwd = Math.round(totalRevenueTwd * PAYMENT_GATEWAY_FEE_RATE);
    const cumulativeNetProfitTwd = Math.max(0, totalRevenueTwd - gatewayFeeTwd - totalAiCostTwd);
    const debtPercent =
      config.debtTargetTwd > 0
        ? Math.min(100, Number(((cumulativeNetProfitTwd / config.debtTargetTwd) * 100).toFixed(2)))
        : 0;

    let starterCount = 0;
    let proCount = 0;
    let earlyBirdCount = 0;

    for (const sub of activeSubscriptions) {
      if (sub.billingCycle === 'EARLY_BIRD') {
        earlyBirdCount += 1;
      } else if (sub.planTier === 'PRO') {
        proCount += 1;
      } else if (sub.planTier === 'STARTER') {
        starterCount += 1;
      }
    }

    const mrrTwd =
      starterCount * STARTER_MRR_TWD +
      proCount * PRO_MRR_TWD +
      earlyBirdCount * EARLY_BIRD_MONTHLY_EQUIV_TWD;

    const grossMarginPercent =
      totalRevenueTwd > 0
        ? Number(((cumulativeNetProfitTwd / totalRevenueTwd) * 100).toFixed(2))
        : 100;

    // 查詢 Top 10 耗用租戶之方案與限流狀態（嚴禁查詢或回傳商家姓名/電話等 PII）
    const topTenantIds = todayUsageByTenant.map((item) => item.tenantId);
    const [tenantRows, subRows] =
      topTenantIds.length > 0
        ? await Promise.all([
            prisma.tenant.findMany({
              where: { id: { in: topTenantIds } },
              select: { id: true, aiThrottledUntil: true },
            }),
            prisma.subscription.findMany({
              where: { tenantId: { in: topTenantIds } },
              select: { tenantId: true, planTier: true },
            }),
          ])
        : [[], []];

    const tenantMap = new Map(tenantRows.map((t) => [t.id, t]));
    const subMap = new Map(subRows.map((s) => [s.tenantId, parsePlanTier(s.planTier)]));
    const nowMs = Date.now();

    const topTenantsToday: AdminTopTenantUsageDto[] = todayUsageByTenant.map((row) => {
      const tenant = tenantMap.get(row.tenantId);
      const throttledUntil = tenant?.aiThrottledUntil ?? null;
      const isThrottled = throttledUntil !== null && throttledUntil.getTime() > nowMs;
      return {
        tenantId: row.tenantId,
        planTier: subMap.get(row.tenantId) ?? 'FREE',
        callCount: row._count.id,
        costUsd: Number(Number(row._sum.estimatedCostUsd ?? 0).toFixed(6)),
        isThrottled,
        aiThrottledUntil: isThrottled && throttledUntil ? throttledUntil.toISOString() : null,
      };
    });

    const responseData: AdminFinopsOverviewResponse = {
      debtProgress: {
        targetTwd: config.debtTargetTwd,
        cumulativeNetProfitTwd,
        percent: debtPercent,
      },
      financial: {
        mrrTwd,
        paidTenants: {
          starter: starterCount,
          pro: proCount,
          earlyBird: earlyBirdCount,
        },
        grossMarginPercent,
      },
      aiCostToday: {
        usd: Number(todayCostUsd.toFixed(6)),
        twd: Number((todayCostUsd * config.usdToTwdRate).toFixed(2)),
        dailyWarnCapUsd: config.dailyWarnCapUsd,
        dailyEmergencyCapUsd: config.dailyEmergencyCapUsd,
      },
      killSwitchMode: config.killSwitchMode,
      topTenantsToday,
    };

    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
