import crypto from 'node:crypto';
import { AppError } from './errors';
import { getRedis } from './redis';

const IDEMPOTENCY_LOCK_TTL_SECONDS = 30;
const IDEMPOTENCY_RESULT_TTL_SECONDS = 24 * 60 * 60; // 保留 24 小時

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface StoredIdempotencyRecord<T> {
  status: number;
  data: T;
}

/**
 * 驗證並擷取強制要求的 Idempotency-Key Header（UUID 格式）
 */
export function requireIdempotencyKey(req: Request): string {
  const raw = req.headers.get('idempotency-key')?.trim();
  if (!raw || !UUID_REGEX.test(raw)) {
    throw new AppError(
      'VALIDATION_ERROR',
      '缺少或無效的 Idempotency-Key 標頭（須為有效 UUID 格式）。',
      { details: { field: 'Idempotency-Key' } },
    );
  }
  return raw.toLowerCase();
}

/**
 * 執行具冪等保護的操作：
 * - 若相同 namespace + key 已有快取結果，直接回傳該結果，避免重複建立訂單。
 * - 若相同 key 正在併發處理中，立即回傳 409 IDEMPOTENCY_IN_PROGRESS。
 * - 執行成功後寫入結果快取並釋放處理鎖；執行失敗則釋放鎖讓用戶可重試。
 */
export async function executeIdempotent<T>(params: {
  namespace: string;
  key: string;
  handler: () => Promise<StoredIdempotencyRecord<T>>;
}): Promise<{ record: StoredIdempotencyRecord<T>; replayed: boolean }> {
  const redis = getRedis();
  const resultKey = `idem:res:${params.namespace}:${params.key}`;
  const lockKey = `idem:lock:${params.namespace}:${params.key}`;

  const cachedRaw = await redis.get(resultKey);
  if (cachedRaw) {
    const parsed = JSON.parse(cachedRaw) as StoredIdempotencyRecord<T>;
    return { record: parsed, replayed: true };
  }

  const lockToken = crypto.randomUUID();
  const acquired = await redis.acquireLock(lockKey, lockToken, IDEMPOTENCY_LOCK_TTL_SECONDS);
  if (!acquired) {
    throw new AppError('IDEMPOTENCY_IN_PROGRESS', '相同的請求正在處理中，請勿重複送出。');
  }

  try {
    // 取得鎖後再次確認結果（Double-Check）
    const doubleCheckRaw = await redis.get(resultKey);
    if (doubleCheckRaw) {
      const parsed = JSON.parse(doubleCheckRaw) as StoredIdempotencyRecord<T>;
      return { record: parsed, replayed: true };
    }

    const record = await params.handler();
    await redis.set(resultKey, JSON.stringify(record), { ex: IDEMPOTENCY_RESULT_TTL_SECONDS });
    return { record, replayed: false };
  } finally {
    await redis.releaseLock(lockKey, lockToken);
  }
}
