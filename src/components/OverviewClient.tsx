"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import {
  Activity,
  Code2,
  Database,
  Lock,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import type { OracleSnapshot } from "@/lib/server/oracle";
import { formatUsd, shortHash, type VaultSnapshot } from "@/lib/types";
import { SiteShell } from "./SiteShell";
import { useWallet } from "./WalletContext";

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

const PRODUCTS = [
  {
    href: "/leases",
    title: "Lease Builder",
    summary:
      "Create time boxed spending budgets for individual AI tasks. Set total budget, per call cap, reference price, and approved merchants.",
    icon: Lock,
    action: "Open Lease Builder",
  },
  {
    href: "/attack-lab",
    title: "Attack Lab",
    summary:
      "Run real HTTP 402 payment challenges against your active lease. Test over budget drains, rogue merchants, price spikes, and replayed invoices.",
    icon: ShieldAlert,
    action: "Launch Attack Lab",
  },
  {
    href: "/audit",
    title: "Audit Feed",
    summary:
      "Inspect every settled receipt, blocked request, and auto pause event with full quote nonces and transaction hashes.",
    icon: Activity,
    action: "View Audit Feed",
  },
  {
    href: "/contract",
    title: "Contract & API",
    summary:
      "Verify the deployed Soroban smart contract on Stellar Testnet, browse every x402 API endpoint, and inspect live runtime health.",
    icon: Code2,
    action: "Inspect Contract",
  },
];

