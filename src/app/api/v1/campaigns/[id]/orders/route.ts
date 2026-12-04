import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import type {
  CampaignOrdersResponse,
  MerchantOrderListItem,
  OrderSource,
  OrderStatus,
} from '@contracts/types/api';
import {
  getClientIp,
  requireAuth,
  requireRole,
  requireTenantId,
  writeAuditLog,
} from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const uuidSchema = z.string().uuid('無效的開團 ID');

const ALLOWED_ORDER_STATUSES = new Set<string>([
  'PENDING_PAYMENT',
  'REPORTED',
  'DISCREPANCY',
  'PAID',
  'CANCELLED',
]);

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/v1/campaigns/[id]/orders
 * 取得指定開團的訂單清單（強制驗證租戶歸屬、支援狀態與關鍵字搜尋、手機維持遮罩呈現）。
 */
export async function GET(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['MERCHANT_OWNER', 'MERCHANT_STAFF']);
    const tenantId = requireTenantId(auth);

    const { id } = await context.params;
    const campaignId = uuidSchema.parse(id);

    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { id: true, tenantId: true },
    });

    if (!campaign || campaign.tenantId !== tenantId) {
      if (campaign && campaign.tenantId !== tenantId) {
        await writeAuditLog({
          tenantId,
          actorUserId: auth.userId,
          actorRole: auth.role,
          action: 'ACCESS_DENIED_CROSS_TENANT',
          status: 'DENIED',
          resourceType: 'CAMPAIGN',
          resourceId: campaignId,
          severity: 'WARN',
          ipAddress,
          requestId,
          httpMethod: 'GET',
          endpoint: `/api/v1/campaigns/${campaignId}/orders`,
          userAgent: request.headers.get('user-agent'),
        });
      }
      throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
    }

    const url = new URL(request.url);
    const statusParam = url.searchParams.get('status');
    const searchParam = url.searchParams.get('search')?.trim();
    const pageRaw = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
    const pageSizeRaw = Number.parseInt(url.searchParams.get('pageSize') ?? '20', 10);

    const page = Number.isNaN(pageRaw) || pageRaw < 1 ? 1 : pageRaw;
    const pageSize =
      Number.isNaN(pageSizeRaw) || pageSizeRaw < 1 ? 20 : Math.min(pageSizeRaw, 100);

    const where: Prisma.OrderWhereInput = {
      tenantId,
      campaignId,
      ...(statusParam && ALLOWED_ORDER_STATUSES.has(statusParam) ? { status: statusParam } : {}),
      ...(searchParam
        ? {
            OR: [
              { orderNumber: { contains: searchParam, mode: 'insensitive' } },
              { buyerNickname: { contains: searchParam, mode: 'insensitive' } },
              {
                paymentReport: {
                  is: { accountLast5: { contains: searchParam } },
                },
              },
            ],
          }
        : {}),
    };

    const [total, orders] = await Promise.all([
      prisma.order.count({ where }),
      prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          paymentReport: {
            select: { accountLast5: true },
          },
        },
      }),
    ]);

    const items: MerchantOrderListItem[] = orders.map((order) => ({
      id: order.id,
      orderNumber: order.orderNumber,
      source: order.source as OrderSource,
      buyerNickname: order.buyerNickname,
      buyerPhoneMasked: order.buyerPhoneMasked,
      subtotalTwd: order.subtotalTwd,
      shippingFeeTwd: order.shippingFeeTwd,
      totalAmountTwd: order.totalAmountTwd,
      status: order.status as OrderStatus,
      accountLast5: order.paymentReport?.accountLast5 ?? null,
      discrepancyNote: order.discrepancyNote,
      createdAt: order.createdAt.toISOString(),
    }));

    const responseData: CampaignOrdersResponse = { items };
    return jsonSuccess(responseData, {
      status: 200,
      requestId,
      pagination: { page, pageSize, total },
    });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
