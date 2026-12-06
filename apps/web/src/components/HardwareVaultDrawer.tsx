import {
  isWebHidSupported,
  type LedgerHardwareStatus,
  type LedgerWebHidSigner,
} from "@ink402/signers";
import { Bot, ChevronDown, Cpu, ExternalLink, Loader2, RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { WalletMode } from "../lib/format.js";
import type {
  ActivatedAgentSession,
  AgentBudgetPolicy,
  LedgerAccountStatus,
} from "../lib/x402-client.js";

export interface HardwareVaultDrawerProps {
  open: boolean;
  onClose: () => void;
  devMode: boolean;
  activeWalletMode: WalletMode;
  ledgerHwStatus: LedgerHardwareStatus;
  ledgerProductName: string | null;
  ledgerSigner: LedgerWebHidSigner | null;
  ledgerStatus: LedgerAccountStatus | null;
  isProbingLedger: boolean;
  isConnectingLedger: boolean;
  isActivatingUsdc: boolean;
  isApprovingBudget: boolean;
  agentSession: ActivatedAgentSession | null;
  agentPolicy: AgentBudgetPolicy | null;
  budgetTotalCap: string;
  budgetPerTxCap: string;
  onBudgetTotalCapChange: (val: string) => void;
  onBudgetPerTxCapChange: (val: string) => void;
  onProbeLedger: () => void;
  onConnectLedger: () => void;
  onUseLedger: () => void;
  onActivateLedgerUsdc: () => void;
  onUseAgent: () => void;
  onApproveBudget: () => void;
}

export function HardwareVaultDrawer({
  open,
  onClose,
  devMode,
  activeWalletMode,
  ledgerHwStatus,
  ledgerProductName,
  ledgerSigner,
  ledgerStatus,
  isProbingLedger,
  isConnectingLedger,
  isActivatingUsdc,
  isApprovingBudget,
  agentSession,
  agentPolicy,
  budgetTotalCap,
  budgetPerTxCap,
  onBudgetTotalCapChange,
  onBudgetPerTxCapChange,
  onProbeLedger,
  onConnectLedger,
  onUseLedger,
  onActivateLedgerUsdc,
  onUseAgent,
  onApproveBudget,
}: HardwareVaultDrawerProps) {
  const [showLedgerTechDetails, setShowLedgerTechDetails] = useState(false);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Hardware & Agent Vault"
      className="fixed inset-0 z-50 flex justify-end"
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close drawer"
        onClick={onClose}
        className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm"
      />

      {/* Slide-Over Panel */}
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-slate-800 bg-slate-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800/80 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
              <Cpu className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Hardware &amp; Agent Vault</h2>
              <p className="text-[11px] text-slate-400">
                Sign directly on Ledger or set an AI spending cap
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="cursor-pointer rounded-lg border border-slate-800 p-1.5 text-slate-400 transition hover:border-slate-700 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* Card 1: Hardware Wallet (Ledger) */}
          <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${
                    ledgerHwStatus === "ready"
                      ? "bg-emerald-400"
                      : ledgerHwStatus === "app_closed"
                        ? "bg-amber-400"
                        : "bg-slate-500"
                  }`}
                />
                <h3 className="text-xs font-semibold text-slate-100">
                  {ledgerProductName ?? "Ledger Hardware Wallet"}
                </h3>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    ledgerHwStatus === "ready"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : ledgerHwStatus === "app_closed"
                        ? "bg-amber-400/15 text-amber-300"
                        : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {ledgerHwStatus === "ready"
                    ? "Stellar App Ready"
                    : ledgerHwStatus === "app_closed"
                      ? "Open Stellar App"
                      : ledgerHwStatus === "unsupported"
                        ? "Unsupported Browser"
                        : "Not Connected"}
                </span>
                {ledgerHwStatus !== "unsupported" && (
                  <button
                    type="button"
                    onClick={onProbeLedger}
                    disabled={isProbingLedger}
                    title="Re-check Ledger USB connection"
                    className="cursor-pointer rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isProbingLedger ? "animate-spin" : ""}`} />
                  </button>
                )}
              </div>
            </div>

            {ledgerHwStatus === "ready" && ledgerSigner && ledgerStatus ? (
              <div className="space-y-3">
                <div className="flex items-baseline justify-between rounded-xl bg-slate-950/80 px-3.5 py-3">
                  <span className="text-xs text-slate-400">Available Balance</span>
                  <span className="font-mono text-lg font-semibold tabular-nums text-slate-100">
                    ${Number(ledgerStatus.balanceUsdc).toFixed(2)}{" "}
                    <span className="text-xs font-normal text-slate-400">USDC</span>
                  </span>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onUseLedger();
                      onClose();
                    }}
                    className={`flex-1 cursor-pointer rounded-xl px-3 py-2 text-xs font-semibold transition ${
                      activeWalletMode === "ledger"
                        ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40"
                        : "bg-sky-400 text-slate-950 hover:bg-sky-300"
                    }`}
                  >
                    {activeWalletMode === "ledger" ? "Active Wallet ✓" : "Use for Purchases"}
                  </button>
                </div>

                {(!ledgerStatus.hasUsdcTrustline || Number(ledgerStatus.balanceUsdc) < 1) && (
                  <button
                    type="button"
                    onClick={onActivateLedgerUsdc}
                    disabled={isActivatingUsdc}
                    className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-400 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:opacity-60"
                  >
                    {isActivatingUsdc ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Confirm on your Ledger…
                      </>
                    ) : (
                      "Activate & Fund $500 Testnet USDC"
                    )}
                  </button>
                )}

                {/* Collapsible technical details */}
                <div className="border-t border-slate-800/80 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowLedgerTechDetails((v) => !v)}
                    className="flex w-full cursor-pointer items-center justify-between text-[11px] text-slate-400 hover:text-slate-200"
                  >
                    <span>Technical details</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform ${
                        showLedgerTechDetails || devMode ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {(showLedgerTechDetails || devMode) && (
                    <div className="mt-2 space-y-1.5 rounded-lg bg-slate-950/90 p-2.5 font-mono text-[10px] text-slate-400">
                      <div className="truncate">
                        <span className="text-slate-500">Address:</span> {ledgerSigner.address}
                      </div>
                      <div>
                        <span className="text-slate-500">App:</span> Stellar v
                        {ledgerSigner.appConfig.version}
                      </div>
                      <div>
                        <span className="text-slate-500">Mode:</span> Clear-Signed 2-Op Atomic Split
                        ($0 gas)
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : ledgerHwStatus === "app_closed" ? (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-slate-300">
                  Your <strong className="text-slate-100">{ledgerProductName ?? "Ledger"}</strong>{" "}
                  is plugged in! Unlock it with your PIN and open the{" "}
                  <strong className="text-amber-300">Stellar</strong> app on the device.
                </p>
                <button
                  type="button"
                  onClick={onProbeLedger}
                  disabled={isProbingLedger}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-amber-400 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-300 disabled:opacity-60"
                >
                  {isProbingLedger ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  {isProbingLedger ? "Checking Ledger…" : "I Opened Stellar — Re-check"}
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-slate-400">
                  Plug in your Ledger via USB, unlock it, open the Stellar app, and pair it once.
                  Chrome will remember it automatically afterwards.
                </p>
                <button
                  type="button"
                  onClick={onConnectLedger}
                  disabled={isConnectingLedger || !isWebHidSupported()}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-sky-400 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-300 disabled:opacity-50"
                >
                  {isConnectingLedger ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Cpu className="h-4 w-4" />
                  )}
                  {isConnectingLedger
                    ? "Connecting…"
                    : isWebHidSupported()
                      ? "Pair Ledger via USB"
                      : "Use Chrome or Edge for USB"}
                </button>
              </div>
            )}
          </div>

          {/* Card 2: AI Agent Allowance */}
          <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-violet-300" />
                <h3 className="text-xs font-semibold text-slate-100">AI Agent Allowance</h3>
              </div>
              {agentPolicy && (
                <a
                  href={agentPolicy.vaultExplorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-violet-300 hover:underline"
                >
                  On-chain proof
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>

            <p className="text-xs leading-relaxed text-slate-400">
              Give an AI assistant a capped spending allowance — enforced on-chain so it can never
              overspend.
            </p>

            {agentSession && agentPolicy && (
              <div className="space-y-2.5 rounded-xl bg-slate-950/80 p-3.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs text-slate-400">Remaining Allowance</span>
                  <span className="font-mono text-sm font-semibold tabular-nums text-violet-200">
                    ${Number(agentPolicy.remainingUsdc).toFixed(2)}{" "}
                    <span className="text-xs font-normal text-slate-400">
                      / ${Number(agentPolicy.totalCapUsdc).toFixed(2)}
                    </span>
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-violet-400 transition-all"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.max(
                          0,
                          Number(agentPolicy.totalCapUsdc) > 0
                            ? (Number(agentPolicy.remainingUsdc) /
                                Number(agentPolicy.totalCapUsdc)) *
                                100
                            : 0,
                        ),
                      )}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Max per unlock: ${Number(agentPolicy.perTxCapUsdc).toFixed(2)}</span>
                  <button
                    type="button"
                    onClick={() => {
                      onUseAgent();
                      onClose();
                    }}
                    className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      activeWalletMode === "agent"
                        ? "bg-violet-500/20 text-violet-200 ring-1 ring-violet-400/40"
                        : "bg-violet-400 text-slate-950 hover:bg-violet-300"
                    }`}
                  >
                    {activeWalletMode === "agent" ? "Active Wallet ✓" : "Use Agent Wallet"}
                  </button>
                </div>
                {(showLedgerTechDetails || devMode) && (
                  <div className="truncate border-t border-slate-800/80 pt-2 font-mono text-[10px] text-slate-500">
                    Agent Key: {agentPolicy.agent}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label htmlFor="budget-total" className="text-[11px] text-slate-400">
                  Total Allowance ($)
                </label>
                <input
                  id="budget-total"
                  value={budgetTotalCap}
                  onChange={(e) => onBudgetTotalCapChange(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="budget-pertx" className="text-[11px] text-slate-400">
                  Max per Unlock ($)
                </label>
                <input
                  id="budget-pertx"
                  value={budgetPerTxCap}
                  onChange={(e) => onBudgetPerTxCapChange(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={onApproveBudget}
              disabled={
                isApprovingBudget || ledgerHwStatus !== "ready" || !ledgerStatus?.hasUsdcTrustline
              }
              className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-violet-400 px-3 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-violet-300 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isApprovingBudget ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Confirm on your Ledger…
                </>
              ) : ledgerHwStatus !== "ready" ? (
                "Connect Ledger to Approve Allowance"
              ) : (
                `Approve $${budgetTotalCap} Allowance on Ledger`
              )}
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
