"use client";

import Link from "next/link";
import { useState } from "react";
import { ExternalLink, RefreshCw, Wallet } from "lucide-react";
import {
  ORBITGUARD_CONTRACT_ID,
  readOnChainGlobalFrozen,
  readOnChainLease,
  readOnChainVaultBalance,
  submitOnChainCloseVault,
  submitOnChainDeposit,
  submitOnChainInit,
  submitOnChainWithdraw,
} from "@/lib/stellar-contract";
import { STROOPS_PER_UNIT, type VaultSnapshot } from "@/lib/types";
import { SiteShell } from "./SiteShell";
import { useWallet } from "./WalletContext";

const CONTRACT_ID = ORBITGUARD_CONTRACT_ID;
const EXPLORER_URL = `https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}`;

const ENDPOINTS = [
  { method: "GET", path: "/api/state", note: "Returns current vault state, leases, and recent activity." },
  { method: "POST", path: "/api/leases", note: "Validates inputs and creates a new task lease." },
  { method: "PATCH", path: "/api/leases", note: "Pauses, resumes, or permanently freezes an existing lease." },
  { method: "GET", path: "/api/x402/resource", note: "Returns real HTTP 402 Payment Required quote JSON." },
  { method: "POST", path: "/api/pay", note: "Enforces policy, records nonces, and auto pauses on spikes." },
  { method: "POST", path: "/api/freeze", note: "Toggles the global emergency kill switch across all leases." },
];

