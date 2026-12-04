import type { AiCsReplyResponse } from '@contracts/types/api';
import { z } from 'zod';
import { requireAuth, requireRole, requireTenantId } from '@/lib/auth';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import {
  acquireAiExecutionGuard,
  commitSuccessfulAiGenerationAndDeductQuota,
  recordFailedAiGenerationNoCharge,
} from '@/lib/finops';
import { executeIdempotent, requireIdempotencyKey } from '@/lib/idempotency';
import { LlmExecutionError, runCsReplyGeneration } from '@/lib/llm';

const csReplyRequestSchema = z
  .object({
    buyerQuestion: z
      .string()
      .trim()
      .min(2, '買家提問至少須 2 字元')
      .max(800, '買家提問不得超過 800 字元'),
    storeRules: z.string().trim().max(700, '賣場規則不得超過 700 字元').nullable().optional(),
    tone: z.enum(['FRIENDLY', 'PROFESSIONAL', 'CONCISE']),
  })
  .strict();

/**
 * POST /api/v1/ai/cs-reply
 * AI 客服 FAQ 智慧回覆生成（總輸入 <= 1,500 字，逾時／失敗保證零扣點）
 */
export async function POST(req: Request) {
  const requestId = generateRequestId(req.headers.get('x-request-id'));
  try {
    const ctx = await requireAuth(req);
    requireRole(ctx, ['MERCHANT_OWNER', 'MERCHANT_STAFF']);
    const tenantId = requireTenantId(ctx);
    const idempotencyKey = requireIdempotencyKey(req);

    const rawBody: unknown = await req.json().catch(() => {
      throw new AppError('VALIDATION_ERROR', '請求本文必須為合法 JSON 格式。');
    });
    const input = csReplyRequestSchema.parse(rawBody);

    const { record } = await executeIdempotent<AiCsReplyResponse>({
      namespace: `ai:cs-reply:${tenantId}`,
      key: idempotencyKey,
      handler: async () => {
        const guard = await acquireAiExecutionGuard({
          tenantId,
          userId: ctx.userId,
          emailVerified: ctx.emailVerified,
          requestId,
        });

        const inputSummary = `客服回覆：${input.buyerQuestion.slice(0, 120)}`.slice(0, 200);

        try {
          const llmResult = await runCsReplyGeneration({
            buyerQuestion: input.buyerQuestion,
            storeRules: input.storeRules ?? null,
            tone: input.tone,
          });

          const committed = await commitSuccessfulAiGenerationAndDeductQuota({
            tenantId,
            userId: ctx.userId,
            featureType: 'CS_REPLY',
            modelName: llmResult.meta.modelName,
            inputSummary,
            outputJson: { replyText: llmResult.replyText },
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
              replyText: llmResult.replyText,
              remainingQuota: committed.remainingQuota,
            },
          };
        } catch (err) {
          if (err instanceof LlmExecutionError) {
            await recordFailedAiGenerationNoCharge({
              tenantId,
              userId: ctx.userId,
              featureType: 'CS_REPLY',
              modelName: err.modelName,
              status: err.kind,
              inputSummary,
              latencyMs: err.latencyMs,
            });
            throw new AppError(
              'AI_TIMEOUT_NO_CHARGE',
              'AI 客服回覆生成逾時或驗證失敗，本次操作保證不扣除任何點數，請稍後重試。',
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
