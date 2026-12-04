import { sha256Hex } from './crypto';
import { AppError } from './errors';
import { getRedis } from './redis';

const LOGIN_FAIL_WINDOW_SECONDS = 15 * 60; // 15 分鐘
const LOGIN_LOCK_SECONDS = 30 * 60; // 鎖定 30 分鐘
const LOGIN_MAX_FAILURES = 5;

/**
 * 執行通用速率限制檢查，超限時拋出 429 RATE_LIMITED（含 retryAfterSeconds）
 */
export async function enforceRateLimit(params: {
  key: string;
  limit: number;
  windowSeconds: number;
  message?: string;
}): Promise<void> {
  const redis = getRedis();
  const result = await redis.checkRateLimit(params.key, params.limit, params.windowSeconds);
  if (!result.allowed) {
    throw new AppError(
      'RATE_LIMITED',
      params.message ?? '操作過於頻繁，請稍後再試。',
      {
        details: {
          retryAfterSeconds: result.retryAfterSeconds,
        },
      },
    );
  }
}

/**
 * 檢查登入帳號與來源 IP 是否正處於暴力破解鎖定期（30 分鐘）
 */
export async function assertLoginNotLocked(emailLower: string, ipAddress: string): Promise<void> {
  const redis = getRedis();
  const emailHash = sha256Hex(emailLower);
  const emailLockKey = `login_lock:email:${emailHash}`;
  const ipLockKey = `login_lock:ip:${ipAddress}`;

  const [emailTtl, ipTtl] = await Promise.all([redis.ttl(emailLockKey), redis.ttl(ipLockKey)]);
  const maxTtl = Math.max(emailTtl, ipTtl);
  if (maxTtl > 0) {
    throw new AppError(
      'ACCOUNT_LOCKED',
      '連續登入失敗次數過多，帳號暫時鎖定 30 分鐘，請稍後再試。',
      {
        details: {
          retryAfterSeconds: maxTtl,
        },
      },
    );
  }
}

/**
 * 記錄登入失敗次數（Email 與 IP 雙維度追蹤，15 分鐘內達 5 次觸發 30 分鐘鎖定）
 * 回傳本次失敗是否剛觸發鎖定。
 */
export async function recordLoginFailure(
  emailLower: string,
  ipAddress: string,
): Promise<{ locked: boolean; retryAfterSeconds: number }> {
  const redis = getRedis();
  const emailHash = sha256Hex(emailLower);

  const emailFailKey = `login_fail:email:${emailHash}`;
  const ipFailKey = `login_fail:ip:${ipAddress}`;

  const [emailCount, ipCount] = await Promise.all([
    redis.incr(emailFailKey),
    redis.incr(ipFailKey),
  ]);

  if (emailCount === 1) {
    await redis.expire(emailFailKey, LOGIN_FAIL_WINDOW_SECONDS);
  }
  if (ipCount === 1) {
    await redis.expire(ipFailKey, LOGIN_FAIL_WINDOW_SECONDS);
  }

  let locked = false;
  if (emailCount >= LOGIN_MAX_FAILURES) {
    await redis.set(`login_lock:email:${emailHash}`, '1', { ex: LOGIN_LOCK_SECONDS });
    locked = true;
  }
  if (ipCount >= LOGIN_MAX_FAILURES) {
    await redis.set(`login_lock:ip:${ipAddress}`, '1', { ex: LOGIN_LOCK_SECONDS });
    locked = true;
  }

  return {
    locked,
    retryAfterSeconds: locked ? LOGIN_LOCK_SECONDS : 0,
  };
}

/**
 * 登入成功後清除該 Email 的失敗計數
 */
export async function clearLoginFailures(emailLower: string): Promise<void> {
  const redis = getRedis();
  const emailHash = sha256Hex(emailLower);
  await redis.del(`login_fail:email:${emailHash}`);
}

/**
 * 公開端點異常 404 列舉防護（對齊 docs/SDD_SECURITY.md §3.3）
 */
export async function assertPublicNotBanned(scope: 'campaign' | 'order', ipAddress: string): Promise<void> {
  const redis = getRedis();
  const ttl = await redis.ttl(`public_ban:${scope}:${ipAddress}`);
  if (ttl > 0) {
    throw new AppError('RATE_LIMITED', '查詢異常頻繁，請稍後再試。', {
      details: { retryAfterSeconds: ttl },
    });
  }
}

export async function recordPublicNotFound(
  scope: 'campaign' | 'order',
  ipAddress: string,
): Promise<boolean> {
  const redis = getRedis();
  const threshold = scope === 'campaign' ? 20 : 10;
  const counterKey = `public_404:${scope}:${ipAddress}`;
  const count = await redis.incr(counterKey);
  if (count === 1) {
    await redis.expire(counterKey, 60);
  }
  if (count >= threshold) {
    await redis.set(`public_ban:${scope}:${ipAddress}`, '1', { ex: 15 * 60 });
    return true;
  }
  return false;
}