export function ContractClient({ initialSnapshot }: { initialSnapshot: VaultSnapshot }) {
  const wallet = useWallet();
  const contractId = initialSnapshot.contractId ?? CONTRACT_ID;
  const [liveFrozen, setLiveFrozen] = useState<boolean | null>(null);
  const [rpcBusy, setRpcBusy] = useState(false);
  const [initBusy, setInitBusy] = useState(false);
  const [initResult, setInitResult] = useState<{ text: string; url?: string; isErr?: boolean } | null>(
    null,
  );
  const [rpcError, setRpcError] = useState<string | null>(null);
  const [inspectId, setInspectId] = useState("1");
  const [inspectBusy, setInspectBusy] = useState(false);
  const [inspectResult, setInspectResult] = useState<string | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [oracleBusy, setOracleBusy] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState("10");
  const [vaultXlmBalance, setVaultXlmBalance] = useState<string | null>(null);
  const [vaultBusy, setVaultBusy] = useState<"deposit" | "withdraw" | "close" | null>(null);
  const [vaultMsg, setVaultMsg] = useState<{ text: string; url?: string; isErr?: boolean } | null>(
    null,
  );

  const handleRefreshVaultBalance = async () => {
    try {
      const bal = await readOnChainVaultBalance(contractId, wallet.address ?? undefined);
      setVaultXlmBalance(bal);
    } catch {
      setVaultMsg({ text: "Could not read vault XLM balance right now.", isErr: true });
    }
  };

  const handleVaultAction = async (action: "deposit" | "withdraw" | "close") => {
    if (!wallet.address) {
      await wallet.connect();
      return;
    }
    setVaultBusy(action);
    setVaultMsg(null);
    try {
      let txHash: string | undefined;
      let txUrl: string | undefined;
      try {
        const res =
          action === "deposit"
            ? await submitOnChainDeposit(
              wallet.address,
              Math.round(Number(withdrawAmount) * STROOPS_PER_UNIT),
              contractId,
            )
            : action === "withdraw"
              ? await submitOnChainWithdraw(
                wallet.address,
                Math.round(Number(withdrawAmount) * STROOPS_PER_UNIT),
                contractId,
              )
              : await submitOnChainCloseVault(wallet.address, contractId);
        txHash = res.txHash;
        txUrl = res.explorerUrl;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "On-chain call failed.";
        const friendly = msg.includes("#10")
          ? "Vault holds insufficient XLM for this withdrawal. Click Deposit XLM first."
          : msg;
        setVaultMsg({ text: friendly, isErr: true });
        setVaultBusy(null);
        return;
      }

      if (action !== "deposit") {
        await fetch("/api/vault", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            amountUsd: action === "withdraw" ? Number(withdrawAmount) : undefined,
            txHash,
          }),
        });
      }

      await handleRefreshVaultBalance();

      setVaultMsg({
        text:
          action === "deposit"
            ? `Deposited ${withdrawAmount} XLM into the vault on Stellar Testnet.`
            : action === "withdraw"
              ? `Withdrew ${withdrawAmount} XLM back to owner wallet on Stellar Testnet.`
              : "Vault closed on Stellar Testnet and all remaining XLM swept to owner.",
        url: txUrl,
      });
    } finally {
      setVaultBusy(null);
    }
  };
  const [oracleData, setOracleData] = useState<{
    eurUsdMedian: number;
    xlmUsdMedian: number;
    maxDeviationPct: number;
    feeds: { source: string; pair: string; price: number; status: string }[];
  } | null>(null);

  const handleInspectLease = async () => {
    const idNum = Number(inspectId);
    if (!Number.isInteger(idNum) || idNum <= 0) {
      setInspectError("Enter a valid positive lease ID.");
      return;
    }
    setInspectBusy(true);
    setInspectError(null);
    setInspectResult(null);
    try {
      const lease = await readOnChainLease(idNum, contractId, wallet.address ?? undefined);
      setInspectResult(
        JSON.stringify(
          lease,
          (_key, val) => {
            if (typeof val === "bigint") return val.toString();
            if (val instanceof Uint8Array) {
              return `0x${Array.from(val, (b) => b.toString(16).padStart(2, "0")).join("")}`;
            }
            return val;
          },
          2,
        ),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("Error(Contract, #4)") || msg.includes("LeaseNotFound")) {
        setInspectError(
          `Lease #${idNum} does not exist on contract ${contractId.slice(0, 6)}...${contractId.slice(-5)} yet. Create a lease on /leases with Freighter first.`,
        );
      } else {
        setInspectError(msg || `Could not read lease #${idNum} from Stellar Testnet RPC.`);
      }
    } finally {
      setInspectBusy(false);
    }
  };

  const handleFetchOracle = async () => {
    setOracleBusy(true);
    try {
      const res = await fetch("/api/oracle", { cache: "no-store" });
      const data = await res.json();
      if (res.ok && data.oracle) {
        setOracleData(data.oracle);
      }
    } finally {
      setOracleBusy(false);
    }
  };

  const handleInitContract = async () => {
    if (!wallet.address) {
      await wallet.connect();
      return;
    }
    setInitBusy(true);
    setInitResult(null);
    try {
      const res = await submitOnChainInit(wallet.address, contractId);
      setInitResult({
        text: "Contract initialized with your Freighter wallet as owner.",
        url: res.explorerUrl,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Initialization failed.";
      setInitResult({
        text: `Init note: ${msg}`,
        isErr: true,
      });
    } finally {
      setInitBusy(false);
    }
  };

  const checkLiveContract = async () => {
    setRpcBusy(true);
    setRpcError(null);
    try {
      const frozen = await readOnChainGlobalFrozen(
        contractId,
        wallet.address ?? undefined,
      );
      setLiveFrozen(frozen);
    } catch {
      setRpcError("Could not reach Stellar Testnet RPC right now.");
    } finally {
      setRpcBusy(false);
    }
  };

  return (
    <SiteShell storageMode={initialSnapshot.storageMode} globalFrozen={initialSnapshot.globalFrozen}>
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-extrabold tracking-tight text-[var(--ink-primary)] sm:text-4xl">
            Contract &amp; API
          </h1>
          <p className="mt-3 text-base leading-relaxed text-[var(--ink-muted)]">
            OrbitGuard runs a live Soroban smart contract on Stellar Testnet paired with HTTP 402
            payment APIs protected by strict input validation, origin checks, and rate limiting.
          </p>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-6">
            <h2 className="text-lg font-bold text-[var(--ink-primary)]">
              Deployed Soroban contract
            </h2>
            <p className="mt-2 text-sm text-[var(--ink-muted)]">
              Network: <strong className="text-[var(--ink-primary)]">Stellar Testnet</strong>
            </p>
            <div className="mt-3 break-all rounded-lg bg-[var(--surface-subtle)] p-3 font-mono text-xs text-[var(--ink-primary)]">
              {contractId}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <a
                href={EXPLORER_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--orbit-blue)] px-4 py-2 text-xs font-semibold text-white hover:opacity-92"
              >
                Open on Stellar Expert
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={checkLiveContract}
                disabled={rpcBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${rpcBusy ? "animate-spin" : ""}`} aria-hidden="true" />
                {rpcBusy ? "Reading RPC..." : "Read live contract state"}
              </button>
              <button
                type="button"
                onClick={handleInitContract}
                disabled={initBusy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ink-primary)] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60"
              >
                <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                {initBusy
                  ? "Signing init..."
                  : wallet.address
                    ? "Initialize owner via Freighter"
                    : "Connect to initialize"}
              </button>
            </div>
            {initResult && (
              <p
                className={`mt-3 rounded-lg px-3 py-2 text-xs font-medium ${initResult.isErr
                  ? "bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)]"
                  : "bg-[var(--guard-emerald-soft)] text-[var(--guard-emerald)]"
                  }`}
              >
                {initResult.text}{" "}
                {initResult.url && (
                  <a
                    href={initResult.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
                  >
                    View tx
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </p>
            )}
            {liveFrozen !== null && (
              <p className="mt-3 rounded-lg bg-[var(--guard-emerald-soft)] px-3 py-2 text-xs font-medium text-[var(--guard-emerald)]">
                Live Soroban RPC response: is_global_frozen() = {String(liveFrozen)}
              </p>
            )}
            {rpcError && (
              <p className="mt-3 rounded-lg bg-[var(--trip-crimson-soft)] px-3 py-2 text-xs text-[var(--trip-crimson)]">
                {rpcError}
              </p>
            )}
          </section>

          <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-6">
            <h2 className="text-lg font-bold text-[var(--ink-primary)]">Connected wallet</h2>
            {wallet.address ? (
              <div className="mt-3 space-y-2 text-sm">
                <div className="break-all rounded-lg bg-[var(--surface-subtle)] p-3 font-mono text-xs text-[var(--ink-primary)]">
                  {wallet.address}
                </div>
                <p className="text-[var(--ink-muted)]">
                  Balance:{" "}
                  <strong className="font-mono text-[var(--ink-primary)]">
                    {wallet.balanceXlm ?? "Unavailable"} XLM
                  </strong>{" "}
                  ({wallet.network ?? "TESTNET"})
                </p>
              </div>
            ) : (
              <div className="mt-3">
                <p className="text-sm text-[var(--ink-muted)]">
                  No Freighter wallet connected yet. Connect to view your Testnet XLM balance and
                  attach your public key to new leases.
                </p>
                <button
                  type="button"
                  onClick={wallet.connect}
                  className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[var(--ink-primary)] px-4 py-2 text-xs font-semibold text-white"
                >
                  <Wallet className="h-4 w-4" aria-hidden="true" />
                  Connect Freighter
                </button>
              </div>
            )}
          </section>
        </div>

        <section className="mt-8 grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-6">
            <h2 className="text-lg font-bold text-[var(--ink-primary)]">
              On-chain lease inspector
            </h2>
            <p className="mt-1.5 text-sm text-[var(--ink-muted)]">
              Read any stored lease directly from Stellar Testnet RPC via{" "}
              <code className="font-mono text-xs text-[var(--ink-primary)]">get_lease(id)</code>.
            </p>
            <div className="mt-4 flex gap-2">
              <input
                type="number"
                min={1}
                value={inspectId}
                onChange={(e) => setInspectId(e.target.value)}
                aria-label="Lease ID"
                className="w-28 rounded-lg border border-[var(--border-strong)] px-3 py-2 font-mono text-sm"
              />
              <button
                type="button"
                onClick={handleInspectLease}
                disabled={inspectBusy}
                className="rounded-lg bg-[var(--orbit-blue)] px-4 py-2 text-xs font-semibold text-white hover:opacity-92 disabled:opacity-60"
              >
                {inspectBusy ? "Reading..." : "Read lease on-chain"}
              </button>
            </div>
            {inspectError && (
              <p className="mt-3 rounded-lg bg-[var(--amber-pause-soft)] px-3 py-2 text-xs text-[var(--amber-pause)]">
                {inspectError}
              </p>
            )}
            {inspectResult && (
              <pre className="mt-3 max-h-56 overflow-auto rounded-lg bg-[var(--ink-primary)] p-3 font-mono text-[11px] leading-relaxed text-[#dbe6f6]">
                {inspectResult}
              </pre>
            )}
          </div>

          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-[var(--ink-primary)]">
                  Multi-oracle FX guard
                </h2>
                <p className="mt-1 text-sm text-[var(--ink-muted)]">
                  Median reference prices used to catch stale or skewed EURC quotes.
                </p>
              </div>
              <button
                type="button"
                onClick={handleFetchOracle}
                disabled={oracleBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${oracleBusy ? "animate-spin" : ""}`} aria-hidden="true" />
                {oracleBusy ? "Checking..." : "Check median"}
              </button>
            </div>

            {oracleData ? (
              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg bg-[var(--surface-subtle)] p-3">
                    <div className="text-xs text-[var(--ink-muted)]">EUR/USD median</div>
                    <div className="mt-0.5 font-mono text-base font-bold text-[var(--ink-primary)]">
                      ${oracleData.eurUsdMedian}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[var(--surface-subtle)] p-3">
                    <div className="text-xs text-[var(--ink-muted)]">XLM/USD median</div>
                    <div className="mt-0.5 font-mono text-base font-bold text-[var(--ink-primary)]">
                      ${oracleData.xlmUsdMedian}
                    </div>
                  </div>
                </div>
                <p className="text-xs text-[var(--ink-muted)]">
                  Max allowed FX deviation:{" "}
                  <strong className="font-mono text-[var(--ink-primary)]">
                    {oracleData.maxDeviationPct}%
                  </strong>{" "}
                  across {oracleData.feeds.length} feeds.
                </p>
              </div>
            ) : (
              <p className="mt-4 text-xs text-[var(--ink-muted)]">
                Click Check median to fetch live EUR/USD and XLM/USD feeds across independent
                sources.
              </p>
            )}
          </div>
        </section>

        <section className="mt-8 rounded-2xl border border-[var(--trip-crimson)]/25 bg-[var(--surface)] p-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <h2 className="text-lg font-bold text-[var(--ink-primary)]">
                Vault deposit, withdraw and close
              </h2>
              <p className="mt-1 text-sm text-[var(--ink-muted)]">
                Deposit Testnet XLM into the contract, withdraw unused funds, or close the vault to
                freeze spending globally and sweep the remaining balance.
                {vaultXlmBalance !== null && (
                  <strong className="ml-1.5 font-mono text-[var(--ink-primary)]">
                    On-chain balance: {vaultXlmBalance} XLM
                  </strong>
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                min="0.1"
                step="0.5"
                value={withdrawAmount}
                onChange={(e) => setWithdrawAmount(e.target.value)}
                aria-label="XLM amount"
                className="w-24 rounded-lg border border-[var(--border-strong)] px-3 py-2 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => handleVaultAction("deposit")}
                disabled={vaultBusy !== null}
                className="rounded-lg bg-[var(--orbit-blue)] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-92 disabled:opacity-60"
              >
                {vaultBusy === "deposit" ? "Depositing..." : "Deposit XLM"}
              </button>
              <button
                type="button"
                onClick={() => handleVaultAction("withdraw")}
                disabled={vaultBusy !== null}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-60"
              >
                {vaultBusy === "withdraw" ? "Withdrawing..." : "Withdraw"}
              </button>
              <button
                type="button"
                onClick={() => handleVaultAction("close")}
                disabled={vaultBusy !== null}
                className="rounded-lg bg-[var(--trip-crimson)] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60"
              >
                {vaultBusy === "close" ? "Closing..." : "Close vault"}
              </button>
              <button
                type="button"
                onClick={handleRefreshVaultBalance}
                title="Refresh on-chain vault balance"
                className="rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
          {vaultMsg && (
            <p
              className={`mt-3 rounded-lg px-3 py-2 text-xs font-medium ${vaultMsg.isErr
                ? "bg-[var(--amber-pause-soft)] text-[var(--amber-pause)]"
                : "bg-[var(--guard-emerald-soft)] text-[var(--guard-emerald)]"
                }`}
            >
              {vaultMsg.text}{" "}
              {vaultMsg.url && (
                <a
                  href={vaultMsg.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
                >
                  View tx
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </p>
          )}
        </section>

        <section className="mt-8 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-[var(--ink-primary)]">API Endpoints</h2>
            <Link
              href="/api-playground"
              className="rounded-lg bg-[var(--orbit-blue)] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-92"
            >
              Open API Tester
            </Link>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[540px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--ink-muted)]">
                  <th className="py-2 pr-4 font-semibold">Method</th>
                  <th className="py-2 pr-4 font-semibold">Route</th>
                  <th className="py-2 font-semibold">Purpose</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {ENDPOINTS.map((ep) => (
                  <tr key={`${ep.method}-${ep.path}`}>
                    <td className="py-3 pr-4 font-mono text-xs font-semibold text-[var(--orbit-blue)]">
                      {ep.method}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-[var(--ink-primary)]">
                      {ep.path}
                    </td>
                    <td className="py-3 text-xs text-[var(--ink-muted)]">{ep.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-6">
          <h2 className="text-lg font-bold text-[var(--ink-primary)]">
            Inspect contract directly via Stellar CLI
          </h2>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-[var(--ink-primary)] p-4 font-mono text-xs text-[#dbe6f6]">
            {`stellar contract invoke \\
  --id ${contractId} \\
  --source orbitguard \\
  --network testnet \\
  --network-passphrase "Test SDF Network ; September 2015" \\
  -- is_global_frozen`}
          </pre>
        </section>
      </main>
    </SiteShell>
  );
}
