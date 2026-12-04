import type { AiCopywritingResponse } from '@contracts/types/api';
import { z } from 'zod';
import { requireAuth, requireRole, requireTenantId } from '@/lib/auth';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import {
  acquireAiExecutionGuard,
  commitSuccessfulAiGenerationAndDeductQuota,
  recordFailedAiGenerationNoCharge,
} from '@/lib/finops';
import { executeIdempotent, requireIdempotencyKey } from '@/lib/idempotency';
import { LlmExecutionError, runCopywritingGeneration } from '@/lib/llm';

const copywritingRequestSchema = z
  .object({
    productName: z.string().trim().min(1, '請輸入商品名稱').max(80, '商品名稱不得超過 80 字元'),
    priceAndSpecs: z
      .string()
      .trim()
      .min(1, '請輸入價格與規格')
      .max(300, '價格與規格不得超過 300 字元'),
    sellingPoints: z
      .string()
      .trim()
      .min(5, '商品賣點至少須 5 字元')
      .max(1500, '商品賣點不得超過 1,500 字元'),
    channels: z
      .array(z.enum(['LINE', 'IG_FB', 'SHOPEE']))
      .min(1, '請至少選擇一個發布通路')
      .max(3, '最多選擇 3 個通路'),
    tone: z.enum(['FRIENDLY', 'PROFESSIONAL', 'CONCISE']),
  })
  .strict();

/**
 * POST /api/v1/ai/copywriting
 * AI 多通路商品文案生成（受 L1/L2/L3 FinOps 熔斷與併發鎖保護，逾時／失敗保證零扣點）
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
    const input = copywritingRequestSchema.parse(rawBody);

    const { record } = await executeIdempotent<AiCopywritingResponse>({
      namespace: `ai:copywriting:${tenantId}`,
      key: idempotencyKey,
      handler: async () => {
        const guard = await acquireAiExecutionGuard({
          tenantId,
          userId: ctx.userId,
          emailVerified: ctx.emailVerified,
          requestId,
        });

        const inputSummary = `${input.productName}（${input.channels.join('/')}）`.slice(0, 200);

        try {
          const llmResult = await runCopywritingGeneration(input);

          const committed = await commitSuccessfulAiGenerationAndDeductQuota({
            tenantId,
            userId: ctx.userId,
            featureType: 'COPYWRITING',
            modelName: llmResult.meta.modelName,
            inputSummary,
            outputJson: { outputs: llmResult.outputs },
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
              outputs: llmResult.outputs,
              remainingQuota: committed.remainingQuota,
            },
          };
        } catch (err) {
          if (err instanceof LlmExecutionError) {
            await recordFailedAiGenerationNoCharge({
              tenantId,
              userId: ctx.userId,
              featureType: 'COPYWRITING',
              modelName: err.modelName,
              status: err.kind,
              inputSummary,
              latencyMs: err.latencyMs,
            });
            throw new AppError(
              'AI_TIMEOUT_NO_CHARGE',
              'AI 生成逾時或輸出驗證未通過，本次操作保證不扣除任何點數，請稍後重試。',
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