export function OverviewClient({
  initialSnapshot,
  initialOracle,
}: {
  initialSnapshot: VaultSnapshot;
  initialOracle: OracleSnapshot;
}) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [freezeBusy, setFreezeBusy] = useState(false);
  const wallet = useWallet();

  const activeLease = snapshot.leases.find((l) => l.status === "ACTIVE") ?? snapshot.leases[0];
  const shieldState = snapshot.globalFrozen
    ? "FROZEN"
    : activeLease
      ? activeLease.status
      : "ACTIVE";
  const budgetRatio =
    activeLease && activeLease.totalBudgetStroops > 0
      ? Math.max(
          0,
          (activeLease.totalBudgetStroops - activeLease.spentStroops) /
            activeLease.totalBudgetStroops,
        )
      : 0;

  const toggleGlobalFreeze = async () => {
    setFreezeBusy(true);
    try {
      const res = await fetch("/api/freeze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ frozen: !snapshot.globalFrozen }),
      });
      const data = await res.json();
      if (res.ok && data.snapshot) {
        setSnapshot(data.snapshot);
      }
    } finally {
      setFreezeBusy(false);
    }
  };

  return (
    <SiteShell
      storageMode={snapshot.storageMode}
      globalFrozen={snapshot.globalFrozen}
      onToggleFreeze={toggleGlobalFreeze}
      freezeBusy={freezeBusy}
    >
      <section className="hero-grid border-b border-[var(--border-subtle)]">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:py-16">
          <div className="lg:col-span-7">
            <h1 className="max-w-xl text-4xl font-extrabold leading-[1.08] tracking-[-0.03em] text-[var(--ink-primary)] sm:text-5xl">
              Safe spending limits for AI agents on Stellar.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-[var(--ink-muted)] sm:text-lg">
              Handing a wallet directly to an AI agent invites costly mistakes. OrbitGuard issues
              short lived spending leases that verify every HTTP 402 quote, block unlisted
              merchants, and pause automatically when an API spikes its price.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                href="/attack-lab"
                className="inline-flex items-center justify-center rounded-lg bg-[var(--orbit-blue)] px-5 py-2.5 text-sm font-semibold text-white transition hover:opacity-92"
              >
                Try the Attack Lab
              </Link>
              <Link
                href="/leases"
                className="inline-flex items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-5 py-2.5 text-sm font-semibold text-[var(--ink-primary)] transition hover:bg-[var(--surface-subtle)]"
              >
                Create a Lease
              </Link>
              {!wallet.address && (
                <button
                  type="button"
                  onClick={wallet.connect}
                  className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-2.5 text-sm font-medium text-[var(--ink-primary)] transition hover:bg-[var(--surface-subtle)]"
                >
                  <Wallet className="h-4 w-4" aria-hidden="true" />
                  Connect Freighter
                </button>
              )}
            </div>

            <div className="mt-8 grid max-w-xl grid-cols-3 gap-3">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-3.5">
                <div className="text-xs text-[var(--ink-muted)]">Vault Balance</div>
                <div className="mt-1 font-mono text-base font-semibold text-[var(--ink-primary)] sm:text-lg">
                  {formatUsd(snapshot.vaultBalanceStroops)}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-3.5">
                <div className="text-xs text-[var(--ink-muted)]">Saved Leases</div>
                <div className="mt-1 font-mono text-base font-semibold text-[var(--ink-primary)] sm:text-lg">
                  {snapshot.leases.length}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-3.5">
                <div className="text-xs text-[var(--ink-muted)]">Audit Events</div>
                <div className="mt-1 font-mono text-base font-semibold text-[var(--ink-primary)] sm:text-lg">
                  {snapshot.auditLog.length}
                </div>
              </div>
            </div>

            <div className="mt-3 flex max-w-xl flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)]/80 px-4 py-2.5 text-xs">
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
              <span className="text-[var(--guard-emerald)] font-medium">
                {initialOracle.maxDeviationPct}% max drift ({initialOracle.feeds.length} feeds)
              </span>
            </div>
          </div>

          <div className="lg:col-span-5">
            <OrbitGuardScene state={shieldState} budgetRatio={budgetRatio} />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold tracking-tight text-[var(--ink-primary)] sm:text-3xl">
            Four focused tools inside one wallet
          </h2>
          <p className="mt-2.5 text-base leading-relaxed text-[var(--ink-muted)]">
            Each workflow has its own dedicated page so judges and developers can test policy
            creation, live attacks, audit logs, and contract verification without clutter.
          </p>
        </div>

        <div className="mt-8 grid gap-5 sm:grid-cols-2">
          {PRODUCTS.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className="group flex flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-6 transition hover:border-[var(--orbit-blue)]/60"
              >
                <div>
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--orbit-blue-soft)] text-[var(--orbit-blue)]">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 text-lg font-bold text-[var(--ink-primary)]">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--ink-muted)]">
                    {item.summary}
                  </p>
                </div>
                <div className="mt-5 text-sm font-semibold text-[var(--orbit-blue)] group-hover:underline">
                  {item.action}
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      <section className="border-t border-[var(--border-subtle)] bg-[var(--surface)]">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:px-6 lg:grid-cols-3">
          <div>
            <h3 className="text-base font-bold text-[var(--ink-primary)]">
              Why leases beat daily limits
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-muted)]">
              A blanket daily limit stays open forever. A task lease only lives long enough to
              finish one job, caps each call, and expires automatically when the clock runs out.
            </p>
          </div>
          <div>
            <h3 className="text-base font-bold text-[var(--ink-primary)]">
              Built in price spike protection
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-muted)]">
              Even an approved API can turn hostile and hike a ten cent request right under your
              cap. OrbitGuard compares quotes against a reference price and pauses the lease
              before money drains.
            </p>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-[var(--guard-emerald)]" aria-hidden="true" />
              <h3 className="text-base font-bold text-[var(--ink-primary)]">
                Persistent history and live contract
              </h3>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-muted)]">
              Every lease, nonce, and receipt is saved persistently across sessions, paired with
              our deployed Soroban contract{" "}
              <code className="font-mono text-xs text-[var(--ink-primary)]">
                {snapshot.contractId
                  ? shortHash(snapshot.contractId, 6, 6)
                  : "CDTZX5...GQV2E"}
              </code>{" "}
              on Stellar Testnet.
            </p>
          </div>
        </div>
      </section>
    </SiteShell>
  );
}
