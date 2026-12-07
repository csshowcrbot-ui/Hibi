import { getEnv } from './env';
import { logger } from './logger';

export interface SendVerificationEmailParams {
  toEmail: string;
  verifyToken: string;
  requestId?: string;
}

/**
 * 透過 Resend REST API 寄送 Email 驗證信（無需額外 SDK，每月免費層 3,000 封）。
 * 資安規範：
 * - 絕不於日誌印出完整收件者 Email、verifyToken 或 API Key。
 * - 若未設定 RESEND_API_KEY，安全降級並記錄提醒，不阻斷註冊主流程。
 */
export async function sendVerificationEmail(
  params: SendVerificationEmailParams,
): Promise<{ sent: boolean; skippedReason?: string }> {
  const env = getEnv();
  if (!env.RESEND_API_KEY) {
    logger.warn(
      { requestId: params.requestId },
      '尚未設定 RESEND_API_KEY，略過外部驗證信寄送',
    );
    return { sent: false, skippedReason: 'RESEND_API_KEY_NOT_SET' };
  }

  const baseUrl = env.APP_BASE_URL.replace(/\/+$/, '');
  const verifyUrl = `${baseUrl}/auth/verify-email?token=${encodeURIComponent(params.verifyToken)}`;

  const html = [
    '<div style="font-family: -apple-system, BlinkMacSystemFont, \'Segoe UI\', sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; color: #0f172a;">',
    '  <h2 style="color: #E85D2A; margin-bottom: 12px;">Hibi 日々商務助手 — Email 信箱驗證</h2>',
    '  <p style="font-size: 15px; line-height: 1.7;">感謝您註冊 Hibi！請點擊下方按鈕完成電子郵件驗證，即可立即解鎖 <strong>10 次免費 AI 體驗額度</strong>：</p>',
    `  <p style="margin: 24px 0;"><a href="${verifyUrl}" style="display: inline-block; background: #E85D2A; color: #ffffff; text-decoration: none; font-weight: 700; padding: 12px 24px; border-radius: 8px;">驗證我的信箱</a></p>`,
    '  <p style="font-size: 13px; color: #475569; line-height: 1.6;">此驗證連結將於 24 小時後失效。若非您本人操作，請忽略此信件。</p>',
    '</div>',
  ].join('\n');

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.MAIL_FROM,
        to: [params.toEmail],
        subject: '【Hibi 日々】請驗證您的電子郵件信箱',
        html,
      }),
    });

    if (!response.ok) {
      logger.error(
        { requestId: params.requestId, status: response.status },
        '透過 Resend 寄送驗證信失敗',
      );
      return { sent: false, skippedReason: `HTTP_${response.status}` };
    }

    return { sent: true };
  } catch (err) {
    logger.error(
      { requestId: params.requestId, errName: err instanceof Error ? err.name : 'Error' },
      '呼叫 Resend API 時發生網路例外',
    );
    return { sent: false, skippedReason: 'NETWORK_ERROR' };
  }
}
