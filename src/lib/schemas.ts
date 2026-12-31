import { z } from "zod";

export const CreateLeaseSchema = z
  .object({
    label: z
      .string()
      .trim()
      .min(3, "Label must be at least 3 characters.")
      .max(48, "Label must be 48 characters or fewer."),
    assetCode: z.enum(["USDC", "EURC"]).default("USDC"),
    totalBudgetUsd: z.number().finite().min(0.1).max(1000),
    unitPriceCapUsd: z.number().finite().min(0.01).max(500),
    referencePriceUsd: z.number().finite().min(0.01).max(500),
    maxSpikePct: z.number().finite().min(5).max(300).default(50),
    ttlMinutes: z.number().int().min(1).max(1440).default(30),
    maxTxsInWindow: z.number().int().min(1).max(50).default(5),
    windowSecs: z.number().int().min(10).max(3600).default(60),
    allowedMerchants: z
      .array(z.string().min(10).max(64))
      .min(1, "Select at least one approved merchant.")
      .max(10),
    ownerAddress: z
      .string()
      .regex(/^G[A-Z2-7]{55}$/, "Invalid Stellar public key.")
      .optional(),
    txHash: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, "Invalid Stellar transaction hash.")
      .optional(),
  })
  .refine((data) => data.unitPriceCapUsd <= data.totalBudgetUsd, {
    message: "Per-call cap cannot exceed total lease budget.",
    path: ["unitPriceCapUsd"],
  });

export const ExecutePaymentSchema = z.object({
  leaseId: z.number().int().positive(),
  scenario: z
    .enum(["normal", "over_budget", "rogue_merchant", "price_spike", "replay_nonce"])
    .default("normal"),
  quote: z.object({
    merchant: z.string().min(10).max(64),
    merchantName: z.string().min(1).max(80),
    assetCode: z.enum(["USDC", "EURC"]),
    amountStroops: z.number().int().positive().max(1_000_000_000_000),
    resourcePath: z.string().min(1).max(200),
    resourceHash: z.string().min(8).max(128),
    nonce: z.string().min(8).max(128),
    expiresAt: z.number().int().positive(),
  }),
});

export const LeaseActionSchema = z.object({
  leaseId: z.number().int().positive(),
  action: z.enum(["pause", "resume", "freeze"]),
  txHash: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "Invalid Stellar transaction hash.")
    .optional(),
});

export const GlobalFreezeSchema = z.object({
  frozen: z.boolean(),
  txHash: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "Invalid Stellar transaction hash.")
    .optional(),
});

export const QuoteQuerySchema = z.object({
  scenario: z
    .enum(["normal", "over_budget", "rogue_merchant", "price_spike", "replay_nonce"])
    .default("normal"),
  asset: z.enum(["USDC", "EURC"]).default("USDC"),
  merchantId: z.string().max(40).optional(),
  replayNonce: z.string().max(128).optional(),
});

export type CreateLeaseInput = z.infer<typeof CreateLeaseSchema>;
export type ExecutePaymentInput = z.infer<typeof ExecutePaymentSchema>;
export type LeaseActionInput = z.infer<typeof LeaseActionSchema>;
export type GlobalFreezeInput = z.infer<typeof GlobalFreezeSchema>;
