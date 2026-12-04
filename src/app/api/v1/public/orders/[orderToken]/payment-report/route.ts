import { z } from 'zod';
import type { SubmitPaymentReportResponse } from '@contracts/types/api';
import { getClientIp, writeAuditLog } from '@/lib/auth';
import { sha256Hex } from '@/lib/crypto';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import { assertPublicNotBanned, enforceRateLimit } from '@/lib/rate-limit';

const LAST5_REGEX = /^\d{5}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const ORDER_PRIVACY_HEADERS: HeadersInit = {
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store, private',
};

/**
 * 嚴格驗證買家匯款末五碼回報請求（零二清紅線）
 * 僅允許 5 位半形數字 accountLast5，且使用 ADR-005 定案欄位名 reportedAmountTwd。
 */
const paymentReportSchema = z
  .object({
    transferDate: z.string().regex(ISO_DATE_REGEX, '請輸入有效的匯款日期（YYYY-MM-DD）'),
    reportedAmountTwd: z.number().int().min(1, '匯款金額須為正整數').max(9999999),
    accountLast5: z.string(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ orderToken: string }>;
}

/**
 * POST /api/v1/public/orders/[orderToken]/payment-report
 * 買家提交或修正匯款末五碼回報（核銷前最多允許修正 1 次，嚴禁收存完整銀行帳號）。
 */
export async function POST(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    await assertPublicNotBanned('order', ipAddress);
    await enforceRateLimit({
      key: `rl:pub_payrep:${ipAddress}`,
      limit: 10,
      windowSeconds: 60,
      message: '回報匯款請求過於頻繁，請稍候再試。',
    });

    const { orderToken } = await context.params;
    const trimmedToken = orderToken.trim();
    if (trimmedToken.length < 16 || trimmedToken.length > 128) {
      throw new AppError('ORDER_NOT_FOUND', '找不到指定的訂單。');
    }

    const rawBody: unknown = await request.json();
    const input = paymentReportSchema.parse(rawBody);

    // 零二清硬紅線：強制僅收 5 位半形數字末五碼，拒絕完整銀行帳號或任何非 5 碼字串
    if (!LAST5_REGEX.test(input.accountLast5)) {
      throw new AppError(
        'INVALID_LAST5',
        '請僅輸入匯款帳號「末五碼」（5 位半形數字），切勿輸入完整銀行帳號或信用卡號。',
        { details: { field: 'accountLast5' } },
      );
    }

    const parsedDate = new Date(`${input.transferDate}T00:00:00.000Z`);
    if (Number.isNaN(parsedDate.getTime())) {
      throw new AppError('VALIDATION_ERROR', '匯款日期格式無效。', {
        details: { field: 'transferDate' },
      });
    }

    const tokenHash = sha256Hex(trimmedToken);
    const order = await prisma.order.findUnique({
      where: { orderTokenHash: tokenHash },
      include: {
        paymentReport: true,
      },
    });

    if (!order) {
      throw new AppError('ORDER_NOT_FOUND', '找不到指定的訂單。');
    }

    if (order.status === 'PAID') {
      throw new AppError('ORDER_ALREADY_PAID', '此筆訂單已完成對帳核銷，無法再修改匯款回報。');
    }

    if (order.status === 'CANCELLED') {
      throw new AppError('ORDER_STATUS_CONFLICT', '此筆訂單已取消，無法提交匯款回報。');
    }

    if (order.paymentReport && order.paymentReport.revisionCount >= 1) {
      throw new AppError(
        'REVISION_LIMIT_EXCEEDED',
        '每筆訂單核銷前最多僅可修正 1 次匯款資訊，如需協助請直接聯繫賣家。',
      );
    }

    const savedReport = await prisma.$transaction(async (tx) => {
      const report = order.paymentReport
        ? await tx.paymentReport.update({
            where: { id: order.paymentReport.id },
            data: {
              accountLast5: input.accountLast5,
              reportedAmountTwd: input.reportedAmountTwd,
              transferDate: parsedDate,
              revisionCount: order.paymentReport.revisionCount + 1,
            },
          })
        : await tx.paymentReport.create({
            data: {
              tenantId: order.tenantId,
              orderId: order.id,
              accountLast5: input.accountLast5,
              reportedAmountTwd: input.reportedAmountTwd,
              transferDate: parsedDate,
              revisionCount: 0,
            },
          });

      await tx.order.update({
        where: { id: order.id },
        data: {
          status: 'REPORTED',
          discrepancyNote: null,
        },
      });

      return report;
    });

    await writeAuditLog({
      tenantId: order.tenantId,
      actorRole: 'PUBLIC_BUYER',
      action: 'PAYMENT_REPORT_SUBMITTED',
      resourceType: 'ORDER',
      resourceId: order.id,
      severity: 'INFO',
      ipAddress,
      requestId,
      httpMethod: 'POST',
      endpoint: '/api/v1/public/orders/[orderToken]/payment-report',
      userAgent: request.headers.get('user-agent'),
      metadata: {
        orderNumber: order.orderNumber,
        accountLast5: savedReport.accountLast5,
        reportedAmountTwd: savedReport.reportedAmountTwd,
        revisionCount: savedReport.revisionCount,
      },
    });

    const responseData: SubmitPaymentReportResponse = {
      status: 'REPORTED',
      paymentReport: {
        accountLast5: savedReport.accountLast5,
        reportedAmountTwd: savedReport.reportedAmountTwd,
        transferDate: savedReport.transferDate.toISOString().slice(0, 10),
        revisionCount: savedReport.revisionCount,
        updatedAt: savedReport.updatedAt.toISOString(),
      },
    };

    return jsonSuccess(responseData, {
      status: 200,
      requestId,
      headers: ORDER_PRIVACY_HEADERS,
    });
  } catch (err) {
    return jsonError(err, { requestId, headers: ORDER_PRIVACY_HEADERS });
  }
}
