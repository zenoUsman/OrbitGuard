"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import { formatUsd, shortHash, type AuditEntry, type VaultSnapshot } from "@/lib/types";
import { SiteShell } from "./SiteShell";
import { useWallet } from "./WalletContext";

export function AuditClient({ initialSnapshot }: { initialSnapshot: VaultSnapshot }) {
  const wallet = useWallet();
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [filter, setFilter] = useState<"ALL" | AuditEntry["outcome"]>("ALL");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const qs = wallet.address ? `?owner=${encodeURIComponent(wallet.address)}` : "";
    fetch(`/api/state${qs}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok && d.snapshot) setSnapshot(d.snapshot);
      })
      .catch(() => {});
  }, [wallet.address]);

  const counts = useMemo(() => {
    return {
      settled: snapshot.auditLog.filter((e) => e.outcome === "SETTLED").length,
      paused: snapshot.auditLog.filter((e) => e.outcome === "PAUSED").length,
      blocked: snapshot.auditLog.filter((e) => e.outcome === "BLOCKED").length,
    };
  }, [snapshot.auditLog]);

  const rows = useMemo(
    () => (filter === "ALL" ? snapshot.auditLog : snapshot.auditLog.filter((e) => e.outcome === filter)),
    [snapshot.auditLog, filter],
  );

  const refresh = async () => {
    setBusy(true);
    try {
      const qs = wallet.address ? `?owner=${encodeURIComponent(wallet.address)}` : "";
      const res = await fetch(`/api/state${qs}`, { cache: "no-store" });
      const data = await res.json();
      if (res.ok && data.snapshot) setSnapshot(data.snapshot);
    } finally {
      setBusy(false);
    }
  };

  const downloadFile = (filename: string, content: string, type: string) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const exportJson = () => {
    downloadFile(
      "orbitguard-audit.json",
      JSON.stringify(rows, null, 2),
      "application/json",
    );
  };

  const exportCsv = () => {
    const header = ["id", "timestamp", "outcome", "leaseId", "leaseLabel", "errorCode", "amountStroops", "assetCode", "nonce", "txHash", "message"];
    const escape = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [
      header.join(","),
      ...rows.map((r) =>
        [
          r.id,
          r.timestamp,
          r.outcome,
          r.leaseId,
          r.leaseLabel,
          r.errorCode ?? "",
          r.amountStroops ?? "",
          r.assetCode ?? "",
          r.nonce ?? "",
          r.txHash ?? "",
          r.message,
        ]
          .map(escape)
          .join(","),
      ),
    ];
    downloadFile("orbitguard-audit.csv", lines.join("\n"), "text/csv;charset=utf-8");
  };

  return (
    <SiteShell storageMode={snapshot.storageMode} globalFrozen={snapshot.globalFrozen}>
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div className="max-w-2xl">
            <h1 className="text-3xl font-extrabold tracking-tight text-[var(--ink-primary)] sm:text-4xl">
              Audit Feed
            </h1>
            <p className="mt-3 text-base leading-relaxed text-[var(--ink-muted)]">
              Every lease creation, settled payment receipt, blocked attack, and circuit breaker
              pause is logged here. Filter by outcome below to review agent activity and verify
              nonces.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-subtle)]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={exportJson}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-subtle)]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export JSON
            </button>
            <button
              type="button"
              onClick={refresh}
              disabled={busy}
              className="shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-60"
            >
              {busy ? "Refreshing..." : "Refresh log"}
            </button>
          </div>
        </div>

        <div className="mt-7 grid grid-cols-3 gap-3 sm:max-w-lg">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4">
            <div className="text-xs text-[var(--ink-muted)]">Settled</div>
            <div className="mt-1 font-mono text-xl font-bold text-[var(--guard-emerald)]">
              {counts.settled}
            </div>
          </div>
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4">
            <div className="text-xs text-[var(--ink-muted)]">Auto paused</div>
            <div className="mt-1 font-mono text-xl font-bold text-[var(--amber-pause)]">
              {counts.paused}
            </div>
          </div>
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4">
            <div className="text-xs text-[var(--ink-muted)]">Blocked</div>
            <div className="mt-1 font-mono text-xl font-bold text-[var(--trip-crimson)]">
              {counts.blocked}
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap gap-1.5">
          {(["ALL", "SETTLED", "PAUSED", "BLOCKED", "INFO"] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setFilter(status)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${filter === status
                ? "bg-[var(--ink-primary)] text-white"
                : "border border-[var(--border-subtle)] bg-[var(--surface)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                }`}
            >
              {status === "ALL" ? "All events" : status.toLowerCase()}
            </button>
          ))}
        </div>

        <div className="mt-4 overflow-x-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)]">
          <table className="w-full min-w-[680px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-subtle)]/60 text-xs text-[var(--ink-muted)]">
                <th className="px-4 py-3 font-semibold">Outcome</th>
                <th className="px-4 py-3 font-semibold">Lease</th>
                <th className="px-4 py-3 font-semibold">Detail</th>
                <th className="px-4 py-3 font-semibold">Amount</th>
                <th className="px-4 py-3 font-semibold">Hash / Nonce</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {rows.map((evt) => (
                <tr key={evt.id} className="align-top">
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${evt.outcome === "SETTLED"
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
                    {evt.leaseId > 0 ? `#${evt.leaseId} ` : ""}
                    <span className="font-semibold text-[var(--ink-primary)]">{evt.leaseLabel}</span>
                  </td>
                  <td className="px-4 py-3 text-xs text-[var(--ink-primary)]">
                    {evt.errorCode && (
                      <code className="mr-1.5 rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                        {evt.errorCode}
                      </code>
                    )}
                    {evt.message}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--ink-primary)]">
                    {evt.amountStroops ? formatUsd(evt.amountStroops, evt.assetCode) : "None"}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--ink-muted)]">
                    {evt.txHash ? (
                      <a
                        href={`https://stellar.expert/explorer/testnet/tx/${evt.txHash}`}
                        target="_blank"
                        rel="noreferrer"
                        title="Open transaction in Stellar Expert"
                        className="inline-flex items-center gap-1.5 text-[var(--orbit-blue)] hover:underline"
                      >
                        <span>tx {shortHash(evt.txHash)}</span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </a>
                    ) : evt.nonce ? (
                      `nonce ${shortHash(evt.nonce)}`
                    ) : (
                      "None"
                    )}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-sm text-[var(--ink-muted)]">
                    No events match this filter yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </main>
    </SiteShell>
  );
}
