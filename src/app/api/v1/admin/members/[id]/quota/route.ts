import { z } from 'zod';
import type { AdminAdjustMemberQuotaResponse } from '@contracts/types/api';
import { getClientIp, requireAuth, requireRole } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const uuidSchema = z.string().uuid('無效的租戶 ID');

const adjustQuotaBodySchema = z
  .object({
    delta: z
      .number({ required_error: '請輸入調整點數' })
      .int('調整點數必須為整數')
      .min(-10000, '單次扣減點數不得超過 10,000')
      .max(10000, '單次補償點數不得超過 10,000')
      .refine((value) => value !== 0, '調整點數不得為 0'),
    confirmKeyword: z.string(),
    reason: z
      .string()
      .trim()
      .min(5, '稽核原因至少需 5 字元')
      .max(200, '稽核原因不得超過 200 字元'),
  })
  .strict();

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/v1/admin/members/[tenantId]/quota
 * 管理員手動調整或補償租戶 AI 加值配額（限 SYS_ADMIN，寫入 Append-Only quota_ledger 與 CRITICAL 審計）
 */
export async function POST(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['SYS_ADMIN']);

    const { id: rawTenantId } = await context.params;
    const tenantId = uuidSchema.parse(rawTenantId);

    const rawBody: unknown = await request.json();
    const input = adjustQuotaBodySchema.parse(rawBody);

    if (input.confirmKeyword !== 'CONFIRM') {
      throw new AppError(
        'CONFIRM_KEYWORD_INVALID',
        '請輸入大寫「CONFIRM」以確認調整該租戶之 AI 加值配額。',
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      const balance = await tx.quotaBalance.findUnique({
        where: { tenantId },
        select: {
          tenantId: true,
          addonAiRemaining: true,
        },
      });

      if (!balance) {
        throw new AppError('NOT_FOUND', '找不到指定租戶的配額帳戶。');
      }

      const addonAiRemainingBefore = balance.addonAiRemaining;
      const addonAiRemainingAfter = addonAiRemainingBefore + input.delta;

      if (addonAiRemainingAfter < 0) {
        throw new AppError(
          'VALIDATION_ERROR',
          `調整後的加值 AI 配額不可小於 0（目前餘額：${addonAiRemainingBefore}，調整值：${input.delta}）。`,
        );
      }

      await tx.quotaBalance.update({
        where: { tenantId },
        data: {
          addonAiRemaining: addonAiRemainingAfter,
        },
      });

      // 遵守 Append-Only 約束，同步寫入 hibi_quota_ledger
      const ledgerEntry = await tx.quotaLedger.create({
        data: {
          tenantId,
          poolType: 'ADDON',
          entryType: 'ADMIN_ADJUST',
          delta: input.delta,
          balanceAfter: addonAiRemainingAfter,
          refId: auth.userId,
        },
        select: { id: true },
      });

      const audit = await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: auth.userId,
          actorRole: auth.role,
          severity: 'CRITICAL',
          action: 'ADMIN_MEMBER_QUOTA_ADJUSTED',
          status: 'SUCCESS',
          resourceType: 'QUOTA_BALANCE',
          resourceId: tenantId,
          contextJson: {
            ipAddress,
            requestId,
            httpMethod: 'POST',
            endpoint: `/api/v1/admin/members/${tenantId}/quota`,
            userAgent: request.headers.get('user-agent') ?? null,
          },
          detailsJson: {
            before: {
              addonAiRemaining: addonAiRemainingBefore,
            },
            after: {
              addonAiRemaining: addonAiRemainingAfter,
            },
            delta: input.delta,
            ledgerEntryId: ledgerEntry.id,
            reason: input.reason,
          },
        },
        select: { id: true },
      });

      return {
        addonAiRemainingBefore,
        addonAiRemainingAfter,
        ledgerEntryId: ledgerEntry.id,
        auditEventId: audit.id,
      };
    });

    const responseData: AdminAdjustMemberQuotaResponse = {
      tenantId,
      delta: input.delta,
      addonAiRemainingBefore: result.addonAiRemainingBefore,
      addonAiRemainingAfter: result.addonAiRemainingAfter,
      ledgerEntryId: result.ledgerEntryId,
      auditEventId: result.auditEventId,
    };

    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
