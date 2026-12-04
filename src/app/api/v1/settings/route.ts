import { z } from 'zod';
import type {
  ClosedCampaignCleanupItem,
  SettingsResponse,
  UpdateSettingsResponse,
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

const updateSettingsSchema = z
  .object({
    merchantName: z.string().trim().min(1, '商家名稱不可為空').max(60).optional(),
    contactHandle: z.string().trim().max(100).nullable().optional(),
    paymentInstructions: z.string().trim().max(1000).nullable().optional(),
    defaultShippingFeeTwd: z.number().int().min(0).max(99999).optional(),
    defaultFreeShippingTwd: z.number().int().min(0).max(999999).nullable().optional(),
    hideBranding: z.boolean().optional(),
  })
  .strict();

/**
 * GET /api/v1/settings
 * 取得商家設定、品牌浮水印權限與可執行個資匿名化之已結案開團清單（僅限 MERCHANT_OWNER）。
 */
export async function GET(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['MERCHANT_OWNER']);
    const tenantId = requireTenantId(auth);

    const [tenant, subscription, closedCampaigns] = await Promise.all([
      prisma.tenant.findUnique({ where: { id: tenantId } }),
      prisma.subscription.findUnique({ where: { tenantId } }),
      prisma.campaign.findMany({
        where: { tenantId, status: 'CLOSED' },
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          title: true,
          updatedAt: true,
          piiAnonymizedAt: true,
          _count: {
            select: { orders: true },
          },
        },
      }),
    ]);

    if (!tenant) {
      throw new AppError('NOT_FOUND', '找不到對應的商家資料。');
    }

    const canHideBranding = subscription?.planTier === 'PRO' && subscription?.status === 'ACTIVE';

    const closedCampaignsForCleanup: ClosedCampaignCleanupItem[] = closedCampaigns.map((c) => ({
      id: c.id,
      title: c.title,
      closedAt: c.updatedAt.toISOString(),
      orderCount: c._count.orders,
      piiAnonymizedAt: c.piiAnonymizedAt ? c.piiAnonymizedAt.toISOString() : null,
    }));

    const responseData: SettingsResponse = {
      merchantName: tenant.merchantName,
      contactHandle: tenant.contactHandle,
      paymentInstructions: tenant.paymentInstructions,
      defaultShippingFeeTwd: tenant.defaultShippingFeeTwd,
      defaultFreeShippingTwd: tenant.defaultFreeShippingTwd,
      hideBranding: tenant.hideBranding && canHideBranding,
      canHideBranding,
      closedCampaignsForCleanup,
    };

    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}

/**
 * PATCH /api/v1/settings
 * 更新商家基本設定與品牌浮水印開關（hideBranding 僅限有效 Pro 方案啟用）。
 */
export async function PATCH(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['MERCHANT_OWNER']);
    const tenantId = requireTenantId(auth);

    const rawBody: unknown = await request.json();
    const input = updateSettingsSchema.parse(rawBody);

    if (input.hideBranding === true) {
      const subscription = await prisma.subscription.findUnique({
        where: { tenantId },
        select: { planTier: true, status: true },
      });
      if (!subscription || subscription.planTier !== 'PRO' || subscription.status !== 'ACTIVE') {
        throw new AppError(
          'PLAN_UPGRADE_REQUIRED',
          '隱藏「Powered by Hibi」品牌浮水印為 Pro 方案專屬功能，請先升級方案。',
        );
      }
    }

    const updated = await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        ...(input.merchantName !== undefined ? { merchantName: input.merchantName } : {}),
        ...(input.contactHandle !== undefined ? { contactHandle: input.contactHandle } : {}),
        ...(input.paymentInstructions !== undefined
          ? { paymentInstructions: input.paymentInstructions }
          : {}),
        ...(input.defaultShippingFeeTwd !== undefined
          ? { defaultShippingFeeTwd: input.defaultShippingFeeTwd }
          : {}),
        ...(input.defaultFreeShippingTwd !== undefined
          ? { defaultFreeShippingTwd: input.defaultFreeShippingTwd }
          : {}),
        ...(input.hideBranding !== undefined ? { hideBranding: input.hideBranding } : {}),
      },
    });

    await writeAuditLog({
      tenantId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'TENANT_SETTINGS_UPDATED',
      resourceType: 'TENANT',
      resourceId: tenantId,
      severity: 'INFO',
      ipAddress,
      requestId,
      httpMethod: 'PATCH',
      endpoint: '/api/v1/settings',
      userAgent: request.headers.get('user-agent'),
      metadata: {
        updatedFields: Object.keys(input),
      },
    });

    const responseData: UpdateSettingsResponse = {
      tenant: {
        id: updated.id,
        merchantName: updated.merchantName,
        contactHandle: updated.contactHandle,
        paymentInstructions: updated.paymentInstructions,
        defaultShippingFeeTwd: updated.defaultShippingFeeTwd,
        defaultFreeShippingTwd: updated.defaultFreeShippingTwd,
        hideBranding: updated.hideBranding,
        onboardingCompletedAt: updated.onboardingCompletedAt
          ? updated.onboardingCompletedAt.toISOString()
          : null,
      },
    };

    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
