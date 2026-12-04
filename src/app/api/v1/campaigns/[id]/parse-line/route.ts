import type { LineParseResponse } from '@contracts/types/api';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { requireAuth, requireRole, requireTenantId } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import {
  acquireAiExecutionGuard,
  commitSuccessfulAiGenerationAndDeductQuota,
  recordFailedAiGenerationNoCharge,
} from '@/lib/finops';
import { executeIdempotent, requireIdempotencyKey } from '@/lib/idempotency';
import { LlmExecutionError, runLineOrderParsing } from '@/lib/llm';

const uuidSchema = z.string().uuid('開團活動 ID 格式不正確');

const parseLineRequestSchema = z
  .object({
    rawChatText: z
      .string()
      .trim()
      .min(2, '請貼上至少 2 字元之 LINE 群組喊單文字')
      .max(4000, '單次解析喊單文字不得超過 4,000 字元'),
  })
  .strict();

function parseVariants(raw: Prisma.JsonValue): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((v): v is string => typeof v === 'string');
}

/**
 * POST /api/v1/campaigns/{id}/parse-line
 * LINE 群組 +1 喊單 AI 結構化解析（步驟 1：僅回傳草稿供人工確認，絕不直接寫入正式訂單）
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = generateRequestId(req.headers.get('x-request-id'));
  try {
    const ctx = await requireAuth(req);
    requireRole(ctx, ['MERCHANT_OWNER', 'MERCHANT_STAFF']);
    const tenantId = requireTenantId(ctx);
    const idempotencyKey = requireIdempotencyKey(req);

    const { id: rawCampaignId } = await context.params;
    const campaignId = uuidSchema.parse(rawCampaignId);

    const rawBody: unknown = await req.json().catch(() => {
      throw new AppError('VALIDATION_ERROR', '請求本文必須為合法 JSON 格式。');
    });
    const input = parseLineRequestSchema.parse(rawBody);

    // 嚴格多租戶隔離檢查
    const campaign = await prisma.campaign.findFirst({
      where: { id: campaignId, tenantId },
      select: {
        id: true,
        title: true,
        items: {
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            name: true,
            priceTwd: true,
            variantsJson: true,
          },
        },
      },
    });

    if (!campaign) {
      throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
    }

    const { record } = await executeIdempotent<LineParseResponse>({
      namespace: `ai:line-parse:${tenantId}:${campaignId}`,
      key: idempotencyKey,
      handler: async () => {
        const guard = await acquireAiExecutionGuard({
          tenantId,
          userId: ctx.userId,
          emailVerified: ctx.emailVerified,
          requestId,
        });

        const inputSummary = `LINE +1 解析：${campaign.title}（${input.rawChatText.length} 字）`.slice(
          0,
          200,
        );

        try {
          const llmResult = await runLineOrderParsing({
            rawChatText: input.rawChatText,
            campaignItems: campaign.items.map((item) => ({
              id: item.id,
              name: item.name,
              priceTwd: item.priceTwd,
              variants: parseVariants(item.variantsJson),
            })),
          });

          const committed = await commitSuccessfulAiGenerationAndDeductQuota({
            tenantId,
            userId: ctx.userId,
            campaignId,
            featureType: 'LINE_PARSE',
            modelName: llmResult.meta.modelName,
            inputSummary,
            outputJson: {
              parsedEntries: llmResult.parsedEntries as unknown as Prisma.InputJsonValue,
              unparsedLines: llmResult.unparsedLines,
            },
            promptTokens: llmResult.meta.promptTokens,
            completionTokens: llmResult.meta.completionTokens,
            estimatedCostUsd: llmResult.meta.estimatedCostUsd,
            latencyMs: llmResult.meta.latencyMs,
            idempotencyKey,
          });

          return {
            status: 200,
            data: {
              generationId: committed.generationId,
              parsedEntries: llmResult.parsedEntries,
              unparsedLines: llmResult.unparsedLines,
              remainingQuota: committed.remainingQuota,
            },
          };
        } catch (err) {
          if (err instanceof LlmExecutionError) {
            await recordFailedAiGenerationNoCharge({
              tenantId,
              userId: ctx.userId,
              campaignId,
              featureType: 'LINE_PARSE',
              modelName: err.modelName,
              status: err.kind,
              inputSummary,
              latencyMs: err.latencyMs,
            });
            throw new AppError(
              'AI_TIMEOUT_NO_CHARGE',
              'AI 喊單解析逾時或輸出驗證失敗，本次操作保證不扣除任何點數，請稍後重試。',
            );
          }
          throw err;
        } finally {
          await guard.release();
        }
      },
    });

    return jsonSuccess(record.data, { status: record.status, requestId });
  } catch (error) {
    return jsonError(error, { requestId });
  }
}
