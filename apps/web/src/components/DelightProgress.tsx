import { Check, Fingerprint, PenTool, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import type { SafeCreationStage, UnlockStage } from "../lib/x402-client.js";

interface DisplayStep {
  label: string;
  subtext: string;
  pct: number;
}

/**
 * Real event-driven progress banner for creating a new Touch ID / Face ID Safe.
 * Stays paused at 20% while waiting for the user's biometric prompt — only advances
 * once the device actually returns a signed passkey and safe setup begins.
 */
export function SafeCreationProgress({
  active,
  stage,
}: {
  active: boolean;
  stage: SafeCreationStage | null;
}) {
  const [deploySubStep, setDeploySubStep] = useState(0);

  useEffect(() => {
    if (!active || stage !== "deploying") {
      setDeploySubStep(0);
      return;
    }
    setDeploySubStep(0);
    const t = setTimeout(() => setDeploySubStep(1), 2500);
    return () => clearTimeout(t);
  }, [active, stage]);

  if (!active || !stage) return null;

  const current: DisplayStep =
    stage === "biometric"
      ? {
          label: "Confirm with biometrics…",
          subtext: "Approve the prompt on your device to create your private key",
          pct: 20,
        }
      : deploySubStep === 0
        ? {
            label: "Setting up your personal safe…",
            subtext: "Locking your new biometric key into your vault",
            pct: 55,
          }
        : {
            label: "Adding $500 sandbox balance…",
            subtext: "Polishing the ink & handing you the keys",
            pct: 85,
          };

  const stepIndex = stage === "biometric" ? 0 : deploySubStep === 0 ? 1 : 2;

  return (
    <output
      aria-live="polite"
      className="block overflow-hidden rounded-2xl border border-amber-400/35 bg-gradient-to-r from-amber-400/10 via-slate-900/90 to-slate-900/90 p-4 shadow-lg shadow-amber-950/20"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/40">
            <Fingerprint className="h-4.5 w-4.5 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-100">
              <span>{current.label}</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                <Sparkles className="h-2.5 w-2.5" />
                {current.pct}%
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-300">{current.subtext}</p>
          </div>
        </div>

        <div className="hidden items-center gap-1.5 text-[11px] text-slate-400 sm:flex">
          {[0, 1, 2].map((idx) => {
            const done = stepIndex > idx;
            const isNow = stepIndex === idx;
            return (
              <span
                key={idx}
                className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] transition ${
                  done
                    ? "bg-emerald-500/25 text-emerald-300"
                    : isNow
                      ? "bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/50"
                      : "bg-slate-800 text-slate-500"
                }`}
              >
                {done ? <Check className="h-3 w-3" /> : "·"}
              </span>
            );
          })}
        </div>
      </div>

      {/* Smooth progress track synced to real lifecycle */}
      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-800/90">
        <div
          className={`h-full rounded-full bg-gradient-to-r from-amber-400 via-amber-300 to-emerald-400 transition-all duration-700 ease-out ${
            stage === "biometric" ? "animate-pulse" : ""
          }`}
          style={{ width: `${current.pct}%` }}
        />
      </div>
    </output>
  );
}

/**
 * Real event-driven progress card shown inside CatalogCard while unlocking a drop.
 * Pauses at 25% ("Confirm with biometrics…") until the user approves Face ID / Touch ID,
 * then steps accurately through post-approval settlement:
 *   0–2.5s: "Paying creator directly…" (55%)
 *   2.5–5.0s: "Signing your copy in ink…" (80%)
 *   5.0s+: "Delivering your licensed copy…" (92%)
 */
export function UnlockCardProgress({
  active,
  owned,
  stage,
}: {
  active: boolean;
  owned: boolean;
  stage: UnlockStage | null;
}) {
  const [settleStep, setSettleStep] = useState(0);

  useEffect(() => {
    if (!active || stage !== "settling") {
      setSettleStep(0);
      return;
    }
    setSettleStep(0);
    const t1 = setTimeout(() => setSettleStep(1), 2500);
    const t2 = setTimeout(() => setSettleStep(2), 5000);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [active, stage]);

  if (!active) return null;

  if (owned) {
    return (
      <div className="space-y-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-3">
        <div className="flex items-center gap-2 text-xs font-medium text-emerald-200">
          <PenTool className="h-3.5 w-3.5 animate-pulse text-emerald-400" />
          <span>Opening your personal copy…</span>
        </div>
        <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
          <div className="h-full w-3/4 animate-pulse rounded-full bg-emerald-400" />
        </div>
      </div>
    );
  }

  const current: DisplayStep =
    stage === "preparing" || !stage
      ? {
          label: "Preparing checkout…",
          subtext: "Checking live price & creator payout",
          pct: 12,
        }
      : stage === "biometric"
        ? {
            label: "Confirm with biometrics…",
            subtext: "Approve the prompt on your device to unlock",
            pct: 25,
          }
        : settleStep === 0
          ? {
              label: "Paying creator directly…",
              subtext: "98% + 100% of tips go straight to them",
              pct: 55,
            }
          : settleStep === 1
            ? {
                label: "Signing your copy in ink…",
                subtext: "Embedding your personal invisible autograph",
                pct: 80,
              }
            : {
                label: "Delivering your licensed copy…",
                subtext: "Unwrapping your personal master file",
                pct: 92,
              };

  return (
    <output
      aria-live="polite"
      className="block space-y-2 rounded-2xl border border-amber-400/30 bg-amber-400/5 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-200">
          {stage === "biometric" ? (
            <Fingerprint className="h-3.5 w-3.5 animate-pulse text-amber-400" />
          ) : (
            <PenTool className="h-3.5 w-3.5 animate-pulse text-amber-400" />
          )}
          {current.label}
        </span>
        <span className="font-mono text-[10px] tabular-nums text-amber-300/80">{current.pct}%</span>
      </div>
      <p className="text-[11px] text-slate-400">{current.subtext}</p>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className={`h-full rounded-full bg-gradient-to-r from-amber-400 to-emerald-400 transition-all duration-700 ease-out ${
            stage === "biometric" ? "animate-pulse" : ""
          }`}
          style={{ width: `${current.pct}%` }}
        />
      </div>
    </output>
  );
}
