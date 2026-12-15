/**
 * Fixed-window rate limiting backed by the D1 `rate_limits` table (migration 0006).
 *
 * Each hit is one atomic upsert, so concurrent requests across isolates are counted
 * exactly. Fixed windows can admit up to twice the limit across a window boundary,
 * which is acceptable for brute-force and cost protection.
 */

export interface RateLimitHit {
  /** Hits in the current window, including this one. */
  count: number;
  /** Epoch ms at which the current window ends. */
  resetAt: number;
  windowStart: number;
}

/** Count one hit against `bucket` and return the new total for the current window. */
export async function hitRateLimit(db: D1Database, bucket: string, windowMs: number): Promise<RateLimitHit> {
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const resetAt = windowStart + windowMs;

  // Opportunistic sweep of expired windows (same approach as used_nonces).
  try {
    await db.prepare('DELETE FROM rate_limits WHERE expires_at < ?1').bind(now).run();
  } catch (e) {
    console.error('Rate-limit sweep failed:', e);
  }

  const row = await db.prepare(`
    INSERT INTO rate_limits (bucket, window_start, count, expires_at)
    VALUES (?1, ?2, 1, ?3)
    ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1
    RETURNING count
  `).bind(bucket, windowStart, resetAt).first<{ count: number }>();

  return { count: row?.count ?? 1, resetAt, windowStart };
}

/** Take back a hit, e.g. a login attempt that turned out to be successful. */
export async function undoRateLimitHit(db: D1Database, bucket: string, hit: RateLimitHit): Promise<void> {
  await db.prepare(
    'UPDATE rate_limits SET count = count - 1 WHERE bucket = ?1 AND window_start = ?2 AND count > 0'
  ).bind(bucket, hit.windowStart).run();
}

/** Seconds until the window resets, for the Retry-After header (at least 1). */
export function retryAfterSeconds(hit: RateLimitHit): number {
  return Math.max(1, Math.ceil((hit.resetAt - Date.now()) / 1000));
}

const MAX_CLIENT_IP_LENGTH = 64;

/**
 * Extract and bound the client IP for rate-limit bucketing.
 * Prefers Cloudflare's edge-set CF-Connecting-IP; falls back to True-Client-IP or the
 * first X-Forwarded-For token only when CF-Connecting-IP is absent, capped to 64 safe chars.
 */
export function extractClientIp(request: Request): string {
  const raw =
    request.headers.get('CF-Connecting-IP')?.trim() ||
    request.headers.get('True-Client-IP')?.trim() ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    '';
  if (!raw) return 'unknown';
  const cleaned = raw.replace(/[\x00-\x20\x7f]+/g, '').slice(0, MAX_CLIENT_IP_LENGTH);
  return cleaned || 'unknown';
}
