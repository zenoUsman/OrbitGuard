import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/server/security";
import { buildSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

const STELLAR_PUBKEY_RE = /^G[A-Z2-7]{55}$/;

// action-scan: public (read-only telemetry snapshot scoped by owner address)
export async function GET(req: Request) {
  const limitErr = checkRateLimit(req, "state:get", 90);
  if (limitErr) return limitErr;

  const { searchParams } = new URL(req.url);
  const rawOwner = searchParams.get("owner")?.trim();
  const ownerFilter = rawOwner && STELLAR_PUBKEY_RE.test(rawOwner) ? rawOwner : undefined;

  return NextResponse.json({
    ok: true,
    snapshot: buildSnapshot(ownerFilter),
  });
}
