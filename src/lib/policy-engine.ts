import type { GuardErrorCode, IntentLease, X402Quote } from "./types";

const BPS_DENOM = 10_000;

export interface PolicyEvaluation {
  outcome: "SETTLED" | "BLOCKED" | "PAUSED";
  errorCode?: GuardErrorCode;
  message: string;
  updatedLease: IntentLease;
  markNonceUsed: boolean;
}

/**
 * Pure deterministic policy evaluator mirroring `contracts/orbit_guard/src/lib.rs`.
 * Every check runs in the exact same order as the Soroban smart contract so
 * unit tests, sandbox mode, and on-chain execution share one security invariant.
 */
export function evaluatePaymentPolicy(params: {
  globalFrozen: boolean;
  lease: IntentLease;
  quote: X402Quote;
  usedNonces: ReadonlySet<string>;
  nowSecs: number;
}): PolicyEvaluation {
  const { globalFrozen, lease, quote, usedNonces, nowSecs } = params;

  if (globalFrozen) {
    return {
      outcome: "BLOCKED",
      errorCode: "GlobalFrozen",
      message: "Global emergency kill switch is active. All agent payments are halted.",
      updatedLease: lease,
      markNonceUsed: false,
    };
  }

  if (lease.status === "FROZEN") {
    return {
      outcome: "BLOCKED",
      errorCode: "LeaseFrozen",
      message: "This lease is permanently frozen by the owner and cannot be used or resumed.",
      updatedLease: lease,
      markNonceUsed: false,
    };
  }

  if (lease.status === "PAUSED") {
    return {
      outcome: "BLOCKED",
      errorCode: "LeasePaused",
      message: "Lease is paused by the circuit breaker. Owner review is required to resume.",
      updatedLease: lease,
      markNonceUsed: false,
    };
  }

  if (nowSecs >= lease.expiresAt) {
    return {
      outcome: "BLOCKED",
      errorCode: "LeaseExpired",
      message: "Intent lease TTL has expired. Mint a new task lease to continue.",
      updatedLease: lease,
      markNonceUsed: false,
    };
  }

  if (nowSecs >= quote.expiresAt) {
    return {
      outcome: "BLOCKED",
      errorCode: "QuoteExpired",
      message: "HTTP x402 payment quote expired before settlement.",
      updatedLease: lease,
      markNonceUsed: false,
    };
  }

  if (quote.amountStroops <= 0 || quote.assetCode !== lease.assetCode) {
    return {
      outcome: "BLOCKED",
      errorCode: "InvalidAmount",
      message: `Quote asset or amount does not match lease asset (${lease.assetCode}).`,
      updatedLease: lease,
      markNonceUsed: false,
    };
  }

  if (usedNonces.has(quote.nonce)) {
    return {
      outcome: "BLOCKED",
      errorCode: "NonceAlreadyUsed",
      message: "Replay detected: this x402 quote nonce was already settled on-chain.",
      updatedLease: lease,
      markNonceUsed: false,
    };
  }

  if (!lease.allowedMerchants.includes(quote.merchant)) {
    return {
      outcome: "BLOCKED",
      errorCode: "MerchantNotAllowed",
      message: "Merchant address is not in this lease's approved allowlist.",
      updatedLease: lease,
      markNonceUsed: false,
    };
  }

  // Price-spike circuit breaker: auto-pauses the lease when an approved API spikes above tolerance.
  const maxAllowedSpike = Math.floor(
    (lease.referencePriceStroops * (BPS_DENOM + lease.maxSpikeBps)) / BPS_DENOM,
  );
  if (quote.amountStroops > maxAllowedSpike) {
    return {
      outcome: "PAUSED",
      errorCode: "PriceSpikeTrip",
      message: `Price spike tripped circuit breaker (quote exceeds +${lease.maxSpikeBps / 100}% above reference price). Lease auto-paused.`,
      updatedLease: {
        ...lease,
        status: "PAUSED",
      },
      markNonceUsed: false,
    };
  }

  if (quote.amountStroops > lease.unitPriceCapStroops) {
    return {
      outcome: "BLOCKED",
      errorCode: "ExceedsUnitPriceCap",
      message: "Quote amount exceeds this lease's per-call price cap.",
      updatedLease: lease,
      markNonceUsed: false,
    };
  }

  if (lease.spentStroops + quote.amountStroops > lease.totalBudgetStroops) {
    return {
      outcome: "BLOCKED",
      errorCode: "ExceedsLeaseBudget",
      message: "Payment would exceed the remaining budget on this task lease.",
      updatedLease: lease,
      markNonceUsed: false,
    };
  }

  // Velocity / burst circuit breaker.
  let windowStart = lease.windowStart;
  let windowCount = lease.windowCount;
  if (lease.windowSecs > 0 && lease.maxTxsInWindow > 0) {
    if (nowSecs - windowStart >= lease.windowSecs) {
      windowStart = nowSecs;
      windowCount = 0;
    }
    if (windowCount >= lease.maxTxsInWindow) {
      return {
        outcome: "PAUSED",
        errorCode: "VelocityTrip",
        message: `Burst limit reached (${lease.maxTxsInWindow} calls per ${lease.windowSecs}s). Lease auto-paused.`,
        updatedLease: {
          ...lease,
          status: "PAUSED",
          windowStart,
          windowCount,
        },
        markNonceUsed: false,
      };
    }
    if (
      lease.cooldownSecs > 0 &&
      lease.lastPaymentAt > 0 &&
      nowSecs - lease.lastPaymentAt < lease.cooldownSecs
    ) {
      return {
        outcome: "BLOCKED",
        errorCode: "VelocityTrip",
        message: "Payment arrived before cooldown elapsed.",
        updatedLease: lease,
        markNonceUsed: false,
      };
    }
  }

  return {
    outcome: "SETTLED",
    message: "x402 payment verified against lease policy and settled.",
    updatedLease: {
      ...lease,
      spentStroops: lease.spentStroops + quote.amountStroops,
      windowStart,
      windowCount: windowCount + 1,
      lastPaymentAt: nowSecs,
    },
    markNonceUsed: true,
  };
}
