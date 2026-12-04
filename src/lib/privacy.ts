import { prisma } from './db';
import { AppError } from './errors';

/**
 * 買家個資（PII）匿名化引擎（對齊 ADR-003 與 docs/SDD_SECURITY.md §4.4）
 * 匿名化標準（NIST SP 800-88 邏輯銷毀）：
 * - 將訂單之 buyer_name_enc、buyer_phone_enc、buyer_phone_masked、delivery_info_enc、buyer_note 覆寫為 NULL
 * - 將 buyer_nickname 覆寫為「已匿名買家」
 * - 寫入 pii_anonymized_at 時間戳與不可竄改審計日誌（PII_ANONYMIZED）
 * - 保留去識別化之財務金額與品項快照供台灣稅法帳冊保存
 */

export const DEFAULT_PII_RETENTION_DAYS = 180;
export const ANONYMIZED_BUYER_NICKNAME = '已匿名買家';

export interface ManualAnonymizeCampaignParams {
  tenantId: string;
  campaignId: string;
  actorUserId: string;
  actorRole: string;
  requestId: string;
  sourceIp?: string | null;
}

export interface ManualAnonymizeCampaignResult {
  campaignId: string;
  anonymizedOrderCount: number;
  anonymizedAt: string;
}

/**
 * 手動匿名化單一已結案開團之買家 PII（限 MERCHANT_OWNER 並強制 tenantId 隔離）
 */
export async function anonymizeSingleClosedCampaign(
  params: ManualAnonymizeCampaignParams,
): Promise<ManualAnonymizeCampaignResult> {
  const campaign = await prisma.campaign.findFirst({
    where: {
      id: params.campaignId,
      tenantId: params.tenantId,
    },
    select: {
      id: true,
      status: true,
      piiAnonymizedAt: true,
    },
  });

  if (!campaign) {
    throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
  }

  if (campaign.status !== 'CLOSED') {
    throw new AppError(
      'CAMPAIGN_NOT_CLOSED',
      '僅已結案（CLOSED）之開團活動可執行買家個資匿名化。',
    );
  }

  const now = new Date();

  const updatedCount = await prisma.$transaction(async (tx) => {
    const orderResult = await tx.order.updateMany({
      where: {
        tenantId: params.tenantId,
        campaignId: params.campaignId,
        piiAnonymizedAt: null,
      },
      data: {
        buyerNickname: ANONYMIZED_BUYER_NICKNAME,
        buyerNameEnc: null,
        buyerPhoneEnc: null,
        buyerPhoneMasked: null,
        deliveryInfoEnc: null,
        buyerNote: null,
        piiAnonymizedAt: now,
      },
    });

    await tx.campaign.update({
      where: { id: params.campaignId },
      data: { piiAnonymizedAt: now },
    });

    await tx.auditLog.create({
      data: {
        tenantId: params.tenantId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        severity: 'INFO',
        action: 'PII_ANONYMIZED',
        status: 'SUCCESS',
        resourceType: 'CAMPAIGN',
        resourceId: params.campaignId,
        contextJson: {
          trigger: 'manual',
          requestId: params.requestId,
          sourceIp: params.sourceIp ?? null,
        },
        detailsJson: {
          anonymizedOrderCount: orderResult.count,
          anonymizedAt: now.toISOString(),
        },
      },
    });

    return orderResult.count;
  });

  return {
    campaignId: params.campaignId,
    anonymizedOrderCount: updatedCount,
    anonymizedAt: now.toISOString(),
  };
}

export interface ExpiredAnonymizationSummary {
  retentionDays: number;
  cutoffIso: string;
  anonymizedCampaignCount: number;
  anonymizedOrderCount: number;
  executedAt: string;
}

/**
 * 180 天過期訂單買家 PII 自動匿名化排程核心函式（由受 CRON_SECRET 保護的 Cron 端點觸發）
 */
export async function anonymizeExpiredBuyerPii(options?: {
  retentionDays?: number;
  requestId?: string;
  sourceIp?: string | null;
}): Promise<ExpiredAnonymizationSummary> {
  const retentionDays = options?.retentionDays ?? DEFAULT_PII_RETENTION_DAYS;
  const now = new Date();
  const cutoffDate = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

  // 1. 找出所有結案超過 180 天且尚未匿名化之開團活動
  const expiredCampaigns = await prisma.campaign.findMany({
    where: {
      status: 'CLOSED',
      updatedAt: { lt: cutoffDate },
      piiAnonymizedAt: null,
    },
    select: {
      id: true,
      tenantId: true,
    },
  });

  let anonymizedCampaignCount = 0;
  let anonymizedOrderCount = 0;

  for (const campaign of expiredCampaigns) {
    const count = await prisma.$transaction(async (tx) => {
      const orderUpdate = await tx.order.updateMany({
        where: {
          tenantId: campaign.tenantId,
          campaignId: campaign.id,
          piiAnonymizedAt: null,
        },
        data: {
          buyerNickname: ANONYMIZED_BUYER_NICKNAME,
          buyerNameEnc: null,
          buyerPhoneEnc: null,
          buyerPhoneMasked: null,
          deliveryInfoEnc: null,
          buyerNote: null,
          piiAnonymizedAt: now,
        },
      });

      await tx.campaign.update({
        where: { id: campaign.id },
        data: { piiAnonymizedAt: now },
      });

      await tx.auditLog.create({
        data: {
          tenantId: campaign.tenantId,
          actorRole: 'SYSTEM',
          severity: 'INFO',
          action: 'PII_ANONYMIZED',
          status: 'SUCCESS',
          resourceType: 'CAMPAIGN',
          resourceId: campaign.id,
          contextJson: {
            trigger: 'cron_180d',
            requestId: options?.requestId ?? null,
            sourceIp: options?.sourceIp ?? null,
          },
          detailsJson: {
            retentionDays,
            cutoffIso: cutoffDate.toISOString(),
            anonymizedOrderCount: orderUpdate.count,
          },
        },
      });

      return orderUpdate.count;
    });

    anonymizedCampaignCount += 1;
    anonymizedOrderCount += count;
  }

  // 2. 掃描其他已成立超過 180 天但仍殘留未匿名化 PII 的訂單（縱深防禦兜底）
  const residualOrders = await prisma.order.updateMany({
    where: {
      createdAt: { lt: cutoffDate },
      piiAnonymizedAt: null,
      campaign: {
        status: 'CLOSED',
      },
    },
    data: {
      buyerNickname: ANONYMIZED_BUYER_NICKNAME,
      buyerNameEnc: null,
      buyerPhoneEnc: null,
      buyerPhoneMasked: null,
      deliveryInfoEnc: null,
      buyerNote: null,
      piiAnonymizedAt: now,
    },
  });

  if (residualOrders.count > 0) {
    anonymizedOrderCount += residualOrders.count;
    await prisma.auditLog.create({
      data: {
        actorRole: 'SYSTEM',
        severity: 'INFO',
        action: 'PII_ANONYMIZED',
        status: 'SUCCESS',
        resourceType: 'ORDER_BATCH',
        contextJson: {
          trigger: 'cron_180d_residual',
          requestId: options?.requestId ?? null,
          sourceIp: options?.sourceIp ?? null,
        },
        detailsJson: {
          retentionDays,
          cutoffIso: cutoffDate.toISOString(),
          anonymizedOrderCount: residualOrders.count,
        },
      },
    });
  }

  return {
    retentionDays,
    cutoffIso: cutoffDate.toISOString(),
    anonymizedCampaignCount,
    anonymizedOrderCount,
    executedAt: now.toISOString(),
  };
}
