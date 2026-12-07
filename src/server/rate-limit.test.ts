import { beforeEach, describe, expect, it } from "vitest";
import {
  checkRateLimit,
  clientIp,
  rateLimitedResponse,
  resetRateLimits,
  RATE_LIMITS,
} from "./rate-limit";

/** Phase 8: the shared limiter's window, per-key isolation and 429 shape. */

beforeEach(() => {
  resetRateLimits();
});

describe("checkRateLimit", () => {
  it("allows up to the limit, then denies with a Retry-After", () => {
    const opts = { limit: 3, windowMs: 60_000 };
    expect(checkRateLimit("b", "k", opts, 0).allowed).toBe(true);
    expect(checkRateLimit("b", "k", opts, 1000).allowed).toBe(true);
    expect(checkRateLimit("b", "k", opts, 2000).allowed).toBe(true);
    const denied = checkRateLimit("b", "k", opts, 3000);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBe(57);
  });

  it("a new window resets the counter", () => {
    const opts = { limit: 1, windowMs: 60_000 };
    expect(checkRateLimit("b", "k", opts, 0).allowed).toBe(true);
    expect(checkRateLimit("b", "k", opts, 1000).allowed).toBe(false);
    expect(checkRateLimit("b", "k", opts, 60_000).allowed).toBe(true);
  });

  it("buckets are isolated per key", () => {
    const opts = { limit: 1, windowMs: 60_000 };
    expect(checkRateLimit("b", "ip-1", opts, 0).allowed).toBe(true);
    expect(checkRateLimit("b", "ip-1", opts, 0).allowed).toBe(false);
    expect(checkRateLimit("b", "ip-2", opts, 0).allowed).toBe(true);
  });

  it("the shipped OTP/payment limits are sane", () => {
    expect(RATE_LIMITS.otpRequest.limit).toBeGreaterThan(0);
    expect(RATE_LIMITS.otpVerify.limit).toBeGreaterThan(RATE_LIMITS.otpRequest.limit);
    expect(RATE_LIMITS.paymentStart.limit).toBeGreaterThan(0);
    expect(RATE_LIMITS.subscription.limit).toBeGreaterThan(0);
  });
});

describe("clientIp", () => {
  it("takes the first x-forwarded-for address", () => {
    const req = new Request("http://localhost/", {
      headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8" },
    });
    expect(clientIp(req)).toBe("1.2.3.4");
  });

  it("falls back to x-real-ip, then unknown", () => {
    const withReal = new Request("http://localhost/", { headers: { "x-real-ip": "9.9.9.9" } });
    expect(clientIp(withReal)).toBe("9.9.9.9");
    expect(clientIp(new Request("http://localhost/"))).toBe("unknown");
  });
});

describe("rateLimitedResponse", () => {
  it("is a 429 with a Retry-After header and a stable error body", async () => {
    const res = rateLimitedResponse(42);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(await res.json()).toEqual({ error: "rate_limited", retryAfterSeconds: 42 });
  });
});
