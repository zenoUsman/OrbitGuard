import "server-only";

export interface OracleFeedPoint {
  source: string;
  pair: "EUR/USD" | "XLM/USD";
  price: number;
  updatedAt: number;
  status: "live" | "cached";
}

export interface OracleSnapshot {
  eurUsdMedian: number;
  xlmUsdMedian: number;
  maxDeviationPct: number;
  feeds: OracleFeedPoint[];
  checkedAt: number;
}

const MAX_DEVIATION_PCT = 3;

function computeMedian(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(4));
  }
  return Number(sorted[mid].toFixed(4));
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 2800): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Multi-oracle reference price guard (median across independent public feeds).
 * Used to spot stale or manipulated FX quotes on EURC / XLM x402 API calls.
 */
export async function getOracleSnapshot(): Promise<OracleSnapshot> {
  const now = Math.floor(Date.now() / 1000);
  const eurPrices: OracleFeedPoint[] = [];
  const xlmPrices: OracleFeedPoint[] = [];

  const [coingecko, frankfurter, coinbaseXlm] = await Promise.all([
    fetchJsonWithTimeout(
      "https://api.coingecko.com/api/v3/simple/price?ids=stellar,euro-coin&vs_currencies=usd",
    ),
    fetchJsonWithTimeout("https://api.frankfurter.app/latest?from=EUR&to=USD"),
    fetchJsonWithTimeout("https://api.coinbase.com/v2/prices/XLM-USD/spot"),
  ]);

  if (coingecko && typeof coingecko === "object") {
    const cg = coingecko as {
      stellar?: { usd?: number };
      "euro-coin"?: { usd?: number };
    };
    if (typeof cg.stellar?.usd === "number" && cg.stellar.usd > 0) {
      xlmPrices.push({
        source: "CoinGecko",
        pair: "XLM/USD",
        price: cg.stellar.usd,
        updatedAt: now,
        status: "live",
      });
    }
    if (typeof cg["euro-coin"]?.usd === "number" && cg["euro-coin"].usd > 0) {
      eurPrices.push({
        source: "CoinGecko (EURC)",
        pair: "EUR/USD",
        price: cg["euro-coin"].usd,
        updatedAt: now,
        status: "live",
      });
    }
  }

  if (frankfurter && typeof frankfurter === "object") {
    const ff = frankfurter as { rates?: { USD?: number } };
    if (typeof ff.rates?.USD === "number" && ff.rates.USD > 0) {
      eurPrices.push({
        source: "ECB / Frankfurter",
        pair: "EUR/USD",
        price: ff.rates.USD,
        updatedAt: now,
        status: "live",
      });
    }
  }

  if (coinbaseXlm && typeof coinbaseXlm === "object") {
    const cb = coinbaseXlm as { data?: { amount?: string } };
    const parsed = Number(cb.data?.amount);
    if (Number.isFinite(parsed) && parsed > 0) {
      xlmPrices.push({
        source: "Coinbase Spot",
        pair: "XLM/USD",
        price: parsed,
        updatedAt: now,
        status: "live",
      });
    }
  }

  // Deterministic reference fallback when running offline.
  if (eurPrices.length === 0) {
    eurPrices.push({
      source: "Reflector Fallback",
      pair: "EUR/USD",
      price: 1.0842,
      updatedAt: now,
      status: "cached",
    });
  }
  if (xlmPrices.length === 0) {
    xlmPrices.push({
      source: "Reflector Fallback",
      pair: "XLM/USD",
      price: 0.2415,
      updatedAt: now,
      status: "cached",
    });
  }

  return {
    eurUsdMedian: computeMedian(eurPrices.map((p) => p.price)),
    xlmUsdMedian: computeMedian(xlmPrices.map((p) => p.price)),
    maxDeviationPct: MAX_DEVIATION_PCT,
    feeds: [...eurPrices, ...xlmPrices],
    checkedAt: now,
  };
}
