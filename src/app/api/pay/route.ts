import { NextResponse } from "next/server";
import { evaluatePaymentPolicy } from "@/lib/policy-engine";
import { ExecutePaymentSchema } from "@/lib/schemas";
import { checkRateLimit, jsonError, verifyApiKey, verifyOrigin } from "@/lib/server/security";
import {
  appendAuditEntry,
  buildSnapshot,
  createTxHash,
  getLeaseById,
  getUsedNonces,
  isGlobalFrozen,
  recordSettledPayment,
  updateLeaseState,
} from "@/lib/server/store";
import type { AuditEntry } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const originErr = verifyOrigin(req);
  if (originErr) return originErr;
  const keyErr = verifyApiKey(req);
  if (keyErr) return keyErr;
  const limitErr = checkRateLimit(req, "pay:post", 60);
  if (limitErr) return limitErr;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  const parsed = ExecutePaymentSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError("Invalid x402 payment payload.", 400);
  }

  const { leaseId, scenario, quote } = parsed.data;
  const lease = getLeaseById(leaseId);
  if (!lease) {
    return jsonError("Lease not found.", 404);
  }

  const nowSecs = Math.floor(Date.now() / 1000);
  const result = evaluatePaymentPolicy({
    globalFrozen: isGlobalFrozen(),
    lease,
    quote,
    usedNonces: getUsedNonces(),
    nowSecs,
  });

  updateLeaseState(result.updatedLease);

  let receiptHash: string | undefined;
  if (result.markNonceUsed && result.outcome === "SETTLED") {
    recordSettledPayment(quote.nonce, quote.amountStroops, nowSecs);
    receiptHash = createTxHash(`${leaseId}:${quote.nonce}`);
  }

  const auditEntry: AuditEntry = {
    id: `evt-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    timestamp: nowSecs,
    leaseId: lease.id,
    leaseLabel: lease.label,
    scenario,
    outcome: result.outcome,
    errorCode: result.errorCode,
    message: result.message,
    merchant: quote.merchant,
    merchantName: quote.merchantName,
    amountStroops: quote.amountStroops,
    assetCode: quote.assetCode,
    resourceHash: quote.resourceHash,
    nonce: quote.nonce,
  };

  appendAuditEntry(auditEntry);

  const status = result.outcome === "SETTLED" ? 200 : result.outcome === "PAUSED" ? 409 : 403;

  return NextResponse.json(
    {
      ok: result.outcome === "SETTLED",
      outcome: result.outcome,
      errorCode: result.errorCode ?? null,
      message: result.message,
      receipt:
        result.outcome === "SETTLED"
          ? {
              httpStatus: 200,
              receiptHash,
              resourceHash: quote.resourceHash,
              settledAt: nowSecs,
              payload: {
                feed: quote.resourcePath,
                stellarTvlUsd: 842_150_000,
                verifiedBy: "OrbitGuard x402 Receipt Gate",
              },
            }
          : null,
      auditEntry,
      snapshot: buildSnapshot(lease.ownerAddress),
    },
    { status },
  );
}
