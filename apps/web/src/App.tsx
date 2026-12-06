import type { CatalogItemPreview, DemoAccountResponse } from "@ink402/shared";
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
import { Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccountModal } from "./components/AccountModal.js";
import { CatalogCard } from "./components/CatalogCard.js";
import { CreatorStudio } from "./components/CreatorStudio.js";
import { SafeCreationProgress } from "./components/DelightProgress.js";
import { DevInspectorDrawer } from "./components/DevInspectorDrawer.js";
import { DevicesModal } from "./components/DevicesModal.js";
import { DiscoverHero } from "./components/DiscoverHero.js";
import { HardwareVaultDrawer } from "./components/HardwareVaultDrawer.js";
import { MediaLightboxModal } from "./components/MediaLightboxModal.js";
import { Navbar } from "./components/Navbar.js";
import { PairDevicePage } from "./components/PairDevicePage.js";
import { RecoverWalletModal } from "./components/RecoverWalletModal.js";
import {
  type ActiveWalletSummary,
  type CategoryFilter,
  getEffectiveTipUsdc,
  type StudioSection,
  type WalletMode,
} from "./lib/format.js";
import {
  type ActivatedAgentSession,
  type AgentBudgetPolicy,
  activateLedgerTestnetUsdc,
  approveAgentBudgetWithLedger,
  type EnglishAuctionState,
  fetchAgentBudget,
  fetchCatalog,
  fetchDemoBalance,
  fetchEnglishAuction,
  fetchLedgerStatus,
  fetchMyProfile,
  fetchSplitterStatus,
  type HttpTraceEntry,
  type LedgerAccountStatus,
  type PasskeyWalletState,
  placeEnglishBid,
  provisionDemoAccount,
  provisionPasskeyWallet,
  type SafeCreationStage,
  settleEnglishAuctionApi,
  type UnlockResult,
  type UnlockStage,
  unlockItemWithX402,
} from "./lib/x402-client.js";

