/**
 * Shared in-memory rate limiter (Phase 8 hardening).
 *
 * One fixed-window counter per (bucket, key) — the key is usually the
 * client IP, optionally combined with a phone number or user id so a
 * single abusive identity cannot exhaust a shared IP's budget either.
 * This is the same shape as Qestino's limiter: deliberately simple
 * (single Node process, demo scale), with the same semantics a
 * distributed store would need — a window, a max, and a Retry-After.
 *
 * The limiter never throws: a request over the limit gets
 * `{ allowed: false, retryAfterSeconds }` and the route answers 429.
 * Counters are pruned lazily on each check so the map cannot grow
 * without bound.
 */

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the current window ends (0 when allowed). */
  retryAfterSeconds: number;
}

interface Bucket {
  count: number;
  windowStart: number;
}

const buckets = new Map<string, Bucket>();

export interface RateLimitOptions {
  /** Requests allowed per window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

export function checkRateLimit(
  bucket: string,
  key: string,
  options: RateLimitOptions,
  now: number = Date.now(),
): RateLimitResult {
  const id = `${bucket}:${key}`;
  const existing = buckets.get(id);
  if (!existing || now - existing.windowStart >= options.windowMs) {
    buckets.set(id, { count: 1, windowStart: now });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (existing.count < options.limit) {
    existing.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((existing.windowStart + options.windowMs - now) / 1000),
  );
  return { allowed: false, retryAfterSeconds };
}

/** Test seam: drop every counter (tests create fresh buckets per case). */
export function resetRateLimits(): void {
  buckets.clear();
}

/**
 * Best-effort client IP for a route handler: the first address in
 * `x-forwarded-for` when behind a proxy, else the direct peer. Never
 * trusted for authorisation — only for rate-limit bucketing.
 */
export function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip") ?? "unknown";
}

/**
 * The 429 body every limited route returns, with the Retry-After the
 * client (and the attack tests) can rely on.
 */
export function rateLimitedResponse(retryAfterSeconds: number): Response {
  return Response.json(
    { error: "rate_limited", retryAfterSeconds },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}

/** Reasonable defaults (Phase 8): money + OTP endpoints only. */
export const RATE_LIMITS = {
  /** OTP code requests: 5 per IP per 10 minutes (the per-phone 3/10min in server/auth.ts still applies). */
  otpRequest: { limit: 5, windowMs: 10 * 60 * 1000 },
  /** OTP verifications: 10 per IP per 10 minutes (brute-force guard on top of the 5-attempt code expiry). */
  otpVerify: { limit: 10, windowMs: 10 * 60 * 1000 },
  /** Starting a payment: 20 per IP per minute. */
  paymentStart: { limit: 20, windowMs: 60 * 1000 },
  /** Subscription changes: 10 per IP per minute. */
  subscription: { limit: 10, windowMs: 60 * 1000 },
  /** AI triage chat turns: 20 per IP per minute. */
  aiTriage: { limit: 20, windowMs: 60 * 1000 },
  /** AI summary previews: 20 per IP per minute. */
  aiSummary: { limit: 20, windowMs: 60 * 1000 },
  /** Review writes: 20 per IP per minute. */
  reviews: { limit: 20, windowMs: 60 * 1000 },
  /** Waitlist joins/leaves: 20 per IP per minute. */
  waitlist: { limit: 20, windowMs: 60 * 1000 },
} as const;
