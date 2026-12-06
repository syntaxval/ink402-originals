import { createPasskeyCredential } from "@ink402/signers";
import { CheckCircle2, Fingerprint, Loader2, ShieldCheck, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import {
  fetchDemoBalance,
  fetchPairingTicket,
  type PairingTicketState,
  type PasskeyWalletState,
  registerDeviceOnPairingTicket,
} from "../lib/x402-client.js";

export interface PairDevicePageProps {
  code: string;
  onPairedComplete: (wallet: PasskeyWalletState) => void;
}

export function PairDevicePage({ code, onPairedComplete }: PairDevicePageProps) {
  const [ticket, setTicket] = useState<PairingTicketState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "registering" | "waiting" | "done">(
    "loading",
  );
  const [localCredId, setLocalCredId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchPairingTicket(code)
      .then((t) => {
        if (!active) return;
        setTicket(t);
        setPhase(t.status === "completed" ? "done" : "ready");
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Pairing link expired");
        setPhase("ready");
      });
    return () => {
      active = false;
    };
  }, [code]);

  // Poll until laptop approves add_signer on Soroban (do NOT put `ticket` in deps!)
  useEffect(() => {
    if (phase !== "waiting" || !localCredId) return;
    let cancelled = false;
    let completed = false;

    const pollOnce = async () => {
      if (cancelled || completed) return;
      try {
        const t = await fetchPairingTicket(code);
        if (cancelled || completed) return;
        setTicket(t);
        if (t.status === "completed") {
          completed = true;
          clearInterval(id);
          const balanceUsdc = await fetchDemoBalance(t.contractId).catch(() => "0.00");
          const wallet: PasskeyWalletState = {
            kind: "passkey",
            contractId: t.contractId,
            explorerUrl: `https://stellar.expert/explorer/testnet/contract/${t.contractId}`,
            credentialId: localCredId,
            balanceUsdc,
            deployTxHash: t.txHash ?? undefined,
            deployExplorerUrl: t.explorerUrl ?? undefined,
            rpId: t.rpId,
          };
          localStorage.setItem("ink402_passkey_wallet", JSON.stringify(wallet));
          setPhase("done");
          setTimeout(() => onPairedComplete(wallet), 1000);
        }
      } catch {
        // Ignore transient network blips while polling over mobile
      }
    };

    const id = setInterval(() => void pollOnce(), 1500);
    void pollOnce();
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [phase, localCredId, code, onPairedComplete]);

  async function handleRegisterDevice() {
    if (!ticket) return;
    setError(null);
    setPhase("registering");
    try {
      const created = await createPasskeyCredential({
        rpId: ticket.rpId,
        rpName: "ink402",
        userName: `ink402 · ${ticket.deviceLabel}`,
      });
      await registerDeviceOnPairingTicket({
        code,
        credentialId: created.credentialIdBase64Url,
        publicKeyHex: created.publicKeyHex,
        deviceLabel: ticket.deviceLabel,
      });
      setLocalCredId(created.credentialIdBase64Url);
      setPhase("waiting");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Passkey creation cancelled or failed");
      setPhase("ready");
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-6 py-12 text-slate-100">
      <div className="w-full max-w-md space-y-5 rounded-3xl border border-slate-800 bg-slate-900/70 p-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-400 ring-1 ring-amber-400/30">
            <Smartphone className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-slate-50">Pair This Device with ink402</h1>
            <p className="text-xs text-slate-400">
              Your private key stays inside this device&apos;s security chip.
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
          >
            {error}
          </div>
        )}

        {phase === "loading" ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading pairing request…
          </div>
        ) : phase === "done" ? (
          <div className="space-y-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 text-center">
            <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />
            <div className="text-sm font-semibold text-emerald-200">Device Paired!</div>
            <p className="text-xs text-slate-300">Opening your ink402 wallet…</p>
          </div>
        ) : phase === "waiting" ? (
          <div className="space-y-3 rounded-2xl border border-sky-500/30 bg-sky-500/10 p-5 text-center">
            <Loader2 className="mx-auto h-7 w-7 animate-spin text-sky-400" />
            <div className="text-sm font-semibold text-sky-100">
              Waiting for approval on your other device…
            </div>
            <p className="text-xs text-slate-300">
              Tap Touch ID on your laptop to approve{" "}
              <strong className="text-slate-100">{ticket?.deviceLabel}</strong> on Soroban.
            </p>
          </div>
        ) : ticket ? (
          <div className="space-y-4">
            <div className="space-y-1.5 rounded-2xl border border-slate-800 bg-slate-950/80 p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Device Name</span>
                <span className="font-semibold text-slate-100">{ticket.deviceLabel}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Smart Safe</span>
                <span className="font-mono text-[11px] text-amber-300">
                  {ticket.contractId.slice(0, 8)}…{ticket.contractId.slice(-6)}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleRegisterDevice()}
              disabled={phase === "registering"}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-amber-400 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-amber-300 disabled:opacity-60"
            >
              {phase === "registering" ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Creating passkey…
                </>
              ) : (
                <>
                  <Fingerprint className="h-4 w-4" />
                  Register This Device
                </>
              )}
            </button>

            <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              Only your public key is shared — never your private key
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
