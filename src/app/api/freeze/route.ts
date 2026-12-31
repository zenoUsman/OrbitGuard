import { NextResponse } from "next/server";
import { GlobalFreezeSchema } from "@/lib/schemas";
import { checkRateLimit, jsonError, verifyApiKey, verifyOrigin } from "@/lib/server/security";
import {
  appendAuditEntry,
  buildSnapshot,
  isGlobalFrozen,
  setGlobalFrozen,
} from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const originErr = verifyOrigin(req);
  if (originErr) return originErr;
  const keyErr = verifyApiKey(req);
  if (keyErr) return keyErr;
  const limitErr = checkRateLimit(req, "freeze:post", 30);
  if (limitErr) return limitErr;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  const parsed = GlobalFreezeSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError("Invalid freeze payload.", 400);
  }

  setGlobalFrozen(parsed.data.frozen);
  const now = Math.floor(Date.now() / 1000);

  appendAuditEntry({
    id: `evt-${Date.now()}-global`,
    timestamp: now,
    leaseId: 0,
    leaseLabel: "Global Vault",
    scenario: "global_freeze",
    outcome: parsed.data.frozen ? "BLOCKED" : "INFO",
    message: parsed.data.frozen
      ? "Emergency kill switch enabled. All agent leases are halted."
      : "Emergency kill switch cleared. Active leases can transact again.",
    txHash: parsed.data.txHash,
  });

  return NextResponse.json({
    ok: true,
    globalFrozen: isGlobalFrozen(),
    snapshot: buildSnapshot(),
  });
}
