import crypto from 'node:crypto';
import { getClientIp } from '@/lib/auth';
import { getEnv } from '@/lib/env';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import { anonymizeExpiredBuyerPii } from '@/lib/privacy';

function verifyCronSecret(authHeader: string | null, expectedSecret: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const provided = authHeader.slice('Bearer '.length).trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedSecret, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

/**
 * POST /api/v1/cron/anonymize
 * 180 天過期訂單買家個資（PII）自動匿名化排程端點。
 * 嚴格驗證 Authorization: Bearer <CRON_SECRET>（恆定時間比對），未通過一律拒絕。
 */
export async function POST(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const sourceIp = getClientIp(request);

  try {
    const env = getEnv();
    const authHeader = request.headers.get('authorization');

    if (!verifyCronSecret(authHeader, env.CRON_SECRET)) {
      throw new AppError('UNAUTHORIZED', '無效或缺失排程授權密鑰。');
    }

    const summary = await anonymizeExpiredBuyerPii({
      requestId,
      sourceIp,
    });

    return jsonSuccess(summary, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
