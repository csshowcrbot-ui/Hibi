import type {
  OrderStatus,
  PublicOrderDetailResponse,
} from '@contracts/types/api';
import { getClientIp, writeAuditLog } from '@/lib/auth';
import { buildPiiAad, decryptPii, maskName, sha256Hex } from '@/lib/crypto';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import {
  assertPublicNotBanned,
  enforceRateLimit,
  recordPublicNotFound,
} from '@/lib/rate-limit';

const ORDER_PRIVACY_HEADERS: HeadersInit = {
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store, private',
};

interface RouteContext {
  params: Promise<{ orderToken: string }>;
}

/**
 * GET /api/v1/public/orders/[orderToken]
 * 公開訂單查詢端點（憑 144-bit 高熵 Token）：
 * - 統一 404 防列舉 + 連續 10 次無效 Token 查詢觸發 15 分鐘懲罰性限流
 * - 強制附加 Referrer-Policy: no-referrer 與 Cache-Control: no-store, private
 * - 買家個資僅回傳遮罩值，嚴禁回傳完整姓名、手機或收件地址
 */
export async function GET(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    await assertPublicNotBanned('order', ipAddress);
    await enforceRateLimit({
      key: `rl:pub_ord_get:${ipAddress}`,
      limit: 60,
      windowSeconds: 60,
    });

    const { orderToken } = await context.params;
    const trimmedToken = orderToken.trim();

    if (trimmedToken.length < 16 || trimmedToken.length > 128) {
      const banned = await recordPublicNotFound('order', ipAddress);
      if (banned) {
        await writeAuditLog({
          actorRole: 'PUBLIC_BUYER',
          action: 'PUBLIC_ORDER_ENUMERATION_BLOCKED',
          status: 'DENIED',
          resourceType: 'ORDER',
          severity: 'WARN',
          ipAddress,
          requestId,
          httpMethod: 'GET',
          endpoint: '/api/v1/public/orders/[orderToken]',
          userAgent: request.headers.get('user-agent'),
        });
      }
      throw new AppError('ORDER_NOT_FOUND', '找不到指定的訂單。');
    }

    const tokenHash = sha256Hex(trimmedToken);
    const order = await prisma.order.findUnique({
      where: { orderTokenHash: tokenHash },
      include: {
        campaign: {
          select: {
            title: true,
            paymentInstructionsOverride: true,
          },
        },
        tenant: {
          select: {
            merchantName: true,
            paymentInstructions: true,
            hideBranding: true,
            subscription: {
              select: {
                planTier: true,
                status: true,
              },
            },
          },
        },
        items: true,
        paymentReport: true,
      },
    });

    if (!order) {
      const banned = await recordPublicNotFound('order', ipAddress);
      if (banned) {
        await writeAuditLog({
          actorRole: 'PUBLIC_BUYER',
          action: 'PUBLIC_ORDER_ENUMERATION_BLOCKED',
          status: 'DENIED',
          resourceType: 'ORDER',
          severity: 'WARN',
          ipAddress,
          requestId,
          httpMethod: 'GET',
          endpoint: '/api/v1/public/orders/[orderToken]',
          userAgent: request.headers.get('user-agent'),
        });
      }
      throw new AppError('ORDER_NOT_FOUND', '找不到指定的訂單。');
    }

    let buyerNameMasked: string | null = null;
    if (order.buyerNameEnc) {
      try {
        const plainName = decryptPii(order.buyerNameEnc, buildPiiAad(order.tenantId, order.id));
        buyerNameMasked = maskName(plainName);
      } catch {
        buyerNameMasked = '***';
      }
    }

    const canHideBranding =
      order.tenant.hideBranding &&
      order.tenant.subscription?.planTier === 'PRO' &&
      order.tenant.subscription?.status === 'ACTIVE';

    const responseData: PublicOrderDetailResponse = {
      orderNumber: order.orderNumber,
      campaignTitle: order.campaign.title,
      merchantName: order.tenant.merchantName,
      showBranding: !canHideBranding,
      status: order.status as OrderStatus,
      items: order.items.map((it) => ({
        id: it.id,
        campaignItemId: it.campaignItemId,
        itemNameSnapshot: it.itemNameSnapshot,
        variant: it.variant,
        unitPriceTwd: it.unitPriceTwd,
        quantity: it.quantity,
        lineTotalTwd: it.lineTotalTwd,
      })),
      subtotalTwd: order.subtotalTwd,
      shippingFeeTwd: order.shippingFeeTwd,
      totalAmountTwd: order.totalAmountTwd,
      buyerNickname: order.buyerNickname,
      buyerNameMasked,
      buyerPhoneMasked: order.buyerPhoneMasked,
      paymentInstructions:
        order.campaign.paymentInstructionsOverride ?? order.tenant.paymentInstructions,
      paymentReport: order.paymentReport
        ? {
            accountLast5: order.paymentReport.accountLast5,
            reportedAmountTwd: order.paymentReport.reportedAmountTwd,
            transferDate: order.paymentReport.transferDate.toISOString().slice(0, 10),
            revisionCount: order.paymentReport.revisionCount,
            updatedAt: order.paymentReport.updatedAt.toISOString(),
          }
        : null,
      discrepancyNote: order.discrepancyNote,
      createdAt: order.createdAt.toISOString(),
    };

    return jsonSuccess(responseData, {
      status: 200,
      requestId,
      headers: ORDER_PRIVACY_HEADERS,
    });
  } catch (err) {
    return jsonError(err, { requestId, headers: ORDER_PRIVACY_HEADERS });
  }
}
