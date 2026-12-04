import { getClientIp, writeAuditLog } from '@/lib/auth';
import { processVerifiedWebhookEvent, verifyStripeWebhookRawBody } from '@/lib/billing';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

/**
 * 強制動態執行，確保 Raw Body 不被 Next.js 預先解析或快取。
 */
export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/webhooks/payments/{provider}
 * 第三方金流簽章 Webhook：Raw Body HMAC 驗簽 + 300s 防重放 + webhook_events 唯一鍵冪等。
 * 目前 MVP 僅實作 Stripe；ecpay / newebpay 預留（回 400 INVALID_SIGNATURE，不執行任何業務）。
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ provider: string }> },
) {
  const requestId = generateRequestId(req.headers.get('x-request-id'));
  const sourceIp = getClientIp(req);
  const { provider } = await context.params;

  try {
    if (provider !== 'stripe' && provider !== 'ecpay' && provider !== 'newebpay') {
      throw new AppError('VALIDATION_ERROR', '不支援的金流供應商。');
    }

    // 必須讀取未經解析的原始文字本文供 HMAC 驗簽
    const rawBody = await req.text();

    if (provider !== 'stripe') {
      throw new AppError('INVALID_SIGNATURE', '此金流供應商之 Webhook 尚未啟用。');
    }

    let event;
    try {
      event = verifyStripeWebhookRawBody(rawBody, req.headers.get('stripe-signature'));
    } catch (err) {
      if (err instanceof AppError && err.code === 'INVALID_SIGNATURE') {
        await writeAuditLog({
          actorRole: 'SYSTEM',
          action: 'WEBHOOK_SIGNATURE_INVALID',
          resourceType: 'WEBHOOK',
          resourceId: provider,
          severity: 'WARN',
          status: 'DENIED',
          ipAddress: sourceIp,
          requestId,
          httpMethod: 'POST',
          endpoint: `/api/v1/webhooks/payments/${provider}`,
          metadata: { provider },
        });
      }
      throw err;
    }

    const ack = await processVerifiedWebhookEvent(event, sourceIp);
    return jsonSuccess(ack, { requestId });
  } catch (error) {
    return jsonError(error, { requestId });
  }
}
