import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type {
  AdminMemberItemDto,
  AdminMembersListResponse,
  BillingCycle,
  PlanTier,
  SubscriptionStatus,
  UserRole,
} from '@contracts/types/api';
import { requireAuth, requireRole } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const uuidSchema = z.string().uuid();

const listQuerySchema = z.object({
  page: z.coerce.number().int('頁碼必須為整數').min(1, '頁碼不得小於 1').default(1),
  pageSize: z.coerce
    .number()
    .int('每頁筆數必須為整數')
    .min(1, '每頁筆數不得小於 1')
    .max(100, '每頁筆數不得超過 100')
    .default(20),
  q: z.string().trim().max(120, '搜尋關鍵字不得超過 120 字元').optional(),
  role: z.enum(['ALL', 'MERCHANT_OWNER', 'MERCHANT_STAFF', 'SYS_ADMIN']).default('ALL'),
  planTier: z.enum(['ALL', 'FREE', 'STARTER', 'PRO']).default('ALL'),
  status: z.enum(['ALL', 'ACTIVE', 'SUSPENDED']).default('ALL'),
  emailVerified: z.enum(['ALL', 'VERIFIED', 'UNVERIFIED']).default('ALL'),
});

function parseUserRole(raw: string): UserRole {
  if (raw === 'SYS_ADMIN' || raw === 'MERCHANT_STAFF') {
    return raw;
  }
  return 'MERCHANT_OWNER';
}

function parsePlanTier(raw: string | null | undefined): PlanTier | null {
  if (raw === 'FREE' || raw === 'STARTER' || raw === 'PRO') {
    return raw;
  }
  return null;
}

function parseBillingCycle(raw: string | null | undefined): BillingCycle | null {
  if (raw === 'NONE' || raw === 'MONTHLY' || raw === 'YEARLY' || raw === 'EARLY_BIRD') {
    return raw;
  }
  return null;
}

function parseSubscriptionStatus(raw: string | null | undefined): SubscriptionStatus | null {
  if (raw === 'ACTIVE' || raw === 'PAST_DUE' || raw === 'CANCELLED') {
    return raw;
  }
  return null;
}

/**
 * GET /api/v1/admin/members
 * 取得全站會員狀態彙總統計與分頁清單（限 SYS_ADMIN，嚴格隔離買家 PII 與賣家網銀資訊）
 */
