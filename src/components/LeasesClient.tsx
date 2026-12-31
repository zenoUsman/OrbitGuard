"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Lock, PauseCircle, PlayCircle, Wallet } from "lucide-react";
import {
  submitOnChainCreateLease,
  submitOnChainFreezeLease,
  submitOnChainGlobalFreeze,
  submitOnChainResumeLease,
} from "@/lib/stellar-contract";
import type { OracleSnapshot } from "@/lib/server/oracle";
import { APPROVED_MERCHANTS, STROOPS_PER_UNIT, formatUsd, shortHash, type VaultSnapshot } from "@/lib/types";
import { SiteShell } from "./SiteShell";
import { useWallet } from "./WalletContext";

export function LeasesClient({
  initialSnapshot,
  initialOracle,
}: {
  initialSnapshot: VaultSnapshot;
  initialOracle: OracleSnapshot;
}) {
  const wallet = useWallet();
  const [snapshot, setSnapshot] = useState(initialSnapshot);

  useEffect(() => {
    const qs = wallet.address ? `?owner=${encodeURIComponent(wallet.address)}` : "";
    fetch(`/api/state${qs}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok && d.snapshot) setSnapshot(d.snapshot);
      })
      .catch(() => {});
  }, [wallet.address]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string; url?: string } | null>(
    null,
  );
  const [signOnChain, setSignOnChain] = useState(true);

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

  const toggleMerchant = (address: string) => {
    setSelectedMerchants((prev) =>
      prev.includes(address)
        ? prev.length > 1
          ? prev.filter((item) => item !== address)
          : prev
        : [...prev, address],
    );
  };

  const handleCreateLease = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey("create");
    setNotice(null);
    try {
      let onChainTxUrl: string | undefined;
      let onChainTxHash: string | undefined;

      if (wallet.address && signOnChain) {
        try {
          const txRes = await submitOnChainCreateLease({
            ownerAddress: wallet.address,
            label,
            totalBudgetStroops: Math.round(Number(totalBudgetUsd) * STROOPS_PER_UNIT),
            unitPriceCapStroops: Math.round(Number(unitPriceCapUsd) * STROOPS_PER_UNIT),
            referencePriceStroops: Math.round(Number(referencePriceUsd) * STROOPS_PER_UNIT),
            maxSpikeBps: Math.round(Number(maxSpikePct) * 100),
            ttlSecs: Number(ttlMinutes) * 60,
            maxTxsInWindow: 5,
            windowSecs: 60,
          });
          onChainTxHash = txRes.txHash;
          onChainTxUrl = txRes.explorerUrl;
        } catch (err) {
          const msg = err instanceof Error ? err.message : "On-chain signature failed.";
          setNotice({
            kind: "err",
            text: `Soroban transaction note: ${msg} (Owner wallet must match the initialized contract owner or uncheck on-chain signing to save locally.)`,
          });
          setBusyKey(null);
          return;
        }
      }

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
          ownerAddress: wallet.address ?? undefined,
          txHash: onChainTxHash,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: "err", text: data.error ?? "Could not create lease." });
        return;
      }
      setSnapshot(data.snapshot);
      setNotice({
        kind: "ok",
        text: onChainTxHash
          ? `Lease "${data.lease.label}" confirmed on Stellar Testnet.`
          : `Lease "${data.lease.label}" created and active.`,
        url: onChainTxUrl,
      });
    } catch {
      setNotice({ kind: "err", text: "Network error while creating lease." });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAction = async (leaseId: number, action: "pause" | "resume" | "freeze") => {
    setBusyKey(`${action}-${leaseId}`);
    setNotice(null);
    try {
      let txHash: string | undefined;
      let txUrl: string | undefined;
      if (wallet.address && signOnChain && (action === "resume" || action === "freeze")) {
        try {
          const txRes =
            action === "resume"
              ? await submitOnChainResumeLease(wallet.address, leaseId)
              : await submitOnChainFreezeLease(wallet.address, leaseId);
          txHash = txRes.txHash;
          txUrl = txRes.explorerUrl;
        } catch (err) {
          const msg = err instanceof Error ? err.message : "On-chain signature failed.";
          setNotice({
            kind: "err",
            text: `Soroban transaction note: ${msg}`,
          });
          setBusyKey(null);
          return;
        }
      }

      const res = await fetch("/api/leases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leaseId, action, txHash }),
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
            ? txHash
              ? "Lease resumed on Stellar Testnet."
              : "Lease resumed and burst counter reset."
            : action === "pause"
              ? "Lease paused."
              : txHash
                ? "Lease permanently frozen on Stellar Testnet."
                : "Lease permanently frozen.",
        url: txUrl,
      });
    } catch {
      setNotice({ kind: "err", text: "Network error updating lease." });
    } finally {
      setBusyKey(null);
    }
  };

  const toggleGlobalFreeze = async () => {
    setBusyKey("global-freeze");
    setNotice(null);
    try {
      const nextFrozen = !snapshot.globalFrozen;
      let txHash: string | undefined;
      let txUrl: string | undefined;
      if (wallet.address && signOnChain) {
        try {
          const txRes = await submitOnChainGlobalFreeze(wallet.address, nextFrozen);
          txHash = txRes.txHash;
          txUrl = txRes.explorerUrl;
        } catch (err) {
          const msg = err instanceof Error ? err.message : "On-chain signature failed.";
          setNotice({ kind: "err", text: `Soroban transaction note: ${msg}` });
          setBusyKey(null);
          return;
        }
      }
      const res = await fetch("/api/freeze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ frozen: nextFrozen, txHash }),
      });
      const data = await res.json();
      if (res.ok && data.snapshot) {
        setSnapshot(data.snapshot);
        setNotice({
          kind: "ok",
          text: nextFrozen
            ? txHash
              ? "Vault frozen on Stellar Testnet."
              : "Vault freeze enabled."
            : txHash
              ? "Vault unfrozen on Stellar Testnet."
              : "Vault freeze cleared.",
          url: txUrl,
        });
      }
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <SiteShell
      storageMode={snapshot.storageMode}
      globalFrozen={snapshot.globalFrozen}
      onToggleFreeze={toggleGlobalFreeze}
      freezeBusy={busyKey === "global-freeze"}
    >
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-extrabold tracking-tight text-[var(--ink-primary)] sm:text-4xl">
            Lease Builder
          </h1>
          <p className="mt-3 text-base leading-relaxed text-[var(--ink-muted)]">
            Every lease defines the exact boundaries an AI agent is allowed to operate within for
            a single job. Connect Freighter to submit real transactions to the deployed Soroban
            contract on Stellar Testnet and manage active limits in one place.
          </p>
        </div>

        <div className="mt-5 flex max-w-2xl flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-2.5 text-xs">
          <span className="font-semibold text-[var(--ink-primary)]">Oracle FX Guard</span>
          <span className="text-[var(--ink-muted)]">
            EUR/USD{" "}
            <strong className="font-mono text-[var(--ink-primary)]">
              ${initialOracle.eurUsdMedian}
            </strong>
          </span>
          <span className="text-[var(--ink-muted)]">
            XLM/USD{" "}
            <strong className="font-mono text-[var(--ink-primary)]">
              ${initialOracle.xlmUsdMedian}
            </strong>
          </span>
          <span className="font-medium text-[var(--guard-emerald)]">
            {initialOracle.maxDeviationPct}% max drift ({initialOracle.feeds.length} feeds)
          </span>
        </div>

        {!wallet.address && (
          <div className="mt-6 flex flex-col justify-between gap-3 rounded-xl border border-[var(--orbit-blue)]/25 bg-[var(--orbit-blue-soft)] px-5 py-4 sm:flex-row sm:items-center">
            <p className="text-sm text-[var(--ink-primary)]">
              Connect your Freighter wallet to attach your Stellar Testnet address as the owner of
              newly created leases.
            </p>
            <button
              type="button"
              onClick={wallet.connect}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[var(--orbit-blue)] px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
            >
              <Wallet className="h-4 w-4" aria-hidden="true" />
              Connect wallet
            </button>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className={`mt-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
              notice.kind === "ok"
                ? "border-[var(--guard-emerald)]/30 bg-[var(--guard-emerald-soft)] text-[var(--guard-emerald)]"
                : "border-[var(--trip-crimson)]/30 bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)]"
            }`}
          >
            <span>
              {notice.text}{" "}
              {notice.url && (
                <a
                  href={notice.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
                >
                  View tx on Stellar Expert
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
            </span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs font-semibold underline underline-offset-2"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="mt-8 grid gap-8 lg:grid-cols-12">
          <form
            onSubmit={handleCreateLease}
            className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-6 lg:col-span-6"
          >
            <h2 className="text-xl font-bold text-[var(--ink-primary)]">Create a new lease</h2>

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
                <span className="font-medium text-[var(--ink-primary)]">Per call cap ($)</span>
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
                  Price spike tolerance (+{maxSpikePct}%)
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
                {APPROVED_MERCHANTS.map((m) => (
                  <label
                    key={m.id}
                    className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/50 px-3 py-2 text-sm"
                  >
                    <span className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={selectedMerchants.includes(m.address)}
                        onChange={() => toggleMerchant(m.address)}
                        className="h-4 w-4 accent-[var(--orbit-blue)]"
                      />
                      <span className="font-medium text-[var(--ink-primary)]">{m.name}</span>
                    </span>
                    <span className="font-mono text-xs text-[var(--ink-muted)]">
                      {formatUsd(m.defaultPriceStroops)}/call
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            {wallet.address && (
              <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--orbit-blue)]/25 bg-[var(--orbit-blue-soft)] px-3 py-2 text-xs font-medium text-[var(--ink-primary)]">
                <input
                  type="checkbox"
                  checked={signOnChain}
                  onChange={(e) => setSignOnChain(e.target.checked)}
                  className="h-4 w-4 accent-[var(--orbit-blue)]"
                />
                Sign and submit create_lease directly to Stellar Testnet contract
              </label>
            )}

            <button
              type="submit"
              disabled={busyKey === "create"}
              className="w-full rounded-lg bg-[var(--orbit-blue)] px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-92 disabled:opacity-60"
            >
              {busyKey === "create"
                ? wallet.address && signOnChain
                  ? "Confirming on Stellar Testnet..."
                  : "Saving lease..."
                : wallet.address && signOnChain
                  ? "Sign & Create Lease on Testnet"
                  : "Save intent lease"}
            </button>
          </form>

          <div className="space-y-4 lg:col-span-6">
            <h2 className="text-xl font-bold text-[var(--ink-primary)]">
              Saved leases ({snapshot.leases.length})
            </h2>
            {snapshot.leases.map((lease) => {
              const usedPct = Math.min(
                100,
                Math.round((lease.spentStroops / lease.totalBudgetStroops) * 100),
              );
              return (
                <article
                  key={lease.id}
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-[var(--ink-primary)]">
                        #{lease.id} {lease.label}
                      </h3>
                      <p className="font-mono text-xs text-[var(--ink-muted)]">
                        Agent {shortHash(lease.agentAddress, 8, 6)}
                        {lease.ownerAddress
                          ? ` | Owner ${shortHash(lease.ownerAddress, 6, 4)}`
                          : ""}
                      </p>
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

                  <div className="mt-4">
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

                  <div className="mt-4 flex flex-wrap gap-2">
                    {lease.status === "ACTIVE" && (
                      <button
                        type="button"
                        onClick={() => handleAction(lease.id, "pause")}
                        disabled={busyKey !== null}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--amber-pause)]/40 bg-[var(--amber-pause-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--amber-pause)]"
                      >
                        <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Pause
                      </button>
                    )}
                    {lease.status === "PAUSED" && (
                      <button
                        type="button"
                        onClick={() => handleAction(lease.id, "resume")}
                        disabled={busyKey !== null}
                        className="inline-flex items-center gap-1 rounded-lg bg-[var(--guard-emerald)] px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Resume
                      </button>
                    )}
                    {lease.status !== "FROZEN" && (
                      <button
                        type="button"
                        onClick={() => handleAction(lease.id, "freeze")}
                        disabled={busyKey !== null}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--trip-crimson)]/40 bg-[var(--trip-crimson-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--trip-crimson)]"
                      >
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                        Freeze permanently
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </main>
    </SiteShell>
  );
}
