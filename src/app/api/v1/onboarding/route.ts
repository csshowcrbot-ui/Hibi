import { z } from 'zod';
import type { OnboardingResponse } from '@contracts/types/api';
import {
  getClientIp,
  requireAuth,
  requireRole,
  requireTenantId,
  writeAuditLog,
} from '@/lib/auth';
import { prisma } from '@/lib/db';
import { generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const onboardingBodySchema = z
  .object({
    merchantName: z.string().trim().min(1, '請輸入商家名稱').max(60),
    contactHandle: z.string().trim().max(100).nullable().optional(),
    paymentInstructions: z.string().trim().max(1000).nullable().optional(),
    defaultShippingFeeTwd: z.number().int().min(0).max(99999).optional(),
    defaultFreeShippingTwd: z.number().int().min(0).max(999999).nullable().optional(),
  })
  .strict();

/**
 * POST /api/v1/onboarding
 * 30 秒商家初始引導設定（僅限 MERCHANT_OWNER，強制綁定 JWT tenantId）。
 */
export async function POST(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['MERCHANT_OWNER']);
    const tenantId = requireTenantId(auth);

    const rawBody: unknown = await request.json();
    const input = onboardingBodySchema.parse(rawBody);

    const updated = await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        merchantName: input.merchantName,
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
        onboardingCompletedAt: new Date(),
      },
    });

    await writeAuditLog({
      tenantId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'TENANT_ONBOARDING_COMPLETED',
      resourceType: 'TENANT',
      resourceId: tenantId,
      severity: 'INFO',
      ipAddress,
      requestId,
      httpMethod: 'POST',
      endpoint: '/api/v1/onboarding',
      userAgent: request.headers.get('user-agent'),
    });

    const responseData: OnboardingResponse = {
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
