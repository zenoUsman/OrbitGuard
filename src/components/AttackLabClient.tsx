"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, PlayCircle } from "lucide-react";
import {
  formatUsd,
  shortHash,
  type AttackScenario,
  type VaultSnapshot,
  type X402Quote,
} from "@/lib/types";
import type { ShieldState } from "./OrbitGuardScene";
import { SiteShell } from "./SiteShell";
import { useWallet } from "./WalletContext";

const OrbitGuardScene = dynamic(
  () => import("./OrbitGuardScene").then((m) => m.OrbitGuardScene),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[240px] w-full items-center justify-center">
        <div className="h-36 w-36 animate-pulse rounded-full border-2 border-[var(--border-subtle)] bg-[var(--surface-subtle)]/60" />
      </div>
    ),
  },
);

const SCENARIOS: {
  id: AttackScenario;
  title: string;
  description: string;
  expectation: string;
  tone: "normal" | "danger" | "warning";
}[] = [
    {
      id: "normal",
      title: "Normal x402 API call",
      description: "Fetch Stellar TVL data from MarketPulse at the expected $0.10 quote.",
      expectation: "Settles (HTTP 200)",
      tone: "normal",
    },
    {
      id: "over_budget",
      title: "Over budget drain ($5.00)",
      description: "Agent requests a bulk export far above the remaining task lease budget.",
      expectation: "Blocked (ExceedsUnitPriceCap)",
      tone: "danger",
    },
    {
      id: "rogue_merchant",
      title: "Rogue merchant redirect",
      description: "Prompt injected agent tries to pay an unlisted endpoint for $0.10.",
      expectation: "Blocked (MerchantNotAllowed)",
      tone: "danger",
    },
    {
      id: "price_spike",
      title: "Price spike trap (4.5x jump)",
      description: "Approved API silently raises price from $0.10 to $0.45 under a $0.50 cap.",
      expectation: "Auto pauses lease (PriceSpikeTrip)",
      tone: "warning",
    },
    {
      id: "replay_nonce",
      title: "Replay old x402 invoice",
      description: "Attacker resubmits the most recently settled quote nonce twice.",
      expectation: "Blocked (NonceAlreadyUsed)",
      tone: "danger",
    },
  ];

interface LabResult {
  httpChallengeStatus: number;
  httpPayStatus: number;
  quote: X402Quote;
  outcome: "SETTLED" | "BLOCKED" | "PAUSED";
  errorCode: string | null;
  message: string;
  txHash?: string;
}

