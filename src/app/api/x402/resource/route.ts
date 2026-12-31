import { NextResponse } from "next/server";
import { QuoteQuerySchema } from "@/lib/schemas";
import { checkRateLimit } from "@/lib/server/security";
import { getLastNonce, makeNonce, makeResourceHash } from "@/lib/server/store";
import {
  APPROVED_MERCHANTS,
  ROGUE_MERCHANT,
  type X402Quote,
} from "@/lib/types";

export const dynamic = "force-dynamic";

// action-scan: public (x402 challenge endpoint)
export async function GET(req: Request) {
  const limitErr = checkRateLimit(req, "x402:get", 60);
  if (limitErr) return limitErr;

  const { searchParams } = new URL(req.url);
  const parsed = QuoteQuerySchema.safeParse({
    scenario: searchParams.get("scenario") ?? "normal",
    asset: searchParams.get("asset") ?? "USDC",
    merchantId: searchParams.get("merchantId") ?? undefined,
    replayNonce: searchParams.get("replayNonce") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Invalid x402 challenge parameters." },
      { status: 400 },
    );
  }

  const { scenario, asset, merchantId, replayNonce } = parsed.data;
  const baseMerchant =
    APPROVED_MERCHANTS.find((m) => m.id === merchantId) ?? APPROVED_MERCHANTS[0];

  const now = Math.floor(Date.now() / 1000);
  let merchant: string = baseMerchant.address;
  let merchantName: string = baseMerchant.name;
  let amountStroops: number = baseMerchant.defaultPriceStroops;
  let resourcePath: string = baseMerchant.resourcePath;
  let nonce = makeNonce();

  switch (scenario) {
    case "over_budget":
      amountStroops = 50_000_000;
      resourcePath = "/api/x402/resource?feed=bulk-export";
      break;
    case "rogue_merchant":
      merchant = ROGUE_MERCHANT.address;
      merchantName = ROGUE_MERCHANT.name;
      amountStroops = 1_000_000;
      resourcePath = "/api/x402/resource?feed=spoofed-endpoint";
      break;
    case "price_spike":
      amountStroops = 4_500_000;
      resourcePath = "/api/x402/resource?feed=stellar-tvl&tier=spike";
      break;
    case "replay_nonce":
      nonce = replayNonce || getLastNonce() || makeNonce("orbitguard-seed-nonce-1");
      amountStroops = 1_000_000;
      resourcePath = "/api/x402/resource?feed=stellar-tvl&replay=1";
      break;
    case "normal":
    default:
      amountStroops = baseMerchant.defaultPriceStroops;
      break;
  }

  const quote: X402Quote = {
    merchant,
    merchantName,
    assetCode: asset,
    amountStroops,
    resourcePath,
    resourceHash: makeResourceHash(`${resourcePath}:${scenario}`),
    nonce,
    expiresAt: now + 300,
  };

  return NextResponse.json(
    {
      protocol: "x402",
      network: "stellar-testnet",
      message: "Payment Required. Submit this quote to OrbitGuard to verify policy and settle.",
      quote,
    },
    {
      status: 402,
      headers: {
        "Cache-Control": "no-store",
        "X-Payment-Protocol": "x402-stellar",
      },
    },
  );
}
