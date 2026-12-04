import { z } from 'zod';
import type {
  FinopsKillSwitchMode,
  UpdateAdminFinopsConfigResponse,
} from '@contracts/types/api';
import { getClientIp, requireAuth, requireRole } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import { getFinopsConfig, invalidateFinopsConfigCache } from '@/lib/finops';

const updateFinopsConfigSchema = z
  .object({
    killSwitchMode: z.enum(['NORMAL', 'PAUSE_FREE', 'GLOBAL_PAUSE']).optional(),
    dailyWarnCapUsd: z.number().min(0.5, '警戒上限不得低於 US$0.5').max(500).optional(),
    dailyEmergencyCapUsd: z.number().min(1, '緊急上限不得低於 US$1').max(1000).optional(),
    confirmKeyword: z.string(),
    reason: z.string().trim().min(5, '變更原因至少需 5 字元').max(200, '變更原因不得超過 200 字元'),
  })
  .strict();

function parseKillSwitchMode(raw: string): FinopsKillSwitchMode {
  if (raw === 'PAUSE_FREE' || raw === 'GLOBAL_PAUSE') {
    return raw;
  }
  return 'NORMAL';
}

/**
 * PATCH /api/v1/admin/finops/config
 * 切換全域 FinOps Kill-Switch 或調整每日預算閾值（P11，限 SYS_ADMIN，強制 CONFIRM 與 CRITICAL 審計）
 */
export async function PATCH(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['SYS_ADMIN']);

    const rawBody: unknown = await request.json();
    const input = updateFinopsConfigSchema.parse(rawBody);

    if (input.confirmKeyword !== 'CONFIRM') {
      throw new AppError(
        'CONFIRM_KEYWORD_INVALID',
        '請輸入大寫「CONFIRM」以確認修改 FinOps 全域熔斷設定。',
      );
    }

    if (
      input.killSwitchMode === undefined &&
      input.dailyWarnCapUsd === undefined &&
      input.dailyEmergencyCapUsd === undefined
    ) {
      throw new AppError('VALIDATION_ERROR', '請至少指定一項欲調整的 FinOps 設定欄位。');
    }

    const current = await getFinopsConfig();
    const nextMode = input.killSwitchMode ?? current.killSwitchMode;
    const nextWarnCap = input.dailyWarnCapUsd ?? current.dailyWarnCapUsd;
    const nextEmergencyCap = input.dailyEmergencyCapUsd ?? current.dailyEmergencyCapUsd;

    if (nextWarnCap >= nextEmergencyCap) {
      throw new AppError(
        'VALIDATION_ERROR',
        '每日警戒上限（dailyWarnCapUsd）必須小於緊急熔斷上限（dailyEmergencyCapUsd）。',
      );
    }

    const { updatedConfig, auditEventId } = await prisma.$transaction(async (tx) => {
      const updated = await tx.finopsConfig.upsert({
        where: { id: 1 },
        update: {
          killSwitchMode: nextMode,
          dailyWarnCapUsd: nextWarnCap,
          dailyEmergencyCapUsd: nextEmergencyCap,
          updatedBy: auth.userId,
          updatedReason: input.reason,
        },
        create: {
          id: 1,
          killSwitchMode: nextMode,
          dailyWarnCapUsd: nextWarnCap,
          dailyEmergencyCapUsd: nextEmergencyCap,
          debtTargetTwd: current.debtTargetTwd,
          usdToTwdRate: current.usdToTwdRate,
          earlyBirdCap: current.earlyBirdCap,
          updatedBy: auth.userId,
          updatedReason: input.reason,
        },
      });

      const audit = await tx.auditLog.create({
        data: {
          tenantId: auth.tenantId,
          actorUserId: auth.userId,
          actorRole: auth.role,
          severity: 'CRITICAL',
          action: 'FINOPS_KILL_SWITCH_CHANGED',
          status: 'SUCCESS',
          resourceType: 'FINOPS_CONFIG',
          resourceId: '1',
          contextJson: {
            ipAddress,
            requestId,
            httpMethod: 'PATCH',
            endpoint: '/api/v1/admin/finops/config',
            userAgent: request.headers.get('user-agent') ?? null,
          },
          detailsJson: {
            before: {
              killSwitchMode: current.killSwitchMode,
              dailyWarnCapUsd: current.dailyWarnCapUsd,
              dailyEmergencyCapUsd: current.dailyEmergencyCapUsd,
            },
            after: {
              killSwitchMode: nextMode,
              dailyWarnCapUsd: nextWarnCap,
              dailyEmergencyCapUsd: nextEmergencyCap,
            },
            reason: input.reason,
          },
        },
        select: { id: true },
      });

      return { updatedConfig: updated, auditEventId: audit.id };
    });

    await invalidateFinopsConfigCache();

    const responseData: UpdateAdminFinopsConfigResponse = {
      config: {
        killSwitchMode: parseKillSwitchMode(updatedConfig.killSwitchMode),
        dailyWarnCapUsd: Number(updatedConfig.dailyWarnCapUsd),
        dailyEmergencyCapUsd: Number(updatedConfig.dailyEmergencyCapUsd),
        updatedAt: updatedConfig.updatedAt.toISOString(),
      },
      auditEventId,
    };

    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
