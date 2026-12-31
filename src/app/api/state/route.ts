import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/server/security";
import { buildSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

// action-scan: public (read-only telemetry snapshot)
export async function GET(req: Request) {
  const limitErr = checkRateLimit(req, "state:get", 90);
  if (limitErr) return limitErr;

  return NextResponse.json({
    ok: true,
    snapshot: buildSnapshot(),
  });
}
