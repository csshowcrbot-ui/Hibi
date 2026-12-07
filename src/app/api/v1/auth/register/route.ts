import { z } from 'zod';
import type { RegisterResponse } from '@contracts/types/api';
import {
  EMAIL_VERIFY_TTL_MS,
  assertStrongPassword,
  getClientIp,
  writeAuditLog,
} from '@/lib/auth';
import { generateSecureToken, hashPassword, sha256Hex } from '@/lib/crypto';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import { sendVerificationEmail } from '@/lib/mail';
import { enforceRateLimit } from '@/lib/rate-limit';

const registerBodySchema = z
  .object({
    email: z.string().trim().email('請輸入有效的電子郵件地址').max(254),
    password: z.string().min(1, '請輸入密碼').max(128),
    acceptedTerms: z.literal(true, {
      errorMap: () => ({ message: '註冊前必須同意服務條款與隱私權政策。' }),
    }),
    utmSource: z.string().trim().max(50).optional(),
    ref: z.string().trim().max(50).optional(),
  })
  .strict();

/**
 * POST /api/v1/auth/register
 * 商家帳號註冊：建立租戶、商家擁有者帳號、免費方案訂閱與一次性 10 次 AI 體驗配額。
 */
export async function POST(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    // 防免洗帳號濫用：同 IP 每 15 分鐘最多 5 次註冊
    await enforceRateLimit({
      key: `rl:register:${ipAddress}`,
      limit: 5,
      windowSeconds: 15 * 60,
      message: '註冊請求過於頻繁，請稍後再試。',
    });

    const rawBody: unknown = await request.json();
    const input = registerBodySchema.parse(rawBody);
    assertStrongPassword(input.password);

    const emailLower = input.email.toLowerCase();
    const existing = await prisma.user.findUnique({
      where: { email: emailLower },
      select: { id: true },
    });
    if (existing) {
      throw new AppError('EMAIL_EXISTS', '此電子郵件已被註冊，請直接登入或更換信箱。');
    }

    const passwordHash = await hashPassword(input.password);
    const verifyToken = generateSecureToken(32);
    const verifyTokenHash = sha256Hex(verifyToken);
    const now = new Date();
    const verifyExpiresAt = new Date(now.getTime() + EMAIL_VERIFY_TTL_MS);

    const referralSource = [input.utmSource, input.ref].filter(Boolean).join('|').slice(0, 100) || null;
    const defaultMerchantName = (emailLower.split('@')[0] || '我的小店').slice(0, 60);

    const created = await prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          merchantName: defaultMerchantName,
          referralSource,
        },
      });

      const user = await tx.user.create({
        data: {
          tenantId: tenant.id,
          email: emailLower,
          passwordHash,
          role: 'MERCHANT_OWNER',
          emailVerifyTokenHash: verifyTokenHash,
          emailVerifyExpiresAt: verifyExpiresAt,
          acceptedTermsAt: now,
        },
      });

      await tx.subscription.create({
        data: {
          tenantId: tenant.id,
          planTier: 'FREE',
          billingCycle: 'NONE',
          status: 'ACTIVE',
        },
      });

      await tx.quotaBalance.create({
        data: {
          tenantId: tenant.id,
          planAiLimit: 10,
          planAiRemaining: 10,
          addonAiRemaining: 0,
          activeCampaignLimit: 1,
          monthlyOrderLimit: 30,
        },
      });

      await tx.quotaLedger.create({
        data: {
          tenantId: tenant.id,
          poolType: 'PLAN',
          entryType: 'SIGNUP_GRANT',
          delta: 10,
          balanceAfter: 10,
          refId: user.id,
          idempotencyKey: `signup_grant:${tenant.id}`,
        },
      });

      return { tenant, user };
    });

    await writeAuditLog({
      tenantId: created.tenant.id,
      actorUserId: created.user.id,
      actorRole: 'MERCHANT_OWNER',
      action: 'USER_REGISTERED',
      resourceType: 'USER',
      resourceId: created.user.id,
      severity: 'INFO',
      ipAddress,
      requestId,
      httpMethod: 'POST',
      endpoint: '/api/v1/auth/register',
      userAgent: request.headers.get('user-agent'),
      metadata: {
        referralSource,
      },
    });

    await sendVerificationEmail({
      toEmail: created.user.email,
      verifyToken,
      requestId,
    });

    const responseData: RegisterResponse = {
      userId: created.user.id,
      tenantId: created.tenant.id,
      email: created.user.email,
      emailVerified: false,
    };

    return jsonSuccess(responseData, { status: 201, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
