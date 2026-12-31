import { NextResponse } from "next/server";
import { getOracleSnapshot } from "@/lib/server/oracle";
import { checkRateLimit } from "@/lib/server/security";

export const dynamic = "force-dynamic";

// action-scan: public (read-only median oracle reference prices)
export async function GET(req: Request) {
  const limitErr = checkRateLimit(req, "oracle:get", 30);
  if (limitErr) return limitErr;

  const oracle = await getOracleSnapshot();
  return NextResponse.json({
    ok: true,
    oracle,
  });
}
