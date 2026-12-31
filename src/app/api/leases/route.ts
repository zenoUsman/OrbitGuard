import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { CreateLeaseSchema, LeaseActionSchema } from "@/lib/schemas";
import { checkRateLimit, jsonError, verifyApiKey, verifyOrigin } from "@/lib/server/security";
import {
  appendAuditEntry,
  buildSnapshot,
  getLeaseById,
  insertLease,
  updateLeaseState,
} from "@/lib/server/store";
import { STROOPS_PER_UNIT } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const originErr = verifyOrigin(req);
  if (originErr) return originErr;
  const keyErr = verifyApiKey(req);
  if (keyErr) return keyErr;
  const limitErr = checkRateLimit(req, "leases:post", 30);
  if (limitErr) return limitErr;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  const parsed = CreateLeaseSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid lease parameters." },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const now = Math.floor(Date.now() / 1000);

  const newLease = insertLease({
    label: data.label,
    agentAddress: `GBAGENTORBITGUARD${crypto
      .randomBytes(20)
      .toString("hex")
      .toUpperCase()
      .slice(0, 39)}`,
    ownerAddress: data.ownerAddress,
    assetCode: data.assetCode,
    totalBudgetStroops: Math.round(data.totalBudgetUsd * STROOPS_PER_UNIT),
    spentStroops: 0,
    unitPriceCapStroops: Math.round(data.unitPriceCapUsd * STROOPS_PER_UNIT),
    referencePriceStroops: Math.round(data.referencePriceUsd * STROOPS_PER_UNIT),
    maxSpikeBps: Math.round(data.maxSpikePct * 100),
    expiresAt: now + data.ttlMinutes * 60,
    cooldownSecs: 0,
    maxTxsInWindow: data.maxTxsInWindow,
    windowSecs: data.windowSecs,
    windowStart: now,
    windowCount: 0,
    lastPaymentAt: 0,
    status: "ACTIVE",
    allowedMerchants: data.allowedMerchants,
    createdAt: now,
  });

  appendAuditEntry({
    id: `evt-${Date.now()}-${newLease.id}`,
    timestamp: now,
    leaseId: newLease.id,
    leaseLabel: newLease.label,
    scenario: "lease_created",
    outcome: data.txHash ? "SETTLED" : "INFO",
    message: data.txHash
      ? `Task lease created on Stellar Testnet ($${data.totalBudgetUsd.toFixed(2)} max, $${data.referencePriceUsd.toFixed(2)} ref price, +${data.maxSpikePct}% spike guard).`
      : `Task lease created ($${data.totalBudgetUsd.toFixed(2)} max, $${data.referencePriceUsd.toFixed(2)} ref price, +${data.maxSpikePct}% spike guard, ${data.ttlMinutes}m TTL).`,
    assetCode: newLease.assetCode,
    amountStroops: newLease.totalBudgetStroops,
    txHash: data.txHash,
  });

  return NextResponse.json({
    ok: true,
    lease: newLease,
    snapshot: buildSnapshot(data.ownerAddress),
  });
}

export async function PATCH(req: Request) {
  const originErr = verifyOrigin(req);
  if (originErr) return originErr;
  const keyErr = verifyApiKey(req);
  if (keyErr) return keyErr;
  const limitErr = checkRateLimit(req, "leases:patch", 40);
  if (limitErr) return limitErr;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  const parsed = LeaseActionSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError("Invalid lease action request.", 400);
  }

  const { leaseId, action, txHash } = parsed.data;
  const lease = getLeaseById(leaseId);
  if (!lease) {
    return jsonError("Lease not found.", 404);
  }

  const now = Math.floor(Date.now() / 1000);
  if (action === "resume") {
    if (lease.status === "FROZEN") {
      return jsonError("Frozen leases are permanent and cannot be resumed.", 409);
    }
    lease.status = "ACTIVE";
    lease.windowCount = 0;
    lease.windowStart = now;
    updateLeaseState(lease);
    appendAuditEntry({
      id: `evt-${Date.now()}-resume`,
      timestamp: now,
      leaseId: lease.id,
      leaseLabel: lease.label,
      scenario: "lease_resumed",
      outcome: "INFO",
      message: txHash
        ? "Owner resumed lease on Stellar Testnet and reset burst counter."
        : "Owner reviewed the alert and resumed the lease.",
      txHash,
    });
  } else if (action === "pause") {
    if (lease.status === "FROZEN") {
      return jsonError("Frozen leases cannot be paused.", 409);
    }
    lease.status = "PAUSED";
    updateLeaseState(lease);
    appendAuditEntry({
      id: `evt-${Date.now()}-pause`,
      timestamp: now,
      leaseId: lease.id,
      leaseLabel: lease.label,
      scenario: "lease_paused",
      outcome: "PAUSED",
      message: "Lease paused by owner.",
    });
  } else if (action === "freeze") {
    lease.status = "FROZEN";
    updateLeaseState(lease);
    appendAuditEntry({
      id: `evt-${Date.now()}-freeze`,
      timestamp: now,
      leaseId: lease.id,
      leaseLabel: lease.label,
      scenario: "lease_frozen",
      outcome: "BLOCKED",
      message: txHash
        ? "Lease permanently frozen on Stellar Testnet."
        : "Lease permanently frozen by owner.",
      txHash,
    });
  }

  return NextResponse.json({
    ok: true,
    lease,
    snapshot: buildSnapshot(lease.ownerAddress),
  });
}
