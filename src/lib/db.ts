import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  hibiPrisma?: PrismaClient;
};

/**
 * PrismaClient 單例（避免 Next.js 開發模式 HMR 重複建立資料庫連線池）
 */
export const prisma: PrismaClient =
  globalForPrisma.hibiPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.hibiPrisma = prisma;
}
