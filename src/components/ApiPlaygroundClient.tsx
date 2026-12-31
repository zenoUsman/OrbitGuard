"use client";

import { useEffect, useState } from "react";
import { Check, CheckCircle2, Copy, Play, RefreshCw, XCircle } from "lucide-react";
import {
  APPROVED_MERCHANTS,
  ROGUE_MERCHANT,
  STROOPS_PER_UNIT,
  type AttackScenario,
  type VaultSnapshot,
} from "@/lib/types";
import { SiteShell } from "./SiteShell";
import { useWallet } from "./WalletContext";

interface EndpointSpec {
  id: string;
  method: "GET" | "POST" | "PATCH";
  path: string;
  summary: string;
  defaultQuery?: string;
  defaultBody?: string;
}

const ENDPOINTS: EndpointSpec[] = [
  {
    id: "post-pay",
    method: "POST",
    path: "/api/pay",
    summary: "Submit an x402 quote through OrbitGuard policy enforcement.",
  },
  {
    id: "get-quote",
    method: "GET",
    path: "/api/x402/resource",
    summary: "Request a live HTTP 402 Payment Required quote.",
    defaultQuery: "?scenario=normal&asset=USDC",
  },
  {
    id: "get-state",
    method: "GET",
    path: "/api/state",
    summary: "Fetch current vault balance, leases, and recent activity.",
  },
  {
    id: "post-lease",
    method: "POST",
    path: "/api/leases",
    summary: "Create a new task scoped intent lease.",
    defaultBody: JSON.stringify(
      {
        label: "API Playground Lease",
        assetCode: "USDC",
        totalBudgetUsd: 2.0,
        unitPriceCapUsd: 0.5,
        referencePriceUsd: 0.1,
        maxSpikePct: 50,
        ttlMinutes: 30,
        maxTxsInWindow: 5,
        windowSecs: 60,
        allowedMerchants: [APPROVED_MERCHANTS[0].address],
      },
      null,
      2,
    ),
  },
  {
    id: "patch-lease",
    method: "PATCH",
    path: "/api/leases",
    summary: "Pause, resume, or permanently freeze an existing lease.",
  },
  {
    id: "post-freeze",
    method: "POST",
    path: "/api/freeze",
    summary: "Toggle the global emergency kill switch across all leases.",
    defaultBody: JSON.stringify({ frozen: false }, null, 2),
  },
];

const ALL_MERCHANTS = [
  ...APPROVED_MERCHANTS.map((m) => ({
    name: m.name,
    address: m.address,
    priceUsd: m.defaultPriceStroops / STROOPS_PER_UNIT,
    path: m.resourcePath,
  })),
  {
    name: `${ROGUE_MERCHANT.name} (Rogue)`,
    address: ROGUE_MERCHANT.address,
    priceUsd: 0.1,
    path: "/api/x402/resource?feed=spoofed-endpoint",
  },
];

const POLICY_CHECKS: { code: string; label: string }[] = [
  { code: "GlobalFrozen", label: "Global vault unlocked" },
  { code: "LeaseFrozen", label: "Lease active (not paused/frozen)" },
  { code: "QuoteExpired", label: "Quote timestamp still valid" },
  { code: "NonceAlreadyUsed", label: "Unique quote nonce (no replay)" },
  { code: "MerchantNotAllowed", label: "Merchant is on allowlist" },
  { code: "PriceSpikeTrip", label: "Price within spike tolerance" },
  { code: "ExceedsUnitPriceCap", label: "Within per call cap and budget" },
];

