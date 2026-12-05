import {
  type CatalogItemPreview,
  calculateCurrentPriceUsdc,
  type DemoAccountResponse,
} from "@ink402/shared";
import {
  checkPasskeySupport,
  isWebHidSupported,
  type LedgerHardwareStatus,
  LedgerWebHidSigner,
  PasskeySigner,
  SessionKeySigner,
  subscribeLedgerHidEvents,
} from "@ink402/signers";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Compass,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  Film,
  Fingerprint,
  Gavel,
  Heart,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Music,
  Pencil,
  PenTool,
  Play,
  PlusCircle,
  RefreshCw,
  Search,
  SearchCheck,
  ShieldCheck,
  Sparkles,
  Terminal,
  Unlock,
  Upload,
  Utensils,
  Wallet,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type ActivatedAgentSession,
  type AgentBudgetPolicy,
  type AutographVerifyResult,
  activateLedgerTestnetUsdc,
  approveAgentBudgetWithLedger,
  type EnglishAuctionState,
  fetchAgentBudget,
  fetchCatalog,
  fetchDemoBalance,
  fetchEnglishAuction,
  fetchLedgerStatus,
  fetchSplitterStatus,
  fetchStudioItems,
  type HttpTraceEntry,
  type LedgerAccountStatus,
  type PasskeyWalletState,
  placeEnglishBid,
  provisionDemoAccount,
  provisionPasskeyWallet,
  publishCreatorItem,
  type StudioItemSummary,
  settleEnglishAuctionApi,
  type UnlockResult,
  unlockItemWithX402,
  updateStudioItem,
  verifyImageAutograph,
} from "./lib/x402-client.js";

function KindIcon({ kind }: { kind: CatalogItemPreview["kind"] }) {
  if (kind === "recipe") return <Utensils className="h-4 w-4 text-amber-400" />;
  if (kind === "photo") return <ImageIcon className="h-4 w-4 text-sky-400" />;
  if (kind === "video") return <Film className="h-4 w-4 text-violet-400" />;
  if (kind === "audio") return <Music className="h-4 w-4 text-rose-400" />;
  return <Code2 className="h-4 w-4 text-emerald-400" />;
}

function formatUsd(raw: string | number): string {
  const num = Number(raw);
  if (!Number.isFinite(num)) return "$0.00";
  if (num > 0 && num < 0.01) return `$${num.toFixed(4).replace(/0+$/, "")}`;
  return `$${num.toFixed(2)}`;
}

function getEffectiveTipUsdc(item: CatalogItemPreview, tipBySlug: Record<string, string>): string {
  const manual = tipBySlug[item.slug];
  if (manual !== undefined) {
    const trimmed = manual.trim();
    if (!trimmed || !/^\d+(\.\d{1,7})?$/.test(trimmed)) return "0";
    return Number(trimmed) > 0 ? trimmed : "0";
  }
  if (item.pricing.type === "pwyw") {
    const diff = Number(item.pricing.suggestedPriceUsdc) - Number(item.pricing.minPriceUsdc);
    if (Number.isFinite(diff) && diff > 0) {
      return diff.toFixed(2);
    }
  }
  return "0";
}