export function App() {
  const queryClient = useQueryClient();

  // Wallet & signer state
  const [demoAccount, setDemoAccount] = useState<DemoAccountResponse | null>(null);
  const [passkeyWallet, setPasskeyWallet] = useState<PasskeyWalletState | null>(null);
  const [passkeySupported, setPasskeySupported] = useState(false);
  const [viewerTarget, setViewerTarget] = useState<{
    item: CatalogItemPreview;
    unlocked: UnlockResult;
  } | null>(null);
  const [ledgerSigner, setLedgerSigner] = useState<LedgerWebHidSigner | null>(null);
  const [ledgerStatus, setLedgerStatus] = useState<LedgerAccountStatus | null>(null);
  const [ledgerHwStatus, setLedgerHwStatus] = useState<LedgerHardwareStatus>(() =>
    isWebHidSupported() ? "disconnected" : "unsupported",
  );
  const [ledgerProductName, setLedgerProductName] = useState<string | null>(null);
  const [isProbingLedger, setIsProbingLedger] = useState(false);
  const ledgerProbeInFlight = useRef(false);
  const [agentSession, setAgentSession] = useState<ActivatedAgentSession | null>(null);
  const [agentPolicy, setAgentPolicy] = useState<AgentBudgetPolicy | null>(null);
  const [activeWalletMode, setActiveWalletMode] = useState<WalletMode>("demo");
  const [budgetTotalCap, setBudgetTotalCap] = useState("5.00");
  const [budgetPerTxCap, setBudgetPerTxCap] = useState("0.60");
  const [balanceUsdc, setBalanceUsdc] = useState<string>("0.00");

  // Navigation, drawers & discovery state
  const [activeTab, setActiveTab] = useState<"discover" | "studio">("discover");
  const [studioSection, setStudioSection] = useState<StudioSection>("manage");
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [showLedgerConsole, setShowLedgerConsole] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showDevicesModal, setShowDevicesModal] = useState(false);
  const [showRecoverModal, setShowRecoverModal] = useState(false);
  const [pairCode, setPairCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("pair");
  });
  const [devMode, setDevMode] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Storefront entitlements, unlocked media, auctions, tips & dev traces
  const [entitlements, setEntitlements] = useState<Record<string, string>>({});
  const [unlockedMap, setUnlockedMap] = useState<Record<string, UnlockResult>>({});
  const [unlockingSlug, setUnlockingSlug] = useState<string | null>(null);
  const [unlockStage, setUnlockStage] = useState<UnlockStage | null>(null);
  const [safeCreationStage, setSafeCreationStage] = useState<SafeCreationStage | null>(null);
  const [auctionMap, setAuctionMap] = useState<Record<string, EnglishAuctionState>>({});
  const [biddingSlug, setBiddingSlug] = useState<string | null>(null);
  const [tipBySlug, setTipBySlug] = useState<Record<string, string>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [traces, setTraces] = useState<HttpTraceEntry[]>([]);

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

  const profileQuery = useQuery({
    queryKey: ["my-profile", activeAddress],
    queryFn: () => fetchMyProfile(activeAddress ?? undefined),
    staleTime: 15_000,
  });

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
    mutationFn: async () => {
      try {
        return await provisionPasskeyWallet((stage) => setSafeCreationStage(stage));
      } finally {
        setSafeCreationStage(null);
      }
    },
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

  const unlockMutation = useMutation({
    mutationFn: async (item: CatalogItemPreview) => {
      if (!signer || !activeAddress) {
        throw new Error("Connect a Passkey or Demo Testnet wallet first.");
      }
      setUnlockingSlug(item.slug);
      setUnlockStage("preparing");
      try {
        const selectedTip = getEffectiveTipUsdc(item, tipBySlug);
        const result = await unlockItemWithX402({
          slug: item.slug,
          signer,
          signerMode: activeSignerMode,
          existingEntitlementToken: entitlements[item.slug],
          knownOwned: item.unlocked,
          tipUsdc: selectedTip,
          onStage: (stage) => setUnlockStage(stage),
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
        setUnlockStage(null);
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

  const filteredCatalog = useMemo(() => {
    const items = catalogQuery.data ?? [];
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter === "owned" && !item.unlocked && !unlockedMap[item.slug]) return false;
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
  }, [catalogQuery.data, categoryFilter, searchQuery, unlockedMap]);

  const categoryCounts = useMemo<Record<CategoryFilter, number>>(() => {
    const items = catalogQuery.data ?? [];
    return {
      all: items.length,
      owned: items.filter((i) => Boolean(i.unlocked || unlockedMap[i.slug])).length,
      photo: items.filter((i) => i.kind === "photo").length,
      video: items.filter((i) => i.kind === "video").length,
      audio: items.filter((i) => i.kind === "audio").length,
      writing: items.filter((i) => i.kind === "recipe" || i.kind === "essay").length,
      api: items.filter((i) => i.kind === "dataset" || i.accessMode === "pay_per_call").length,
      auction: items.filter(
        (i) => i.pricing.type === "english_auction" || i.pricing.type === "dutch",
      ).length,
    };
  }, [catalogQuery.data, unlockedMap]);

  const activeWalletSummary = useMemo<ActiveWalletSummary | null>(() => {
    if (activeWalletMode === "passkey" && passkeyWallet) {
      return {
        label: "Touch ID",
        shortAddress: `${passkeyWallet.contractId.slice(0, 5)}…${passkeyWallet.contractId.slice(-4)}`,
        balance: balanceUsdc,
        accent: "amber",
      };
    }
    if (activeWalletMode === "ledger" && ledgerSigner) {
      return {
        label: "Ledger",
        shortAddress: `${ledgerSigner.address.slice(0, 5)}…${ledgerSigner.address.slice(-4)}`,
        balance: ledgerStatus?.balanceUsdc ?? balanceUsdc,
        accent: "sky",
      };
    }
    if (activeWalletMode === "agent" && agentSession) {
      return {
        label: "AI Agent",
        shortAddress: `${agentSession.agentAddress.slice(0, 5)}…${agentSession.agentAddress.slice(-4)}`,
        balance: agentPolicy?.remainingUsdc ?? balanceUsdc,
        accent: "violet",
      };
    }
    if (demoAccount) {
      return {
        label: "Demo Pocket",
        shortAddress: `${demoAccount.address.slice(0, 5)}…${demoAccount.address.slice(-4)}`,
        balance: balanceUsdc,
        accent: "emerald",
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

  if (pairCode) {
    return (
      <PairDevicePage
        code={pairCode}
        onPairedComplete={(wallet) => {
          setPasskeyWallet(wallet);
          setActiveWalletMode("passkey");
          setBalanceUsdc(wallet.balanceUsdc);
          setPairCode(null);
          window.history.replaceState({}, "", "/");
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        devMode={devMode}
        onToggleDevMode={() => setDevMode((v) => !v)}
        traceCount={traces.length}
        splitterData={splitterQuery.data}
        activeWalletSummary={activeWalletSummary}
        activeWalletMode={activeWalletMode}
        walletMenuOpen={walletMenuOpen}
        onWalletMenuOpenChange={setWalletMenuOpen}
        passkeySupported={passkeySupported}
        passkeyWallet={passkeyWallet}
        isProvisioningPasskey={startPasskeyMutation.isPending}
        onSelectPasskey={() => {
          if (passkeyWallet) {
            setActiveWalletMode("passkey");
            void fetchDemoBalance(passkeyWallet.contractId).then((bal) => setBalanceUsdc(bal));
          } else {
            startPasskeyMutation.mutate();
          }
        }}
        demoAccount={demoAccount}
        isProvisioningDemo={startDemoMutation.isPending}
        onSelectDemo={() => {
          if (demoAccount) {
            setActiveWalletMode("demo");
            void fetchDemoBalance(demoAccount.address).then((bal) => setBalanceUsdc(bal));
          } else {
            startDemoMutation.mutate(false);
          }
        }}
        onMintFreshDemo={() => startDemoMutation.mutate(true)}
        ledgerHwStatus={ledgerHwStatus}
        ledgerProductName={ledgerProductName}
        ledgerSigner={ledgerSigner}
        ledgerStatus={ledgerStatus}
        isProbingLedger={isProbingLedger}
        isConnectingLedger={connectLedgerMutation.isPending}
        onSelectLedger={() => {
          if (ledgerHwStatus === "ready" && ledgerSigner) {
            setActiveWalletMode("ledger");
            if (ledgerStatus) setBalanceUsdc(ledgerStatus.balanceUsdc);
          } else if (ledgerHwStatus === "app_closed") {
            setShowLedgerConsole(true);
          } else {
            connectLedgerMutation.mutate();
          }
        }}
        agentSession={agentSession}
        agentPolicy={agentPolicy}
        onSelectAgent={() => {
          if (agentSession && agentPolicy) {
            setActiveWalletMode("agent");
            setBalanceUsdc(agentPolicy.remainingUsdc);
          } else {
            setShowLedgerConsole(true);
          }
        }}
        onOpenHardwareVault={() => setShowLedgerConsole(true)}
        verifiedHandle={profileQuery.data?.profile?.handle ?? null}
        onOpenAccountModal={() => setShowAccountModal(true)}
        onOpenDevicesModal={() => setShowDevicesModal(true)}
        onOpenRecoverModal={() => setShowRecoverModal(true)}
      />

      <HardwareVaultDrawer
        open={showLedgerConsole}
        onClose={() => setShowLedgerConsole(false)}
        devMode={devMode}
        activeWalletMode={activeWalletMode}
        ledgerHwStatus={ledgerHwStatus}
        ledgerProductName={ledgerProductName}
        ledgerSigner={ledgerSigner}
        ledgerStatus={ledgerStatus}
        isProbingLedger={isProbingLedger}
        isConnectingLedger={connectLedgerMutation.isPending}
        isActivatingUsdc={activateLedgerUsdcMutation.isPending}
        isApprovingBudget={approveBudgetMutation.isPending}
        agentSession={agentSession}
        agentPolicy={agentPolicy}
        budgetTotalCap={budgetTotalCap}
        budgetPerTxCap={budgetPerTxCap}
        onBudgetTotalCapChange={setBudgetTotalCap}
        onBudgetPerTxCapChange={setBudgetPerTxCap}
        onProbeLedger={() => void probeLedgerHardware()}
        onConnectLedger={() => connectLedgerMutation.mutate()}
        onUseLedger={() => {
          setActiveWalletMode("ledger");
          if (ledgerStatus) setBalanceUsdc(ledgerStatus.balanceUsdc);
        }}
        onActivateLedgerUsdc={() => activateLedgerUsdcMutation.mutate()}
        onUseAgent={() => {
          setActiveWalletMode("agent");
          if (agentPolicy) setBalanceUsdc(agentPolicy.remainingUsdc);
        }}
        onApproveBudget={() => approveBudgetMutation.mutate()}
      />

      <main
        className={`mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:space-y-8 sm:px-6 sm:pt-8 ${devMode ? "pb-80" : "pb-12"}`}
      >
        <SafeCreationProgress active={startPasskeyMutation.isPending} stage={safeCreationStage} />

        {errorBanner && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
          >
            {errorBanner}
          </div>
        )}

        {activeTab === "discover" && (
          <DiscoverHero
            activeWalletSummary={activeWalletSummary}
            passkeySupported={passkeySupported}
            isProvisioningWallet={startPasskeyMutation.isPending || startDemoMutation.isPending}
            categoryFilter={categoryFilter}
            categoryCounts={categoryCounts}
            searchQuery={searchQuery}
            onGetStarted={() => {
              if (passkeySupported) {
                startPasskeyMutation.mutate();
              } else {
                startDemoMutation.mutate(false);
              }
            }}
            onOpenPublish={() => {
              setStudioSection("publish");
              setActiveTab("studio");
            }}
            onCategoryChange={setCategoryFilter}
            onSearchChange={setSearchQuery}
          />
        )}

        {activeTab === "studio" && (
          <CreatorStudio
            section={studioSection}
            onSectionChange={setStudioSection}
            activeAddress={activeAddress}
            verifiedHandle={profileQuery.data?.profile?.handle ?? null}
            verifiedDisplayName={profileQuery.data?.profile?.displayName ?? null}
            onPublished={(trace) => {
              setTraces((prev) => [trace, ...prev]);
              setActiveTab("discover");
            }}
            onError={setErrorBanner}
          />
        )}

        {activeTab === "discover" &&
          (filteredCatalog.length === 0 ? (
            <section className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 px-6 py-14 text-center">
              <Search className="h-6 w-6 text-slate-500" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-200">
                  {categoryFilter === "owned" ? "Your library is empty" : "No matching drops yet"}
                </p>
                <p className="text-xs text-slate-400">
                  {categoryFilter === "owned"
                    ? "Unlock any drop in one tap and it lives here forever — synced across your paired devices."
                    : "Try clearing your search or switching to another category."}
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
              {filteredCatalog.map((item) => (
                <CatalogCard
                  key={item.id}
                  item={item}
                  unlocked={unlockedMap[item.slug]}
                  auction={auctionMap[item.slug]}
                  activeAddress={activeAddress}
                  nowMs={nowMs}
                  devMode={devMode}
                  tipValue={tipBySlug[item.slug]}
                  onTipChange={(slug, val) => setTipBySlug((prev) => ({ ...prev, [slug]: val }))}
                  isUnlockingAny={unlockMutation.isPending}
                  isUnlockingThis={unlockingSlug === item.slug}
                  unlockStage={unlockingSlug === item.slug ? unlockStage : null}
                  isBiddingThis={biddingSlug === item.slug}
                  onUnlock={(target) => unlockMutation.mutate(target)}
                  onOpenViewer={(targetItem, targetUnlocked) =>
                    setViewerTarget({ item: targetItem, unlocked: targetUnlocked })
                  }
                  onPlaceBid={(slug, amountUsdc) => bidMutation.mutate({ slug, amountUsdc })}
                  onSettleAuction={(target) => settleAuctionMutation.mutate(target)}
                />
              ))}
            </section>
          ))}
      </main>

      <AccountModal
        open={showAccountModal}
        onClose={() => setShowAccountModal(false)}
        activeAddress={activeAddress}
        signer={signer instanceof LedgerWebHidSigner ? null : signer}
        profile={profileQuery.data?.profile ?? null}
        onClaimed={(claimed) => {
          setTraces((prev) => [
            {
              id: crypto.randomUUID(),
              timestamp: new Date().toLocaleTimeString(),
              step: "POST /api/accounts/claim-handle",
              status: 201,
              summary: `Cryptographically attested @${claimed.handle} → ${claimed.walletAddress.slice(0, 8)}… (anchoring on Stellar in background)`,
            },
            ...prev,
          ]);
        }}
      />

      <DevicesModal
        open={showDevicesModal}
        onClose={() => setShowDevicesModal(false)}
        passkeyWallet={passkeyWallet}
        onTrace={(entry) => setTraces((prev) => [entry, ...prev])}
        onUpgradePasskey={() => startPasskeyMutation.mutate()}
        isUpgradingPasskey={startPasskeyMutation.isPending}
      />

      {viewerTarget && (
        <MediaLightboxModal
          item={viewerTarget.item}
          unlocked={viewerTarget.unlocked}
          onClose={() => setViewerTarget(null)}
        />
      )}

      <RecoverWalletModal
        open={showRecoverModal}
        onClose={() => setShowRecoverModal(false)}
        onRecovered={({ wallet, explorerUrl }) => {
          setErrorBanner(null);
          setPasskeyWallet(wallet);
          setActiveWalletMode("passkey");
          setBalanceUsdc(wallet.balanceUsdc);
          localStorage.setItem("ink402_passkey_wallet", JSON.stringify(wallet));
          setTraces((prev) => [
            {
              id: crypto.randomUUID(),
              timestamp: new Date().toLocaleTimeString(),
              step: "PasskeyAccount.add_signer (Recovery)",
              status: 201,
              summary: `Recovered Passkey Smart Safe ${wallet.contractId.slice(0, 8)}… with Emergency Recovery Card ($0 gas)`,
              explorerUrl,
            },
            ...prev,
          ]);
        }}
      />

      <DevInspectorDrawer
        open={devMode}
        onClose={() => setDevMode(false)}
        traces={traces}
        onClearTraces={() => setTraces([])}
        splitterData={splitterQuery.data}
        passkeyWallet={passkeyWallet}
        agentSession={agentSession}
        auctionMap={auctionMap}
      />
    </div>
  );
}