function buildPayBody(params: {
  leaseId: number;
  scenario: AttackScenario;
  merchantAddress: string;
  amountUsd: number;
  assetCode: "USDC" | "EURC";
  nonce: string;
  expiresInSecs: number;
}) {
  const m =
    ALL_MERCHANTS.find((item) => item.address === params.merchantAddress) ?? ALL_MERCHANTS[0];
  return JSON.stringify(
    {
      leaseId: params.leaseId,
      scenario: params.scenario,
      quote: {
        merchant: m.address,
        merchantName: m.name.replace(" (Rogue)", ""),
        assetCode: params.assetCode,
        amountStroops: Math.max(1, Math.round(params.amountUsd * STROOPS_PER_UNIT)),
        resourcePath: m.path,
        resourceHash: `hash-${params.scenario}-${params.leaseId}`,
        nonce: params.nonce,
        expiresAt: Math.floor(Date.now() / 1000) + params.expiresInSecs,
      },
    },
    null,
    2,
  );
}

interface ApiResponseState {
  status: number;
  latencyMs: number;
  body: string;
  ok: boolean;
  errorCode: string | null;
  outcome: string | null;
}

export function ApiPlaygroundClient({ initialSnapshot }: { initialSnapshot: VaultSnapshot }) {
  const wallet = useWallet();
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [selectedId, setSelectedId] = useState(ENDPOINTS[0].id);
  const selected = ENDPOINTS.find((ep) => ep.id === selectedId) ?? ENDPOINTS[0];

  useEffect(() => {
    const qs = wallet.address ? `?owner=${encodeURIComponent(wallet.address)}` : "";
    fetch(`/api/state${qs}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok && d.snapshot) {
          setSnapshot(d.snapshot);
          const firstLease = d.snapshot.leases?.[0];
          if (firstLease) {
            setPayLeaseId(firstLease.id);
            setPatchLeaseId(firstLease.id);
            setPayAsset(firstLease.assetCode);
            setBodyText(
              buildPayBody({
                leaseId: firstLease.id,
                scenario: "normal",
                merchantAddress: APPROVED_MERCHANTS[0].address,
                amountUsd: 0.1,
                assetCode: firstLease.assetCode,
                nonce: `nonce-${Date.now()}`,
                expiresInSecs: 300,
              }),
            );
          }
        }
      })
      .catch(() => { });
  }, [wallet.address]);

  // Visual form state for POST /api/pay
  const [payLeaseId, setPayLeaseId] = useState<number>(initialSnapshot.leases[0]?.id ?? 1);
  const [payMerchant, setPayMerchant] = useState<string>(APPROVED_MERCHANTS[0].address);
  const [payAmountUsd, setPayAmountUsd] = useState<number>(0.1);
  const [payAsset, setPayAsset] = useState<"USDC" | "EURC">(
    initialSnapshot.leases[0]?.assetCode ?? "USDC",
  );
  const [payScenario, setPayScenario] = useState<AttackScenario>("normal");
  const [payNonce, setPayNonce] = useState<string>(() => `nonce-${Date.now()}`);
  const [payExpiresIn, setPayExpiresIn] = useState<number>(300);

  // Visual form state for PATCH /api/leases
  const [patchLeaseId, setPatchLeaseId] = useState<number>(initialSnapshot.leases[0]?.id ?? 1);
  const [patchAction, setPatchAction] = useState<"pause" | "resume" | "freeze">("pause");

  const [queryText, setQueryText] = useState(selected.defaultQuery ?? "");
  const [bodyText, setBodyText] = useState<string>(() =>
    buildPayBody({
      leaseId: initialSnapshot.leases[0]?.id ?? 1,
      scenario: "normal",
      merchantAddress: APPROVED_MERCHANTS[0].address,
      amountUsd: 0.1,
      assetCode: initialSnapshot.leases[0]?.assetCode ?? "USDC",
      nonce: `nonce-${Date.now()}`,
      expiresInSecs: 300,
    }),
  );
  const [busy, setBusy] = useState(false);
  const [response, setResponse] = useState<ApiResponseState | null>(null);
  const [copied, setCopied] = useState(false);

  const syncPayForm = (overrides: {
    leaseId?: number;
    scenario?: AttackScenario;
    merchant?: string;
    amountUsd?: number;
    assetCode?: "USDC" | "EURC";
    nonce?: string;
    expiresInSecs?: number;
  }) => {
    const nextLeaseId = overrides.leaseId ?? payLeaseId;
    const nextScenario = overrides.scenario ?? payScenario;
    const nextMerchant = overrides.merchant ?? payMerchant;
    const nextAmount = overrides.amountUsd ?? payAmountUsd;
    const nextAsset = overrides.assetCode ?? payAsset;
    const nextNonce = overrides.nonce ?? payNonce;
    const nextExpires = overrides.expiresInSecs ?? payExpiresIn;

    setPayLeaseId(nextLeaseId);
    setPayScenario(nextScenario);
    setPayMerchant(nextMerchant);
    setPayAmountUsd(nextAmount);
    setPayAsset(nextAsset);
    setPayNonce(nextNonce);
    setPayExpiresIn(nextExpires);

    setBodyText(
      buildPayBody({
        leaseId: nextLeaseId,
        scenario: nextScenario,
        merchantAddress: nextMerchant,
        amountUsd: nextAmount,
        assetCode: nextAsset,
        nonce: nextNonce,
        expiresInSecs: nextExpires,
      }),
    );
  };

  const applyPreset = (preset: "normal" | "spike" | "rogue" | "replay" | "expired") => {
    const freshNonce = `nonce-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    if (preset === "normal") {
      syncPayForm({
        scenario: "normal",
        merchant: APPROVED_MERCHANTS[0].address,
        amountUsd: 0.1,
        nonce: freshNonce,
        expiresInSecs: 300,
      });
    } else if (preset === "spike") {
      syncPayForm({
        scenario: "price_spike",
        merchant: APPROVED_MERCHANTS[0].address,
        amountUsd: 0.45,
        nonce: freshNonce,
        expiresInSecs: 300,
      });
    } else if (preset === "rogue") {
      syncPayForm({
        scenario: "rogue_merchant",
        merchant: ROGUE_MERCHANT.address,
        amountUsd: 0.1,
        nonce: freshNonce,
        expiresInSecs: 300,
      });
    } else if (preset === "replay") {
      syncPayForm({
        scenario: "replay_nonce",
        merchant: APPROVED_MERCHANTS[0].address,
        amountUsd: 0.1,
        nonce: snapshot.lastNonce || "orbitguard-seed-nonce-1",
        expiresInSecs: 300,
      });
    } else if (preset === "expired") {
      syncPayForm({
        scenario: "normal",
        merchant: APPROVED_MERCHANTS[0].address,
        amountUsd: 0.1,
        nonce: freshNonce,
        expiresInSecs: -60,
      });
    }
  };

  const selectEndpoint = (ep: EndpointSpec) => {
    setSelectedId(ep.id);
    setQueryText(ep.defaultQuery ?? "");
    setResponse(null);

    if (ep.id === "post-pay") {
      const freshNonce = `nonce-${Date.now()}`;
      const targetLease = snapshot.leases[0];
      syncPayForm({
        leaseId: targetLease?.id ?? 1,
        assetCode: targetLease?.assetCode ?? "USDC",
        nonce: freshNonce,
        expiresInSecs: 300,
      });
    } else if (ep.id === "patch-lease") {
      const targetId = snapshot.leases[0]?.id ?? 1;
      setPatchLeaseId(targetId);
      setBodyText(JSON.stringify({ leaseId: targetId, action: patchAction }, null, 2));
    } else {
      setBodyText(ep.defaultBody ?? "");
    }
  };

  const fullPath = `${selected.path}${selected.method === "GET" ? queryText : ""}`;

  const loadFreshQuote = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/x402/resource?scenario=normal&asset=${payAsset}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (json.quote) {
        setPayNonce(json.quote.nonce);
        setPayAmountUsd(json.quote.amountStroops / STROOPS_PER_UNIT);
        setPayMerchant(json.quote.merchant);
        setPayExpiresIn(300);
        setBodyText(
          JSON.stringify(
            {
              leaseId: payLeaseId,
              scenario: "normal",
              quote: json.quote,
            },
            null,
            2,
          ),
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const sendRequest = async () => {
    setBusy(true);
    setResponse(null);
    const start = performance.now();
    try {
      const init: RequestInit = {
        method: selected.method,
        cache: "no-store",
      };
      if (selected.method !== "GET") {
        init.headers = { "Content-Type": "application/json" };
        init.body = bodyText;
      }
      const res = await fetch(fullPath, init);
      const latencyMs = Math.round(performance.now() - start);
      const text = await res.text();
      let formatted = text;
      let errorCode: string | null = null;
      let outcome: string | null = null;
      try {
        const parsed = JSON.parse(text) as {
          errorCode?: string | null;
          outcome?: string | null;
          snapshot?: VaultSnapshot;
        };
        formatted = JSON.stringify(parsed, null, 2);
        errorCode = parsed.errorCode ?? null;
        outcome = parsed.outcome ?? null;
        if (parsed.snapshot) setSnapshot(parsed.snapshot);
      } catch {
        // Leave non-JSON body raw.
      }
      setResponse({
        status: res.status,
        latencyMs,
        body: formatted,
        ok: res.ok,
        errorCode,
        outcome,
      });
    } catch {
      setResponse({
        status: 0,
        latencyMs: Math.round(performance.now() - start),
        body: JSON.stringify({ error: "Network error while sending request." }, null, 2),
        ok: false,
        errorCode: null,
        outcome: null,
      });
    } finally {
      setBusy(false);
    }
  };

  const curlSnippet =
    selected.method === "GET"
      ? `curl -i "${typeof window !== "undefined" ? window.location.origin : "http://localhost:3000"}${fullPath}"`
      : `curl -i -X ${selected.method} "${typeof window !== "undefined" ? window.location.origin : "http://localhost:3000"}${fullPath}" -H "Content-Type: application/json" -d '${bodyText.replace(/\n\s*/g, " ")}'`;

  const copyCurl = async () => {
    try {
      await navigator.clipboard.writeText(curlSnippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard errors.
    }
  };

  const failedIndex = response?.errorCode
    ? POLICY_CHECKS.findIndex(
      (c) =>
        c.code === response.errorCode ||
        (c.code === "LeaseFrozen" &&
          (response.errorCode === "LeasePaused" || response.errorCode === "LeaseExpired")) ||
        (c.code === "ExceedsUnitPriceCap" &&
          (response.errorCode === "ExceedsLeaseBudget" ||
            response.errorCode === "VelocityTrip")),
    )
    : -1;

  return (
    <SiteShell storageMode={snapshot.storageMode} globalFrozen={snapshot.globalFrozen}>
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-extrabold tracking-tight text-[var(--ink-primary)] sm:text-4xl">
            API Tester
          </h1>
          <p className="mt-3 text-base leading-relaxed text-[var(--ink-muted)]">
            Use visual inputs or edit raw JSON to test every OrbitGuard endpoint live. Dollar
            amounts, nonces, and expiration timestamps update automatically so you never have to
            hand calculate stroops.
          </p>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-4">
            {ENDPOINTS.map((ep) => {
              const active = ep.id === selected.id;
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => selectEndpoint(ep)}
                  className={`w-full rounded-xl border p-3.5 text-left transition ${active
                      ? "border-[var(--orbit-blue)] bg-[var(--orbit-blue-soft)]/50"
                      : "border-[var(--border-subtle)] bg-[var(--surface)] hover:border-[var(--border-strong)]"
                    }`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ${ep.method === "GET"
                          ? "bg-[var(--guard-emerald-soft)] text-[var(--guard-emerald)]"
                          : ep.method === "POST"
                            ? "bg-[var(--orbit-blue-soft)] text-[var(--orbit-blue)]"
                            : "bg-[var(--amber-pause-soft)] text-[var(--amber-pause)]"
                        }`}
                    >
                      {ep.method}
                    </span>
                    <span className="truncate font-mono text-xs font-medium text-[var(--ink-primary)]">
                      {ep.path}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-[var(--ink-muted)]">{ep.summary}</p>
                </button>
              );
            })}
          </div>

          <div className="space-y-5 lg:col-span-8">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-[var(--ink-primary)] px-2 py-0.5 font-mono text-xs font-semibold text-white">
                    {selected.method}
                  </span>
                  <code className="font-mono text-sm font-semibold text-[var(--ink-primary)]">
                    {selected.path}
                  </code>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={copyCurl}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-subtle)]"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--guard-emerald)]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy curl
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={sendRequest}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--orbit-blue)] px-4 py-1.5 text-xs font-semibold text-white hover:opacity-92 disabled:opacity-60"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {busy ? "Sending..." : "Send request"}
                  </button>
                </div>
              </div>

              {/* Visual Form Mode for POST /api/pay */}
              {selected.id === "post-pay" && (
                <div className="mt-4 space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/50 p-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-xs font-semibold text-[var(--ink-muted)]">
                      Presets:
                    </span>
                    {[
                      { id: "normal" as const, label: "Normal $0.10" },
                      { id: "spike" as const, label: "Price spike $0.45" },
                      { id: "rogue" as const, label: "Rogue merchant" },
                      { id: "replay" as const, label: "Replay nonce" },
                      { id: "expired" as const, label: "Expired quote" },
                    ].map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyPreset(p.id)}
                        className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink-primary)] hover:border-[var(--orbit-blue)]"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-medium text-[var(--ink-primary)]">
                      Target lease
                      <select
                        value={payLeaseId}
                        onChange={(e) => {
                          const id = Number(e.target.value);
                          const lease = snapshot.leases.find((l) => l.id === id);
                          syncPayForm({
                            leaseId: id,
                            assetCode: lease?.assetCode ?? payAsset,
                          });
                        }}
                        className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-xs"
                      >
                        {snapshot.leases.map((lease) => (
                          <option key={lease.id} value={lease.id}>
                            #{lease.id} {lease.label} ({lease.status.toLowerCase()})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block text-xs font-medium text-[var(--ink-primary)]">
                      Merchant
                      <select
                        value={payMerchant}
                        onChange={(e) => syncPayForm({ merchant: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-xs"
                      >
                        {ALL_MERCHANTS.map((m) => (
                          <option key={m.address} value={m.address}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block text-xs font-medium text-[var(--ink-primary)]">
                      Amount in USD / EUR
                      <input
                        type="number"
                        step="0.05"
                        min="0.01"
                        value={payAmountUsd}
                        onChange={(e) => syncPayForm({ amountUsd: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-xs"
                      />
                    </label>

                    <div className="flex items-end gap-2">
                      <label className="block flex-1 text-xs font-medium text-[var(--ink-primary)]">
                        Nonce
                        <input
                          type="text"
                          value={payNonce}
                          onChange={(e) => syncPayForm({ nonce: e.target.value })}
                          className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-xs"
                        />
                      </label>
                      <button
                        type="button"
                        title="Generate fresh nonce"
                        onClick={() =>
                          syncPayForm({
                            nonce: `nonce-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
                            expiresInSecs: 300,
                          })
                        }
                        className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-2 text-[var(--ink-primary)] hover:bg-[var(--surface-subtle)]"
                      >
                        <RefreshCw className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Dynamic Lease Selector for PATCH /api/leases */}
              {selected.id === "patch-lease" && (
                <div className="mt-4 grid gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/50 p-4 sm:grid-cols-2">
                  <label className="block text-xs font-medium text-[var(--ink-primary)]">
                    Select lease
                    <select
                      value={patchLeaseId}
                      onChange={(e) => {
                        const id = Number(e.target.value);
                        setPatchLeaseId(id);
                        setBodyText(JSON.stringify({ leaseId: id, action: patchAction }, null, 2));
                      }}
                      className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-xs"
                    >
                      {snapshot.leases.map((lease) => (
                        <option key={lease.id} value={lease.id}>
                          #{lease.id} {lease.label} ({lease.status.toLowerCase()})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-[var(--ink-primary)]">
                    Action
                    <select
                      value={patchAction}
                      onChange={(e) => {
                        const next = e.target.value as "pause" | "resume" | "freeze";
                        setPatchAction(next);
                        setBodyText(JSON.stringify({ leaseId: patchLeaseId, action: next }, null, 2));
                      }}
                      className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-xs"
                    >
                      <option value="pause">Pause</option>
                      <option value="resume">Resume</option>
                      <option value="freeze">Freeze permanently</option>
                    </select>
                  </label>
                </div>
              )}

              {selected.method === "GET" && selected.defaultQuery !== undefined && (
                <label className="mt-4 block text-xs font-semibold text-[var(--ink-muted)]">
                  Query string
                  <input
                    type="text"
                    value={queryText}
                    onChange={(e) => setQueryText(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 font-mono text-xs text-[var(--ink-primary)]"
                  />
                </label>
              )}

              {selected.method !== "GET" && (
                <div className="mt-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--ink-muted)]">
                      JSON request body (synced)
                    </span>
                    {selected.id === "post-pay" && (
                      <button
                        type="button"
                        onClick={loadFreshQuote}
                        disabled={busy}
                        className="text-xs font-semibold text-[var(--orbit-blue)] hover:underline"
                      >
                        Load fresh HTTP 402 quote
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={10}
                    value={bodyText}
                    onChange={(e) => setBodyText(e.target.value)}
                    spellCheck={false}
                    className="mt-1.5 w-full rounded-xl border border-[var(--border-strong)] bg-[#0f172a] p-3.5 font-mono text-xs leading-relaxed text-[#e2e8f0]"
                  />
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[var(--ink-primary)]">Response</h2>
                {response && (
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-semibold ${response.status >= 200 && response.status < 300
                          ? "bg-[var(--guard-emerald-soft)] text-[var(--guard-emerald)]"
                          : response.status === 402 || response.status === 409
                            ? "bg-[var(--amber-pause-soft)] text-[var(--amber-pause)]"
                            : "bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)]"
                        }`}
                    >
                      HTTP {response.status}
                    </span>
                    <span className="text-[var(--ink-muted)]">{response.latencyMs} ms</span>
                  </div>
                )}
              </div>

              {/* Live Guard Checklist for POST /api/pay */}
              {response && selected.id === "post-pay" && (
                <div className="mt-3 grid gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/50 p-3 sm:grid-cols-2">
                  {POLICY_CHECKS.map((check, idx) => {
                    const passed =
                      response.outcome === "SETTLED" ||
                      (failedIndex >= 0 && idx < failedIndex);
                    const failed = failedIndex === idx;
                    return (
                      <div
                        key={check.code}
                        className={`flex items-center gap-1.5 text-xs ${failed
                            ? "font-semibold text-[var(--trip-crimson)]"
                            : passed
                              ? "text-[var(--guard-emerald)]"
                              : "text-[var(--ink-muted)]"
                          }`}
                      >
                        {failed ? (
                          <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        ) : passed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        ) : (
                          <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-current opacity-40" />
                        )}
                        <span>{failed ? `${check.label} (${response.errorCode})` : check.label}</span>
                      </div>
                    );
                  })}
                </div>
              )}

              {!response ? (
                <p className="mt-3 text-sm text-[var(--ink-muted)]">
                  Click Send request to inspect the live response payload.
                </p>
              ) : (
                <pre className="mt-3 max-h-96 overflow-auto rounded-xl bg-[#0f172a] p-4 font-mono text-xs leading-relaxed text-[#e2e8f0]">
                  {response.body}
                </pre>
              )}
            </div>
          </div>
        </div>
      </main>
    </SiteShell>
  );
}
