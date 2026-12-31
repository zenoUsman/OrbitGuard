import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, jsonError, verifyApiKey, verifyOrigin } from "@/lib/server/security";
import {
  appendAuditEntry,
  buildSnapshot,
  setGlobalFrozen,
} from "@/lib/server/store";
import { STROOPS_PER_UNIT } from "@/lib/types";

export const dynamic = "force-dynamic";

const VaultActionSchema = z.object({
  action: z.enum(["withdraw", "close"]),
  amountUsd: z.number().finite().positive().max(1_000_000).optional(),
  txHash: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "Invalid Stellar transaction hash.")
    .optional(),
});

export async function POST(req: Request) {
  const originErr = verifyOrigin(req);
  if (originErr) return originErr;
  const keyErr = verifyApiKey(req);
  if (keyErr) return keyErr;
  const limitErr = checkRateLimit(req, "vault:post", 20);
  if (limitErr) return limitErr;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  const parsed = VaultActionSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError("Invalid vault action payload.", 400);
  }

  const { action, amountUsd, txHash } = parsed.data;
  const now = Math.floor(Date.now() / 1000);
  const snapshot = buildSnapshot();

  if (action === "close") {
    setGlobalFrozen(true);
    appendAuditEntry({
      id: `evt-${Date.now()}-close`,
      timestamp: now,
      leaseId: 0,
      leaseLabel: "Global Vault",
      scenario: "global_freeze",
      outcome: "BLOCKED",
      message: txHash
        ? "Vault closed on Stellar Testnet. All spending frozen and balance swept to owner."
        : "Vault closed. All spending frozen and remaining balance marked for sweep.",
      amountStroops: snapshot.vaultBalanceStroops,
      assetCode: "USDC",
      txHash,
    });
    return NextResponse.json({ ok: true, snapshot: buildSnapshot() });
  }

  const amountStroops = Math.round((amountUsd ?? 0) * STROOPS_PER_UNIT);
  if (amountStroops <= 0) {
    return jsonError("Enter a valid positive withdrawal amount.", 400);
  }

  appendAuditEntry({
    id: `evt-${Date.now()}-withdraw`,
    timestamp: now,
    leaseId: 0,
    leaseLabel: "Global Vault",
    scenario: "global_freeze",
    outcome: "INFO",
    message: txHash
      ? `Withdrew $${(amountUsd ?? 0).toFixed(2)} from vault on Stellar Testnet.`
      : `Recorded withdrawal request for $${(amountUsd ?? 0).toFixed(2)} to owner wallet.`,
    amountStroops,
    assetCode: "USDC",
    txHash,
  });

  return NextResponse.json({ ok: true, snapshot: buildSnapshot() });
}
