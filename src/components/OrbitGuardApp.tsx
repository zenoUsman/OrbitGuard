"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  PauseCircle,
  PlayCircle,
  Plus,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Zap,
} from "lucide-react";
import {
  APPROVED_MERCHANTS,
  formatUsd,
  shortHash,
  type AttackScenario,
  type AuditEntry,
  type IntentLease,
  type VaultSnapshot,
  type X402Quote,
} from "@/lib/types";
import type { ShieldState } from "./OrbitGuardScene";

const OrbitGuardScene = dynamic(
  () => import("./OrbitGuardScene").then((m) => m.OrbitGuardScene),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[280px] w-full items-center justify-center sm:h-[340px]">
        <div className="h-44 w-44 animate-pulse rounded-full border-2 border-[var(--border-subtle)] bg-[var(--surface-subtle)]/60" />
      </div>
    ),
  },
);

type TabId = "leases" | "lab" | "audit";

interface LabResult {
  httpChallengeStatus: number;
  httpPayStatus: number;
  scenario: AttackScenario;
  quote: X402Quote;
  outcome: "SETTLED" | "BLOCKED" | "PAUSED";
  errorCode: string | null;
  message: string;
  txHash?: string;
}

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
    expectation: "Settles on-chain (HTTP 200)",
    tone: "normal",
  },
  {
    id: "over_budget",
    title: "Over-budget drain ($5.00)",
    description: "Agent requests a bulk export far above the remaining task lease budget.",
    expectation: "Blocked (ExceedsUnitPriceCap / Budget)",
    tone: "danger",
  },
  {
    id: "rogue_merchant",
    title: "Rogue merchant redirect",
    description: "Prompt-injected agent tries to pay an unlisted endpoint for $0.10.",
    expectation: "Blocked (MerchantNotAllowed)",
    tone: "danger",
  },
  {
    id: "price_spike",
    title: "Price-spike trap (4.5× jump)",
    description: "Approved API silently raises price from $0.10 to $0.45 right under a $0.50 cap.",
    expectation: "Blocked and auto-pauses lease (PriceSpikeTrip)",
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

interface OrbitGuardAppProps {
  initialSnapshot: VaultSnapshot;
}

export function OrbitGuardApp({ initialSnapshot }: OrbitGuardAppProps) {
  const [snapshot, setSnapshot] = useState<VaultSnapshot>(initialSnapshot);
  const [activeTab, setActiveTab] = useState<TabId>("lab");
  const [selectedLeaseId, setSelectedLeaseId] = useState<number>(
    initialSnapshot.leases[0]?.id ?? 1,
  );
  const [nowSecs, setNowSecs] = useState<number>(initialSnapshot.serverTime);
  const [flashShield, setFlashShield] = useState<ShieldState | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [labResult, setLabResult] = useState<LabResult | null>(null);
  const [auditFilter, setAuditFilter] = useState<"ALL" | AuditEntry["outcome"]>("ALL");

  // New lease form state
  const [label, setLabel] = useState("Docs Indexing Agent");
  const [assetCode, setAssetCode] = useState<"USDC" | "EURC">("USDC");
  const [totalBudgetUsd, setTotalBudgetUsd] = useState(2.5);
  const [unitPriceCapUsd, setUnitPriceCapUsd] = useState(0.5);
  const [referencePriceUsd, setReferencePriceUsd] = useState(0.1);
  const [maxSpikePct, setMaxSpikePct] = useState(50);
  const [ttlMinutes, setTtlMinutes] = useState(30);
  const [selectedMerchants, setSelectedMerchants] = useState<string[]>([
    APPROVED_MERCHANTS[0].address,
    APPROVED_MERCHANTS[1].address,
  ]);

  useEffect(() => {
    const id = window.setInterval(() => setNowSecs(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);

  const selectedLease: IntentLease | undefined = useMemo(
    () => snapshot.leases.find((l) => l.id === selectedLeaseId) ?? snapshot.leases[0],
    [snapshot.leases, selectedLeaseId],
  );

  const shieldState: ShieldState = useMemo(() => {
    if (snapshot.globalFrozen) return "FROZEN";
    if (flashShield) return flashShield;
    if (!selectedLease) return "ACTIVE";
    return selectedLease.status;
  }, [snapshot.globalFrozen, flashShield, selectedLease]);

  const budgetRatio = useMemo(() => {
    if (!selectedLease || selectedLease.totalBudgetStroops <= 0) return 0;
    return Math.max(
      0,
      Math.min(
        1,
        (selectedLease.totalBudgetStroops - selectedLease.spentStroops) /
          selectedLease.totalBudgetStroops,
      ),
    );
  }, [selectedLease]);

  const triggerShieldFlash = useCallback((state: ShieldState) => {
    setFlashShield(state);
    window.setTimeout(() => setFlashShield(null), 2200);
  }, []);

  const handleGlobalFreeze = async () => {
    const nextFrozen = !snapshot.globalFrozen;
    setBusyKey("global-freeze");
    setNotice(null);
    try {
      const res = await fetch("/api/freeze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ frozen: nextFrozen }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: "err", text: data.error ?? "Could not update kill switch." });
        return;
      }
      setSnapshot(data.snapshot);
      setNotice({
        kind: "ok",
        text: nextFrozen
          ? "Emergency freeze engaged. All agent leases are halted."
          : "Emergency freeze cleared. Active leases can transact again.",
      });
    } catch {
      setNotice({ kind: "err", text: "Network error while toggling freeze." });
    } finally {
      setBusyKey(null);
    }
  };

  const handleLeaseAction = async (leaseId: number, action: "pause" | "resume" | "freeze") => {
    setBusyKey(`${action}-${leaseId}`);
    setNotice(null);
    try {
      const res = await fetch("/api/leases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leaseId, action }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: "err", text: data.error ?? "Action failed." });
        return;
      }
      setSnapshot(data.snapshot);
      setNotice({
        kind: "ok",
        text:
          action === "resume"
            ? "Lease resumed and burst counter reset."
            : action === "pause"
              ? "Lease paused."
              : "Lease permanently frozen.",
      });
    } catch {
      setNotice({ kind: "err", text: "Network error updating lease." });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateLease = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey("create-lease");
    setNotice(null);
    try {
      const res = await fetch("/api/leases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label,
          assetCode,
          totalBudgetUsd: Number(totalBudgetUsd),
          unitPriceCapUsd: Number(unitPriceCapUsd),
          referencePriceUsd: Number(referencePriceUsd),
          maxSpikePct: Number(maxSpikePct),
          ttlMinutes: Number(ttlMinutes),
          maxTxsInWindow: 5,
          windowSecs: 60,
          allowedMerchants: selectedMerchants,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: "err", text: data.error ?? "Could not create lease." });
        return;
      }
      setSnapshot(data.snapshot);
      setSelectedLeaseId(data.lease.id);
      triggerShieldFlash("ACTIVE");
      setNotice({ kind: "ok", text: `Lease "${data.lease.label}" minted and active.` });
    } catch {
      setNotice({ kind: "err", text: "Network error while creating lease." });
    } finally {
      setBusyKey(null);
    }
  };

  const runScenario = async (scenario: AttackScenario) => {
    if (!selectedLease) return;
    setBusyKey(`scenario-${scenario}`);
    setNotice(null);
    try {
      // Step 1: Request real HTTP 402 Payment Required challenge
      const qs = new URLSearchParams({
        scenario,
        asset: selectedLease.assetCode,
      });
      if (scenario === "replay_nonce" && snapshot.lastNonce) {
        qs.set("replayNonce", snapshot.lastNonce);
      }
      const challengeRes = await fetch(`/api/x402/resource?${qs.toString()}`, {
        cache: "no-store",
      });
      const challengeJson = await challengeRes.json();
      if (!challengeJson.quote) {
        setNotice({ kind: "err", text: "Did not receive a valid x402 quote." });
        return;
      }

      // Step 2: Submit quote to OrbitGuard policy gate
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
      if (payData.snapshot) {
        setSnapshot(payData.snapshot);
      }

      const outcome: "SETTLED" | "BLOCKED" | "PAUSED" = payData.outcome ?? "BLOCKED";
      setLabResult({
        httpChallengeStatus: challengeRes.status,
        httpPayStatus: payRes.status,
        scenario,
        quote: challengeJson.quote,
        outcome,
        errorCode: payData.errorCode ?? null,
        message: payData.message ?? "Policy evaluated.",
        txHash: payData.receipt?.txHash,
      });

      if (outcome === "SETTLED") {
        triggerShieldFlash("SETTLED");
      } else if (outcome === "PAUSED") {
        triggerShieldFlash("PAUSED");
      } else {
        triggerShieldFlash("TRIPPED");
      }
    } catch {
      setNotice({ kind: "err", text: "Network error running x402 simulation." });
    } finally {
      setBusyKey(null);
    }
  };

  const toggleMerchant = (address: string) => {
    setSelectedMerchants((prev) =>
      prev.includes(address)
        ? prev.length > 1
          ? prev.filter((item) => item !== address)
          : prev
        : [...prev, address],
    );
  };

  const filteredAudit = useMemo(() => {
    if (auditFilter === "ALL") return snapshot.auditLog;
    return snapshot.auditLog.filter((item) => item.outcome === auditFilter);
  }, [snapshot.auditLog, auditFilter]);

  const remainingTtl = selectedLease ? Math.max(0, selectedLease.expiresAt - nowSecs) : 0;
  const ttlLabel = `${Math.floor(remainingTtl / 60)}m ${String(remainingTtl % 60).padStart(2, "0")}s`;

  return (
    <div className="min-h-screen">
      {/* Top navigation bar */}
      <header className="sticky top-0 z-20 border-b border-[var(--border-subtle)] bg-[var(--surface)]/92 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--ink-primary)] text-white">
              <ShieldCheck className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <span
              className="text-lg font-semibold tracking-tight text-[var(--ink-primary)]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              OrbitGuard
            </span>
            <span className="hidden rounded-full border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-muted)] sm:inline-flex">
              {snapshot.network === "testnet" ? "Stellar testnet" : "Policy sandbox"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleGlobalFreeze}
              disabled={busyKey === "global-freeze"}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
                snapshot.globalFrozen
                  ? "bg-[var(--trip-crimson)] text-white hover:opacity-90"
                  : "border border-[var(--trip-crimson)]/35 bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)] hover:border-[var(--trip-crimson)]"
              } disabled:opacity-60`}
            >
              {snapshot.globalFrozen ? (
                <>
                  <PlayCircle className="h-4 w-4" aria-hidden="true" />
                  Clear freeze
                </>
              ) : (
                <>
                  <ShieldOff className="h-4 w-4" aria-hidden="true" />
                  Emergency freeze
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Hero split stage */}
      <section className="hero-grid border-b border-[var(--border-subtle)]">
        <div className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-10 sm:px-6 lg:grid-cols-12 lg:py-14">
          <div className="lg:col-span-7">
            <h1
              className="max-w-xl text-3xl font-bold leading-[1.08] tracking-[-0.03em] text-[var(--ink-primary)] sm:text-5xl"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Task-scoped spending leases for AI agents on Stellar.
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-[var(--ink-muted)] sm:text-lg">
              Give an agent a time-boxed budget for one job instead of your whole wallet.
              Every HTTP 402 quote is checked against merchant allowlists, nonces, and a
              price-spike circuit breaker that auto-pauses the lease when an API overcharges.
            </p>

            {/* Compact active telemetry row */}
            <div className="mt-6 flex flex-wrap gap-3">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-2.5">
                <div className="text-xs text-[var(--ink-muted)]">Vault balance</div>
                <div
                  className="mt-0.5 text-lg font-semibold text-[var(--ink-primary)]"
                  style={{ fontFamily: "var(--font-mono)" }}
                >
                  {formatUsd(snapshot.vaultBalanceStroops)}
                </div>
              </div>
              {selectedLease && (
                <>
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-2.5">
                    <div className="text-xs text-[var(--ink-muted)]">Active lease left</div>
                    <div
                      className="mt-0.5 text-lg font-semibold text-[var(--ink-primary)]"
                      style={{ fontFamily: "var(--font-mono)" }}
                    >
                      {formatUsd(
                        Math.max(0, selectedLease.totalBudgetStroops - selectedLease.spentStroops),
                        selectedLease.assetCode,
                      )}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-2.5">
                    <div className="text-xs text-[var(--ink-muted)]">Lease expires in</div>
                    <div
                      className="mt-0.5 flex items-center gap-1.5 text-lg font-semibold text-[var(--ink-primary)]"
                      style={{ fontFamily: "var(--font-mono)" }}
                    >
                      <Clock className="h-4 w-4 text-[var(--orbit-blue)]" aria-hidden="true" />
                      {ttlLabel}
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setActiveTab("lab")}
                className="inline-flex items-center gap-2 rounded-lg bg-[var(--orbit-blue)] px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-92"
              >
                <Zap className="h-4 w-4" aria-hidden="true" />
                Open attack lab
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("leases")}
                className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--ink-primary)] transition hover:bg-[var(--surface-subtle)]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Mint new lease
              </button>
            </div>
          </div>

          <div className="lg:col-span-5">
            <OrbitGuardScene state={shieldState} budgetRatio={budgetRatio} />
          </div>
        </div>
      </section>

      {/* Main tabbed workspace */}
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {notice && (
          <div
            role="status"
            className={`mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
              notice.kind === "ok"
                ? "border-[var(--guard-emerald)]/30 bg-[var(--guard-emerald-soft)] text-[var(--guard-emerald)]"
                : "border-[var(--trip-crimson)]/30 bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)]"
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs font-semibold underline underline-offset-2"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Workspace tabs + active lease selector */}
        <div className="flex flex-col gap-4 border-b border-[var(--border-subtle)] pb-4 sm:flex-row sm:items-center sm:justify-between">
          <nav className="flex flex-wrap gap-1.5" aria-label="Workspace sections">
            {[
              { id: "lab" as const, label: "Attack lab", icon: ShieldAlert },
              { id: "leases" as const, label: "Lease builder", icon: Lock },
              {
                id: "audit" as const,
                label: `Audit feed (${snapshot.auditLog.length})`,
                icon: Activity,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                    isActive
                      ? "bg-[var(--ink-primary)] text-white"
                      : "text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {snapshot.leases.length > 0 && (
            <label className="flex items-center gap-2 text-sm text-[var(--ink-muted)]">
              <span>Active lease</span>
              <select
                value={selectedLease?.id ?? ""}
                onChange={(e) => setSelectedLeaseId(Number(e.target.value))}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium text-[var(--ink-primary)]"
              >
                {snapshot.leases.map((lease) => (
                  <option key={lease.id} value={lease.id}>
                    #{lease.id} · {lease.label} ({lease.status.toLowerCase()})
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* TAB 1: Attack Lab */}
        {activeTab === "lab" && selectedLease && (
          <div className="mt-6 grid gap-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2
                    className="text-xl font-semibold text-[var(--ink-primary)]"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    Try to break lease #{selectedLease.id}
                  </h2>
                  <p className="text-sm text-[var(--ink-muted)]">
                    Each button requests a real HTTP 402 quote from{" "}
                    <code className="font-mono text-xs text-[var(--ink-primary)]">
                      /api/x402/resource
                    </code>{" "}
                    and runs it through OrbitGuard policy enforcement.
                  </p>
                </div>

                {selectedLease.status === "PAUSED" && (
                  <button
                    type="button"
                    onClick={() => handleLeaseAction(selectedLease.id, "resume")}
                    disabled={busyKey === `resume-${selectedLease.id}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--guard-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60"
                  >
                    <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Resume paused lease
                  </button>
                )}
              </div>

              <div className="space-y-2.5">
                {SCENARIOS.map((sc) => {
                  const isBusy = busyKey === `scenario-${sc.id}`;
                  return (
                    <div
                      key={sc.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[var(--ink-primary)]">
                            {sc.title}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                              sc.tone === "normal"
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
                        className={`shrink-0 rounded-lg px-3.5 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                          sc.tone === "normal"
                            ? "bg-[var(--orbit-blue)] text-white hover:opacity-90"
                            : sc.tone === "warning"
                              ? "border border-[var(--amber-pause)]/40 bg-[var(--amber-pause-soft)] text-[var(--amber-pause)] hover:border-[var(--amber-pause)]"
                              : "border border-[var(--trip-crimson)]/40 bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)] hover:border-[var(--trip-crimson)]"
                        }`}
                      >
                        {isBusy ? "Running..." : "Run test"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Live response inspector */}
            <aside className="lg:col-span-5">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5">
                <h3
                  className="text-base font-semibold text-[var(--ink-primary)]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  Latest x402 verification
                </h3>

                {!labResult ? (
                  <p className="mt-3 text-sm leading-relaxed text-[var(--ink-muted)]">
                    Click any button on the left to inspect the HTTP 402 payment quote, the
                    policy decision, and the verifiable receipt or Soroban rejection code.
                  </p>
                ) : (
                  <div className="mt-4 space-y-4">
                    <div
                      className={`flex items-start gap-2.5 rounded-lg border p-3 ${
                        labResult.outcome === "SETTLED"
                          ? "border-[var(--guard-emerald)]/35 bg-[var(--guard-emerald-soft)] text-[var(--guard-emerald)]"
                          : labResult.outcome === "PAUSED"
                            ? "border-[var(--amber-pause)]/35 bg-[var(--amber-pause-soft)] text-[var(--amber-pause)]"
                            : "border-[var(--trip-crimson)]/35 bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)]"
                      }`}
                    >
                      {labResult.outcome === "SETTLED" ? (
                        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                      )}
                      <div>
                        <div className="text-sm font-semibold">
                          {labResult.outcome}
                          {labResult.errorCode ? (
                            <code className="ml-2 font-mono text-xs">{labResult.errorCode}</code>
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed">{labResult.message}</p>
                      </div>
                    </div>

                    <dl className="grid grid-cols-2 gap-2.5 text-xs">
                      <div className="rounded-lg bg-[var(--surface-subtle)] p-2.5">
                        <dt className="text-[var(--ink-muted)]">Challenge status</dt>
                        <dd className="mt-0.5 font-mono font-semibold text-[var(--ink-primary)]">
                          HTTP {labResult.httpChallengeStatus}
                        </dd>
                      </div>
                      <div className="rounded-lg bg-[var(--surface-subtle)] p-2.5">
                        <dt className="text-[var(--ink-muted)]">Gate decision</dt>
                        <dd className="mt-0.5 font-mono font-semibold text-[var(--ink-primary)]">
                          HTTP {labResult.httpPayStatus}
                        </dd>
                      </div>
                      <div className="rounded-lg bg-[var(--surface-subtle)] p-2.5">
                        <dt className="text-[var(--ink-muted)]">Quote amount</dt>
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
                      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2 text-xs">
                        <span className="text-[var(--ink-muted)]">Receipt tx hash: </span>
                        <code className="font-mono text-[var(--ink-primary)]">
                          {shortHash(labResult.txHash, 10, 8)}
                        </code>
                      </div>
                    )}

                    <pre className="max-h-48 overflow-auto rounded-lg bg-[var(--ink-primary)] p-3 font-mono text-[11px] leading-relaxed text-[#dbe6f6]">
                      {JSON.stringify(labResult.quote, null, 2)}
                    </pre>
                  </div>
                )}
              </div>

              {/* Guardrail summary for current lease */}
              <div className="mt-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--ink-primary)]">
                    Current lease rules
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                      selectedLease.status === "ACTIVE"
                        ? "bg-[var(--guard-emerald-soft)] text-[var(--guard-emerald)]"
                        : selectedLease.status === "PAUSED"
                          ? "bg-[var(--amber-pause-soft)] text-[var(--amber-pause)]"
                          : "bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)]"
                    }`}
                  >
                    {selectedLease.status.toLowerCase()}
                  </span>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-y-2 text-xs">
                  <dt className="text-[var(--ink-muted)]">Reference price</dt>
                  <dd className="text-right font-mono font-medium text-[var(--ink-primary)]">
                    {formatUsd(selectedLease.referencePriceStroops, selectedLease.assetCode)}
                  </dd>
                  <dt className="text-[var(--ink-muted)]">Spike trip ceiling</dt>
                  <dd className="text-right font-mono font-medium text-[var(--ink-primary)]">
                    {formatUsd(
                      Math.floor(
                        (selectedLease.referencePriceStroops *
                          (10_000 + selectedLease.maxSpikeBps)) /
                          10_000,
                      ),
                      selectedLease.assetCode,
                    )}
                  </dd>
                  <dt className="text-[var(--ink-muted)]">Per-call cap</dt>
                  <dd className="text-right font-mono font-medium text-[var(--ink-primary)]">
                    {formatUsd(selectedLease.unitPriceCapStroops, selectedLease.assetCode)}
                  </dd>
                  <dt className="text-[var(--ink-muted)]">Approved merchants</dt>
                  <dd className="text-right font-mono font-medium text-[var(--ink-primary)]">
                    {selectedLease.allowedMerchants.length}
                  </dd>
                </dl>
              </div>
            </aside>
          </div>
        )}

        {/* TAB 2: Lease Builder */}
        {activeTab === "leases" && (
          <div className="mt-6 grid gap-6 lg:grid-cols-12">
            <form
              onSubmit={handleCreateLease}
              className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5 lg:col-span-6"
            >
              <div>
                <h2
                  className="text-xl font-semibold text-[var(--ink-primary)]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  Mint a task-scoped lease
                </h2>
                <p className="mt-1 text-sm text-[var(--ink-muted)]">
                  The lease expires automatically when the task ends or its budget reaches zero.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-sm sm:col-span-2">
                  <span className="font-medium text-[var(--ink-primary)]">Task name</span>
                  <input
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    required
                    minLength={3}
                    maxLength={48}
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm"
                  />
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink-primary)]">Asset</span>
                  <select
                    value={assetCode}
                    onChange={(e) => setAssetCode(e.target.value as "USDC" | "EURC")}
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm"
                  >
                    <option value="USDC">USDC</option>
                    <option value="EURC">EURC</option>
                  </select>
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink-primary)]">Total budget ($)</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="1000"
                    value={totalBudgetUsd}
                    onChange={(e) => setTotalBudgetUsd(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 font-mono text-sm"
                  />
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink-primary)]">Per-call cap ($)</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.01"
                    max="500"
                    value={unitPriceCapUsd}
                    onChange={(e) => setUnitPriceCapUsd(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 font-mono text-sm"
                  />
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink-primary)]">Ref price ($)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max="500"
                    value={referencePriceUsd}
                    onChange={(e) => setReferencePriceUsd(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 font-mono text-sm"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink-primary)]">
                    Price-spike trip (+{maxSpikePct}%)
                  </span>
                  <input
                    type="range"
                    min="10"
                    max="200"
                    step="10"
                    value={maxSpikePct}
                    onChange={(e) => setMaxSpikePct(Number(e.target.value))}
                    className="mt-2.5 w-full accent-[var(--orbit-blue)]"
                  />
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink-primary)]">Expires in (minutes)</span>
                  <input
                    type="number"
                    min="1"
                    max="1440"
                    value={ttlMinutes}
                    onChange={(e) => setTtlMinutes(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 font-mono text-sm"
                  />
                </label>
              </div>

              <fieldset>
                <legend className="text-sm font-medium text-[var(--ink-primary)]">
                  Approved merchants
                </legend>
                <div className="mt-2 space-y-2">
                  {APPROVED_MERCHANTS.map((m) => {
                    const checked = selectedMerchants.includes(m.address);
                    return (
                      <label
                        key={m.id}
                        className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/50 px-3 py-2 text-sm"
                      >
                        <span className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMerchant(m.address)}
                            className="h-4 w-4 accent-[var(--orbit-blue)]"
                          />
                          <span className="font-medium text-[var(--ink-primary)]">{m.name}</span>
                        </span>
                        <span className="font-mono text-xs text-[var(--ink-muted)]">
                          {formatUsd(m.defaultPriceStroops)}/call
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <button
                type="submit"
                disabled={busyKey === "create-lease"}
                className="w-full rounded-lg bg-[var(--orbit-blue)] px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-92 disabled:opacity-60"
              >
                {busyKey === "create-lease" ? "Minting lease..." : "Mint intent lease"}
              </button>
            </form>

            {/* Existing leases list */}
            <div className="space-y-3 lg:col-span-6">
              <h2
                className="text-xl font-semibold text-[var(--ink-primary)]"
                style={{ fontFamily: "var(--font-display)" }}
              >
                Active &amp; past leases
              </h2>
              {snapshot.leases.map((lease) => {
                const usedPct = Math.min(
                  100,
                  Math.round((lease.spentStroops / lease.totalBudgetStroops) * 100),
                );
                return (
                  <div
                    key={lease.id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[var(--ink-primary)]">
                          #{lease.id} · {lease.label}
                        </div>
                        <div className="font-mono text-xs text-[var(--ink-muted)]">
                          {shortHash(lease.agentAddress, 8, 6)}
                        </div>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          lease.status === "ACTIVE"
                            ? "bg-[var(--guard-emerald-soft)] text-[var(--guard-emerald)]"
                            : lease.status === "PAUSED"
                              ? "bg-[var(--amber-pause-soft)] text-[var(--amber-pause)]"
                              : "bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)]"
                        }`}
                      >
                        {lease.status.toLowerCase()}
                      </span>
                    </div>

                    <div className="mt-3">
                      <div className="flex justify-between text-xs text-[var(--ink-muted)]">
                        <span>
                          Spent {formatUsd(lease.spentStroops, lease.assetCode)} of{" "}
                          {formatUsd(lease.totalBudgetStroops, lease.assetCode)}
                        </span>
                        <span className="font-mono">{usedPct}%</span>
                      </div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                        <div
                          className="h-full rounded-full bg-[var(--orbit-blue)] transition-all"
                          style={{ width: `${usedPct}%` }}
                        />
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      {lease.status === "ACTIVE" && (
                        <button
                          type="button"
                          onClick={() => handleLeaseAction(lease.id, "pause")}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--amber-pause)]/40 bg-[var(--amber-pause-soft)] px-2.5 py-1 text-xs font-medium text-[var(--amber-pause)]"
                        >
                          <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          Pause
                        </button>
                      )}
                      {lease.status === "PAUSED" && (
                        <button
                          type="button"
                          onClick={() => handleLeaseAction(lease.id, "resume")}
                          className="inline-flex items-center gap-1 rounded-lg bg-[var(--guard-emerald)] px-2.5 py-1 text-xs font-medium text-white"
                        >
                          <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          Resume
                        </button>
                      )}
                      {lease.status !== "FROZEN" && (
                        <button
                          type="button"
                          onClick={() => handleLeaseAction(lease.id, "freeze")}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--trip-crimson)]/40 bg-[var(--trip-crimson-soft)] px-2.5 py-1 text-xs font-medium text-[var(--trip-crimson)]"
                        >
                          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                          Freeze permanently
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: Audit Feed */}
        {activeTab === "audit" && (
          <div className="mt-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2
                className="text-xl font-semibold text-[var(--ink-primary)]"
                style={{ fontFamily: "var(--font-display)" }}
              >
                Policy &amp; receipt ledger
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {(["ALL", "SETTLED", "PAUSED", "BLOCKED", "INFO"] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setAuditFilter(status)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      auditFilter === status
                        ? "bg-[var(--ink-primary)] text-white"
                        : "border border-[var(--border-subtle)] bg-[var(--surface)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    {status === "ALL" ? "All" : status.toLowerCase()}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)]">
              <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-subtle)]/60 text-xs text-[var(--ink-muted)]">
                    <th className="px-4 py-3 font-medium">Outcome</th>
                    <th className="px-4 py-3 font-medium">Lease</th>
                    <th className="px-4 py-3 font-medium">Event</th>
                    <th className="px-4 py-3 font-medium">Amount</th>
                    <th className="px-4 py-3 font-medium">Proof / hash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {filteredAudit.map((evt) => (
                    <tr key={evt.id} className="align-top">
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${
                            evt.outcome === "SETTLED"
                              ? "bg-[var(--guard-emerald-soft)] text-[var(--guard-emerald)]"
                              : evt.outcome === "PAUSED"
                                ? "bg-[var(--amber-pause-soft)] text-[var(--amber-pause)]"
                                : evt.outcome === "BLOCKED"
                                  ? "bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)]"
                                  : "bg-[var(--orbit-blue-soft)] text-[var(--orbit-blue)]"
                          }`}
                        >
                          {evt.outcome.toLowerCase()}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--ink-muted)]">
                        {evt.leaseId > 0 ? `#${evt.leaseId} · ` : ""}
                        <span className="font-medium text-[var(--ink-primary)]">
                          {evt.leaseLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--ink-primary)]">
                        {evt.errorCode && (
                          <code className="mr-1.5 rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-medium">
                            {evt.errorCode}
                          </code>
                        )}
                        {evt.message}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[var(--ink-primary)]">
                        {evt.amountStroops ? formatUsd(evt.amountStroops, evt.assetCode) : "—"}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[var(--ink-muted)]">
                        {evt.txHash
                          ? `tx ${shortHash(evt.txHash)}`
                          : evt.nonce
                            ? `nonce ${shortHash(evt.nonce)}`
                            : "—"}
                      </td>
                    </tr>
                  ))}
                  {filteredAudit.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-8 text-center text-sm text-[var(--ink-muted)]"
                      >
                        No events match this filter yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>

      <footer className="mt-12 border-t border-[var(--border-subtle)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-2 px-4 py-5 text-xs text-[var(--ink-muted)] sm:flex-row sm:px-6">
          <span>OrbitGuard — built for Stellar Hacks: Full Orbit</span>
          <span>Soroban contract policy mirror · HTTP 402 quote verification</span>
        </div>
      </footer>
    </div>
  );
}