export function App() {
  const queryClient = useQueryClient();
  const [demoAccount, setDemoAccount] = useState<DemoAccountResponse | null>(null);
  const [passkeyWallet, setPasskeyWallet] = useState<PasskeyWalletState | null>(null);
  const [passkeySupported, setPasskeySupported] = useState(false);
  const [ledgerSigner, setLedgerSigner] = useState<LedgerWebHidSigner | null>(null);
  const [ledgerStatus, setLedgerStatus] = useState<LedgerAccountStatus | null>(null);
  const [ledgerHwStatus, setLedgerHwStatus] = useState<LedgerHardwareStatus>(() =>
    isWebHidSupported() ? "disconnected" : "unsupported",
  );
  const [ledgerProductName, setLedgerProductName] = useState<string | null>(null);
  const [isProbingLedger, setIsProbingLedger] = useState(false);
  const [showLedgerTechDetails, setShowLedgerTechDetails] = useState(false);
  const ledgerProbeInFlight = useRef(false);
  const [agentSession, setAgentSession] = useState<ActivatedAgentSession | null>(null);
  const [agentPolicy, setAgentPolicy] = useState<AgentBudgetPolicy | null>(null);
  const [activeWalletMode, setActiveWalletMode] = useState<"demo" | "passkey" | "ledger" | "agent">(
    "demo",
  );
  const [showLedgerConsole, setShowLedgerConsole] = useState(false);
  const [budgetTotalCap, setBudgetTotalCap] = useState("5.00");
  const [budgetPerTxCap, setBudgetPerTxCap] = useState("0.60");
  const [balanceUsdc, setBalanceUsdc] = useState<string>("0.00");
  const [entitlements, setEntitlements] = useState<Record<string, string>>({});
  const [unlockedMap, setUnlockedMap] = useState<Record<string, UnlockResult>>({});
  const [unlockingSlug, setUnlockingSlug] = useState<string | null>(null);
  const [traces, setTraces] = useState<HttpTraceEntry[]>([]);
  const [verifyResult, setVerifyResult] = useState<AutographVerifyResult | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"discover" | "studio">("discover");
  const [studioSection, setStudioSection] = useState<"publish" | "manage" | "verify">("manage");
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editSummary, setEditSummary] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [devMode, setDevMode] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<
    "all" | "photo" | "video" | "audio" | "writing" | "api" | "auction"
  >("all");
  const [searchQuery, setSearchQuery] = useState("");
  const walletMenuRef = useRef<HTMLDivElement | null>(null);

  const probeLedgerHardware = useCallback(async () => {
    if (ledgerProbeInFlight.current) return;
    ledgerProbeInFlight.current = true;
    setIsProbingLedger(true);
    try {
      const result = await LedgerWebHidSigner.probePaired();
      setLedgerHwStatus(result.status);
      if (result.productName) {
        setLedgerProductName(result.productName);
      }
      if (result.status === "ready" && result.signer) {
        setLedgerSigner(result.signer);
        const status = await fetchLedgerStatus(result.signer.address);
        setLedgerStatus(status);
        setActiveWalletMode((mode) => {
          if (mode === "ledger") {
            setBalanceUsdc(status.balanceUsdc);
          }
          return mode;
        });
      } else {
        setLedgerSigner(null);
        setActiveWalletMode((mode) => {
          if (mode !== "ledger") return mode;
          if (passkeyWallet) {
            void fetchDemoBalance(passkeyWallet.contractId).then((bal) => setBalanceUsdc(bal));
            return "passkey";
          }
          if (demoAccount) {
            void fetchDemoBalance(demoAccount.address).then((bal) => setBalanceUsdc(bal));
            return "demo";
          }
          return "demo";
        });
      }
    } finally {
      ledgerProbeInFlight.current = false;
      setIsProbingLedger(false);
    }
  }, [passkeyWallet, demoAccount]);

  useEffect(() => {
    void probeLedgerHardware();
    return subscribeLedgerHidEvents(() => {
      void probeLedgerHardware();
    });
  }, [probeLedgerHardware]);

  useEffect(() => {
    if (walletMenuOpen || showLedgerConsole) {
      void probeLedgerHardware();
    }
  }, [walletMenuOpen, showLedgerConsole, probeLedgerHardware]);

  useEffect(() => {
    if (!showLedgerConsole) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setShowLedgerConsole(false);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [showLedgerConsole]);

  useEffect(() => {
    if (!walletMenuOpen) return;
    function handleOutsideClick(event: MouseEvent) {
      if (walletMenuRef.current && !walletMenuRef.current.contains(event.target as Node)) {
        setWalletMenuOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setWalletMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [walletMenuOpen]);

  // Creator Studio form state
  const [title, setTitle] = useState("");
  const [creatorName, setCreatorName] = useState("Independent Creator");
  const [summary, setSummary] = useState("");
  const [kind, setKind] = useState<"photo" | "video" | "audio" | "recipe" | "essay" | "dataset">(
    "photo",
  );
  const [accessMode, setAccessMode] = useState<"unlock_once" | "pay_per_call">("unlock_once");
  const [pricingType, setPricingType] = useState<"fixed" | "dutch" | "pwyw" | "english_auction">(
    "fixed",
  );
  const [priceUsdc, setPriceUsdc] = useState("0.25");
  const [suggestedPriceUsdc, setSuggestedPriceUsdc] = useState("1.00");
  const [floorPriceUsdc, setFloorPriceUsdc] = useState("0.05");
  const [dropPerHourUsdc, setDropPerHourUsdc] = useState("0.05");
  const [dutchIntervalSec, setDutchIntervalSec] = useState("10");
  const [auctionMinIncrement, setAuctionMinIncrement] = useState("0.25");
  const [auctionDurationSec, setAuctionDurationSec] = useState("60");
  const [bidAmountBySlug, setBidAmountBySlug] = useState<Record<string, string>>({});
  const [auctionMap, setAuctionMap] = useState<Record<string, EnglishAuctionState>>({});
  const [biddingSlug, setBiddingSlug] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [tipBySlug, setTipBySlug] = useState<Record<string, string>>({});
  const [tipOpenBySlug, setTipOpenBySlug] = useState<Record<string, boolean>>({});
  const [receiptOpenBySlug, setReceiptOpenBySlug] = useState<Record<string, boolean>>({});
  const [contentText, setContentText] = useState("");
  const [uploadFile, setUploadFile] = useState<File | null>(null);

  const activeAddress =
    activeWalletMode === "ledger" && ledgerSigner
      ? ledgerSigner.address
      : activeWalletMode === "agent" && agentSession
        ? agentSession.agentAddress
        : activeWalletMode === "passkey" && passkeyWallet
          ? passkeyWallet.contractId
          : activeWalletMode === "demo" && demoAccount
            ? demoAccount.address
            : (passkeyWallet?.contractId ?? demoAccount?.address ?? null);

  const signer = useMemo<SessionKeySigner | PasskeySigner | LedgerWebHidSigner | null>(() => {
    if (activeWalletMode === "ledger" && ledgerSigner) {
      return ledgerSigner;
    }
    if (activeWalletMode === "agent" && agentSession) {
      return new SessionKeySigner(agentSession.agentSecretKey);
    }
    if (passkeyWallet && activeWalletMode === "passkey") {
      return new PasskeySigner(passkeyWallet.contractId, passkeyWallet.credentialId);
    }
    if (demoAccount) {
      return new SessionKeySigner(demoAccount.secretKey);
    }
    if (passkeyWallet) {
      return new PasskeySigner(passkeyWallet.contractId, passkeyWallet.credentialId);
    }
    return null;
  }, [activeWalletMode, ledgerSigner, agentSession, passkeyWallet, demoAccount]);

  const activeSignerMode =
    activeWalletMode === "ledger" && ledgerSigner
      ? ("ledger-clear" as const)
      : activeWalletMode === "agent" && agentSession
        ? ("agent-vault" as const)
        : activeWalletMode === "passkey" && passkeyWallet
          ? ("passkey" as const)
          : ("demo" as const);

  // Auto-restore persisted wallet & entitlement tokens from localStorage on page reload
  useEffect(() => {
    void checkPasskeySupport().then((caps) => setPasskeySupported(caps.supported));

    const savedTokens = localStorage.getItem("ink402_entitlements");
    if (savedTokens) {
      try {
        setEntitlements(JSON.parse(savedTokens) as Record<string, string>);
      } catch {
        localStorage.removeItem("ink402_entitlements");
      }
    }

    const savedPasskey = localStorage.getItem("ink402_passkey_wallet");
    let hasSavedPasskey = false;
    if (savedPasskey) {
      try {
        const parsed = JSON.parse(savedPasskey) as PasskeyWalletState;
        if (parsed.contractId && parsed.credentialId) {
          hasSavedPasskey = true;
          setPasskeyWallet(parsed);
          setActiveWalletMode("passkey");
          setBalanceUsdc(parsed.balanceUsdc);
          void fetchDemoBalance(parsed.contractId)
            .then((bal) => setBalanceUsdc(bal))
            .catch(() => {});
        }
      } catch {
        localStorage.removeItem("ink402_passkey_wallet");
      }
    }

    const savedAgent = localStorage.getItem("ink402_agent_session");
    if (savedAgent) {
      try {
        const parsed = JSON.parse(savedAgent) as ActivatedAgentSession;
        if (parsed.agentAddress && parsed.agentSecretKey) {
          setAgentSession(parsed);
          setAgentPolicy(parsed.policy);
          void fetchAgentBudget(parsed.agentAddress).then((pol) => {
            if (pol) setAgentPolicy(pol);
          });
        }
      } catch {
        localStorage.removeItem("ink402_agent_session");
      }
    }

    const saved = localStorage.getItem("ink402_demo_wallet");
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved) as DemoAccountResponse;
      if (parsed.address && parsed.secretKey) {
        setDemoAccount(parsed);
        if (!hasSavedPasskey) {
          setActiveWalletMode("demo");
          setBalanceUsdc(parsed.balanceUsdc);
          void fetchDemoBalance(parsed.address)
            .then((bal) => setBalanceUsdc(bal))
            .catch(() => {
              // If Testnet reset, user can click Connect again
            });
        }
      }
    } catch {
      localStorage.removeItem("ink402_demo_wallet");
    }
  }, []);

  const catalogQuery = useQuery({
    queryKey: ["catalog", activeAddress],
    queryFn: () => fetchCatalog(activeAddress ?? undefined),
  });

  const splitterQuery = useQuery({
    queryKey: ["splitter-status"],
    queryFn: fetchSplitterStatus,
    staleTime: 30_000,
  });

  const studioQuery = useQuery({
    queryKey: ["studio-items"],
    queryFn: fetchStudioItems,
    enabled: activeTab === "studio",
  });

  const updateStudioItemMutation = useMutation({
    mutationFn: ({
      slug,
      patch,
    }: {
      slug: string;
      patch: { title?: string; summary?: string; priceUsdc?: string; archived?: boolean };
    }) => updateStudioItem(slug, patch),
    onSuccess: () => {
      setErrorBanner(null);
      setEditingSlug(null);
      void queryClient.invalidateQueries({ queryKey: ["studio-items"] });
      void queryClient.invalidateQueries({ queryKey: ["catalog"] });
    },
    onError: (err) => setErrorBanner(err.message),
  });

  function startEditingDrop(item: StudioItemSummary) {
    setEditingSlug(item.slug);
    setEditTitle(item.title);
    setEditSummary(item.summary);
    setEditPrice(
      item.pricing.type === "fixed"
        ? item.pricing.priceUsdc
        : item.pricing.type === "pwyw"
          ? item.pricing.minPriceUsdc
          : item.currentPriceUsdc,
    );
  }

  // Live 1-second ticker when any Dutch or English Auction item is on screen
  const hasTimedItems = Boolean(
    catalogQuery.data?.some(
      (i) => i.pricing.type === "dutch" || i.pricing.type === "english_auction",
    ),
  );
  useEffect(() => {
    if (!hasTimedItems) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasTimedItems]);

  // Fetch & refresh on-chain Soroban English Auction state
  useEffect(() => {
    const auctionItems = (catalogQuery.data ?? []).filter(
      (i) => i.pricing.type === "english_auction",
    );
    if (auctionItems.length === 0) return;
    const refresh = () => {
      for (const item of auctionItems) {
        void fetchEnglishAuction(item.slug).then((state) => {
          if (state) {
            setAuctionMap((prev) => ({ ...prev, [item.slug]: state }));
          }
        });
      }
    };
    refresh();
    const id = setInterval(refresh, 6000);
    return () => clearInterval(id);
  }, [catalogQuery.data]);

  // Reset in-memory unlocked content whenever the active wallet changes
  useEffect(() => {
    void activeAddress;
    setUnlockedMap({});
  }, [activeAddress]);

  // Auto-load owned items for the currently active wallet (zero clicks!)
  useEffect(() => {
    if (!catalogQuery.data || !activeAddress) return;
    let cancelled = false;
    for (const item of catalogQuery.data) {
      if (!item.unlocked || unlockedMap[item.slug] || item.accessMode !== "unlock_once") continue;
      const headers: Record<string, string> = {
        "X-Payer-Address": activeAddress,
      };
      const token = entitlements[item.slug];
      if (token) {
        headers["X-Entitlement-Token"] = token;
      }

      void fetch(`/api/items/${encodeURIComponent(item.slug)}`, { headers })
        .then(async (res) => {
          if (!res.ok || cancelled) return;
          const data = (await res.json()) as UnlockResult;
          setUnlockedMap((prev) => (prev[item.slug] ? prev : { ...prev, [item.slug]: data }));
        })
        .catch(() => {
          // Ignore transient fetch errors on auto-restore
        });
    }
    return () => {
      cancelled = true;
    };
  }, [catalogQuery.data, activeAddress, entitlements, unlockedMap]);

  const connectLedgerMutation = useMutation({
    mutationFn: async () => {
      const connected = await LedgerWebHidSigner.connect();
      const status = await fetchLedgerStatus(connected.address);
      return { connected, status };
    },
    onSuccess: ({ connected, status }) => {
      setErrorBanner(null);
      setLedgerSigner(connected);
      setLedgerStatus(status);
      setLedgerHwStatus("ready");
      setLedgerProductName(connected.productName);
      setActiveWalletMode("ledger");
      setBalanceUsdc(status.balanceUsdc);
      setTraces((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: new Date().toLocaleTimeString(),
          step: "WebHID Ledger Connect",
          status: 200,
          summary: `Connected ${connected.productName} (Stellar App v${connected.appConfig.version}) • ${connected.address.slice(0, 8)}… (${status.balanceUsdc} USDC)`,
        },
        ...prev,
      ]);
    },
    onError: (err) => setErrorBanner(err.message),
  });

  const activateLedgerUsdcMutation = useMutation({
    mutationFn: async () => {
      if (!ledgerSigner) throw new Error("Connect your Ledger first.");
      const res = await activateLedgerTestnetUsdc(ledgerSigner);
      const status = await fetchLedgerStatus(ledgerSigner.address);
      return { res, status };
    },
    onSuccess: ({ res, status }) => {
      setErrorBanner(null);
      setLedgerStatus(status);
      setBalanceUsdc(status.balanceUsdc);
      setTraces((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: new Date().toLocaleTimeString(),
          step: "POST /api/ledger/complete-trustline",
          status: 201,
          summary: "Ledger clear-signed USDC trustline & received 500.00 Testnet USDC!",
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${res.fundTxHash}`,
        },
        ...prev,
      ]);
    },
    onError: (err) => setErrorBanner(err.message),
  });

  const approveBudgetMutation = useMutation({
    mutationFn: async () => {
      if (!ledgerSigner) throw new Error("Connect your Ledger Nano S first.");
      const activated = await approveAgentBudgetWithLedger({
        ledger: ledgerSigner,
        totalCapUsdc: budgetTotalCap,
        perTxCapUsdc: budgetPerTxCap,
        durationHours: 24,
      });
      const status = await fetchLedgerStatus(ledgerSigner.address);
      return { activated, status };
    },
    onSuccess: ({ activated, status }) => {
      setErrorBanner(null);
      setLedgerStatus(status);
      setAgentSession(activated);
      setAgentPolicy(activated.policy);
      setActiveWalletMode("agent");
      setBalanceUsdc(activated.policy.remainingUsdc);
      localStorage.setItem("ink402_agent_session", JSON.stringify(activated));
      setTraces((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: new Date().toLocaleTimeString(),
          step: "POST /api/budget/activate",
          status: 201,
          summary: `Ledger approved ${activated.policy.totalCapUsdc} USDC Soroban BudgetVault (per-tx cap: ${activated.policy.perTxCapUsdc} USDC) for AI Agent ${activated.agentAddress.slice(0, 8)}…`,
          explorerUrl: activated.createExplorerUrl,
        },
        ...prev,
      ]);
    },
    onError: (err) => setErrorBanner(err.message),
  });

  const startPasskeyMutation = useMutation({
    mutationFn: provisionPasskeyWallet,
    onSuccess: (wallet) => {
      setErrorBanner(null);
      setPasskeyWallet(wallet);
      setActiveWalletMode("passkey");
      setBalanceUsdc(wallet.balanceUsdc);
      localStorage.setItem("ink402_passkey_wallet", JSON.stringify(wallet));
      setTraces((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: new Date().toLocaleTimeString(),
          step: "POST /api/passkey/account",
          status: 201,
          summary: `Deployed Soroban Passkey Smart Account ${wallet.contractId.slice(0, 8)}… (${wallet.balanceUsdc} USDC, secp256r1 __check_auth)`,
          explorerUrl: wallet.deployExplorerUrl ?? wallet.explorerUrl,
        },
        ...prev,
      ]);
    },
    onError: (err) => setErrorBanner(err.message),
  });

  const startDemoMutation = useMutation({
    mutationFn: (fresh: boolean) => provisionDemoAccount(fresh),
    onSuccess: (account) => {
      setErrorBanner(null);
      setDemoAccount(account);
      setActiveWalletMode("demo");
      setBalanceUsdc(account.balanceUsdc);
      localStorage.setItem("ink402_demo_wallet", JSON.stringify(account));
      setTraces((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: new Date().toLocaleTimeString(),
          step: "POST /api/demo/account",
          status: 201,
          summary:
            account.fundedBy === "friendbot_plus_treasury"
              ? `Connected 0-XLM Sponsored-Reserve Testnet wallet ${account.address.slice(0, 8)}… (${account.balanceUsdc} USDC)`
              : `Provisioned Testnet wallet ${account.address.slice(0, 8)}… with ${account.balanceUsdc} USDC`,
          explorerUrl: account.creationExplorerUrl,
        },
        ...prev,
      ]);
    },
    onError: (err) => setErrorBanner(err.message),
  });

  const publishMutation = useMutation({
    mutationFn: publishCreatorItem,
    onSuccess: (created) => {
      setErrorBanner(null);
      setTitle("");
      setSummary("");
      setContentText("");
      setUploadFile(null);
      setActiveTab("discover");
      setTraces((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: new Date().toLocaleTimeString(),
          step: "POST /api/items",
          status: 201,
          summary: `Published "${created.title}" (${created.currentPriceUsdc} USDC, ${created.pricing.type}) to PostgreSQL`,
        },
        ...prev,
      ]);
      void queryClient.invalidateQueries({ queryKey: ["catalog"] });
      void queryClient.invalidateQueries({ queryKey: ["studio-items"] });
    },
    onError: (err) => setErrorBanner(err.message),
  });

  function handlePublishSubmit(e: FormEvent) {
    e.preventDefault();
    const form = new FormData();
    form.append("title", title);
    form.append("creatorName", creatorName);
    form.append("summary", summary);
    form.append("kind", kind);
    form.append("accessMode", accessMode);
    form.append("pricingType", pricingType);
    form.append("priceUsdc", priceUsdc);
    if (pricingType === "dutch") {
      form.append("floorPriceUsdc", floorPriceUsdc);
      form.append("dropPerHourUsdc", dropPerHourUsdc);
      form.append("intervalSeconds", dutchIntervalSec);
    } else if (pricingType === "pwyw") {
      form.append("suggestedPriceUsdc", suggestedPriceUsdc);
    } else if (pricingType === "english_auction") {
      form.append("minIncrementUsdc", auctionMinIncrement);
      form.append("auctionDurationSeconds", auctionDurationSec);
    }
    if ((kind === "photo" || kind === "video" || kind === "audio") && uploadFile) {
      form.append("file", uploadFile);
    } else {
      form.append("contentText", contentText);
    }
    publishMutation.mutate(form);
  }

  const unlockMutation = useMutation({
    mutationFn: async (item: CatalogItemPreview) => {
      if (!signer || !activeAddress) {
        throw new Error("Connect a Passkey or Demo Testnet wallet first.");
      }
      setUnlockingSlug(item.slug);
      try {
        const selectedTip = getEffectiveTipUsdc(item, tipBySlug);
        const result = await unlockItemWithX402({
          slug: item.slug,
          signer,
          signerMode: activeSignerMode,
          existingEntitlementToken: entitlements[item.slug],
          knownOwned: item.unlocked,
          tipUsdc: selectedTip,
          onTrace: (entry) => setTraces((prev) => [entry, ...prev]),
        });
        let latestBalance = balanceUsdc;
        if (activeSignerMode === "agent-vault" && agentSession) {
          const updatedPolicy = await fetchAgentBudget(agentSession.agentAddress);
          if (updatedPolicy) {
            setAgentPolicy(updatedPolicy);
            latestBalance = updatedPolicy.remainingUsdc;
          }
        } else {
          latestBalance = await fetchDemoBalance(activeAddress);
          if (activeSignerMode === "ledger-clear" && ledgerSigner) {
            const st = await fetchLedgerStatus(ledgerSigner.address);
            setLedgerStatus(st);
          }
        }
        return { slug: item.slug, result, latestBalance };
      } finally {
        setUnlockingSlug(null);
      }
    },
    onSuccess: ({ slug, result, latestBalance }) => {
      setErrorBanner(null);
      setBalanceUsdc(latestBalance);
      setUnlockedMap((prev) => ({ ...prev, [slug]: result }));
      if (result.entitlementToken) {
        setEntitlements((prev) => {
          const next = { ...prev, [slug]: result.entitlementToken as string };
          localStorage.setItem("ink402_entitlements", JSON.stringify(next));
          return next;
        });
      }
      void queryClient.invalidateQueries({ queryKey: ["catalog"] });
      void queryClient.invalidateQueries({ queryKey: ["studio-items"] });
      void queryClient.invalidateQueries({ queryKey: ["splitter-status"] });
    },
    onError: (err) => setErrorBanner(err.message),
  });

  const bidMutation = useMutation({
    mutationFn: async ({ slug, amountUsdc }: { slug: string; amountUsdc: string }) => {
      if (!signer || signer instanceof LedgerWebHidSigner) {
        throw new Error("Connect a Passkey or Demo Wallet to place Soroban English Auction bids.");
      }
      setBiddingSlug(slug);
      try {
        const res = await placeEnglishBid({ slug, signer, amountUsdc });
        const latestBalance = activeAddress ? await fetchDemoBalance(activeAddress) : balanceUsdc;
        return { slug, amountUsdc, res, latestBalance };
      } finally {
        setBiddingSlug(null);
      }
    },
    onSuccess: ({ slug, amountUsdc, res, latestBalance }) => {
      setErrorBanner(null);
      setBalanceUsdc(latestBalance);
      if (res.auction) {
        setAuctionMap((prev) => ({ ...prev, [slug]: res.auction as EnglishAuctionState }));
      }
      setTraces((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: new Date().toLocaleTimeString(),
          step: `POST /api/auctions/${slug}/bid`,
          status: 201,
          summary: `Placed ${amountUsdc} USDC bid on Soroban Ink402EnglishAuction (outbid leader auto-refunded!)`,
          explorerUrl: res.explorerUrl,
        },
        ...prev,
      ]);
    },
    onError: (err) => setErrorBanner(err.message),
  });

  const settleAuctionMutation = useMutation({
    mutationFn: async (item: CatalogItemPreview) => {
      setBiddingSlug(item.slug);
      try {
        const res = await settleEnglishAuctionApi(item.slug);
        const refreshed = await fetchEnglishAuction(item.slug);
        return { item, res, refreshed };
      } finally {
        setBiddingSlug(null);
      }
    },
    onSuccess: ({ item, res, refreshed }) => {
      setErrorBanner(null);
      if (refreshed) {
        setAuctionMap((prev) => ({ ...prev, [item.slug]: refreshed }));
      }
      if (res.entitlementToken && res.settled.winner === activeAddress) {
        setEntitlements((prev) => {
          const next = { ...prev, [item.slug]: res.entitlementToken as string };
          localStorage.setItem("ink402_entitlements", JSON.stringify(next));
          return next;
        });
      }
      setTraces((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: new Date().toLocaleTimeString(),
          step: `POST /api/auctions/${item.slug}/settle`,
          status: 200,
          summary: res.settled.winner
            ? `Settled! Winner ${res.settled.winner.slice(0, 8)}… won for ${res.settled.winningBidUsdc} USDC (${res.settled.creatorAmountUsdc} creator + ${res.settled.feeAmountUsdc} treasury)`
            : "Auction ended with no bids.",
          explorerUrl: res.settled.explorerUrl,
        },
        ...prev,
      ]);
      void queryClient.invalidateQueries({ queryKey: ["catalog"] });
      void queryClient.invalidateQueries({ queryKey: ["studio-items"] });
    },
    onError: (err) => setErrorBanner(err.message),
  });

  const verifyMutation = useMutation({
    mutationFn: verifyImageAutograph,
    onSuccess: (res) => {
      setErrorBanner(null);
      setVerifyResult(res);
    },
    onError: (err) => setErrorBanner(err.message),
  });

  function handleDownload(item: CatalogItemPreview, unlocked: UnlockResult) {
    const a = document.createElement("a");
    let blob: Blob;
    let ext: string;

    if (unlocked.content.startsWith("data:")) {
      const commaIdx = unlocked.content.indexOf(",");
      const base64 = commaIdx >= 0 ? unlocked.content.slice(commaIdx + 1) : unlocked.content;
      const binary = atob(base64);
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      const mime = unlocked.content.startsWith("data:audio/mp4")
        ? "audio/mp4"
        : unlocked.content.startsWith("data:audio/mpeg")
          ? "audio/mpeg"
          : unlocked.item.mimeType;
      blob = new Blob([bytes], { type: mime });
      ext =
        mime === "video/mp4"
          ? "mp4"
          : mime === "audio/mp4"
            ? "m4a"
            : mime === "audio/mpeg"
              ? "mp3"
              : mime === "audio/wav"
                ? "wav"
                : mime === "image/png"
                  ? "png"
                  : "jpg";
    } else {
      blob = new Blob([unlocked.content], { type: unlocked.item.mimeType });
      ext = item.kind === "photo" ? "svg" : item.kind === "dataset" ? "json" : "md";
    }

    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = `${item.slug}-autographed.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const filteredCatalog = useMemo(() => {
    const items = catalogQuery.data ?? [];
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter === "photo" && item.kind !== "photo") return false;
      if (categoryFilter === "video" && item.kind !== "video") return false;
      if (categoryFilter === "audio" && item.kind !== "audio") return false;
      if (categoryFilter === "writing" && item.kind !== "recipe" && item.kind !== "essay") {
        return false;
      }
      if (
        categoryFilter === "api" &&
        item.kind !== "dataset" &&
        item.accessMode !== "pay_per_call"
      ) {
        return false;
      }
      if (
        categoryFilter === "auction" &&
        item.pricing.type !== "english_auction" &&
        item.pricing.type !== "dutch"
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.creatorName.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.kind.toLowerCase().includes(q)
      );
    });
  }, [catalogQuery.data, categoryFilter, searchQuery]);

  const categoryCounts = useMemo(() => {
    const items = catalogQuery.data ?? [];
    return {
      all: items.length,
      photo: items.filter((i) => i.kind === "photo").length,
      video: items.filter((i) => i.kind === "video").length,
      audio: items.filter((i) => i.kind === "audio").length,
      writing: items.filter((i) => i.kind === "recipe" || i.kind === "essay").length,
      api: items.filter((i) => i.kind === "dataset" || i.accessMode === "pay_per_call").length,
      auction: items.filter(
        (i) => i.pricing.type === "english_auction" || i.pricing.type === "dutch",
      ).length,
    };
  }, [catalogQuery.data]);

  const activeWalletSummary = useMemo(() => {
    if (activeWalletMode === "passkey" && passkeyWallet) {
      return {
        label: "Touch ID",
        shortAddress: `${passkeyWallet.contractId.slice(0, 5)}…${passkeyWallet.contractId.slice(-4)}`,
        balance: balanceUsdc,
        accent: "amber" as const,
      };
    }
    if (activeWalletMode === "ledger" && ledgerSigner) {
      return {
        label: "Ledger",
        shortAddress: `${ledgerSigner.address.slice(0, 5)}…${ledgerSigner.address.slice(-4)}`,
        balance: ledgerStatus?.balanceUsdc ?? balanceUsdc,
        accent: "sky" as const,
      };
    }
    if (activeWalletMode === "agent" && agentSession) {
      return {
        label: "AI Agent",
        shortAddress: `${agentSession.agentAddress.slice(0, 5)}…${agentSession.agentAddress.slice(-4)}`,
        balance: agentPolicy?.remainingUsdc ?? balanceUsdc,
        accent: "violet" as const,
      };
    }
    if (demoAccount) {
      return {
        label: "Demo Pocket",
        shortAddress: `${demoAccount.address.slice(0, 5)}…${demoAccount.address.slice(-4)}`,
        balance: balanceUsdc,
        accent: "emerald" as const,
      };
    }
    return null;
  }, [
    activeWalletMode,
    passkeyWallet,
    ledgerSigner,
    ledgerStatus,
    agentSession,
    agentPolicy,
    demoAccount,
    balanceUsdc,
  ]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-3.5">
          {/* Left: Brand + Primary 2-tab Nav */}
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setActiveTab("discover")}
              className="flex cursor-pointer items-center gap-3 text-left group"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400/15 text-amber-400 ring-1 ring-amber-400/30 transition group-hover:bg-amber-400/20">
                <Fingerprint className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-lg font-semibold leading-tight tracking-tight text-slate-50">
                  ink402
                </h1>
                <p className="text-[11px] text-slate-400">Tap to unlock · Signed in ink.</p>
              </div>
            </button>

            <nav
              aria-label="Primary navigation"
              className="flex items-center rounded-xl border border-slate-800/90 bg-slate-900/80 p-1"
            >
              <button
                type="button"
                onClick={() => setActiveTab("discover")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  activeTab === "discover"
                    ? "bg-slate-800 text-slate-50 shadow-sm"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Compass className="h-3.5 w-3.5 text-amber-400" />
                Discover
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("studio")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  activeTab === "studio"
                    ? "bg-slate-800 text-slate-50 shadow-sm"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <PenTool className="h-3.5 w-3.5 text-amber-400" />
                Studio
              </button>
            </nav>
          </div>

          {/* Right: Unified Wallet Pill + Subtle Dev Toggle */}
          <div className="flex items-center gap-2.5">
            {devMode && splitterQuery.data?.active && splitterQuery.data.splitter && (
              <a
                href={splitterQuery.data.splitter.explorerUrl}
                target="_blank"
                rel="noreferrer"
                title={`Soroban Ink402Splitter ${splitterQuery.data.splitter.contractId} — ${splitterQuery.data.splitter.totalPayments} payments (${splitterQuery.data.splitter.totalVolumeUsdc} USDC)`}
                className="hidden md:inline-flex items-center gap-1.5 rounded-xl border border-violet-500/30 bg-violet-500/10 px-2.5 py-1.5 text-[11px] font-medium text-violet-200 transition hover:border-violet-400/60"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-violet-400" />
                <span>Splitter {(splitterQuery.data.splitter.feeBps / 100).toFixed(1)}%</span>
                <ExternalLink className="h-3 w-3 text-violet-300" />
              </a>
            )}

            {/* Unified Wallet Switcher Pill */}
            <div ref={walletMenuRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={walletMenuOpen}
                onClick={() => setWalletMenuOpen((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  activeWalletSummary?.accent === "amber"
                    ? "border-amber-400/40 bg-amber-400/10 text-amber-100 hover:border-amber-400/70"
                    : activeWalletSummary?.accent === "sky"
                      ? "border-sky-400/40 bg-sky-500/10 text-sky-100 hover:border-sky-400/70"
                      : activeWalletSummary?.accent === "violet"
                        ? "border-violet-400/40 bg-violet-500/10 text-violet-100 hover:border-violet-400/70"
                        : activeWalletSummary?.accent === "emerald"
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-100 hover:border-emerald-400/60"
                          : "border-amber-400/50 bg-amber-400 text-slate-950 hover:bg-amber-300"
                }`}
              >
                {activeWalletSummary?.accent === "amber" ? (
                  <Fingerprint className="h-4 w-4 text-amber-300" />
                ) : activeWalletSummary?.accent === "sky" ? (
                  <Cpu className="h-4 w-4 text-sky-400" />
                ) : activeWalletSummary?.accent === "violet" ? (
                  <Bot className="h-4 w-4 text-violet-300" />
                ) : activeWalletSummary?.accent === "emerald" ? (
                  <Sparkles className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Wallet className="h-4 w-4" />
                )}

                <span>{activeWalletSummary ? activeWalletSummary.label : "Connect Wallet"}</span>

                {activeWalletSummary && (
                  <span className="rounded-md bg-slate-950/60 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-slate-100">
                    ${Number(activeWalletSummary.balance).toFixed(2)}
                  </span>
                )}

                <ChevronDown
                  className={`h-3.5 w-3.5 opacity-70 transition-transform ${
                    walletMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {walletMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-80 origin-top-right rounded-2xl border border-slate-800 bg-slate-900/95 p-2 shadow-2xl shadow-black/60 backdrop-blur-xl"
                >
                  <div className="flex items-center justify-between px-2.5 py-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Your Wallets
                    </span>
                    <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/20">
                      Testnet · $0 Gas
                    </span>
                  </div>

                  <div className="space-y-1">
                    {/* 1. Touch ID Passkey */}
                    {passkeySupported && (
                      <div
                        className={`flex items-center justify-between rounded-xl px-2.5 py-2 transition ${
                          activeWalletMode === "passkey" && passkeyWallet
                            ? "bg-amber-400/10 ring-1 ring-amber-400/30"
                            : "hover:bg-slate-800/80"
                        }`}
                      >
                        <button
                          type="button"
                          disabled={startPasskeyMutation.isPending}
                          onClick={() => {
                            if (passkeyWallet) {
                              setActiveWalletMode("passkey");
                              void fetchDemoBalance(passkeyWallet.contractId).then((bal) =>
                                setBalanceUsdc(bal),
                              );
                            } else {
                              startPasskeyMutation.mutate();
                            }
                            setWalletMenuOpen(false);
                          }}
                          className="flex flex-1 cursor-pointer items-center gap-2.5 text-left disabled:opacity-60"
                        >
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-400/15 text-amber-300">
                            {startPasskeyMutation.isPending ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Fingerprint className="h-4 w-4" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                              <span>Touch ID Passkey</span>
                              {!passkeyWallet && (
                                <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300">
                                  Recommended
                                </span>
                              )}
                            </div>
                            <div className="truncate font-mono text-[10px] text-slate-400">
                              {passkeyWallet
                                ? `${passkeyWallet.contractId.slice(0, 8)}…${passkeyWallet.contractId.slice(-6)}`
                                : "Create biometric smart wallet"}
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center gap-1">
                          {passkeyWallet && (
                            <a
                              href={passkeyWallet.explorerUrl}
                              target="_blank"
                              rel="noreferrer"
                              title="View Passkey Smart Account on Stellar Expert"
                              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                          {activeWalletMode === "passkey" && passkeyWallet && (
                            <Check className="h-4 w-4 text-amber-300" />
                          )}
                        </div>
                      </div>
                    )}

                    {/* 2. Demo Pocket */}
                    <div
                      className={`flex items-center justify-between rounded-xl px-2.5 py-2 transition ${
                        activeWalletMode === "demo" && demoAccount
                          ? "bg-emerald-500/10 ring-1 ring-emerald-500/30"
                          : "hover:bg-slate-800/80"
                      }`}
                    >
                      <button
                        type="button"
                        disabled={startDemoMutation.isPending}
                        onClick={() => {
                          if (demoAccount) {
                            setActiveWalletMode("demo");
                            void fetchDemoBalance(demoAccount.address).then((bal) =>
                              setBalanceUsdc(bal),
                            );
                          } else {
                            startDemoMutation.mutate(false);
                          }
                          setWalletMenuOpen(false);
                        }}
                        className="flex flex-1 cursor-pointer items-center gap-2.5 text-left disabled:opacity-60"
                      >
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                          {startDemoMutation.isPending ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Sparkles className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-100">Demo Pocket</div>
                          <div className="truncate font-mono text-[10px] text-slate-400">
                            {demoAccount
                              ? `${demoAccount.address.slice(0, 8)}…${demoAccount.address.slice(-6)}`
                              : "Instant Testnet USDC pocket"}
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-1">
                        {demoAccount && (
                          <button
                            type="button"
                            onClick={() => {
                              startDemoMutation.mutate(true);
                              setWalletMenuOpen(false);
                            }}
                            disabled={startDemoMutation.isPending}
                            title="Mint a fresh Testnet Demo Pocket"
                            className="cursor-pointer rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-emerald-300"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${startDemoMutation.isPending ? "animate-spin" : ""}`}
                            />
                          </button>
                        )}
                        {activeWalletMode === "demo" && demoAccount && (
                          <Check className="h-4 w-4 text-emerald-400" />
                        )}
                      </div>
                    </div>

                    {/* 3. Ledger Hardware Wallet (live 4-state WebHID detection) */}
                    <div
                      className={`flex items-center justify-between rounded-xl px-2.5 py-2 transition ${
                        activeWalletMode === "ledger" && ledgerSigner && ledgerHwStatus === "ready"
                          ? "bg-sky-500/10 ring-1 ring-sky-400/30"
                          : ledgerHwStatus === "ready"
                            ? "hover:bg-slate-800/80"
                            : "opacity-75 hover:bg-slate-800/50"
                      }`}
                    >
                      <button
                        type="button"
                        disabled={
                          ledgerHwStatus === "unsupported" || connectLedgerMutation.isPending
                        }
                        onClick={() => {
                          if (ledgerHwStatus === "ready" && ledgerSigner) {
                            setActiveWalletMode("ledger");
                            if (ledgerStatus) setBalanceUsdc(ledgerStatus.balanceUsdc);
                            setWalletMenuOpen(false);
                          } else if (ledgerHwStatus === "app_closed") {
                            setShowLedgerConsole(true);
                            setWalletMenuOpen(false);
                          } else {
                            setWalletMenuOpen(false);
                            connectLedgerMutation.mutate();
                          }
                        }}
                        className="flex flex-1 cursor-pointer items-center gap-2.5 text-left disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <div
                          className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                            ledgerHwStatus === "ready"
                              ? "bg-sky-500/15 text-sky-400"
                              : ledgerHwStatus === "app_closed"
                                ? "bg-amber-400/15 text-amber-300"
                                : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          {isProbingLedger || connectLedgerMutation.isPending ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Cpu className="h-4 w-4" />
                          )}
                          <span
                            className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-slate-900 ${
                              ledgerHwStatus === "ready"
                                ? "bg-emerald-400"
                                : ledgerHwStatus === "app_closed"
                                  ? "bg-amber-400"
                                  : "bg-slate-500"
                            }`}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                            <span>{ledgerProductName ?? "Ledger Nano S"}</span>
                            {ledgerHwStatus === "ready" && (
                              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                                Ready
                              </span>
                            )}
                          </div>
                          <div className="truncate font-mono text-[10px] text-slate-400">
                            {ledgerHwStatus === "ready" && ledgerSigner
                              ? `$${Number(ledgerStatus?.balanceUsdc ?? 0).toFixed(2)} · ${ledgerSigner.address.slice(0, 6)}…${ledgerSigner.address.slice(-4)}`
                              : ledgerHwStatus === "app_closed"
                                ? "Plugged in · Open Stellar app"
                                : ledgerHwStatus === "unsupported"
                                  ? "Requires Chrome or Edge"
                                  : "Not connected · Plug in & pair"}
                          </div>
                        </div>
                      </button>
                      {activeWalletMode === "ledger" &&
                        ledgerSigner &&
                        ledgerHwStatus === "ready" && <Check className="h-4 w-4 text-sky-400" />}
                    </div>

                    {/* 4. AI Agent Budget Vault */}
                    <div
                      className={`flex items-center justify-between rounded-xl px-2.5 py-2 transition ${
                        activeWalletMode === "agent" && agentSession
                          ? "bg-violet-500/10 ring-1 ring-violet-400/30"
                          : agentSession && agentPolicy
                            ? "hover:bg-slate-800/80"
                            : "opacity-75 hover:bg-slate-800/50"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (agentSession && agentPolicy) {
                            setActiveWalletMode("agent");
                            setBalanceUsdc(agentPolicy.remainingUsdc);
                          } else {
                            setShowLedgerConsole(true);
                          }
                          setWalletMenuOpen(false);
                        }}
                        className="flex flex-1 cursor-pointer items-center gap-2.5 text-left"
                      >
                        <div
                          className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                            agentSession && agentPolicy
                              ? "bg-violet-500/15 text-violet-300"
                              : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          <Bot className="h-4 w-4" />
                          <span
                            className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-slate-900 ${
                              agentSession && agentPolicy ? "bg-violet-400" : "bg-slate-500"
                            }`}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-100">
                            AI Agent Allowance
                          </div>
                          <div className="truncate font-mono text-[10px] text-slate-400">
                            {agentSession && agentPolicy
                              ? `$${Number(agentPolicy.remainingUsdc).toFixed(2)} left of $${Number(agentPolicy.totalCapUsdc).toFixed(2)}`
                              : "Set up spending cap via Ledger"}
                          </div>
                        </div>
                      </button>
                      {activeWalletMode === "agent" && agentSession && (
                        <Check className="h-4 w-4 text-violet-300" />
                      )}
                    </div>
                  </div>

                  <div className="mt-2 border-t border-slate-800 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowLedgerConsole(true);
                        setWalletMenuOpen(false);
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-sky-200"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Cpu className="h-3.5 w-3.5 text-sky-400" />
                        Hardware &amp; Agent Vault
                      </span>
                      <span className="text-[10px] text-slate-500">Manage →</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Subtle Dev Mode Toggle */}
            <button
              type="button"
              onClick={() => setDevMode((v) => !v)}
              title="Toggle Developer Mode (Soroban Splitter & Live HTTP 402 Trace)"
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-medium transition ${
                devMode
                  ? "border-violet-400/50 bg-violet-500/15 text-violet-200"
                  : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200"
              }`}
            >
              <Terminal className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Dev</span>
            </button>
          </div>
        </div>
      </header>

      {showLedgerConsole && (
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
            onClick={() => setShowLedgerConsole(false)}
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
                  <h2 className="text-sm font-semibold text-slate-100">
                    Hardware &amp; Agent Vault
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Sign directly on Ledger or set an AI spending cap
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowLedgerConsole(false)}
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
                        onClick={() => void probeLedgerHardware()}
                        disabled={isProbingLedger}
                        title="Re-check Ledger USB connection"
                        className="cursor-pointer rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${isProbingLedger ? "animate-spin" : ""}`}
                        />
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
                          setActiveWalletMode("ledger");
                          setBalanceUsdc(ledgerStatus.balanceUsdc);
                          setShowLedgerConsole(false);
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
                        onClick={() => activateLedgerUsdcMutation.mutate()}
                        disabled={activateLedgerUsdcMutation.isPending}
                        className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-400 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:opacity-60"
                      >
                        {activateLedgerUsdcMutation.isPending ? (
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
                            <span className="text-slate-500">Mode:</span> Clear-Signed 2-Op Atomic
                            Split ($0 gas)
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : ledgerHwStatus === "app_closed" ? (
                  <div className="space-y-3">
                    <p className="text-xs leading-relaxed text-slate-300">
                      Your{" "}
                      <strong className="text-slate-100">{ledgerProductName ?? "Ledger"}</strong> is
                      plugged in! Unlock it with your PIN and open the{" "}
                      <strong className="text-amber-300">Stellar</strong> app on the device.
                    </p>
                    <button
                      type="button"
                      onClick={() => void probeLedgerHardware()}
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
                      Plug in your Ledger via USB, unlock it, open the Stellar app, and pair it
                      once. Chrome will remember it automatically afterwards.
                    </p>
                    <button
                      type="button"
                      onClick={() => connectLedgerMutation.mutate()}
                      disabled={connectLedgerMutation.isPending || !isWebHidSupported()}
                      className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-sky-400 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-300 disabled:opacity-50"
                    >
                      {connectLedgerMutation.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Cpu className="h-4 w-4" />
                      )}
                      {connectLedgerMutation.isPending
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
                  Give an AI assistant a capped spending allowance — enforced on-chain so it can
                  never overspend.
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
                          setActiveWalletMode("agent");
                          setBalanceUsdc(agentPolicy.remainingUsdc);
                          setShowLedgerConsole(false);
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
                      onChange={(e) => setBudgetTotalCap(e.target.value)}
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
                      onChange={(e) => setBudgetPerTxCap(e.target.value)}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => approveBudgetMutation.mutate()}
                  disabled={
                    approveBudgetMutation.isPending ||
                    ledgerHwStatus !== "ready" ||
                    !ledgerStatus?.hasUsdcTrustline
                  }
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-violet-400 px-3 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-violet-300 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {approveBudgetMutation.isPending ? (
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
      )}

      <main className="mx-auto max-w-6xl space-y-8 px-6 py-8">
        {errorBanner && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
          >
            {errorBanner}
          </div>
        )}

        {activeTab === "discover" && (
          <div className="space-y-5">
            {/* Compact Editorial Hero */}
            <section className="relative overflow-hidden rounded-2xl border border-slate-800/80 bg-gradient-to-br from-slate-900/90 via-slate-950 to-slate-950 px-6 py-6 sm:px-8 sm:py-7">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-amber-400/10 blur-3xl"
              />
              <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="max-w-2xl space-y-2.5">
                  <h2 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
                    Unlock original work in one tap.
                  </h2>
                  <p className="text-sm leading-relaxed text-slate-400">
                    No subscriptions, no logins, no waiting. Pay creators directly — every download
                    is invisibly autographed to you.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/80 px-3 py-1 text-slate-300">
                      <Fingerprint className="h-3.5 w-3.5 text-amber-400" />
                      1-tap Touch ID unlock
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/80 px-3 py-1 text-slate-300">
                      <Heart className="h-3.5 w-3.5 text-rose-400" />
                      98% to creators · 0% fee on tips
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/80 px-3 py-1 text-slate-300">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                      Download &amp; keep forever
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  {!activeWalletSummary ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (passkeySupported) {
                          startPasskeyMutation.mutate();
                        } else {
                          startDemoMutation.mutate(false);
                        }
                      }}
                      disabled={startPasskeyMutation.isPending || startDemoMutation.isPending}
                      className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-semibold text-slate-950 shadow-lg shadow-amber-400/10 transition hover:bg-amber-300 disabled:opacity-60"
                    >
                      <Fingerprint className="h-4 w-4" />
                      {startPasskeyMutation.isPending || startDemoMutation.isPending
                        ? "Setting up wallet…"
                        : "Get Started Free ($500 Testnet)"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setStudioSection("publish");
                        setActiveTab("studio");
                      }}
                      className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700/90 bg-slate-900/80 px-4 py-2.5 text-xs font-semibold text-slate-200 transition hover:border-amber-400/50 hover:text-amber-200"
                    >
                      <PenTool className="h-3.5 w-3.5 text-amber-400" />
                      Publish your work
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* Discovery Bar: Category Filter Pills + Live Search */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div
                role="tablist"
                aria-label="Filter by category"
                className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0"
              >
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "photo", label: "Photos" },
                    { id: "video", label: "Videos" },
                    { id: "audio", label: "Audio" },
                    { id: "writing", label: "Recipes & Essays" },
                    { id: "auction", label: "Auctions" },
                    { id: "api", label: "Agent APIs" },
                  ] as const
                ).map((cat) => {
                  const isActive = categoryFilter === cat.id;
                  const count = categoryCounts[cat.id];
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setCategoryFilter(cat.id)}
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                        isActive
                          ? "bg-slate-100 text-slate-950 shadow-sm"
                          : "border border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700 hover:text-slate-100"
                      }`}
                    >
                      <span>{cat.label}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                          isActive ? "bg-slate-950/15 text-slate-900" : "text-slate-500"
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search drops, creators…"
                  aria-label="Search drops and creators"
                  className="w-full rounded-xl border border-slate-800 bg-slate-900/70 py-2 pl-9 pr-8 text-xs text-slate-100 placeholder:text-slate-500 transition focus:border-amber-400/50 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-slate-400 hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === "studio" && (
          <div className="grid gap-6 lg:grid-cols-[230px_1fr] items-start">
            <aside className="space-y-3">
              <div className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-3 space-y-1">
                <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Creator Studio
                </div>
                <button
                  type="button"
                  onClick={() => setStudioSection("manage")}
                  className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                    studioSection === "manage"
                      ? "bg-slate-800 text-slate-50 shadow-sm"
                      : "text-slate-300 hover:bg-slate-800/60 hover:text-slate-100"
                  }`}
                >
                  <Layers className="h-4 w-4 text-emerald-400" />
                  Manage Drops
                </button>
                <button
                  type="button"
                  onClick={() => setStudioSection("publish")}
                  className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                    studioSection === "publish"
                      ? "bg-amber-400/15 text-amber-200 ring-1 ring-amber-400/30"
                      : "text-slate-300 hover:bg-slate-800/60 hover:text-slate-100"
                  }`}
                >
                  <PlusCircle className="h-4 w-4 text-amber-400" />
                  Publish New
                </button>
                <button
                  type="button"
                  onClick={() => setStudioSection("verify")}
                  className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                    studioSection === "verify"
                      ? "bg-sky-500/15 text-sky-200 ring-1 ring-sky-400/30"
                      : "text-slate-300 hover:bg-slate-800/60 hover:text-slate-100"
                  }`}
                >
                  <SearchCheck className="h-4 w-4 text-sky-400" />
                  Verify Leak
                </button>
              </div>

              <div className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-3.5 text-[11px] text-slate-400 space-y-1">
                <div className="font-semibold text-slate-200">Creator Economics</div>
                <p className="leading-relaxed">
                  You keep <strong className="text-emerald-300">98%</strong> of every sale and{" "}
                  <strong className="text-rose-300">100%</strong> of fan tips — settled directly to
                  your wallet.
                </p>
              </div>
            </aside>

            <div>
              {studioSection === "manage" ? (
                (() => {
                  const drops = studioQuery.data ?? [];
                  const totalEarnings = drops.reduce(
                    (sum, d) => sum + (Number(d.totalRevenueUsdc) || 0),
                    0,
                  );
                  const totalSales = drops.reduce((sum, d) => sum + d.salesCount, 0);
                  const liveCount = drops.filter((d) => !d.archived).length;
                  return (
                    <section className="space-y-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h2 className="text-lg font-semibold tracking-tight text-slate-50">
                            Your Drops &amp; Earnings
                          </h2>
                          <p className="text-xs text-slate-400">
                            Private analytics from your store — item titles stay hidden on-chain.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setStudioSection("publish")}
                          className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-amber-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-300"
                        >
                          <PlusCircle className="h-3.5 w-3.5" />
                          Publish New Drop
                        </button>
                      </div>

                      {/* Private Creator KPI Strip */}
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4">
                          <div className="text-[11px] font-medium text-slate-400">
                            Total Earnings
                          </div>
                          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-300">
                            {formatUsd(totalEarnings)}
                          </div>
                        </div>
                        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4">
                          <div className="text-[11px] font-medium text-slate-400">
                            Total Unlocks
                          </div>
                          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-100">
                            {totalSales}
                          </div>
                        </div>
                        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4">
                          <div className="text-[11px] font-medium text-slate-400">Live Drops</div>
                          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-300">
                            {liveCount}{" "}
                            <span className="text-xs font-normal text-slate-500">
                              / {drops.length} total
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Drop Management List */}
                      <div className="space-y-3">
                        {studioQuery.isLoading ? (
                          <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/40 py-12 text-xs text-slate-400">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Loading your drops…
                          </div>
                        ) : drops.length === 0 ? (
                          <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 py-12 text-center text-xs text-slate-400">
                            No drops published yet. Click <strong>Publish New Drop</strong> to get
                            started.
                          </div>
                        ) : (
                          drops.map((drop) => {
                            const isEditing = editingSlug === drop.slug;
                            const canEditPrice =
                              drop.pricing.type === "fixed" || drop.pricing.type === "pwyw";
                            return (
                              <div
                                key={drop.slug}
                                className={`rounded-2xl border p-4 transition ${
                                  drop.archived
                                    ? "border-slate-800/60 bg-slate-900/30 opacity-75"
                                    : "border-slate-800/90 bg-slate-900/60"
                                }`}
                              >
                                <div className="flex flex-wrap items-start justify-between gap-4">
                                  <div className="flex items-start gap-3 min-w-0 flex-1">
                                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-950 ring-1 ring-slate-800">
                                      <KindIcon kind={drop.kind} />
                                    </div>
                                    <div className="min-w-0 flex-1 space-y-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <h3 className="text-sm font-semibold text-slate-100">
                                          {drop.title}
                                        </h3>
                                        <span
                                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                            drop.archived
                                              ? "bg-slate-800 text-slate-400"
                                              : "bg-emerald-500/15 text-emerald-300"
                                          }`}
                                        >
                                          {drop.archived ? "Archived" : "Live"}
                                        </span>
                                        <span className="rounded-full bg-slate-800/80 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                                          {formatUsd(drop.currentPriceUsdc)}
                                        </span>
                                      </div>
                                      <p className="line-clamp-1 text-xs text-slate-400">
                                        {drop.summary}
                                      </p>
                                      <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] text-slate-500">
                                        <span>
                                          <strong className="font-mono text-slate-300">
                                            {drop.salesCount}
                                          </strong>{" "}
                                          {drop.salesCount === 1 ? "unlock" : "unlocks"}
                                        </span>
                                        <span>·</span>
                                        <span>
                                          Earned{" "}
                                          <strong className="font-mono text-emerald-300">
                                            {formatUsd(drop.totalRevenueUsdc)}
                                          </strong>
                                        </span>
                                        <span>·</span>
                                        <span className="capitalize">
                                          {drop.pricing.type === "pwyw"
                                            ? "Pay what you want"
                                            : drop.pricing.type === "dutch"
                                              ? "Price drop"
                                              : drop.pricing.type === "english_auction"
                                                ? "1-of-1 auction"
                                                : "Fixed price"}
                                        </span>
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex shrink-0 items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        isEditing ? setEditingSlug(null) : startEditingDrop(drop)
                                      }
                                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                      {isEditing ? "Close" : "Edit"}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={updateStudioItemMutation.isPending}
                                      title={
                                        drop.archived
                                          ? "Make visible again on Discover"
                                          : "Hide from Discover for new buyers (existing buyers keep lifetime access)"
                                      }
                                      onClick={() =>
                                        updateStudioItemMutation.mutate({
                                          slug: drop.slug,
                                          patch: { archived: !drop.archived },
                                        })
                                      }
                                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                                        drop.archived
                                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                                          : "border-slate-700 bg-slate-950/70 text-slate-300 hover:border-amber-400/40 hover:text-amber-200"
                                      }`}
                                    >
                                      {drop.archived ? (
                                        <>
                                          <Eye className="h-3.5 w-3.5" />
                                          Republish
                                        </>
                                      ) : (
                                        <>
                                          <Archive className="h-3.5 w-3.5" />
                                          Unpublish
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </div>

                                {isEditing && (
                                  <form
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      updateStudioItemMutation.mutate({
                                        slug: drop.slug,
                                        patch: {
                                          title: editTitle,
                                          summary: editSummary,
                                          ...(canEditPrice ? { priceUsdc: editPrice } : {}),
                                        },
                                      });
                                    }}
                                    className="mt-4 grid gap-3 border-t border-slate-800/80 pt-4 sm:grid-cols-2"
                                  >
                                    <div className="space-y-1">
                                      <label
                                        htmlFor={`edit-title-${drop.slug}`}
                                        className="text-[11px] font-medium text-slate-400"
                                      >
                                        Title
                                      </label>
                                      <input
                                        id={`edit-title-${drop.slug}`}
                                        required
                                        value={editTitle}
                                        onChange={(e) => setEditTitle(e.target.value)}
                                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                                      />
                                    </div>
                                    <div className="space-y-1">
                                      <label
                                        htmlFor={`edit-price-${drop.slug}`}
                                        className="text-[11px] font-medium text-slate-400"
                                      >
                                        {drop.pricing.type === "pwyw"
                                          ? "Minimum Price ($)"
                                          : "Price ($) — applies to future buyers"}
                                      </label>
                                      <input
                                        id={`edit-price-${drop.slug}`}
                                        disabled={!canEditPrice}
                                        value={editPrice}
                                        onChange={(e) => setEditPrice(e.target.value)}
                                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 disabled:opacity-50"
                                      />
                                    </div>
                                    <div className="space-y-1 sm:col-span-2">
                                      <label
                                        htmlFor={`edit-summary-${drop.slug}`}
                                        className="text-[11px] font-medium text-slate-400"
                                      >
                                        Public Summary
                                      </label>
                                      <input
                                        id={`edit-summary-${drop.slug}`}
                                        required
                                        value={editSummary}
                                        onChange={(e) => setEditSummary(e.target.value)}
                                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                                      />
                                    </div>
                                    <div className="flex items-center justify-between sm:col-span-2">
                                      <span className="text-[11px] text-slate-500">
                                        Existing buyers always keep lifetime access to their
                                        autographed copy.
                                      </span>
                                      <div className="flex items-center gap-2">
                                        <button
                                          type="button"
                                          onClick={() => setEditingSlug(null)}
                                          className="cursor-pointer rounded-xl border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                                        >
                                          Cancel
                                        </button>
                                        <button
                                          type="submit"
                                          disabled={updateStudioItemMutation.isPending}
                                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-slate-100 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-white disabled:opacity-60"
                                        >
                                          {updateStudioItemMutation.isPending && (
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                          )}
                                          Save Changes
                                        </button>
                                      </div>
                                    </div>
                                  </form>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </section>
                  );
                })()
              ) : studioSection === "publish" ? (
                <section className="rounded-3xl border border-slate-800/90 bg-slate-900/60 p-6 space-y-5">
                  <div>
                    <h3 className="text-lg font-semibold tracking-tight text-slate-50">
                      Publish a New Drop
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Upload a photo, video, audio track, recipe, or API dataset. Every buyer
                      receives a uniquely autographed copy automatically.
                    </p>
                  </div>

                  <form onSubmit={handlePublishSubmit} className="grid gap-5 md:grid-cols-2">
                    <div className="space-y-1.5">
                      <label htmlFor="studio-title" className="text-xs font-medium text-slate-300">
                        Title
                      </label>
                      <input
                        id="studio-title"
                        required
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="e.g. Midnight Tokyo Street Photo (RAW)"
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs text-slate-100 placeholder:text-slate-500"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="studio-creator"
                        className="text-xs font-medium text-slate-300"
                      >
                        Creator Name
                      </label>
                      <input
                        id="studio-creator"
                        value={creatorName}
                        onChange={(e) => setCreatorName(e.target.value)}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs text-slate-100"
                      />
                    </div>

                    <div className="space-y-1.5 md:col-span-2">
                      <label
                        htmlFor="studio-summary"
                        className="text-xs font-medium text-slate-300"
                      >
                        Public Teaser Summary
                      </label>
                      <input
                        id="studio-summary"
                        required
                        value={summary}
                        onChange={(e) => setSummary(e.target.value)}
                        placeholder="A short hook buyers see before unlocking…"
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs text-slate-100 placeholder:text-slate-500"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3 md:col-span-2">
                      <div className="space-y-1.5">
                        <label htmlFor="studio-kind" className="text-xs font-medium text-slate-300">
                          Format
                        </label>
                        <select
                          id="studio-kind"
                          value={kind}
                          onChange={(e) =>
                            setKind(
                              e.target.value as
                                | "photo"
                                | "video"
                                | "audio"
                                | "recipe"
                                | "essay"
                                | "dataset",
                            )
                          }
                          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs text-slate-100"
                        >
                          <option value="photo">Photo (PNG / JPEG)</option>
                          <option value="video">Video (MP4 / MOV / WebM)</option>
                          <option value="audio">Audio (WAV / MP3 / M4A)</option>
                          <option value="recipe">Recipe (Markdown)</option>
                          <option value="essay">Essay / Story</option>
                          <option value="dataset">JSON Dataset / API</option>
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="studio-access"
                          className="text-xs font-medium text-slate-300"
                        >
                          Access License
                        </label>
                        <select
                          id="studio-access"
                          value={accessMode}
                          onChange={(e) =>
                            setAccessMode(e.target.value as "unlock_once" | "pay_per_call")
                          }
                          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs text-slate-100"
                        >
                          <option value="unlock_once">Buy Once · Keep Forever</option>
                          <option value="pay_per_call">Pay Per Call (API)</option>
                        </select>
                      </div>
                    </div>

                    {/* Visual Plain-English Pricing Model Cards */}
                    <div className="space-y-2 md:col-span-2">
                      <div className="text-xs font-medium text-slate-300">Pricing Style</div>
                      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                        {(
                          [
                            {
                              id: "fixed",
                              title: "Fixed Price",
                              desc: "Simple one-tap unlock",
                            },
                            {
                              id: "pwyw",
                              title: "Pay What You Want",
                              desc: "Minimum + 0%-fee fan tip",
                            },
                            {
                              id: "dutch",
                              title: "Price Drop",
                              desc: "Starts high, drops on a timer",
                            },
                            {
                              id: "english_auction",
                              title: "1-of-1 Auction",
                              desc: "Highest bidder wins exclusive",
                            },
                          ] as const
                        ).map((opt) => {
                          const selected = pricingType === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setPricingType(opt.id)}
                              className={`cursor-pointer rounded-2xl border p-3 text-left transition ${
                                selected
                                  ? "border-amber-400/60 bg-amber-400/10 ring-1 ring-amber-400/30"
                                  : "border-slate-800 bg-slate-950/60 hover:border-slate-700"
                              }`}
                            >
                              <div
                                className={`text-xs font-semibold ${
                                  selected ? "text-amber-200" : "text-slate-200"
                                }`}
                              >
                                {opt.title}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-400">{opt.desc}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div
                      className={`grid gap-3 md:col-span-2 ${
                        pricingType === "dutch" ? "grid-cols-2 md:grid-cols-4" : "grid-cols-3"
                      }`}
                    >
                      <div className="space-y-1.5">
                        <label
                          htmlFor="studio-price"
                          className="text-xs font-medium text-slate-300"
                        >
                          {pricingType === "dutch"
                            ? "Starting Price ($)"
                            : pricingType === "english_auction"
                              ? "Reserve Price ($)"
                              : pricingType === "pwyw"
                                ? "Minimum Price ($)"
                                : "Price ($)"}
                        </label>
                        <input
                          id="studio-price"
                          required
                          value={priceUsdc}
                          onChange={(e) => setPriceUsdc(e.target.value)}
                          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                        />
                      </div>
                      {pricingType === "pwyw" && (
                        <div className="space-y-1.5">
                          <label
                            htmlFor="studio-suggested"
                            className="text-xs font-medium text-slate-300"
                          >
                            Suggested Total ($)
                          </label>
                          <input
                            id="studio-suggested"
                            required
                            value={suggestedPriceUsdc}
                            onChange={(e) => setSuggestedPriceUsdc(e.target.value)}
                            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                          />
                        </div>
                      )}
                      {pricingType === "english_auction" && (
                        <>
                          <div className="space-y-1.5">
                            <label
                              htmlFor="studio-inc"
                              className="text-xs font-medium text-slate-300"
                            >
                              Min Bid Increment ($)
                            </label>
                            <input
                              id="studio-inc"
                              required
                              value={auctionMinIncrement}
                              onChange={(e) => setAuctionMinIncrement(e.target.value)}
                              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label
                              htmlFor="studio-dur"
                              className="text-xs font-medium text-slate-300"
                            >
                              Auction Duration
                            </label>
                            <select
                              id="studio-dur"
                              value={auctionDurationSec}
                              onChange={(e) => setAuctionDurationSec(e.target.value)}
                              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                            >
                              <option value="60">60 seconds (Live Demo)</option>
                              <option value="300">5 minutes</option>
                              <option value="3600">1 hour</option>
                              <option value="86400">24 hours</option>
                            </select>
                          </div>
                        </>
                      )}
                      {pricingType === "dutch" && (
                        <>
                          <div className="space-y-1.5">
                            <label
                              htmlFor="studio-floor"
                              className="text-xs font-medium text-slate-300"
                            >
                              Lowest Price ($)
                            </label>
                            <input
                              id="studio-floor"
                              required
                              value={floorPriceUsdc}
                              onChange={(e) => setFloorPriceUsdc(e.target.value)}
                              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label
                              htmlFor="studio-drop"
                              className="text-xs font-medium text-slate-300"
                            >
                              Drop Amount ($)
                            </label>
                            <input
                              id="studio-drop"
                              required
                              value={dropPerHourUsdc}
                              onChange={(e) => setDropPerHourUsdc(e.target.value)}
                              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label
                              htmlFor="studio-interval"
                              className="text-xs font-medium text-slate-300"
                            >
                              Drop Every
                            </label>
                            <select
                              id="studio-interval"
                              value={dutchIntervalSec}
                              onChange={(e) => setDutchIntervalSec(e.target.value)}
                              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                            >
                              <option value="10">10 seconds (Live Demo)</option>
                              <option value="60">1 minute</option>
                              <option value="900">15 minutes</option>
                              <option value="3600">1 hour</option>
                              <option value="86400">24 hours</option>
                            </select>
                          </div>
                        </>
                      )}
                    </div>

                    {kind === "photo" || kind === "video" || kind === "audio" ? (
                      <div className="space-y-1.5 md:col-span-2">
                        <label htmlFor="studio-file" className="text-xs font-medium text-slate-300">
                          {kind === "video"
                            ? "Master Video File (MP4 / MOV / WebM)"
                            : kind === "audio"
                              ? "Master Audio File (WAV / MP3 / M4A)"
                              : "Master Image File (PNG / JPEG)"}
                        </label>
                        <input
                          id="studio-file"
                          type="file"
                          required
                          accept={
                            kind === "video"
                              ? "video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
                              : kind === "audio"
                                ? "audio/wav,audio/mpeg,audio/mp4,audio/x-m4a,.wav,.mp3,.m4a"
                                : "image/png,image/jpeg"
                          }
                          onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs text-slate-300"
                        />
                      </div>
                    ) : (
                      <div className="space-y-1.5 md:col-span-2">
                        <label
                          htmlFor="studio-content"
                          className="text-xs font-medium text-slate-300"
                        >
                          Content Body
                        </label>
                        <textarea
                          id="studio-content"
                          required
                          rows={4}
                          value={contentText}
                          onChange={(e) => setContentText(e.target.value)}
                          placeholder="Paste your full secret recipe, essay, or JSON payload…"
                          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-xs text-slate-100"
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2.5 md:col-span-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setStudioSection("manage")}
                        className="cursor-pointer rounded-full border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={publishMutation.isPending}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-amber-400 px-5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-300 disabled:opacity-60"
                      >
                        {publishMutation.isPending && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        {publishMutation.isPending ? "Publishing…" : "Publish Drop"}
                      </button>
                    </div>
                  </form>
                </section>
              ) : (
                <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-200">
                      <SearchCheck className="h-4 w-4 text-sky-400" />
                      Forensic Autograph Leak Verifier (“Who Dun It?”)
                    </h3>
                    <span className="text-xs text-slate-400">
                      Survives EXIF stripping &amp; JPEG re-compression
                    </span>
                  </div>

                  <p className="mb-4 text-xs text-slate-400">
                    Drop any unlocked Photo (PNG/JPEG), Video (MP4/MOV/WebM), or Audio (WAV/MP3/M4A)
                    — even after re-exporting or stripping metadata — to extract the hidden 64-bit
                    watermark and trace it back to the buyer&apos;s Stellar transaction.
                  </p>

                  <label
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files[0];
                      if (file) verifyMutation.mutate(file);
                    }}
                    className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-700 bg-slate-950/70 px-6 py-7 text-center transition hover:border-sky-400/60 hover:bg-slate-950"
                  >
                    {verifyMutation.isPending ? (
                      <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
                    ) : (
                      <Upload className="h-6 w-6 text-slate-400" />
                    )}
                    <span className="text-xs font-medium text-slate-200">
                      {verifyMutation.isPending
                        ? "Running forensic watermark extraction (DCT / FFT / 64-bit A/B)…"
                        : "Drop a Photo (PNG/JPEG), Video (MP4/MOV), or Audio (WAV/MP3) to trace the buyer"}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm,audio/wav,audio/mpeg,audio/mp4,audio/x-m4a,.mp4,.mov,.webm,.wav,.mp3,.m4a"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) verifyMutation.mutate(file);
                      }}
                    />
                  </label>

                  {verifyResult && (
                    <div
                      className={`mt-4 rounded-xl border p-4 font-mono text-xs ${
                        verifyResult.detected
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
                          : "border-slate-700 bg-slate-950 text-slate-300"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">
                          {verifyResult.detected
                            ? `AUTOGRAPH DETECTED (${(verifyResult.mediaType ?? "image").toUpperCase()}) • ID: ${verifyResult.autographId}`
                            : "No valid ink402 perceptual autograph detected"}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          Confidence: {(verifyResult.confidence * 100).toFixed(1)}% •{" "}
                          {verifyResult.mediaType === "video"
                            ? `${verifyResult.blocksSampled} A/B segments`
                            : `CRC-16: ${verifyResult.crcValid ? "VALID" : "FAIL"} • ${verifyResult.blocksSampled} blocks`}
                        </span>
                      </div>
                      {verifyResult.variantSequence && (
                        <div className="mt-2 truncate text-[10px] text-violet-300">
                          64-bit A/B Sequence: {verifyResult.variantSequence}
                        </div>
                      )}

                      {verifyResult.matchedPurchase && (
                        <div className="mt-3 space-y-1 border-t border-emerald-500/20 pt-3 text-[11px]">
                          <div>
                            <span className="text-slate-400">Item:</span>{" "}
                            {verifyResult.matchedPurchase.itemSlug}
                          </div>
                          <div className="truncate">
                            <span className="text-slate-400">Buyer (Leaker) Address:</span>{" "}
                            <span className="text-amber-300">
                              {verifyResult.matchedPurchase.buyerAddress}
                            </span>
                          </div>
                          <div className="truncate">
                            <span className="text-slate-400">Stellar Tx Hash:</span>{" "}
                            {verifyResult.matchedPurchase.txHash}
                          </div>
                          {verifyResult.explorerUrl && (
                            <a
                              href={verifyResult.explorerUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 inline-flex items-center gap-1 text-sky-400 underline hover:text-sky-300"
                            >
                              Verify On-Chain Purchase on Stellar Expert
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>
        )}

        {activeTab === "discover" &&
          (filteredCatalog.length === 0 ? (
            <section className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 px-6 py-14 text-center">
              <Search className="h-6 w-6 text-slate-500" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-200">No matching drops yet</p>
                <p className="text-xs text-slate-400">
                  Try clearing your search or switching to another category.
                </p>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter("all");
                    setSearchQuery("");
                  }}
                  className="cursor-pointer rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-600"
                >
                  Show all drops
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStudioSection("publish");
                    setActiveTab("studio");
                  }}
                  className="cursor-pointer rounded-xl bg-amber-400 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300"
                >
                  Publish one in Studio
                </button>
              </div>
            </section>
          ) : (
            <section className="grid gap-6 md:grid-cols-3">
              {filteredCatalog.map((item) => {
                const unlocked = unlockedMap[item.slug];
                const isAutoLoadingOwned =
                  item.accessMode === "unlock_once" &&
                  Boolean(entitlements[item.slug]) &&
                  !unlocked;
                const livePriceUsdc =
                  item.pricing.type === "dutch"
                    ? calculateCurrentPriceUsdc(item.pricing, new Date(nowMs))
                    : item.currentPriceUsdc;
                let dutchNote: string | null = null;
                if (item.pricing.type === "dutch" && !unlocked) {
                  const atFloor = Number(livePriceUsdc) <= Number(item.pricing.floorPriceUsdc);
                  if (atFloor) {
                    dutchNote = `Lowest price reached · ${formatUsd(item.pricing.floorPriceUsdc)}`;
                  } else {
                    const intervalSec = item.pricing.intervalSeconds ?? 3600;
                    const elapsedSec = Math.max(
                      0,
                      Math.floor((nowMs - new Date(item.pricing.startedAtIso).getTime()) / 1000),
                    );
                    const remSec = intervalSec - (elapsedSec % intervalSec);
                    const remLabel =
                      remSec >= 3600
                        ? `${Math.ceil(remSec / 60)}m`
                        : remSec >= 60
                          ? `${Math.floor(remSec / 60)}m ${remSec % 60}s`
                          : `${remSec}s`;
                    dutchNote = `Drops ${formatUsd(item.pricing.dropPerHourUsdc)} in ${remLabel}`;
                  }
                }
                const previewImage =
                  typeof item.previewPayload.previewDataUri === "string"
                    ? item.previewPayload.previewDataUri
                    : null;
                const teaser =
                  typeof item.previewPayload.teaser === "string"
                    ? item.previewPayload.teaser
                    : null;
                const isOwned = Boolean(item.unlocked || unlocked);
                const effectiveTip = getEffectiveTipUsdc(item, tipBySlug);
                const tipNumber = Number(effectiveTip);
                const totalWithTip =
                  Number(livePriceUsdc) + (Number.isFinite(tipNumber) ? tipNumber : 0);
                const showTipPicker =
                  tipOpenBySlug[item.slug] !== undefined
                    ? Boolean(tipOpenBySlug[item.slug])
                    : item.pricing.type === "pwyw" || tipNumber > 0;
                const showReceipt = devMode || Boolean(receiptOpenBySlug[item.slug]);

                return (
                  <article
                    key={item.id}
                    className="group flex flex-col overflow-hidden rounded-3xl border border-slate-800/80 bg-slate-900/50 shadow-lg shadow-black/25 transition duration-300 hover:-translate-y-0.5 hover:border-slate-700/90 hover:bg-slate-900/75 hover:shadow-xl hover:shadow-black/40"
                  >
                    {/* Visual-First Edge-to-Edge Media Stage */}
                    <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-950">
                      {/* Top-Left Category Glass Pill */}
                      <span className="pointer-events-none absolute left-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-slate-950/70 px-2.5 py-1 text-[11px] font-medium capitalize text-slate-200 backdrop-blur-md">
                        <KindIcon kind={item.kind} />
                        {item.kind}
                      </span>

                      {/* Top-Right Price / Owned Glass Pill */}
                      {item.unlocked || unlocked ? (
                        <span className="pointer-events-none absolute right-3 top-3 z-10 inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 backdrop-blur-md">
                          <CheckCircle2 className="h-3 w-3" />
                          Owned
                        </span>
                      ) : (
                        <span className="pointer-events-none absolute right-3 top-3 z-10 rounded-full border border-white/10 bg-slate-950/75 px-3 py-1 font-mono text-xs font-semibold tabular-nums text-amber-300 backdrop-blur-md">
                          {item.pricing.type === "pwyw"
                            ? `From ${formatUsd(livePriceUsdc)}`
                            : formatUsd(livePriceUsdc)}
                        </span>
                      )}

                      {/* Live Dutch Price-Drop Pill (bottom-left of media stage) */}
                      {dutchNote && !unlocked && (
                        <span className="pointer-events-none absolute bottom-3 left-3 z-10 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-slate-950/80 px-2.5 py-1 font-mono text-[11px] font-medium text-amber-200 backdrop-blur-md">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
                          {dutchNote}
                        </span>
                      )}

                      {/* Stage Content */}
                      {isAutoLoadingOwned ? (
                        <div className="flex h-full w-full items-center justify-center gap-2 bg-slate-950 text-xs text-emerald-300">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Loading your copy…
                        </div>
                      ) : unlocked ? (
                        item.kind === "photo" ? (
                          <img
                            src={
                              unlocked.content.startsWith("data:")
                                ? unlocked.content
                                : `data:image/svg+xml;utf8,${encodeURIComponent(unlocked.content)}`
                            }
                            alt={item.title}
                            className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.02]"
                          />
                        ) : item.kind === "video" ? (
                          <video
                            src={unlocked.content}
                            controls
                            playsInline
                            className="h-full w-full bg-black object-contain"
                          >
                            <track kind="captions" />
                          </video>
                        ) : item.kind === "audio" ? (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-gradient-to-br from-rose-950/50 via-slate-950 to-amber-950/30 px-5 pt-8">
                            <div className="flex items-end gap-1 h-7">
                              {[45, 85, 60, 100, 70, 90, 50, 75, 40].map((h) => (
                                <span
                                  key={h}
                                  style={{ height: `${h}%` }}
                                  className="w-1 rounded-full bg-rose-400/80"
                                />
                              ))}
                            </div>
                            <audio src={unlocked.content} controls className="w-full h-9">
                              <track kind="captions" />
                            </audio>
                          </div>
                        ) : (
                          <pre className="h-full w-full overflow-auto bg-slate-950 px-5 pb-4 pt-12 font-mono text-[11px] leading-relaxed text-slate-200 whitespace-pre-wrap">
                            {unlocked.content}
                          </pre>
                        )
                      ) : previewImage ? (
                        <img
                          src={previewImage}
                          alt={item.title}
                          className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                        />
                      ) : item.kind === "video" ? (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-gradient-to-br from-violet-950/60 via-slate-950 to-slate-950">
                          <div className="flex h-12 w-12 items-center justify-center rounded-full border border-violet-400/30 bg-violet-500/15 text-violet-200 shadow-lg shadow-violet-950/50 transition group-hover:scale-105 group-hover:bg-violet-500/25">
                            <Play className="ml-0.5 h-5 w-5 fill-current" />
                          </div>
                          <span className="text-[11px] font-medium text-violet-200/70">
                            Original Master Video
                          </span>
                        </div>
                      ) : item.kind === "audio" ? (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-gradient-to-br from-rose-950/50 via-slate-950 to-amber-950/25">
                          <div className="flex items-end gap-1.5 h-10">
                            {[35, 70, 50, 95, 65, 100, 55, 80, 45, 75, 40].map((h) => (
                              <span
                                key={h}
                                style={{ height: `${h}%` }}
                                className="w-1.5 rounded-full bg-gradient-to-t from-rose-500/60 to-amber-300/80 transition group-hover:opacity-100 opacity-80"
                              />
                            ))}
                          </div>
                          <span className="text-[11px] font-medium text-rose-200/70">
                            Lossless Studio Audio
                          </span>
                        </div>
                      ) : teaser ? (
                        <div className="relative flex h-full w-full flex-col justify-center bg-gradient-to-br from-amber-950/25 via-slate-950 to-slate-950 px-6 pt-8">
                          <p className="line-clamp-4 font-serif text-sm italic leading-relaxed text-slate-300/90">
                            “{teaser}”
                          </p>
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-slate-950 to-transparent"
                          />
                        </div>
                      ) : item.kind === "dataset" ? (
                        <div className="relative h-full w-full bg-slate-950 px-5 pt-11">
                          <pre className="overflow-hidden font-mono text-[10px] leading-relaxed text-emerald-300/75">
                            {JSON.stringify(item.previewPayload.sampleSchema, null, 2)}
                          </pre>
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-slate-950 to-transparent"
                          />
                        </div>
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-slate-950 text-slate-600">
                          <KindIcon kind={item.kind} />
                        </div>
                      )}
                    </div>

                    {/* Card Body */}
                    <div className="flex flex-1 flex-col justify-between p-5">
                      <div className="space-y-2">
                        <div>
                          <h3 className="text-[15px] font-semibold leading-snug tracking-tight text-slate-50">
                            {item.title}
                          </h3>
                          <p className="mt-0.5 text-xs text-slate-400">by {item.creatorName}</p>
                        </div>

                        <p className="line-clamp-2 text-xs leading-relaxed text-slate-400">
                          {item.summary}
                        </p>

                        {/* Collapsible Receipt & Provenance on Unlocked Cards */}
                        {unlocked?.autograph && (
                          <div className="pt-2">
                            <button
                              type="button"
                              onClick={() =>
                                setReceiptOpenBySlug((prev) => ({
                                  ...prev,
                                  [item.slug]: !prev[item.slug],
                                }))
                              }
                              className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-1.5 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/10"
                            >
                              <span className="inline-flex items-center gap-1.5">
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Autographed to you · Receipt
                              </span>
                              <ChevronDown
                                className={`h-3.5 w-3.5 transition-transform ${
                                  showReceipt ? "rotate-180" : ""
                                }`}
                              />
                            </button>

                            {showReceipt && (
                              <div className="mt-2 space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/90 p-3 font-mono text-[10px] text-slate-400">
                                <div className="flex items-center justify-between gap-2 text-amber-300">
                                  <span>ID: {unlocked.autograph.autographId.slice(0, 14)}…</span>
                                  {unlocked.receipt?.explorerUrl && (
                                    <a
                                      href={unlocked.receipt.explorerUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                                    >
                                      Proof
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                  )}
                                </div>
                                <div className="truncate">
                                  Orig: {unlocked.autograph.originalSha256}
                                </div>
                                <div className="truncate">
                                  Copy: {unlocked.autograph.autographedSha256}
                                </div>
                                {unlocked.receipt?.split && (
                                  <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 pt-1.5 text-violet-300">
                                    <span className="truncate">
                                      Creator {formatUsd(unlocked.receipt.split.creatorAmountUsdc)}
                                      {Number(unlocked.receipt.split.tipUsdc) > 0
                                        ? ` (incl. ${formatUsd(unlocked.receipt.split.tipUsdc)} tip)`
                                        : ""}{" "}
                                      · Fee {formatUsd(unlocked.receipt.split.feeAmountUsdc)}
                                    </span>
                                    <a
                                      href={unlocked.receipt.split.splitterExplorerUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex shrink-0 items-center gap-1 hover:underline"
                                    >
                                      Splitter
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Card Footer Actions */}
                      {item.pricing.type === "english_auction" && !unlocked ? (
                        (() => {
                          const a = auctionMap[item.slug];
                          const endMs = a
                            ? a.endTimestamp * 1000
                            : new Date(item.pricing.endsAtIso).getTime();
                          const remSec = Math.max(0, Math.ceil((endMs - nowMs) / 1000));
                          const isEnded = remSec === 0;
                          const minBid = a?.nextMinBidUsdc ?? item.pricing.reservePriceUsdc;
                          const bidInput = bidAmountBySlug[item.slug] ?? minBid;
                          const isLeader = Boolean(
                            a?.highestBidder && a.highestBidder === activeAddress,
                          );
                          return (
                            <div className="mt-4 space-y-3 rounded-2xl border border-amber-400/25 bg-amber-400/5 p-3.5">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300">
                                  <Gavel className="h-3.5 w-3.5" />
                                  1-of-1 Exclusive
                                </span>
                                <span className="font-mono font-medium text-amber-200 tabular-nums">
                                  {a?.settled ? "Settled" : isEnded ? "Ended" : `${remSec}s left`}
                                </span>
                              </div>

                              <div className="flex items-baseline justify-between">
                                <div>
                                  <div className="text-[10px] uppercase tracking-wider text-slate-500">
                                    {a && a.bidCount > 0 ? "Current Bid" : "Reserve"}
                                  </div>
                                  <div className="font-mono text-base font-semibold tabular-nums text-slate-100">
                                    {a && a.bidCount > 0
                                      ? formatUsd(a.highestBidUsdc)
                                      : formatUsd(item.pricing.reservePriceUsdc)}
                                  </div>
                                </div>
                                <div className="text-right text-[11px]">
                                  <div className="text-slate-400">{a?.bidCount ?? 0} bids</div>
                                  {a?.highestBidder && (
                                    <div
                                      className={
                                        isLeader
                                          ? "font-semibold text-emerald-300"
                                          : "font-mono text-[10px] text-slate-500"
                                      }
                                    >
                                      {isLeader
                                        ? "You’re winning"
                                        : `${a.highestBidder.slice(0, 5)}…${a.highestBidder.slice(-4)}`}
                                    </div>
                                  )}
                                </div>
                              </div>

                              {!isEnded && !a?.settled ? (
                                <div className="flex items-center gap-2">
                                  <div className="relative w-24">
                                    <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-xs text-slate-500">
                                      $
                                    </span>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      aria-label={`Bid amount in USD for ${item.title}`}
                                      value={bidInput}
                                      onChange={(e) =>
                                        setBidAmountBySlug((prev) => ({
                                          ...prev,
                                          [item.slug]: e.target.value.replace(/[^0-9.]/g, ""),
                                        }))
                                      }
                                      className="w-full rounded-xl border border-amber-400/30 bg-slate-950 py-2 pl-6 pr-2 font-mono text-xs text-amber-100"
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      bidMutation.mutate({ slug: item.slug, amountUsdc: bidInput })
                                    }
                                    disabled={biddingSlug === item.slug}
                                    className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-300 disabled:opacity-60"
                                  >
                                    {biddingSlug === item.slug ? (
                                      <>
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        Placing bid…
                                      </>
                                    ) : (
                                      <>Place Bid</>
                                    )}
                                  </button>
                                </div>
                              ) : !a?.settled ? (
                                <button
                                  type="button"
                                  onClick={() => settleAuctionMutation.mutate(item)}
                                  disabled={biddingSlug === item.slug}
                                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-400 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:opacity-60"
                                >
                                  {biddingSlug === item.slug ? (
                                    <>
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      Settling…
                                    </>
                                  ) : (
                                    "Claim Exclusive Master"
                                  )}
                                </button>
                              ) : (
                                <div className="text-[11px] text-slate-400">
                                  Awarded to{" "}
                                  <span className="font-mono text-amber-200">
                                    {a.highestBidder?.slice(0, 6)}…{a.highestBidder?.slice(-4)}
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })()
                      ) : (
                        <div className="mt-5 space-y-3">
                          {/* Progressive Disclosure Tip Bar */}
                          {(!isOwned || item.accessMode === "pay_per_call") &&
                            (showTipPicker ? (
                              <div className="space-y-2 rounded-2xl border border-slate-800/90 bg-slate-950/70 p-3">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="inline-flex items-center gap-1 font-medium text-rose-300">
                                    <Heart className="h-3 w-3" />
                                    {item.pricing.type === "pwyw"
                                      ? `Pay what you want · min ${formatUsd(item.currentPriceUsdc)}`
                                      : "Add a tip · 100% to creator"}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTipBySlug((prev) => ({ ...prev, [item.slug]: "0" }));
                                      setTipOpenBySlug((prev) => ({
                                        ...prev,
                                        [item.slug]: false,
                                      }));
                                    }}
                                    className="cursor-pointer text-[10px] text-slate-500 hover:text-slate-300"
                                  >
                                    Hide
                                  </button>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {["0", "0.50", "1.00", "5.00"].map((preset) => {
                                    const isSelected = Number(effectiveTip) === Number(preset);
                                    return (
                                      <button
                                        key={preset}
                                        type="button"
                                        onClick={() =>
                                          setTipBySlug((prev) => ({
                                            ...prev,
                                            [item.slug]: preset,
                                          }))
                                        }
                                        className={`cursor-pointer rounded-lg px-2 py-1 font-mono text-[11px] font-medium transition ${
                                          isSelected
                                            ? "bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/40"
                                            : "bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                                        }`}
                                      >
                                        {preset === "0" ? "$0" : `+$${Number(preset)}`}
                                      </button>
                                    );
                                  })}
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    aria-label={`Custom tip in USD for ${item.title}`}
                                    placeholder="Other"
                                    value={tipBySlug[item.slug] ?? ""}
                                    onChange={(e) => {
                                      const val = e.target.value.replace(/[^0-9.]/g, "");
                                      setTipBySlug((prev) => ({ ...prev, [item.slug]: val }));
                                    }}
                                    className="w-16 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-200 placeholder:text-slate-500"
                                  />
                                </div>
                              </div>
                            ) : (
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTipOpenBySlug((prev) => ({ ...prev, [item.slug]: true }))
                                  }
                                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-slate-500 transition hover:text-rose-300"
                                >
                                  <Heart className="h-3 w-3" />
                                  Add a tip
                                </button>
                              </div>
                            ))}

                          {/* Primary Apple-Clean CTA Button */}
                          <div className="flex items-center gap-2">
                            {unlocked && item.accessMode === "unlock_once" ? (
                              <button
                                type="button"
                                onClick={() => handleDownload(item, unlocked)}
                                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-full bg-emerald-500/15 px-4 py-2.5 text-xs font-semibold text-emerald-200 ring-1 ring-emerald-500/35 transition hover:bg-emerald-500/25"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Download Copy
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => unlockMutation.mutate(item)}
                                  disabled={unlockMutation.isPending || isAutoLoadingOwned}
                                  className={`inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold transition disabled:opacity-60 ${
                                    item.unlocked
                                      ? "bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/35 hover:bg-emerald-500/25"
                                      : "bg-slate-50 text-slate-950 shadow-sm hover:bg-white"
                                  }`}
                                >
                                  {unlockingSlug === item.slug ? (
                                    <>
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      {item.unlocked ? "Opening copy…" : "Unlocking…"}
                                    </>
                                  ) : (
                                    <>
                                      {item.unlocked ? (
                                        <Unlock className="h-3.5 w-3.5" />
                                      ) : (
                                        <Lock className="h-3.5 w-3.5" />
                                      )}
                                      {item.accessMode === "pay_per_call"
                                        ? `Run Query · ${formatUsd(totalWithTip)}`
                                        : item.unlocked
                                          ? "Open Your Copy"
                                          : `Unlock · ${formatUsd(totalWithTip)}`}
                                    </>
                                  )}
                                </button>

                                {unlocked && (
                                  <button
                                    type="button"
                                    onClick={() => handleDownload(item, unlocked)}
                                    className="inline-flex cursor-pointer items-center justify-center rounded-full border border-slate-700 bg-slate-800 p-2.5 text-slate-200 transition hover:bg-slate-700"
                                    title="Download autographed copy"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </section>
          ))}

        {devMode && (
          <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-200">
                <Terminal className="h-4 w-4 text-amber-400" />
                Live HTTP 402 &amp; Stellar Settlement Inspector
              </h3>
              <span className="text-xs text-slate-500">{traces.length} events</span>
            </div>

            {traces.length === 0 ? (
              <p className="text-xs text-slate-500">
                Click “Try Live Demo” and unlock an item to inspect the raw HTTP 402 headers and
                settlement receipts here.
              </p>
            ) : (
              <div className="space-y-2.5">
                {traces.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 font-bold ${
                            entry.status === 402
                              ? "bg-amber-400/20 text-amber-300"
                              : "bg-emerald-500/20 text-emerald-300"
                          }`}
                        >
                          {entry.status}
                        </span>
                        <span className="text-slate-200">{entry.step}</span>
                      </div>
                      <span className="text-[11px] text-slate-500">{entry.timestamp}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-slate-400">{entry.summary}</p>
                      {entry.explorerUrl && (
                        <a
                          href={entry.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-sky-400 underline hover:text-sky-300"
                        >
                          View on Stellar Expert
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