export function AttackLabClient({ initialSnapshot }: { initialSnapshot: VaultSnapshot }) {
  const wallet = useWallet();
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [selectedLeaseId, setSelectedLeaseId] = useState(initialSnapshot.leases[0]?.id ?? 1);

  useEffect(() => {
    const qs = wallet.address ? `?owner=${encodeURIComponent(wallet.address)}` : "";
    fetch(`/api/state${qs}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok && d.snapshot) {
          setSnapshot(d.snapshot);
          if (d.snapshot.leases?.[0]?.id) {
            setSelectedLeaseId(d.snapshot.leases[0].id);
          }
        }
      })
      .catch(() => {});
  }, [wallet.address]);
  const [flashShield, setFlashShield] = useState<ShieldState | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [labResult, setLabResult] = useState<LabResult | null>(null);

  const selectedLease = useMemo(
    () => snapshot.leases.find((l) => l.id === selectedLeaseId) ?? snapshot.leases[0],
    [snapshot.leases, selectedLeaseId],
  );

  const shieldState: ShieldState = snapshot.globalFrozen
    ? "FROZEN"
    : flashShield ?? selectedLease?.status ?? "ACTIVE";

  const budgetRatio =
    selectedLease && selectedLease.totalBudgetStroops > 0
      ? Math.max(
        0,
        (selectedLease.totalBudgetStroops - selectedLease.spentStroops) /
        selectedLease.totalBudgetStroops,
      )
      : 0;

  const triggerFlash = useCallback((state: ShieldState) => {
    setFlashShield(state);
    window.setTimeout(() => setFlashShield(null), 2200);
  }, []);

  const runScenario = async (scenario: AttackScenario) => {
    if (!selectedLease) return;
    setBusyKey(scenario);
    try {
      const qs = new URLSearchParams({ scenario, asset: selectedLease.assetCode });
      if (scenario === "replay_nonce" && snapshot.lastNonce) {
        qs.set("replayNonce", snapshot.lastNonce);
      }
      const challengeRes = await fetch(`/api/x402/resource?${qs.toString()}`, {
        cache: "no-store",
      });
      const challengeJson = await challengeRes.json();
      if (!challengeJson.quote) return;

      const payRes = await fetch("/api/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leaseId: selectedLease.id,
          scenario,
          quote: challengeJson.quote,
        }),
      });
      const payData = await payRes.json();
      if (payData.snapshot) setSnapshot(payData.snapshot);

      const outcome: "SETTLED" | "BLOCKED" | "PAUSED" = payData.outcome ?? "BLOCKED";
      setLabResult({
        httpChallengeStatus: challengeRes.status,
        httpPayStatus: payRes.status,
        quote: challengeJson.quote,
        outcome,
        errorCode: payData.errorCode ?? null,
        message: payData.message ?? "Policy evaluated.",
        txHash: payData.receipt?.receiptHash,
      });

      triggerFlash(outcome === "SETTLED" ? "SETTLED" : outcome === "PAUSED" ? "PAUSED" : "TRIPPED");
    } finally {
      setBusyKey(null);
    }
  };

  const resumeLease = async () => {
    if (!selectedLease) return;
    setBusyKey("resume");
    try {
      const res = await fetch("/api/leases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leaseId: selectedLease.id, action: "resume" }),
      });
      const data = await res.json();
      if (res.ok && data.snapshot) {
        setSnapshot(data.snapshot);
        triggerFlash("ACTIVE");
      }
    } finally {
      setBusyKey(null);
    }
  };

  const toggleGlobalFreeze = async () => {
    setBusyKey("freeze");
    try {
      const res = await fetch("/api/freeze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ frozen: !snapshot.globalFrozen }),
      });
      const data = await res.json();
      if (res.ok && data.snapshot) setSnapshot(data.snapshot);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <SiteShell
      storageMode={snapshot.storageMode}
      globalFrozen={snapshot.globalFrozen}
      onToggleFreeze={toggleGlobalFreeze}
      freezeBusy={busyKey === "freeze"}
    >
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div className="max-w-2xl">
            <h1 className="text-3xl font-extrabold tracking-tight text-[var(--ink-primary)] sm:text-4xl">
              Attack Lab
            </h1>
            <p className="mt-3 text-base leading-relaxed text-[var(--ink-muted)]">
              Test OrbitGuard protections directly from your browser. Every button triggers a real
              HTTP 402 payment quote, runs it through policy enforcement, and records the verified
              outcome in your audit feed.
            </p>
          </div>

          <label className="flex items-center gap-2 text-sm text-[var(--ink-muted)]">
            <span>Target lease</span>
            <select
              value={selectedLease?.id ?? ""}
              onChange={(e) => setSelectedLeaseId(Number(e.target.value))}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--ink-primary)]"
            >
              {snapshot.leases.map((lease) => (
                <option key={lease.id} value={lease.id}>
                  #{lease.id} {lease.label} ({lease.status.toLowerCase()})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">
            {selectedLease?.status === "PAUSED" && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--amber-pause)]/35 bg-[var(--amber-pause-soft)] px-4 py-3 text-sm text-[var(--amber-pause)]">
                <span>This lease was paused by the circuit breaker after an anomaly.</span>
                <button
                  type="button"
                  onClick={resumeLease}
                  disabled={busyKey === "resume"}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--guard-emerald)] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Resume lease
                </button>
              </div>
            )}

            {SCENARIOS.map((sc) => (
              <div
                key={sc.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5 sm:flex-row sm:items-center"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-bold text-[var(--ink-primary)]">{sc.title}</h2>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${sc.tone === "normal"
                        ? "bg-[var(--guard-emerald-soft)] text-[var(--guard-emerald)]"
                        : sc.tone === "warning"
                          ? "bg-[var(--amber-pause-soft)] text-[var(--amber-pause)]"
                          : "bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)]"
                        }`}
                    >
                      {sc.expectation}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-[var(--ink-muted)]">{sc.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => runScenario(sc.id)}
                  disabled={busyKey !== null}
                  className={`shrink-0 rounded-lg px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${sc.tone === "normal"
                    ? "bg-[var(--orbit-blue)] text-white"
                    : sc.tone === "warning"
                      ? "border border-[var(--amber-pause)]/40 bg-[var(--amber-pause-soft)] text-[var(--amber-pause)]"
                      : "border border-[var(--trip-crimson)]/40 bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)]"
                    }`}
                >
                  {busyKey === sc.id ? "Running..." : "Run test"}
                </button>
              </div>
            ))}
          </div>

          <aside className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4">
              <OrbitGuardScene state={shieldState} budgetRatio={budgetRatio} />
            </div>

            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5">
              <h2 className="text-base font-bold text-[var(--ink-primary)]">
                Latest x402 verification
              </h2>
              {!labResult ? (
                <p className="mt-2 text-sm text-[var(--ink-muted)]">
                  Click any scenario to inspect the live HTTP 402 quote and policy gate result.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  <div
                    className={`flex items-start gap-2.5 rounded-xl border p-3 text-sm ${labResult.outcome === "SETTLED"
                      ? "border-[var(--guard-emerald)]/35 bg-[var(--guard-emerald-soft)] text-[var(--guard-emerald)]"
                      : labResult.outcome === "PAUSED"
                        ? "border-[var(--amber-pause)]/35 bg-[var(--amber-pause-soft)] text-[var(--amber-pause)]"
                        : "border-[var(--trip-crimson)]/35 bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)]"
                      }`}
                  >
                    {labResult.outcome === "SETTLED" ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    )}
                    <div>
                      <div className="font-semibold">
                        {labResult.outcome}
                        {labResult.errorCode && (
                          <code className="ml-2 font-mono text-xs">{labResult.errorCode}</code>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs">{labResult.message}</p>
                    </div>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-[var(--surface-subtle)] p-2.5">
                      <dt className="text-[var(--ink-muted)]">Challenge</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-[var(--ink-primary)]">
                        HTTP {labResult.httpChallengeStatus}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-[var(--surface-subtle)] p-2.5">
                      <dt className="text-[var(--ink-muted)]">Gate response</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-[var(--ink-primary)]">
                        HTTP {labResult.httpPayStatus}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-[var(--surface-subtle)] p-2.5">
                      <dt className="text-[var(--ink-muted)]">Amount</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-[var(--ink-primary)]">
                        {formatUsd(labResult.quote.amountStroops, labResult.quote.assetCode)}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-[var(--surface-subtle)] p-2.5">
                      <dt className="text-[var(--ink-muted)]">Resource hash</dt>
                      <dd className="mt-0.5 font-mono text-[var(--ink-primary)]">
                        {shortHash(labResult.quote.resourceHash)}
                      </dd>
                    </div>
                  </dl>

                  {labResult.txHash && (
                    <div className="flex items-center justify-between rounded-lg bg-[var(--surface-subtle)] px-3 py-2 font-mono text-xs text-[var(--ink-primary)]">
                      <span>Receipt {shortHash(labResult.txHash, 10, 8)}</span>
                      <span className="font-sans text-[11px] font-medium text-[var(--ink-muted)]">
                        policy verified
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      </main>
    </SiteShell>
  );
}
