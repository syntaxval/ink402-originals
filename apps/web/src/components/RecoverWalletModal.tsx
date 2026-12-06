import { StrKey } from "@stellar/stellar-sdk";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, Fingerprint, KeyRound, Loader2, ShieldCheck, Upload, X } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { type PasskeyWalletState, recoverPasskeyWalletWithCard } from "../lib/x402-client.js";

export interface RecoverWalletModalProps {
  open: boolean;
  onClose: () => void;
  onRecovered: (res: { wallet: PasskeyWalletState; txHash: string; explorerUrl: string }) => void;
}

function parseRecoveryCardText(text: string): {
  contractId?: string;
  signerId?: string;
  secretKey?: string;
} {
  const contractMatch = text.match(/Smart Account \(C\.\.\.\):\s*(C[A-Z2-7]{55})/);
  const signerMatch = text.match(/Recovery Signer ID:\s*([^\s\r\n]+)/);
  const secretMatch = text.match(/Recovery Secret Key:\s*(S[A-Z2-7]{55})/);
  return {
    contractId: contractMatch?.[1],
    signerId: signerMatch?.[1],
    secretKey: secretMatch?.[1],
  };
}

export function RecoverWalletModal({ open, onClose, onRecovered }: RecoverWalletModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  const [contractId, setContractId] = useState("");
  const [signerId, setSignerId] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [cardLoadedName, setCardLoadedName] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const contractValid = contractId.trim().length > 0 && StrKey.isValidContract(contractId.trim());
  const secretValid =
    secretKey.trim().length > 0 && StrKey.isValidEd25519SecretSeed(secretKey.trim());

  const recoverMutation = useMutation({
    mutationFn: () =>
      recoverPasskeyWalletWithCard({
        contractId,
        recoverySecretKey: secretKey,
        recoverySignerId: signerId || undefined,
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setSecretKey("");
      onRecovered(res);
      onClose();
    },
    onError: (err) => setErrorMsg(err.message),
  });

  async function handleCardFile(file: File) {
    const text = await file.text();
    const parsed = parseRecoveryCardText(text);
    if (!parsed.contractId || !parsed.secretKey) {
      setErrorMsg(
        "Could not find a valid Smart Account (C…) and Recovery Secret (S…) in that file.",
      );
      return;
    }
    setErrorMsg(null);
    setContractId(parsed.contractId);
    setSecretKey(parsed.secretKey);
    if (parsed.signerId) setSignerId(parsed.signerId);
    setCardLoadedName(file.name);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    recoverMutation.mutate();
  }

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-labelledby={titleId}
      className="m-auto w-[calc(100%-1.5rem)] max-w-lg rounded-3xl border border-slate-800 bg-slate-950 p-0 text-slate-100 shadow-2xl shadow-black/80 backdrop:bg-slate-950/75 backdrop:backdrop-blur-sm [&:not([open])]:hidden"
      style={{ overscrollBehavior: "contain" }}
    >
      <div className="flex items-center justify-between border-b border-slate-800/80 px-6 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30">
            <KeyRound className="h-4 w-4" />
          </div>
          <div>
            <h1 id={titleId} className="text-sm font-semibold text-slate-100">
              Recover Wallet from Backup Card
            </h1>
            <p className="text-[11px] text-slate-400">
              Signed locally in your browser — your secret key never leaves this device
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close recovery modal"
          className="cursor-pointer rounded-lg border border-slate-800 p-1.5 text-slate-400 transition hover:border-slate-700 hover:text-slate-200"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 p-6">
        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
          >
            {errorMsg}
          </div>
        )}

        {/* Drag-and-drop .txt Recovery Card */}
        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const file = e.dataTransfer.files[0];
            if (file) void handleCardFile(file);
          }}
          className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-slate-800 bg-slate-900/50 px-4 py-5 text-center transition hover:border-emerald-500/50 hover:bg-slate-900"
        >
          <Upload className="h-5 w-5 text-emerald-400" />
          <span className="text-xs font-medium text-slate-200">
            {cardLoadedName
              ? `Loaded ${cardLoadedName} ✓`
              : "Drop your ink402-recovery-card.txt here (or click to browse)"}
          </span>
          <span className="text-[10px] text-slate-500">
            Or paste your Smart Account &amp; Recovery Secret below
          </span>
          <input
            type="file"
            accept=".txt,text/plain"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleCardFile(file);
            }}
          />
        </label>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label htmlFor="recover-contract" className="text-xs font-medium text-slate-300">
              Smart Account Address (C…)
            </label>
            {contractId.trim().length > 0 && (
              <span
                className={`text-[10px] font-medium ${
                  contractValid ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {contractValid ? "CRC-16 Valid ✓" : "Invalid C… address"}
              </span>
            )}
          </div>
          <input
            id="recover-contract"
            required
            value={contractId}
            onChange={(e) => setContractId(e.target.value)}
            placeholder="C..."
            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500"
          />
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label htmlFor="recover-secret" className="text-xs font-medium text-slate-300">
              Emergency Recovery Secret Key (S…)
            </label>
            {secretKey.trim().length > 0 && (
              <span
                className={`text-[10px] font-medium ${
                  secretValid ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {secretValid ? "CRC-16 Valid ✓" : "Checksum mismatch"}
              </span>
            )}
          </div>
          <input
            id="recover-secret"
            type="password"
            required
            value={secretKey}
            onChange={(e) => setSecretKey(e.target.value)}
            placeholder="S..."
            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500"
          />
        </div>

        <button
          type="submit"
          disabled={recoverMutation.isPending || !contractValid || !secretValid}
          className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {recoverMutation.isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Creating new passkey &amp; restoring your safe…
            </>
          ) : (
            <>
              <Fingerprint className="h-4 w-4" />
              Create New Passkey &amp; Recover Safe
            </>
          )}
        </button>

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
          {contractValid && secretValid ? (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
          ) : (
            <ShieldCheck className="h-3.5 w-3.5 text-slate-500" />
          )}
          Checksum verified · $0 fees · registers a fresh passkey on your safe
        </div>
      </form>
    </dialog>
  );
}
