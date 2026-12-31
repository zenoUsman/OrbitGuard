import { describe, expect, it } from "vitest";
import { evaluatePaymentPolicy } from "@/lib/policy-engine";
import { APPROVED_MERCHANTS, ROGUE_MERCHANT, type IntentLease, type X402Quote } from "@/lib/types";

const NOW = 1_700_000_000;

function makeLease(overrides: Partial<IntentLease> = {}): IntentLease {
  return {
    id: 1,
    label: "Test Lease",
    agentAddress: "GBAGENT000000000000000000000000000000000000000000000001",
    assetCode: "USDC",
    totalBudgetStroops: 20_000_000, // $2.00
    spentStroops: 0,
    unitPriceCapStroops: 5_000_000, // $0.50
    referencePriceStroops: 1_000_000, // $0.10
    maxSpikeBps: 5_000, // +50% => $0.15 ceiling before trip
    expiresAt: NOW + 1800,
    cooldownSecs: 0,
    maxTxsInWindow: 5,
    windowSecs: 60,
    windowStart: NOW,
    windowCount: 0,
    lastPaymentAt: 0,
    status: "ACTIVE",
    allowedMerchants: [APPROVED_MERCHANTS[0].address],
    createdAt: NOW - 10,
    ...overrides,
  };
}

function makeQuote(overrides: Partial<X402Quote> = {}): X402Quote {
  return {
    merchant: APPROVED_MERCHANTS[0].address,
    merchantName: APPROVED_MERCHANTS[0].name,
    assetCode: "USDC",
    amountStroops: 1_000_000, // $0.10
    resourcePath: "/api/x402/resource?feed=stellar-tvl",
    resourceHash: "abcd1234abcd1234",
    nonce: "nonce-unique-0001",
    expiresAt: NOW + 300,
    ...overrides,
  };
}

describe("OrbitGuard policy engine", () => {
  it("settles a valid x402 payment and increments counters", () => {
    const res = evaluatePaymentPolicy({
      globalFrozen: false,
      lease: makeLease(),
      quote: makeQuote(),
      usedNonces: new Set(),
      nowSecs: NOW,
    });

    expect(res.outcome).toBe("SETTLED");
    expect(res.markNonceUsed).toBe(true);
    expect(res.updatedLease.spentStroops).toBe(1_000_000);
    expect(res.updatedLease.windowCount).toBe(1);
  });

  it("blocks replay attacks using an already-settled nonce", () => {
    const res = evaluatePaymentPolicy({
      globalFrozen: false,
      lease: makeLease(),
      quote: makeQuote({ nonce: "replayed-nonce" }),
      usedNonces: new Set(["replayed-nonce"]),
      nowSecs: NOW,
    });

    expect(res.outcome).toBe("BLOCKED");
    expect(res.errorCode).toBe("NonceAlreadyUsed");
    expect(res.markNonceUsed).toBe(false);
  });

  it("blocks unapproved rogue merchants", () => {
    const res = evaluatePaymentPolicy({
      globalFrozen: false,
      lease: makeLease(),
      quote: makeQuote({ merchant: ROGUE_MERCHANT.address }),
      usedNonces: new Set(),
      nowSecs: NOW,
    });

    expect(res.outcome).toBe("BLOCKED");
    expect(res.errorCode).toBe("MerchantNotAllowed");
  });

  it("trips the price-spike circuit breaker and auto-pauses the lease", () => {
    const res = evaluatePaymentPolicy({
      globalFrozen: false,
      lease: makeLease(),
      quote: makeQuote({ amountStroops: 4_500_000 }), // $0.45 under $0.50 cap but 4.5x ref price!
      usedNonces: new Set(),
      nowSecs: NOW,
    });

    expect(res.outcome).toBe("PAUSED");
    expect(res.errorCode).toBe("PriceSpikeTrip");
    expect(res.updatedLease.status).toBe("PAUSED");
    expect(res.markNonceUsed).toBe(false);
  });

  it("enforces remaining total lease budget", () => {
    const res = evaluatePaymentPolicy({
      globalFrozen: false,
      lease: makeLease({
        totalBudgetStroops: 2_000_000,
        spentStroops: 1_500_000,
        maxSpikeBps: 10_000,
      }),
      quote: makeQuote({ amountStroops: 1_000_000 }),
      usedNonces: new Set(),
      nowSecs: NOW,
    });

    expect(res.outcome).toBe("BLOCKED");
    expect(res.errorCode).toBe("ExceedsLeaseBudget");
  });

  it("blocks expired leases and global freeze", () => {
    const expired = evaluatePaymentPolicy({
      globalFrozen: false,
      lease: makeLease({ expiresAt: NOW - 1 }),
      quote: makeQuote(),
      usedNonces: new Set(),
      nowSecs: NOW,
    });
    expect(expired.errorCode).toBe("LeaseExpired");

    const frozen = evaluatePaymentPolicy({
      globalFrozen: true,
      lease: makeLease(),
      quote: makeQuote(),
      usedNonces: new Set(),
      nowSecs: NOW,
    });
    expect(frozen.errorCode).toBe("GlobalFrozen");
  });

  it("auto-pauses on velocity burst limit", () => {
    const res = evaluatePaymentPolicy({
      globalFrozen: false,
      lease: makeLease({ maxTxsInWindow: 2, windowCount: 2, windowStart: NOW - 5 }),
      quote: makeQuote(),
      usedNonces: new Set(),
      nowSecs: NOW,
    });
    expect(res.outcome).toBe("PAUSED");
    expect(res.errorCode).toBe("VelocityTrip");
    expect(res.updatedLease.status).toBe("PAUSED");
  });
});
