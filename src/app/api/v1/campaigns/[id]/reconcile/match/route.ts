import type { ReconcileMatchResponse } from '@contracts/types/api';
import { z } from 'zod';
import { requireAuth, requireRole, requireTenantId } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import {
  MAX_CSV_BYTES,
  MAX_RAW_STATEMENT_CHARS,
  decodeStatementBytesInMemory,
  executeThreeStateReconcile,
  parseBankStatementInMemory,
} from '@/lib/reconcile';

const uuidSchema = z.string().uuid('開團活動 ID 格式不正確');

const matchJsonSchema = z
  .object({
    rawStatementText: z.string().min(5, '網銀明細內容過短').max(MAX_RAW_STATEMENT_CHARS),
  })
  .strict();

/**
 * 純記憶體取得網銀明細文字（JSON 貼上或 multipart CSV）。
 * 資安紅線：不寫入磁碟、DB、Redis 或日誌。
 */
async function readStatementTextInMemory(req: Request): Promise<string> {
  const contentType = req.headers.get('content-type') ?? '';

  if (contentType.includes('multipart/form-data')) {
    const declaredLength = Number.parseInt(req.headers.get('content-length') ?? '0', 10);
    if (declaredLength > MAX_CSV_BYTES + 64 * 1024) {
      throw new AppError('PAYLOAD_TOO_LARGE', '網銀對帳檔案大小不得超過 2MB。');
    }

    const form = await req.formData().catch(() => {
      throw new AppError('INVALID_STATEMENT_FORMAT', '無法解析上傳之表單資料。');
    });
    const file = form.get('file');
    if (!(file instanceof File)) {
      throw new AppError('INVALID_STATEMENT_FORMAT', '請上傳標準網銀 CSV 檔案。');
    }
    if (file.size > MAX_CSV_BYTES) {
      throw new AppError('PAYLOAD_TOO_LARGE', '網銀對帳檔案大小不得超過 2MB。');
    }
    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.csv') && !lowerName.endsWith('.txt')) {
      throw new AppError('INVALID_STATEMENT_FORMAT', '僅支援 .csv 或 .txt 純文字網銀明細。');
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    return decodeStatementBytesInMemory(bytes);
  }

  const rawBody: unknown = await req.json().catch(() => {
    throw new AppError('VALIDATION_ERROR', '請求本文必須為合法 JSON 格式。');
  });

  if (
    typeof rawBody === 'object' &&
    rawBody !== null &&
    'rawStatementText' in rawBody &&
    typeof (rawBody as { rawStatementText: unknown }).rawStatementText === 'string' &&
    (rawBody as { rawStatementText: string }).rawStatementText.length > MAX_RAW_STATEMENT_CHARS
  ) {
    throw new AppError('PAYLOAD_TOO_LARGE', '網銀明細純文字不得超過 20,000 字元。');
  }

  return matchJsonSchema.parse(rawBody).rawStatementText;
}

/**
 * POST /api/v1/campaigns/{id}/reconcile/match
 * 網銀明細純記憶體零落地三態比對（MATCHED / DISCREPANCY / PENDING_PAYMENT）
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

    const { id: rawCampaignId } = await context.params;
    const campaignId = uuidSchema.parse(rawCampaignId);

    const campaign = await prisma.campaign.findFirst({
      where: { id: campaignId, tenantId },
      select: { id: true, title: true },
    });
    if (!campaign) {
      throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
    }

    // 僅於記憶體解析，原始明細字串不落地
    const statementText = await readStatementTextInMemory(req);
    const bankEntries = parseBankStatementInMemory(statementText);

    const orders = await prisma.order.findMany({
      where: {
        tenantId,
        campaignId,
        status: { in: ['PENDING_PAYMENT', 'REPORTED', 'DISCREPANCY'] },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        orderNumber: true,
        buyerNickname: true,
        totalAmountTwd: true,
        status: true,
        discrepancyNote: true,
        createdAt: true,
        paymentReport: {
          select: {
            accountLast5: true,
            reportedAmountTwd: true,
            transferDate: true,
          },
        },
      },
    });

    const result: ReconcileMatchResponse = executeThreeStateReconcile(
      orders,
      bankEntries,
      campaign.title,
    );

    return jsonSuccess(result, { requestId, headers: { 'Cache-Control': 'no-store, private' } });
  } catch (error) {
    return jsonError(error, { requestId });
  }
}
