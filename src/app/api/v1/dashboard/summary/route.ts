import type {
  ActiveCampaignOverviewItem,
  CampaignStatus,
  DashboardSummaryResponse,
  FinopsKillSwitchMode,
  PlanTier,
  SubscriptionStatus,
} from '@contracts/types/api';
import { requireAuth, requireRole, requireTenantId } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

/**
 * GET /api/v1/dashboard/summary
 * 商家工作台首頁總覽：彙總自身租戶訂單金額、配額餘額、訂閱狀態、FinOps 狀態與進行中開團清單。
 */
export async function GET(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['MERCHANT_OWNER', 'MERCHANT_STAFF']);
    const tenantId = requireTenantId(auth);

    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));

    const [
      orders,
      monthlyOrderCount,
      subscription,
      quotaBalance,
      finopsConfig,
      campaigns,
    ] = await Promise.all([
      prisma.order.findMany({
        where: { tenantId },
        select: {
          status: true,
          totalAmountTwd: true,
        },
      }),
      prisma.order.count({
        where: {
          tenantId,
          createdAt: { gte: monthStart },
          status: { not: 'CANCELLED' },
        },
      }),
      prisma.subscription.findUnique({
        where: { tenantId },
      }),
      prisma.quotaBalance.findUnique({
        where: { tenantId },
      }),
      prisma.finopsConfig.findUnique({
        where: { id: 1 },
      }),
      prisma.campaign.findMany({
        where: {
          tenantId,
          status: 'OPEN',
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          slug: true,
          title: true,
          status: true,
          closesAt: true,
          orders: {
            select: {
              status: true,
            },
          },
        },
      }),
    ]);

    let totalOrders = 0;
    let estimatedRevenueTwd = 0;
    let reconciledRevenueTwd = 0;
    let pendingCollectionTwd = 0;

    for (const order of orders) {
      if (order.status === 'CANCELLED') {
        continue;
      }
      totalOrders += 1;
      estimatedRevenueTwd += order.totalAmountTwd;
      if (order.status === 'PAID') {
        reconciledRevenueTwd += order.totalAmountTwd;
      } else {
        pendingCollectionTwd += order.totalAmountTwd;
      }
    }

    const planAiLimit = quotaBalance?.planAiLimit ?? 10;
    const planAiRemaining = quotaBalance?.planAiRemaining ?? 10;
    const addonAiRemaining = quotaBalance?.addonAiRemaining ?? 0;

    const activeCampaignList: ActiveCampaignOverviewItem[] = campaigns.map((c) => {
      const validOrders = c.orders.filter((o) => o.status !== 'CANCELLED');
      const pendingReconcileCount = validOrders.filter(
        (o) => o.status === 'REPORTED' || o.status === 'DISCREPANCY',
      ).length;

      return {
        id: c.id,
        slug: c.slug,
        title: c.title,
        status: c.status as CampaignStatus,
        closesAt: c.closesAt ? c.closesAt.toISOString() : null,
        orderCount: validOrders.length,
        pendingReconcileCount,
      };
    });

    const responseData: DashboardSummaryResponse = {
      summary: {
        totalOrders,
        estimatedRevenueTwd,
        reconciledRevenueTwd,
        pendingCollectionTwd,
      },
      quota: {
        planTier: (subscription?.planTier as PlanTier) ?? 'FREE',
        aiUsed: Math.max(0, planAiLimit - planAiRemaining),
        aiLimit: planAiLimit,
        planAiRemaining,
        addonCredits: addonAiRemaining,
        activeCampaigns: campaigns.length,
        campaignLimit: quotaBalance?.activeCampaignLimit ?? 1,
        monthlyOrders: monthlyOrderCount,
        monthlyOrderLimit: quotaBalance?.monthlyOrderLimit ?? 30,
        periodResetAt: quotaBalance?.periodResetAt
          ? quotaBalance.periodResetAt.toISOString()
          : null,
      },
      subscriptionStatus: (subscription?.status as SubscriptionStatus) ?? 'ACTIVE',
      gracePeriodEndsAt: subscription?.gracePeriodEndsAt
        ? subscription.gracePeriodEndsAt.toISOString()
        : null,
      finopsMode: (finopsConfig?.killSwitchMode as FinopsKillSwitchMode) ?? 'NORMAL',
      activeCampaignList,
    };

    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
