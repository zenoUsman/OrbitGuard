"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Code2,
  Compass,
  Lock,
  ShieldAlert,
  Terminal,
  X,
} from "lucide-react";

interface TourStep {
  href: string;
  pageName: string;
  title: string;
  purpose: string;
  tryThis: string;
  icon: typeof Compass;
}

const TOUR_STEPS: TourStep[] = [
  {
    href: "/",
    pageName: "Overview",
    title: "Home Overview",
    purpose:
      "This is your dashboard home. It shows the live vault balance, active lease count, audit event count, the Oracle FX Guard bar, and the 3D shield reflecting your current lease state.",
    tryThis: "Move your cursor over the 3D shield, then click Next to visit Lease Builder.",
    icon: Compass,
  },
  {
    href: "/leases",
    pageName: "Leases",
    title: "Lease Builder",
    purpose:
      "This page is where you create and manage task scoped spending limits for AI agents. Each lease locks total budget, per call cap, spike tolerance, expiration timer, and allowed merchants.",
    tryThis:
      "Connect Freighter to sign create_lease directly on Stellar Testnet, or pause, resume, and freeze any saved lease.",
    icon: Lock,
  },
  {
    href: "/attack-lab",
    pageName: "Attack Lab",
    title: "Attack Lab",
    purpose:
      "This page lets you test OrbitGuard security in one click. Every button requests a real HTTP 402 quote and runs it through the exact policy checks.",
    tryThis:
      "Click Normal x402 API call to settle, then try Price spike trap (4.5x jump) to watch the lease auto pause.",
    icon: ShieldAlert,
  },
  {
    href: "/contract",
    pageName: "Contract",
    title: "Contract and Vault",
    purpose:
      "This page connects directly to the deployed Soroban smart contract on Stellar Testnet. Read any lease on chain, check the FX oracle median, and manage real Testnet XLM.",
    tryThis:
      "Use Deposit XLM, Withdraw, or Close vault, and enter a lease ID to inspect it via get_lease(id).",
    icon: Code2,
  },
  {
    href: "/audit",
    pageName: "Audit",
    title: "Audit Feed",
    purpose:
      "This page is your complete activity ledger. Every lease creation, settled payment, blocked attack, and auto pause event is logged here with filters.",
    tryThis:
      "Click the explorer icon next to real on chain transactions to open them on Stellar Expert, or export CSV and JSON.",
    icon: Activity,
  },
  {
    href: "/api-playground",
    pageName: "API Tester",
    title: "API Tester",
    purpose:
      "This page is a built in API workbench. Test every endpoint visually with dropdowns, dollar amounts, and one click presets without writing curl commands.",
    tryThis:
      "Select a preset on POST /api/pay, hit Send request, and watch the live pass/fail guard checklist light up.",
    icon: Terminal,
  },
];

const TOUR_DONE_KEY = "orbitguard.tour.done.v2";
const TOUR_ACTIVE_KEY = "orbitguard.tour.active.v2";

interface ProductTourProps {
  open: boolean;
  onClose: () => void;
  onAutoOpen: () => void;
}