export async function GET(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['SYS_ADMIN']);

    const { searchParams } = new URL(request.url);
    const query = listQuerySchema.parse({
      page: searchParams.get('page') ?? undefined,
      pageSize: searchParams.get('pageSize') ?? undefined,
      q: searchParams.get('q') ?? undefined,
      role: searchParams.get('role') ?? undefined,
      planTier: searchParams.get('planTier') ?? undefined,
      status: searchParams.get('status') ?? undefined,
      emailVerified: searchParams.get('emailVerified') ?? undefined,
    });

    const whereConditions: Prisma.UserWhereInput[] = [];

    if (query.q && query.q.length > 0) {
      const orClauses: Prisma.UserWhereInput[] = [
        { email: { contains: query.q, mode: 'insensitive' } },
        { tenant: { merchantName: { contains: query.q, mode: 'insensitive' } } },
      ];
      // UUID 欄位僅於格式合法時精準比對，避免 PostgreSQL 型別錯誤
      if (uuidSchema.safeParse(query.q).success) {
        orClauses.push({ tenantId: query.q });
        orClauses.push({ id: query.q });
      }
      whereConditions.push({ OR: orClauses });
    }

    if (query.role !== 'ALL') {
      whereConditions.push({ role: query.role });
    }

    if (query.planTier !== 'ALL') {
      whereConditions.push({
        tenant: {
          subscription: {
            planTier: query.planTier,
          },
        },
      });
    }

    if (query.status === 'ACTIVE') {
      whereConditions.push({ isSuspended: false });
    } else if (query.status === 'SUSPENDED') {
      whereConditions.push({ isSuspended: true });
    }

    if (query.emailVerified === 'VERIFIED') {
      whereConditions.push({ emailVerifiedAt: { not: null } });
    } else if (query.emailVerified === 'UNVERIFIED') {
      whereConditions.push({ emailVerifiedAt: null });
    }

    const where: Prisma.UserWhereInput =
      whereConditions.length > 0 ? { AND: whereConditions } : {};

    const now = new Date();
    const nowMs = now.getTime();
    const skip = (query.page - 1) * query.pageSize;

    // 嚴格白名單欄位查詢：絕不選取 passwordHash、emailVerifyTokenHash、paymentInstructions 或任何買家 PII
    const [
      totalUsers,
      verifiedUsers,
      suspendedUsers,
      throttledTenants,
      planGroups,
      filteredTotal,
      memberRows,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { emailVerifiedAt: { not: null } } }),
      prisma.user.count({ where: { isSuspended: true } }),
      prisma.tenant.count({ where: { aiThrottledUntil: { gt: now } } }),
      prisma.subscription.groupBy({
        by: ['planTier'],
        _count: { _all: true },
      }),
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.pageSize,
        select: {
          id: true,
          email: true,
          role: true,
          emailVerifiedAt: true,
          isSuspended: true,
          createdAt: true,
          tenantId: true,
          tenant: {
            select: {
              merchantName: true,
              onboardingCompletedAt: true,
              aiThrottledUntil: true,
              subscription: {
                select: {
                  planTier: true,
                  billingCycle: true,
                  status: true,
                },
              },
              quotaBalance: {
                select: {
                  planAiRemaining: true,
                  addonAiRemaining: true,
                },
              },
              _count: {
                select: {
                  campaigns: true,
                  orders: true,
                },
              },
            },
          },
        },
      }),
    ]);

    const planDistribution = {
      free: 0,
      starter: 0,
      pro: 0,
    };

    for (const group of planGroups) {
      if (group.planTier === 'FREE') {
        planDistribution.free = group._count._all;
      } else if (group.planTier === 'STARTER') {
        planDistribution.starter = group._count._all;
      } else if (group.planTier === 'PRO') {
        planDistribution.pro = group._count._all;
      }
    }

    const items: AdminMemberItemDto[] = memberRows.map((row) => {
      const tenant = row.tenant;
      const throttledUntil = tenant?.aiThrottledUntil ?? null;
      const isThrottled = throttledUntil !== null && throttledUntil.getTime() > nowMs;

      return {
        userId: row.id,
        email: row.email,
        role: parseUserRole(row.role),
        emailVerified: row.emailVerifiedAt !== null,
        emailVerifiedAt: row.emailVerifiedAt ? row.emailVerifiedAt.toISOString() : null,
        isSuspended: row.isSuspended,
        createdAt: row.createdAt.toISOString(),
        tenantId: row.tenantId,
        merchantName: tenant?.merchantName ?? null,
        planTier: parsePlanTier(tenant?.subscription?.planTier),
        billingCycle: parseBillingCycle(tenant?.subscription?.billingCycle),
        subscriptionStatus: parseSubscriptionStatus(tenant?.subscription?.status),
        onboardingCompleted: tenant?.onboardingCompletedAt != null,
        isThrottled,
        aiThrottledUntil: isThrottled && throttledUntil ? throttledUntil.toISOString() : null,
        planAiRemaining: tenant?.quotaBalance?.planAiRemaining ?? null,
        addonAiRemaining: tenant?.quotaBalance?.addonAiRemaining ?? null,
        campaignCount: tenant?._count.campaigns ?? 0,
        orderCount: tenant?._count.orders ?? 0,
      };
    });

    const responseData: AdminMembersListResponse = {
      summary: {
        totalUsers,
        verifiedUsers,
        unverifiedUsers: Math.max(0, totalUsers - verifiedUsers),
        suspendedUsers,
        throttledTenants,
        planDistribution,
      },
      items,
    };

    return jsonSuccess(responseData, {
      status: 200,
      requestId,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total: filteredTotal,
      },
    });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
