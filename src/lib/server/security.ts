import "server-only";
import crypto from "node:crypto";
import { NextResponse } from "next/server";

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();
const MAX_BUCKETS = 10_000;

const DEFAULT_ALLOWED = new Set(["localhost:3000", "127.0.0.1:3000"]);

function getAllowedHosts(): Set<string> {
  const configured = process.env.ALLOWED_ORIGINS;
  const hosts = new Set(DEFAULT_ALLOWED);
  if (configured) {
    for (const raw of configured.split(",")) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      try {
        hosts.add(new URL(trimmed).host.toLowerCase());
      } catch {
        hosts.add(trimmed.toLowerCase());
      }
    }
  }
  return hosts;
}

function getClientIp(req: Request): string {
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "local";
  return "local";
}

function pruneExpiredBuckets(now: number): void {
  if (rateBuckets.size < MAX_BUCKETS) return;
  for (const [key, bucket] of rateBuckets) {
    if (now >= bucket.resetAt) {
      rateBuckets.delete(key);
    }
  }
  // If still full under abuse, drop oldest entries.
  if (rateBuckets.size >= MAX_BUCKETS) {
    const excess = rateBuckets.size - Math.floor(MAX_BUCKETS * 0.75);
    let dropped = 0;
    for (const key of rateBuckets.keys()) {
      rateBuckets.delete(key);
      dropped += 1;
      if (dropped >= excess) break;
    }
  }
}

/**
 * Verifies same-origin CSRF protection for mutating Route Handlers.
 * Requests with an explicit mismatched Origin header are rejected (403).
 */
export function verifyOrigin(req: Request): NextResponse | null {
  const origin = req.headers.get("origin");
  const secFetchSite = req.headers.get("sec-fetch-site");

  if (secFetchSite === "cross-site") {
    return NextResponse.json(
      { ok: false, error: "Cross-site requests are not allowed." },
      { status: 403 },
    );
  }

  if (!origin) {
    return null;
  }

  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = req.headers.get("host")?.toLowerCase();
    const allowed = getAllowedHosts();
    if (originHost === requestHost || allowed.has(originHost)) {
      return null;
    }
    return NextResponse.json(
      { ok: false, error: "Request origin is not permitted." },
      { status: 403 },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid Origin header." },
      { status: 403 },
    );
  }
}

/**
 * Memory-bounded sliding-window rate limiter keyed by client IP and route.
 * Returns HTTP 429 with standard Retry-After and X-RateLimit-* headers when exceeded.
 */
export function checkRateLimit(
  req: Request,
  bucketKey: string,
  limit = 60,
  windowMs = 60_000,
): NextResponse | null {
  const ip = getClientIp(req);
  const key = `${bucketKey}:${ip}`;
  const now = Date.now();
  pruneExpiredBuckets(now);

  const entry = rateBuckets.get(key);
  if (!entry || now >= entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }

  if (entry.count >= limit) {
    const retryAfterSecs = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return NextResponse.json(
      {
        ok: false,
        error: `Rate limit exceeded. Try again in ${retryAfterSecs}s.`,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(retryAfterSecs),
          "X-RateLimit-Limit": String(limit),
          "X-RateLimit-Remaining": "0",
          "X-RateLimit-Reset": String(Math.ceil(entry.resetAt / 1000)),
        },
      },
    );
  }

  entry.count += 1;
  return null;
}

export function jsonError(message: string, status = 400): NextResponse {
  return NextResponse.json({ ok: false, error: message }, { status });
}

/**
 * Optional API key guard for external callers (bots / curl / agents).
 * - If `ORBITGUARD_API_KEY` is unset, all callers are allowed (open demo mode).
 * - Same-origin browser requests from the OrbitGuard UI pass automatically.
 * - External callers must send a matching `x-api-key` header (constant-time compare).
 */
export function verifyApiKey(req: Request): NextResponse | null {
  const expected = process.env.ORBITGUARD_API_KEY?.trim();
  if (!expected) return null;

  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite === "same-origin") return null;

  const origin = req.headers.get("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const requestHost = req.headers.get("host")?.toLowerCase();
      if (originHost === requestHost || getAllowedHosts().has(originHost)) {
        return null;
      }
    } catch {
      // Fall through to header check.
    }
  }

  const provided = req.headers.get("x-api-key")?.trim() ?? "";
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return NextResponse.json(
      { ok: false, error: "Valid x-api-key header required for external API access." },
      { status: 401 },
    );
  }
  return null;
}