export function ProductTour({ open, onClose, onAutoOpen }: ProductTourProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [stepIdx, setStepIdx] = useState(0);

  // Resume active tour across page navigations or auto-open once for new visitors.
  useEffect(() => {
    try {
      const activeStep = window.sessionStorage.getItem(TOUR_ACTIVE_KEY);
      if (activeStep !== null) {
        const idx = Number(activeStep);
        if (Number.isInteger(idx) && idx >= 0 && idx < TOUR_STEPS.length) {
          setStepIdx(idx);
          onAutoOpen();
          return;
        }
      }
      const done = window.localStorage.getItem(TOUR_DONE_KEY);
      if (!done) {
        window.sessionStorage.setItem(TOUR_ACTIVE_KEY, "0");
        onAutoOpen();
      }
    } catch {
      // Ignore storage access errors.
    }
  }, [onAutoOpen]);

  // Keep step index aligned if the user manually navigates to a page while the tour is open.
  useEffect(() => {
    if (!open) return;
    const matchIdx = TOUR_STEPS.findIndex((s) =>
      s.href === "/" ? pathname === "/" : pathname.startsWith(s.href),
    );
    if (matchIdx !== -1 && matchIdx !== stepIdx) {
      setStepIdx(matchIdx);
      try {
        window.sessionStorage.setItem(TOUR_ACTIVE_KEY, String(matchIdx));
      } catch {
        // Ignore storage errors.
      }
    }
  }, [pathname, open, stepIdx]);

  const finishTour = () => {
    try {
      window.localStorage.setItem(TOUR_DONE_KEY, "1");
      window.sessionStorage.removeItem(TOUR_ACTIVE_KEY);
    } catch {
      // Ignore storage errors.
    }
    onClose();
  };

  const goToStep = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(TOUR_STEPS.length - 1, nextIdx));
    setStepIdx(clamped);
    try {
      window.sessionStorage.setItem(TOUR_ACTIVE_KEY, String(clamped));
    } catch {
      // Ignore storage errors.
    }
    const target = TOUR_STEPS[clamped].href;
    if (pathname !== target) {
      router.push(target);
    }
  };

  // Keyboard navigation.
  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") finishTour();
      else if (ev.key === "ArrowRight" && stepIdx < TOUR_STEPS.length - 1) goToStep(stepIdx + 1);
      else if (ev.key === "ArrowLeft" && stepIdx > 0) goToStep(stepIdx - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!open) return null;

  const step = TOUR_STEPS[stepIdx];
  const Icon = step.icon;
  const isFirst = stepIdx === 0;
  const isLast = stepIdx === TOUR_STEPS.length - 1;
  const progressPct = Math.round(((stepIdx + 1) / TOUR_STEPS.length) * 100);

  return (
    <aside
      className="fixed bottom-4 right-4 z-50 w-[calc(100vw-2rem)] max-w-sm overflow-hidden rounded-2xl border border-[var(--orbit-blue)]/30 bg-[var(--surface)] shadow-2xl"
      role="dialog"
      aria-label={`App tour step ${stepIdx + 1} of ${TOUR_STEPS.length}`}
    >
      {/* Progress bar */}
      <div className="h-1.5 w-full bg-[var(--surface-subtle)]">
        <div
          className="h-full bg-[var(--orbit-blue)] transition-all duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--orbit-blue-soft)] text-[var(--orbit-blue)]">
              <Icon className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="text-[11px] font-semibold text-[var(--ink-muted)]">
                Tour {stepIdx + 1} of {TOUR_STEPS.length} ({step.pageName})
              </div>
              <h2 className="text-sm font-bold text-[var(--ink-primary)]">{step.title}</h2>
            </div>
          </div>
          <button
            type="button"
            onClick={finishTour}
            aria-label="Close tour"
            className="rounded-lg p-1 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-[var(--ink-primary)]">{step.purpose}</p>

        <div className="mt-2.5 rounded-lg bg-[var(--surface-subtle)]/80 px-3 py-2 text-[11px] leading-relaxed text-[var(--ink-muted)]">
          <strong className="font-semibold text-[var(--ink-primary)]">Try here: </strong>
          {step.tryThis}
        </div>

        {/* Clickable page dots */}
        <div className="mt-3 flex items-center gap-1.5">
          {TOUR_STEPS.map((s, idx) => (
            <button
              key={s.href}
              type="button"
              onClick={() => goToStep(idx)}
              title={`Jump to ${s.pageName}`}
              aria-label={`Jump to ${s.pageName}`}
              className={`h-1.5 rounded-full transition-all ${idx === stepIdx
                ? "w-6 bg-[var(--orbit-blue)]"
                : idx < stepIdx
                  ? "w-2.5 bg-[var(--guard-emerald)]"
                  : "w-2.5 bg-[var(--border-strong)] hover:bg-[var(--ink-muted)]"
                }`}
            />
          ))}
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={finishTour}
            className="text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
          >
            End tour
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => goToStep(stepIdx - 1)}
              disabled={isFirst}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-semibold text-[var(--ink-primary)] disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back
            </button>
            {isLast ? (
              <button
                type="button"
                onClick={finishTour}
                className="rounded-lg bg-[var(--guard-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-92"
              >
                Finish tour
              </button>
            ) : (
              <button
                type="button"
                onClick={() => goToStep(stepIdx + 1)}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--orbit-blue)] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-92"
              >
                Next page
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
