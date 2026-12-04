import type { AiFeatureType, AiHistoryItem, AiHistoryResponse } from '@contracts/types/api';
import { requireAuth, requireRole, requireTenantId } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

function parseFeatureType(raw: string): AiFeatureType {
  if (raw === 'CS_REPLY' || raw === 'LINE_PARSE') {
    return raw;
  }
  return 'COPYWRITING';
}

/**
 * GET /api/v1/ai/history
 * 取得所屬租戶近 30 筆成功之 AI 生成歷史紀錄（強制 tenantId 隔離）
 */
export async function GET(req: Request) {
  const requestId = generateRequestId(req.headers.get('x-request-id'));
  try {
    const ctx = await requireAuth(req);
    requireRole(ctx, ['MERCHANT_OWNER', 'MERCHANT_STAFF']);
    const tenantId = requireTenantId(ctx);

    const url = new URL(req.url);
    const limitParam = url.searchParams.get('limit');
    const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : 30;
    const limit = Number.isNaN(parsedLimit) ? 30 : Math.min(30, Math.max(1, parsedLimit));

    const rows = await prisma.aiGeneration.findMany({
      where: {
        tenantId,
        status: 'SUCCESS',
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        featureType: true,
        inputSummary: true,
        outputJson: true,
        createdAt: true,
      },
    });

    const items: AiHistoryItem[] = rows.map((row) => ({
      id: row.id,
      featureType: parseFeatureType(row.featureType),
      inputSummary: row.inputSummary,
      outputJson:
        row.outputJson && typeof row.outputJson === 'object' && !Array.isArray(row.outputJson)
          ? (row.outputJson as Record<string, unknown>)
          : null,
      createdAt: row.createdAt.toISOString(),
    }));

    const payload: AiHistoryResponse = { items };
    return jsonSuccess(payload, { requestId });
  } catch (error) {
    return jsonError(error, { requestId });
  }
}
