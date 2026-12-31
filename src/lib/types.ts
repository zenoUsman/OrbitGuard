export type LeaseStatus = "ACTIVE" | "PAUSED" | "FROZEN";

export type GuardErrorCode =
  | "GlobalFrozen"
  | "LeaseNotFound"
  | "LeaseFrozen"
  | "LeasePaused"
  | "LeaseExpired"
  | "MerchantNotAllowed"
  | "ExceedsUnitPriceCap"
  | "ExceedsLeaseBudget"
  | "PriceSpikeTrip"
  | "VelocityTrip"
  | "NonceAlreadyUsed"
  | "QuoteExpired"
  | "InvalidAmount"
  | "InvalidLeaseParams";

export type AttackScenario =
  | "normal"
  | "over_budget"
  | "rogue_merchant"
  | "price_spike"
  | "replay_nonce";

export interface IntentLease {
  id: number;
  label: string;
  agentAddress: string;
  assetCode: "USDC" | "EURC";
  /** Stored in integer stroops (1 unit = 10_000_000 stroops) */
  totalBudgetStroops: number;
  spentStroops: number;
  unitPriceCapStroops: number;
  referencePriceStroops: number;
  /** Max allowed jump above reference price in basis points (100 bps = 1%) */
  maxSpikeBps: number;
  expiresAt: number;
  cooldownSecs: number;
  maxTxsInWindow: number;
  windowSecs: number;
  windowStart: number;
  windowCount: number;
  lastPaymentAt: number;
  status: LeaseStatus;
  allowedMerchants: string[];
  ownerAddress?: string;
  createdAt: number;
}

export interface X402Quote {
  merchant: string;
  merchantName: string;
  assetCode: "USDC" | "EURC";
  amountStroops: number;
  resourcePath: string;
  resourceHash: string;
  nonce: string;
  expiresAt: number;
}

export interface AuditEntry {
  id: string;
  timestamp: number;
  leaseId: number;
  leaseLabel: string;
  scenario: AttackScenario | "lease_created" | "lease_paused" | "lease_frozen" | "lease_resumed" | "global_freeze";
  outcome: "SETTLED" | "BLOCKED" | "PAUSED" | "INFO";
  errorCode?: GuardErrorCode;
  message: string;
  merchant?: string;
  merchantName?: string;
  amountStroops?: number;
  assetCode?: "USDC" | "EURC";
  resourceHash?: string;
  nonce?: string;
  txHash?: string;
}

export interface VaultSnapshot {
  globalFrozen: boolean;
  network: "testnet" | "sandbox";
  storageMode: "sqlite" | "memory";
  contractId: string | null;
  vaultBalanceStroops: number;
  leases: IntentLease[];
  auditLog: AuditEntry[];
  lastNonce: string | null;
  serverTime: number;
}

export const STROOPS_PER_UNIT = 10_000_000;

export const APPROVED_MERCHANTS = [
  {
    id: "market-pulse",
    name: "MarketPulse x402 API",
    address: "GBMARKETPULSE7X402DATAFEEDORBITGUARD00000000000000000001",
    defaultPriceStroops: 1_000_000, // $0.10
    resourcePath: "/api/x402/resource?feed=stellar-tvl",
  },
  {
    id: "fx-oracle",
    name: "Reflector FX Quote API",
    address: "GBFXORACLE7X402QUOTEFEEDORBITGUARD000000000000000000002",
    defaultPriceStroops: 500_000, // $0.05
    resourcePath: "/api/x402/resource?feed=eurc-usd",
  },
  {
    id: "doc-search",
    name: "Soroban Docs Search API",
    address: "GBDOCSEARCH7X402RAGAPIORBITGUARD00000000000000000000003",
    defaultPriceStroops: 1_500_000, // $0.15
    resourcePath: "/api/x402/resource?feed=contract-audit",
  },
] as const;

export const ROGUE_MERCHANT = {
  name: "Unlisted Drain Endpoint",
  address: "GBROGUEMERCHANT999UNAPPROVEDDRAIN00000000000000000000999",
} as const;

export function formatUsd(stroops: number, asset: "USDC" | "EURC" = "USDC"): string {
  const symbol = asset === "EURC" ? "€" : "$";
  return `${symbol}${(stroops / STROOPS_PER_UNIT).toFixed(2)}`;
}

export function shortHash(value: string, lead = 6, tail = 4): string {
  if (value.length <= lead + tail + 3) return value;
  return `${value.slice(0, lead)}...${value.slice(-tail)}`;
}
