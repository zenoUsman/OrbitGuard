"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useState, type ReactNode } from "react";
import {
  Compass,
  Database,
  ExternalLink,
  LogOut,
  Menu,
  ShieldOff,
  Wallet,
  X,
} from "lucide-react";
import { shortHash } from "@/lib/types";
import { OrbitLogo } from "./OrbitLogo";
import { ProductTour } from "./ProductTour";
import { useWallet } from "./WalletContext";

const CONTRACT_ID = "CDTZX5WC2JALTNJBWZUAEJT5SWRPU5ANO7WKDJ2YU4BMNP5B52EGQV2E";
const EXPLORER_URL = `https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}`;

const NAV_LINKS = [
  { href: "/", label: "Overview" },
  { href: "/leases", label: "Leases" },
  { href: "/attack-lab", label: "Attack Lab" },
  { href: "/audit", label: "Audit" },
  { href: "/api-playground", label: "API Tester" },
  { href: "/contract", label: "Contract" },
];

interface SiteShellProps {
  children: ReactNode;
  storageMode?: "sqlite" | "memory";
  globalFrozen?: boolean;
  onToggleFreeze?: () => void;
  freezeBusy?: boolean;
}

export function SiteShell({
  children,
  storageMode = "sqlite",
  globalFrozen = false,
  onToggleFreeze,
  freezeBusy = false,
}: SiteShellProps) {
  const pathname = usePathname();
  const wallet = useWallet();
  const [menuOpen, setMenuOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const handleAutoOpenTour = useCallback(() => setTourOpen(true), []);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--surface)]/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-4 lg:gap-6">
            <Link
              href="/"
              className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg text-[var(--ink-primary)]"
            >
              <OrbitLogo size={30} />
              <span className="text-[17px] font-bold tracking-tight">OrbitGuard</span>
            </Link>

            <nav className="hidden items-center gap-1 lg:flex" aria-label="Main navigation">
              {NAV_LINKS.map((link) => {
                const active =
                  link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
                      active
                        ? "bg-[var(--surface-subtle)] text-[var(--ink-primary)]"
                        : "text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)]/60 hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    {link.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setTourOpen(true)}
              title="Take guided tour"
              className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--ink-muted)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] sm:inline-flex"
            >
              <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Tour
            </button>

            {onToggleFreeze && (
              <button
                type="button"
                onClick={onToggleFreeze}
                disabled={freezeBusy}
                className={`hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:inline-flex ${
                  globalFrozen
                    ? "bg-[var(--trip-crimson)] text-white"
                    : "border border-[var(--trip-crimson)]/35 bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)] hover:border-[var(--trip-crimson)]"
                } disabled:opacity-60`}
              >
                <ShieldOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {globalFrozen ? "Clear freeze" : "Freeze vault"}
              </button>
            )}

            {wallet.address ? (
              <div className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink-primary)] sm:flex">
                <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--guard-emerald)]" aria-hidden="true" />
                <span className="font-mono">{shortHash(wallet.address, 4, 4)}</span>
                {wallet.balanceXlm && (
                  <span className="hidden text-[var(--ink-muted)] sm:inline">
                    {wallet.balanceXlm} XLM
                  </span>
                )}
                <button
                  type="button"
                  onClick={wallet.disconnect}
                  title="Disconnect wallet"
                  aria-label="Disconnect wallet"
                  className="ml-0.5 shrink-0 rounded p-0.5 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={wallet.connect}
                disabled={wallet.isConnecting}
                className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--ink-primary)] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-60 sm:inline-flex sm:text-sm"
              >
                <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />
                {wallet.isConnecting ? "Connecting..." : "Connect wallet"}
              </button>
            )}

            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              className="inline-flex shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--ink-primary)] lg:hidden"
            >
              {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {menuOpen && (
          <nav
            className="border-t border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3 lg:hidden"
            aria-label="Mobile navigation"
          >
            <div className="flex flex-col gap-1">
              {NAV_LINKS.map((link) => {
                const active =
                  link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setMenuOpen(false)}
                    className={`rounded-lg px-3 py-2 text-sm font-medium ${active
                      ? "bg-[var(--surface-subtle)] text-[var(--ink-primary)]"
                      : "text-[var(--ink-muted)]"
                      }`}
                  >
                    {link.label}
                  </Link>
                );
              })}
            </div>

            <div className="mt-3 flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-3 sm:hidden">
              {wallet.address ? (
                <div className="flex items-center justify-between rounded-lg border border-[var(--border-strong)] bg-[var(--surface-subtle)]/50 px-3 py-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--guard-emerald)]" aria-hidden="true" />
                    <span className="truncate font-mono font-medium text-[var(--ink-primary)]">
                      {shortHash(wallet.address, 6, 4)}
                    </span>
                    {wallet.balanceXlm && (
                      <span className="shrink-0 text-[var(--ink-muted)]">
                        {wallet.balanceXlm} XLM
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      wallet.disconnect();
                      setMenuOpen(false);
                    }}
                    className="ml-2 inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs font-semibold text-[var(--trip-crimson)]"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    Disconnect
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    wallet.connect();
                    setMenuOpen(false);
                  }}
                  disabled={wallet.isConnecting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--ink-primary)] px-3.5 py-2.5 text-sm font-semibold text-white"
                >
                  <Wallet className="h-4 w-4" aria-hidden="true" />
                  {wallet.isConnecting ? "Connecting..." : "Connect wallet"}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setTourOpen(true);
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink-primary)]"
              >
                <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                Take guided tour
              </button>

              {onToggleFreeze && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleFreeze();
                    setMenuOpen(false);
                  }}
                  disabled={freezeBusy}
                  className={`inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold ${globalFrozen
                    ? "bg-[var(--trip-crimson)] text-white"
                    : "border border-[var(--trip-crimson)]/35 bg-[var(--trip-crimson-soft)] text-[var(--trip-crimson)]"
                    }`}
                >
                  <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                  {globalFrozen ? "Clear freeze" : "Freeze vault"}
                </button>
              )}
            </div>
          </nav>
        )}

        {wallet.error && (
          <div className="border-t border-[var(--amber-pause)]/25 bg-[var(--amber-pause-soft)] px-4 py-2 text-xs text-[var(--amber-pause)]">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 sm:px-2">
              <span>
                {wallet.error}{" "}
                {wallet.isFreighterMissing && (
                  <a
                    href="https://www.freighter.app/"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold underline underline-offset-2"
                  >
                    Get Freighter
                  </a>
                )}
              </span>
              <button
                type="button"
                onClick={wallet.clearError}
                className="font-semibold underline underline-offset-2"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </header>

      <div className="flex-1">{children}</div>

      <footer className="mt-16 border-t border-[var(--border-subtle)] bg-[var(--surface)]">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <OrbitLogo size={28} />
              <span className="text-base font-bold text-[var(--ink-primary)]">OrbitGuard</span>
            </div>
            <p className="max-w-xs text-sm leading-relaxed text-[var(--ink-muted)]">
              Task scoped spending leases for autonomous AI agents paying HTTP 402 endpoints on
              Stellar.
            </p>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-[var(--ink-primary)]">Product</h3>
            <ul className="mt-3 space-y-2 text-sm text-[var(--ink-muted)]">
              <li>
                <Link href="/leases" className="hover:text-[var(--ink-primary)]">
                  Lease Builder
                </Link>
              </li>
              <li>
                <Link href="/attack-lab" className="hover:text-[var(--ink-primary)]">
                  Attack Lab
                </Link>
              </li>
              <li>
                <Link href="/audit" className="hover:text-[var(--ink-primary)]">
                  Audit Feed
                </Link>
              </li>
              <li>
                <Link href="/api-playground" className="hover:text-[var(--ink-primary)]">
                  API Tester
                </Link>
              </li>
              <li>
                <Link href="/contract" className="hover:text-[var(--ink-primary)]">
                  Contract &amp; API
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-[var(--ink-primary)]">Stellar Resources</h3>
            <ul className="mt-3 space-y-2 text-sm text-[var(--ink-muted)]">
              <li>
                <a
                  href={EXPLORER_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 hover:text-[var(--ink-primary)]"
                >
                  Stellar Expert Contract
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </li>
              <li>
                <a
                  href="https://developers.stellar.org/docs/build/smart-contracts"
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-[var(--ink-primary)]"
                >
                  Soroban Documentation
                </a>
              </li>
              <li>
                <a
                  href="https://www.freighter.app/"
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-[var(--ink-primary)]"
                >
                  Freighter Wallet
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-[var(--ink-primary)]">Runtime Status</h3>
            <div className="mt-3 space-y-2 text-xs text-[var(--ink-muted)]">
              <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/60 px-3 py-2">
                <Database className="h-3.5 w-3.5 text-[var(--guard-emerald)]" aria-hidden="true" />
                <span>
                  Status:{" "}
                  <strong className="font-semibold text-[var(--ink-primary)]">
                    {storageMode === "sqlite" ? "Persistent storage active" : "Session active"}
                  </strong>
                </span>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/60 px-3 py-2">
                Network:{" "}
                <strong className="font-semibold text-[var(--ink-primary)]">Stellar Testnet</strong>
              </div>
            </div>
          </div>
        </div>

        <div className="border-t border-[var(--border-subtle)]">
          <div className="mx-auto flex max-w-6xl flex-col justify-between gap-2 px-4 py-4 text-xs text-[var(--ink-muted)] sm:flex-row sm:px-6">
            <span>OrbitGuard built for Stellar Hacks Full Orbit</span>
            <button
              type="button"
              onClick={() => setTourOpen(true)}
              className="text-left font-semibold text-[var(--orbit-blue)] hover:underline sm:text-right"
            >
              Replay guided tour
            </button>
          </div>
        </div>
      </footer>

      <ProductTour
        open={tourOpen}
        onClose={() => setTourOpen(false)}
        onAutoOpen={handleAutoOpenTour}
      />
    </div>
  );
}
