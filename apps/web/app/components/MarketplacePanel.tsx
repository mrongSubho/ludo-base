'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import { encodeFunctionData, formatUnits, type Address } from 'viem';
import { useAccount, useSendTransaction, useSwitchChain, useWriteContract } from 'wagmi';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { usePreferences } from '@/hooks/usePreferences';
import { getOwned, addOwned, hydrateOwned } from '@3077/client/inventory';
import { useAppSession } from '@/hooks/useAppSession';
import { usePlayerSigner } from '@/hooks/usePlayerSigner';
import { useCdpUserOp } from '@/hooks/useCdpUserOp';
import { showTxPrompt, updateAuthPromptStatus } from '@/hooks/useAuthPrompt';
import { useWalletAssets } from '@/hooks/useWalletAssets';
import { CHIPS_ERC20_ABI, chipsAddress } from '@3077/web3/chips';
import { DEFAULT_CHAIN_ID } from '@3077/web3/chains';
import {
    DEFAULT_CHIPS_ADDRESS,
    formatCustomCurrencyAmount,
    formatMarketAmount,
    marketplaceTotalChips,
    marketCurrencyAmountWei,
    marketCurrencyDecimals,
    marketCurrencyDisplayValue,
    treasuryWalletAddress,
    usdcAddress,
    type MarketCurrency,
} from '@3077/web3/marketplacePrices';
import { getShowcased, setShowcased } from '@3077/client/showcase';
import { useGuestWall } from '@/hooks/GuestWallContext';
import { useComplianceConsent } from '@/hooks/useComplianceConsent';
import ComplianceGateModal from './ComplianceGateModal';
import { GamePanelShell } from './GamePanelShell';
import { Button } from './Button';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { ThinkingOrb } from './ThinkingOrb';
import { ArmoryCrateIcon, CheckGlyphIcon, ChipsHexIcon } from './icons';
import { LoadoutCompositePreview, TokenIcon, renderMarketItemPreview } from './marketplace/ItemPreviews';
import { MarketplaceBrowseView } from './marketplace/MarketplaceBrowseView';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import {
    INITIAL_MARKET_ITEMS,
    RARITY_RANK,
    TAB_META,
    computeMarketTelemetry,
    formatBalanceShort,
    getItemLastSale,
    normalizeTokenStandard,
    type MarketActivity,
    type MarketCategoryFilter,
    type MarketItem,
    type MarketTab,
    type MarketViewMode,
    type Mode,
    type Rarity,
    type SortKey,
    type StatusFilter,
    type TokenStandardFilter,
} from './marketplace/marketplaceTypes';

const MARKET_VIEW_STORAGE_KEY = 'ludo-market-view-mode';

const MarketplaceInspectView = dynamic(() =>
    import('./marketplace/MarketplaceInspectView').then(m => m.MarketplaceInspectView),
);
const MarketplaceSellView = dynamic(() =>
    import('./marketplace/MarketplaceSellView').then(m => m.MarketplaceSellView),
);
const ActivationConfirmDrawer = dynamic(() =>
    import('./marketplace/MarketplaceModals').then(m => m.ActivationConfirmDrawer),
);
const MarketFilterDrawer = dynamic(() =>
    import('./marketplace/MarketplaceModals').then(m => m.MarketFilterDrawer),
);

interface MarketplacePanelProps {
    isOpen: boolean;
    onClose: () => void;
}

export default function MarketplacePanel({ isOpen, onClose }: MarketplacePanelProps) {
    const isDesktop = useIsDesktop();
    const [isXlDesktop, setIsXlDesktop] = useState(true);
    useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        const mq = window.matchMedia('(min-width: 1280px)');
        const sync = () => setIsXlDesktop(mq.matches);
        sync();
        mq.addEventListener('change', sync);
        return () => mq.removeEventListener('change', sync);
    }, []);

    // ─── Catalog (real gear: themes/dices/tokens equip, items are collectibles) ───
    const [marketData, setMarketData] = useState<MarketItem[]>(INITIAL_MARKET_ITEMS);

    // ─── Mode + navigation state (Default Category Tab: All) ───
    const [mode, setMode] = useState<Mode>('market');
    const [activeTab, setActiveTab] = useState<MarketCategoryFilter>('all');
    const [currency, setCurrency] = useState<MarketCurrency>('CHIPS');
    const [viewMode, setViewMode] = useState<MarketViewMode>('cards');
    const [inspectorOpen, setInspectorOpen] = useState(true);
    const [filtersSidebarOpen, setFiltersSidebarOpen] = useState(true);
    const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
    const [confirmItem, setConfirmItem] = useState<MarketItem | null>(null);
    const [isSelling, setIsSelling] = useState(false);
    const [sellPrice, setSellPrice] = useState('');
    const [sellCurrency, setSellCurrency] = useState<MarketCurrency>('CHIPS');
    const [listingDuration, setListingDuration] = useState<'7d' | '30d' | 'indefinite'>('7d');

    // Hydrate persisted Cards / List view preference after mount
    useEffect(() => {
        try {
            const saved = window.localStorage.getItem(MARKET_VIEW_STORAGE_KEY);
            if (saved === 'cards' || saved === 'list') setViewMode(saved);
        } catch {
            /* ignore storage errors in restricted webviews */
        }
    }, []);

    const handleViewModeChange = (next: MarketViewMode) => {
        setViewMode(next);
        try {
            window.localStorage.setItem(MARKET_VIEW_STORAGE_KEY, next);
        } catch {
            /* ignore storage errors */
        }
    };

    // Auto-collapse left facet sidebar below 1280px so 1024-1279px keeps generous 4-col breathing room
    useEffect(() => {
        if (!isXlDesktop) setFiltersSidebarOpen(false);
    }, [isXlDesktop]);

    const selectedItem = useMemo(
        () => (selectedItemId ? marketData.find(i => i.id === selectedItemId) ?? null : null),
        [selectedItemId, marketData],
    );

    // ─── Toolbar & Facet Filter state ───
    const [search, setSearch] = useState('');
    const [sort, setSort] = useState<SortKey>('featured');
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
    const [rarityFilter, setRarityFilter] = useState<'all' | Rarity>('all');
    const [standardFilter, setStandardFilter] = useState<TokenStandardFilter>('all');
    const [density, setDensity] = useState<'comfort' | 'compact'>('compact');
    const [filterOpen, setFilterOpen] = useState(false);

    // ─── Transaction + try-on state ───
    const [isProcessing, setIsProcessing] = useState(false);
    const [transactionResult, setTransactionResult] = useState<'success' | 'error' | null>(null);
    const [successNote, setSuccessNote] = useState('');
    const [errorNote, setErrorNote] = useState('');
    const [ownedIds, setOwnedIds] = useState<string[]>(() => getOwned(null));
    const [showcasedId, setShowcasedId] = useState<string | null>(null);

    const selectItem = (item: MarketItem) => {
        setSelectedItemId(item.id);
        setIsSelling(false);
        setSellPrice('');
        setTransactionResult(null);
        setErrorNote('');
    };

    // Keep the active category chip in view when switching tabs.
    // NOTE: never use scrollIntoView here — it bubbles into the panel root
    // (overflow:hidden IS a programmatic scroll container) and shifts the whole
    // panel content sideways. Scroll the rail element directly instead.
    const activeChipRef = useRef<HTMLButtonElement | null>(null);
    const railRef = useRef<HTMLDivElement | null>(null);
    const panelRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        // Defensive: the panel itself must never be scrolled.
        if (panelRef.current) {
            panelRef.current.scrollLeft = 0;
            panelRef.current.scrollTop = 0;
        }
        const rail = railRef.current;
        const chip = activeChipRef.current;
        if (rail && chip) {
            rail.scrollTo({
                left: chip.offsetLeft - rail.clientWidth / 2 + chip.clientWidth / 2,
                behavior: 'smooth',
            });
        }
    }, [activeTab]);

    // ─── Real inventory + Base Sepolia wallet balances ───
    const { address, isGuest } = useCurrentUser();
    // Guests may browse + showcase, but buying hits the wall.
    const { guard } = useGuestWall();
    const { ensureAppSession } = useAppSession();
    const player = usePlayerSigner();
    const { chainId } = useAccount();
    const { switchChainAsync } = useSwitchChain();
    const { writeContractAsync } = useWriteContract();
    const { sendTransactionAsync } = useSendTransaction();
    const cdpUserOp = useCdpUserOp(DEFAULT_CHAIN_ID);
    const walletAssets = useWalletAssets();
    const { preferences, updatePreference } = usePreferences();
    const wallet = !isGuest && address ? address.toLowerCase() : null;
    const compliance = useComplianceConsent(wallet ?? undefined);

    const activeBalanceWei =
        (currency === 'CHIPS' ? walletAssets.chips : currency === 'USDC' ? walletAssets.usdc : walletAssets.eth) ?? BigInt(0);
    const hasEnoughFor = (wholeChips: number) =>
        activeBalanceWei >= marketCurrencyAmountWei(wholeChips, currency);
    const shortfallText = (wholeChips: number) => {
        const required = marketCurrencyAmountWei(wholeChips, currency);
        if (activeBalanceWei >= required) return `0 ${currency}`;
        const diff = required - activeBalanceWei;
        const decimals = marketCurrencyDecimals(currency);
        const val = Number(formatUnits(diff, decimals));
        return formatCustomCurrencyAmount(val, currency);
    };

    useEffect(() => {
        if (isOpen && wallet) {
            void walletAssets.refresh();
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, wallet]);

    useEffect(() => {
        if (!isOpen) return;
        setOwnedIds(getOwned(wallet));
        setShowcasedId(getShowcased(wallet));
        if (!wallet) return;
        let cancelled = false;
        void (async () => {
            try {
                const res = await fetch(
                    `/api/marketplace/inventory?walletAddress=${encodeURIComponent(wallet)}`,
                    { credentials: 'same-origin' },
                );
                if (!res.ok || cancelled) return;
                const data = (await res.json()) as { owned?: string[] };
                if (!cancelled && Array.isArray(data.owned)) {
                    setOwnedIds(hydrateOwned(wallet, data.owned));
                }
            } catch {
                /* keep local inventory cache on offline / unauthenticated preview */
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [isOpen, wallet]);

    const [equippedAvatar, setEquippedAvatar] = useState<string>('');

    useEffect(() => {
        if (!isOpen || !wallet) return;
        let cancelled = false;
        void (async () => {
            try {
                const res = await fetch(`/api/profile?walletAddress=${encodeURIComponent(wallet)}`, {
                    credentials: 'same-origin',
                });
                if (!res.ok || cancelled) return;
                const data = (await res.json()) as { avatar_url?: string | null };
                if (!cancelled && typeof data.avatar_url === 'string') {
                    setEquippedAvatar(data.avatar_url);
                }
            } catch {
                /* keep offline fallback */
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [isOpen, wallet]);

    const isOwnedId = (id: string) => ownedIds.includes(id);
    const equipKeyFor = (kind: MarketItem['kind']) =>
        kind === 'theme' ? 'ludo-theme' : kind === 'dice' ? 'dice-style' : 'token-style';
    const isEquipped = (item: MarketItem) => {
        if (!item.equipValue) return false;
        if (item.kind === 'theme') return preferences.theme === item.equipValue;
        if (item.kind === 'dice') return preferences.diceStyle === item.equipValue;
        if (item.kind === 'tokens') return preferences.tokenStyle === item.equipValue;
        if (item.kind === 'avatar') return equippedAvatar === item.equipValue;
        return false;
    };
    const handleEquip = (item: MarketItem) => {
        if (!item.equipValue) return;
        if (item.kind === 'avatar') {
            setEquippedAvatar(item.equipValue);
            if (!wallet) return;
            void (async () => {
                try {
                    const sessionId = await ensureAppSession({ context: 'marketplace' });
                    if (!sessionId) return;
                    await fetch('/api/profile', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'same-origin',
                        body: JSON.stringify({ walletAddress: wallet, sessionId, avatarUrl: item.equipValue }),
                    });
                } catch {
                    /* optimistic local highlight retained */
                }
            })();
            return;
        }
        updatePreference(equipKeyFor(item.kind) as 'ludo-theme', item.equipValue);
    };

    // ─── Activation ritual confirm: equip gear, or showcase a relic ───
    const confirmActivation = () => {
        if (!confirmItem) return;
        if (confirmItem.equipValue) handleEquip(confirmItem);
        else setShowcasedId(setShowcased(wallet, confirmItem.id));
        getSoundEngine().play('pref_cosmetic_swap');
        setConfirmItem(null);
    };

    // ─── Real purchase: Base Sepolia CHIPS / USDC / ETH on-chain transfer ───
    // Shared core so grid quick-buy and the inspect sheet use one flow.
    // External wallets enforce Base Sepolia chainId 84532; CDP smart accounts
    // execute via paymaster-sponsored sendCallsAndWait. Server verifies the
    // confirmed Base Sepolia receipt before unlocking inventory.
    const sendPurchase = async (ids: string[], payCurrency: MarketCurrency) => {
        const sessionId = await ensureAppSession({ context: 'marketplace' });
        if (!sessionId || !wallet) throw new Error('Sign-in required');
        const compliant = await compliance.ensureCompliance(sessionId);
        if (!compliant) {
            throw new Error('Age 18+ and Terms confirmation required for marketplace purchases.');
        }
        const total = marketplaceTotalChips(ids);
        if (total === null) throw new Error('Unknown item');
        const amountWei = marketCurrencyAmountWei(total, payCurrency);
        if (amountWei <= BigInt(0)) throw new Error('Invalid purchase amount');

        const treasury = treasuryWalletAddress();
        const requestId = crypto.randomUUID();
        const priceLabel = formatMarketAmount(total, payCurrency);

        const hidePrompt = showTxPrompt({
            context: 'marketplace',
            title: 'COMPLETE PURCHASE',
            statusText: `Approve sending ${priceLabel} on Base Sepolia.`,
            explanationText: `Direct Base Sepolia (Chain ${DEFAULT_CHAIN_ID}) payment in ${payCurrency} to the marketplace treasury.`,
        });

        try {
            let txHash: `0x${string}`;
            if (player.mode === 'ingame' && cdpUserOp.isInGame) {
                if (payCurrency === 'ETH') {
                    txHash = await cdpUserOp.sendCallsAndWait(
                        [{ to: treasury, value: amountWei, data: '0x' }],
                        DEFAULT_CHAIN_ID,
                    );
                } else {
                    const tokenAddr: Address =
                        payCurrency === 'CHIPS'
                            ? ((chipsAddress() || DEFAULT_CHIPS_ADDRESS) as Address)
                            : usdcAddress();
                    const data = encodeFunctionData({
                        abi: CHIPS_ERC20_ABI,
                        functionName: 'transfer',
                        args: [treasury, amountWei],
                    });
                    txHash = await cdpUserOp.sendCallsAndWait([{ to: tokenAddr, data }], DEFAULT_CHAIN_ID);
                }
            } else {
                if (chainId && chainId !== DEFAULT_CHAIN_ID) {
                    await switchChainAsync({ chainId: DEFAULT_CHAIN_ID });
                }
                if (payCurrency === 'ETH') {
                    txHash = await sendTransactionAsync({
                        account: wallet as `0x${string}`,
                        to: treasury,
                        value: amountWei,
                        chainId: DEFAULT_CHAIN_ID,
                    });
                } else {
                    const tokenAddr: Address =
                        payCurrency === 'CHIPS'
                            ? ((chipsAddress() || DEFAULT_CHIPS_ADDRESS) as Address)
                            : usdcAddress();
                    txHash = await writeContractAsync({
                        address: tokenAddr,
                        abi: CHIPS_ERC20_ABI,
                        functionName: 'transfer',
                        args: [treasury, amountWei],
                        chainId: DEFAULT_CHAIN_ID,
                    });
                }
            }
            updateAuthPromptStatus('Payment broadcast! Verifying on Base Sepolia...', 'Confirming On-Chain');

            const response = await fetch('/api/marketplace/purchase', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    walletAddress: wallet,
                    sessionId,
                    itemIds: ids,
                    requestId,
                    currency: payCurrency,
                    txHash,
                }),
            });
            const data = await response.json().catch(() => null);
            if (!response?.ok) throw new Error(data?.error || 'Purchase failed');

            await walletAssets.refresh();
            window.dispatchEvent(new CustomEvent('ludo-chips-refresh'));
            return data;
        } finally {
            hidePrompt();
        }
    };

    const buyItem = async (item: MarketItem) => {
        if (isProcessing) return;
        if (!guard('market-buy')) return;
        if (!wallet) return;
        if (!hasEnoughFor(item.price)) return;
        setIsProcessing(true);
        setTransactionResult(null);
        setErrorNote('');

        try {
            await sendPurchase([item.id], currency);

            const next = addOwned(wallet, item.id);
            setOwnedIds(next);

            window.dispatchEvent(new CustomEvent('ludo-profile-refresh'));

            const newActivity: MarketActivity = {
                event: 'Sale',
                from: 'Market',
                to: 'Player',
                price: marketCurrencyDisplayValue(item.price, currency),
                currency,
                date: 'Just now',
            };
            setMarketData(prev => prev.map(m =>
                m.id === item.id
                    ? { ...m, owned: true, activity: [newActivity, ...m.activity] }
                    : m,
            ));

            setIsProcessing(false);
            getSoundEngine().play('marketplace_purchase');
            setSuccessNote(`${item.name} added to your vault.`);
            setTransactionResult('success');
        } catch (err) {
            console.error('[Market] Buy failed:', err);
            setIsProcessing(false);
            getSoundEngine().play('ui_error');
            setErrorNote(err instanceof Error ? err.message : 'Purchase failed — check your wallet and try again.');
            setTransactionResult('error');
        }
    };

    const handleBuy = async () => {
        if (selectedItem) await buyItem(selectedItem);
    };

    // ─── Complete-the-set: buy every missing piece of the active scope at once ───
    const handleCompleteSet = async (missing: MarketItem[], total: number) => {
        if (isProcessing) return;
        if (!guard('market-buy')) return;
        if (!wallet || missing.length === 0 || !hasEnoughFor(total)) return;
        setIsProcessing(true);
        setTransactionResult(null);
        setErrorNote('');
        try {
            await sendPurchase(missing.map(item => item.id), currency);

            let next = ownedIds;
            const now = 'Just now';
            const boughtIds = new Set(missing.map(m => m.id));
            for (const m of missing) next = addOwned(wallet, m.id);
            window.dispatchEvent(new CustomEvent('ludo-profile-refresh'));
            setOwnedIds(next);
            setMarketData(prev => prev.map(item =>
                boughtIds.has(item.id)
                    ? {
                        ...item,
                        owned: true,
                        activity: [
                            {
                                event: 'Sale',
                                from: 'Market',
                                to: 'Player',
                                price: marketCurrencyDisplayValue(item.price, currency),
                                currency,
                                date: now,
                            },
                            ...item.activity,
                        ],
                    }
                    : item,
            ));
            setIsProcessing(false);
            getSoundEngine().play('marketplace_purchase');
            setSuccessNote(`${missing.length} piece${missing.length > 1 ? 's' : ''} added — set complete.`);
            setTransactionResult('success');
        } catch (err) {
            console.error('[Market] Complete-set failed:', err);
            setIsProcessing(false);
            getSoundEngine().play('ui_error');
            setErrorNote(err instanceof Error ? err.message : 'Complete-set failed — try again.');
            setTransactionResult('error');
        }
    };

    // ─── Listing (P2P orderbook ships on Base mainnet) ───
    const handleConfirmListing = async () => {
        if (!selectedItem || isProcessing) return;
        setIsSelling(false);
        setErrorNote('Peer-to-peer marketplace listings unlock on Base mainnet.');
        setTransactionResult('error');
        getSoundEngine().play('ui_error');
    };

    // ─── Close inspect ───
    const handleCloseDetail = () => {
        setSelectedItemId(null);
        setIsSelling(false);
        setSellPrice('');
        setIsProcessing(false);
        setTransactionResult(null);
        setSuccessNote('');
        setErrorNote('');
    };

    const showPinnedInspector = isDesktop && isXlDesktop && inspectorOpen;

    useEffect(() => {
        if (!isDesktop || showPinnedInspector || !selectedItem) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !isProcessing && !confirmItem) {
                setSelectedItemId(null);
                setIsSelling(false);
                setSellPrice('');
                setTransactionResult(null);
                setErrorNote('');
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isDesktop, showPinnedInspector, selectedItem, isProcessing, confirmItem]);

    // ─── Derived: counts, filtering, sorting, telemetry, set progress ───
    const counts = useMemo(() => {
        const c = {} as Record<MarketTab, { total: number; owned: number }>;
        for (const t of TAB_META) {
            const items = marketData.filter(i => i.type === t.id);
            c[t.id] = { total: items.length, owned: items.filter(i => ownedIds.includes(i.id)).length };
        }
        return c;
    }, [marketData, ownedIds]);

    const totalOwned = TAB_META.reduce((n, t) => n + counts[t.id].owned, 0);

    const tabItems = useMemo(
        () => (activeTab === 'all' ? marketData : marketData.filter(i => i.type === activeTab)),
        [marketData, activeTab],
    );

    const facetBaseItems = useMemo(
        () => (mode === 'loadout' ? tabItems.filter(i => ownedIds.includes(i.id)) : tabItems),
        [tabItems, mode, ownedIds],
    );

    const visibleItems = useMemo(() => {
        const q = search.trim().toLowerCase();
        let items = [...facetBaseItems];
        if (mode === 'market') {
            if (statusFilter === 'sale') items = items.filter(i => !ownedIds.includes(i.id));
            else if (statusFilter === 'owned') items = items.filter(i => ownedIds.includes(i.id));
        }
        if (rarityFilter !== 'all') items = items.filter(i => i.rarity === rarityFilter);
        if (standardFilter !== 'all') {
            items = items.filter(i => normalizeTokenStandard(i.chainInfo.standard) === standardFilter);
        }
        if (q) {
            items = items.filter(item =>
                item.name.toLowerCase().includes(q) ||
                item.collection.toLowerCase().includes(q) ||
                normalizeTokenStandard(item.chainInfo.standard).toLowerCase().includes(q) ||
                item.traits.some(t => t.value.toLowerCase().includes(q) || t.trait_type.toLowerCase().includes(q)),
            );
        }
        const sorted = [...items];
        if (sort === 'price-asc') sorted.sort((a, b) => a.price - b.price);
        else if (sort === 'price-desc') sorted.sort((a, b) => b.price - a.price);
        else if (sort === 'rarity') sorted.sort((a, b) => RARITY_RANK[b.rarity] - RARITY_RANK[a.rarity] || b.price - a.price);
        return sorted;
    }, [facetBaseItems, ownedIds, mode, statusFilter, rarityFilter, standardFilter, search, sort]);

    const telemetry = useMemo(
        () => computeMarketTelemetry(tabItems, ownedIds),
        [tabItems, ownedIds],
    );

    const missing = useMemo(() => tabItems.filter(i => !ownedIds.includes(i.id)), [tabItems, ownedIds]);
    const missingTotal = missing.reduce((n, i) => n + i.price, 0);
    const cheapestMissing = missing.length ? [...missing].sort((a, b) => a.price - b.price)[0] : null;

    const activeFilterCount =
        (mode === 'market' && statusFilter !== 'all' ? 1 : 0) +
        (rarityFilter !== 'all' ? 1 : 0) +
        (standardFilter !== 'all' ? 1 : 0);

    const clearAllFilters = () => {
        setSearch('');
        setStatusFilter('all');
        setRarityFilter('all');
        setStandardFilter('all');
    };

    // Active loadout slots (loadout mode header strip)
    const loadoutSlots = useMemo(() => {
        const find = (kind: MarketItem['kind'], val: string) =>
            marketData.find(i => i.kind === kind && i.equipValue === val);
        return [
            { label: 'Theme', tab: 'themes' as MarketTab, item: find('theme', preferences.theme) },
            { label: 'Dice', tab: 'dices' as MarketTab, item: find('dice', preferences.diceStyle) },
            { label: 'Token', tab: 'tokens' as MarketTab, item: find('tokens', preferences.tokenStyle) },
            { label: 'Avatar', tab: 'avatars' as MarketTab, item: find('avatar', equippedAvatar) },
        ];
    }, [marketData, preferences, equippedAvatar]);

    const switchMode = (m: Mode) => {
        setMode(m);
        setSearch('');
        setStatusFilter('all');
        setRarityFilter('all');
        setStandardFilter('all');
    };

    const openSell = (item: MarketItem) => {
        setSelectedItemId(item.id);
        setSellCurrency(currency);
        setSellPrice('');
        setIsSelling(false);
        setErrorNote('Peer-to-peer marketplace listings unlock on Base mainnet.');
        setTransactionResult('error');
    };

    if (!isOpen) return null;

    return (
        <GamePanelShell
            scopeClass="ludo-market-scope"
            bodyScroll={false}
            hideWorkspaceHeader={isDesktop}
            kicker="// ARMORY & LOADOUT"
            title={(
                <span className="inline-flex items-center gap-2">
                    <span className="hud-chamfer-sm w-6 h-6 rounded-lg bg-accent-soft border border-accent/35 flex items-center justify-center">
                        <ArmoryCrateIcon className="w-3.5 h-3.5 text-accent" />
                    </span>
                    <span>{selectedItem ? (isSelling ? 'List for Sale' : 'Inspect Asset') : 'Marketplace'}</span>
                </span>
            )}
            subtitle={(
                <span className="inline-flex items-center gap-2">
                    <span className="inline-flex items-center gap-1">
                        <TokenIcon />
                        <span className="font-bold text-accent tracking-wide">BASE SEPOLIA</span>
                    </span>
                    <span className="w-1 h-1 rounded-full bg-line-strong" />
                    <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-recessed border border-line-soft"
                        title={`Available ${currency} balance on Base Sepolia`}
                    >
                        {currency === 'CHIPS' && <ChipsHexIcon className="w-3 h-3 text-accent shrink-0" active />}
                        <span className="font-extrabold text-ink-strong tabular-nums">
                            {formatBalanceShort(activeBalanceWei, currency)} {currency}
                        </span>
                    </span>
                </span>
            )}
            onClose={onClose}
            hideOrbs
        >
            <div ref={panelRef} className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
                {isProcessing && (
                    <div className="absolute inset-0 z-[100] flex flex-col items-center justify-center p-8 text-center bg-surface-panel/95 backdrop-blur-md">
                        <div className="mb-5">
                            <ThinkingOrb state="searching" size={64} tone="accent" label="Updating vault inventory" />
                        </div>
                        <h3 className="text-xl font-extrabold text-ink-strong mb-2 uppercase tracking-tight">Updating your vault</h3>
                        <p className="text-sm text-ink-muted max-w-[240px]">Writing to your inventory on Base Sepolia…</p>
                    </div>
                )}

                {transactionResult === 'success' && (
                    <div className="absolute inset-0 z-[100] flex flex-col items-center justify-center p-8 text-center bg-surface-panel/95 backdrop-blur-md">
                        <div className="w-20 h-20 bg-positive/15 border border-positive/35 rounded-full flex items-center justify-center mb-6 shadow-[0_0_40px_rgba(34,197,94,0.2)]">
                            <CheckGlyphIcon className="w-10 h-10 text-positive" />
                        </div>
                        <h3 className="text-2xl font-extrabold text-ink-strong mb-2 uppercase tracking-tight">Success!</h3>
                        <p className="text-ink-muted mb-8 max-w-[260px] text-sm">{successNote || 'Done.'}</p>
                        <div className="w-full max-w-[280px]">
                            <Button variant="primary" size="lg" fullWidth onClick={handleCloseDetail} className="uppercase">
                                CONTINUE
                            </Button>
                        </div>
                    </div>
                )}

                {(() => {
                    const browsePane = (
                        <MarketplaceBrowseView
                            isDesktop={isDesktop}
                            isXlDesktop={isXlDesktop}
                            isProcessing={isProcessing}
                            selectedItemId={selectedItem?.id ?? null}
                            mode={mode}
                            activeTab={activeTab}
                            viewMode={viewMode}
                            currency={currency}
                            marketData={marketData}
                            facetBaseItems={facetBaseItems}
                            totalOwned={totalOwned}
                            counts={counts}
                            telemetry={telemetry}
                            search={search}
                            sort={sort}
                            statusFilter={statusFilter}
                            rarityFilter={rarityFilter}
                            standardFilter={standardFilter}
                            activeFilterCount={activeFilterCount}
                            filtersSidebarOpen={filtersSidebarOpen}
                            inspectorOpen={showPinnedInspector}
                            density={density}
                            visibleItems={visibleItems}
                            tabItems={tabItems}
                            missing={missing}
                            missingTotal={missingTotal}
                            cheapestMissing={cheapestMissing}
                            wallet={wallet}
                            showcasedId={showcasedId}
                            railRef={railRef}
                            activeChipRef={activeChipRef}
                            isOwnedId={isOwnedId}
                            isEquipped={isEquipped}
                            hasEnoughFor={hasEnoughFor}
                            shortfallText={shortfallText}
                            onSwitchMode={switchMode}
                            onSelectTab={setActiveTab}
                            onViewModeChange={handleViewModeChange}
                            onSelectCurrency={setCurrency}
                            onSearchChange={setSearch}
                            onSortChange={setSort}
                            onStatusFilterChange={setStatusFilter}
                            onRarityFilterChange={setRarityFilter}
                            onStandardFilterChange={setStandardFilter}
                            onToggleFiltersSidebar={() => setFiltersSidebarOpen(v => !v)}
                            onToggleInspector={() => setInspectorOpen(v => !v)}
                            onOpenFilter={() => setFilterOpen(true)}
                            onDensityChange={setDensity}
                            onClearFilters={clearAllFilters}
                            onBuyItem={buyItem}
                            onOpenSell={openSell}
                            onSelectItem={selectItem}
                            onConfirmItem={setConfirmItem}
                            onCompleteSet={handleCompleteSet}
                        />
                    );

                    const detailPane = selectedItem ? (
                        !isSelling ? (
                            <MarketplaceInspectView
                                isDesktop={isDesktop}
                                inspectorPinned={showPinnedInspector}
                                selectedItem={selectedItem}
                                marketData={marketData}
                                mode={mode}
                                currency={currency}
                                activeBalanceWei={activeBalanceWei}
                                owned={isOwnedId(selectedItem.id)}
                                equipped={isEquipped(selectedItem)}
                                showcased={showcasedId === selectedItem.id}
                                showcasedId={showcasedId}
                                preferencesTheme={preferences.theme}
                                preferencesDice={preferences.diceStyle}
                                preferencesTokens={preferences.tokenStyle}
                                salePrice={getItemLastSale(selectedItem)}
                                canAfford={hasEnoughFor(selectedItem.price)}
                                isProcessing={isProcessing}
                                wallet={wallet}
                                transactionResult={transactionResult}
                                errorNote={errorNote}
                                shortfallText={shortfallText(selectedItem.price)}
                                onCloseDetail={handleCloseDetail}
                                onTogglePinInspector={isXlDesktop ? () => setInspectorOpen(v => !v) : undefined}
                                onSelectCurrency={setCurrency}
                                onOpenSell={openSell}
                                onBuy={handleBuy}
                                onConfirmItem={setConfirmItem}
                            />
                        ) : (
                            <MarketplaceSellView
                                selectedItem={selectedItem}
                                sellCurrency={sellCurrency}
                                sellPrice={sellPrice}
                                listingDuration={listingDuration}
                                onBack={() => setIsSelling(false)}
                                onSellCurrencyChange={setSellCurrency}
                                onSellPriceChange={setSellPrice}
                                onListingDurationChange={setListingDuration}
                                onConfirmListing={handleConfirmListing}
                            />
                        )
                    ) : null;

                    if (isDesktop) {
                        const activeThemeMode =
                            preferences.theme === '3077' || preferences.theme === 'light' || preferences.theme === 'retro'
                                ? preferences.theme
                                : '3077';
                        return (
                            <div className="flex-1 min-h-0 flex flex-row overflow-hidden max-w-[1720px] mx-auto w-full">
                                <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
                                    {browsePane}
                                </div>
                                {showPinnedInspector && (
                                    <aside
                                        aria-label="NFT Asset and 3D Loadout Inspector"
                                        className="desktop-market-inspector"
                                    >
                                        {detailPane ?? (
                                            <div className="flex-1 p-4 flex flex-col justify-between gap-4 overflow-y-auto no-scrollbar">
                                                <div className="space-y-3.5">
                                                    <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-line-soft">
                                                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-[0.14em] text-ink-muted truncate">
                                                            3D Loadout Preview
                                                        </span>
                                                        <div className="flex items-center gap-1.5 shrink-0">
                                                            <span
                                                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-extrabold text-ink-strong tabular-nums"
                                                                title={`Available ${currency} balance on Base Sepolia`}
                                                            >
                                                                {currency === 'CHIPS' && (
                                                                    <ChipsHexIcon className="w-3 h-3 text-accent shrink-0" active />
                                                                )}
                                                                <span>
                                                                    {formatBalanceShort(activeBalanceWei, currency)} {currency}
                                                                </span>
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={() => setInspectorOpen(false)}
                                                                aria-label="Collapse inspector panel"
                                                                title="Collapse inspector (unlocks 6-col grid)"
                                                                className="w-7 h-7 rounded-lg border border-line-soft bg-surface-recessed hover:border-accent/55 hover:text-accent text-ink-muted inline-flex items-center justify-center transition-colors cursor-pointer"
                                                            >
                                                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
                                                                    <rect x="3" y="4" width="18" height="16" rx="2" />
                                                                    <line x1="15" y1="4" x2="15" y2="20" />
                                                                    <polyline points="9 9 12 12 9 15" />
                                                                </svg>
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {/* Live 3D Isometric Try-On Stage */}
                                                    <LoadoutCompositePreview
                                                        themeMode={activeThemeMode}
                                                        diceItem={loadoutSlots[1]?.item}
                                                        tokenItem={loadoutSlots[2]?.item}
                                                    />

                                                    {/* Visual Equipped Loadout Slots */}
                                                    <div className="space-y-2">
                                                        <span className="block text-ludo-xs font-mono font-bold uppercase tracking-[0.14em] text-ink-faint">
                                                            Equipped Gear
                                                        </span>
                                                        <div className="grid grid-cols-3 gap-2">
                                                            {loadoutSlots.map((slot) => (
                                                                <button
                                                                    key={slot.label}
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setActiveTab(slot.tab);
                                                                        if (slot.item) selectItem(slot.item);
                                                                    }}
                                                                    className="p-2 rounded-xl bg-surface-recessed/75 border border-line-soft hover:border-accent/50 hover:bg-surface-hover flex flex-col items-center text-center gap-1.5 transition-colors cursor-pointer"
                                                                >
                                                                    <div className="w-11 h-11 rounded-lg bg-surface-panel border border-line-soft flex items-center justify-center">
                                                                        {slot.item ? (
                                                                            renderMarketItemPreview(slot.item, 32)
                                                                        ) : (
                                                                            <ArmoryCrateIcon className="w-4 h-4 text-ink-faint" />
                                                                        )}
                                                                    </div>
                                                                    <div className="w-full min-w-0">
                                                                        <span className="block text-ludo-xs font-mono uppercase text-ink-faint leading-none">
                                                                            {slot.label}
                                                                        </span>
                                                                        <span className="block text-ludo-xs font-bold text-ink-strong truncate mt-1">
                                                                            {slot.item?.name ?? 'Default'}
                                                                        </span>
                                                                    </div>
                                                                </button>
                                                            ))}
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="p-3 rounded-xl bg-surface-recessed/65 border border-line-soft text-ludo-xs text-ink-muted leading-relaxed">
                                                    Select any NFT in Cards or List view to inspect onchain provenance, preview in 3D, buy, or equip.
                                                </div>
                                            </div>
                                        )}
                                    </aside>
                                )}
                                {!showPinnedInspector && selectedItem && (
                                    <>
                                        <div
                                            onClick={handleCloseDetail}
                                            className="absolute inset-0 z-20 bg-surface-page/55 backdrop-blur-[2px]"
                                            aria-hidden="true"
                                        />
                                        <div
                                            role="dialog"
                                            aria-modal="true"
                                            aria-label={selectedItem.name}
                                            className="absolute inset-y-0 right-0 w-[356px] max-w-full z-30 bg-surface-panel border-l border-line-strong flex flex-col overflow-hidden shadow-2xl"
                                        >
                                            {detailPane}
                                        </div>
                                    </>
                                )}
                            </div>
                        );
                    }

                    return detailPane ?? browsePane;
                })()}

                <ActivationConfirmDrawer
                    confirmItem={confirmItem}
                    loadoutSlots={loadoutSlots}
                    showcasedId={showcasedId}
                    marketData={marketData}
                    onClose={() => setConfirmItem(null)}
                    onConfirm={confirmActivation}
                />

                <MarketFilterDrawer
                    open={filterOpen}
                    mode={mode}
                    statusFilter={statusFilter}
                    rarityFilter={rarityFilter}
                    standardFilter={standardFilter}
                    visibleCount={visibleItems.length}
                    onStatusChange={setStatusFilter}
                    onRarityChange={setRarityFilter}
                    onStandardChange={setStandardFilter}
                    onClearAll={() => {
                        setStatusFilter('all');
                        setRarityFilter('all');
                        setStandardFilter('all');
                    }}
                    onClose={() => setFilterOpen(false)}
                />

                <ComplianceGateModal
                    open={compliance.modalOpen}
                    status={compliance.status}
                    isSubmitting={compliance.isSubmitting}
                    error={compliance.error}
                    onSubmit={compliance.submitConsent}
                    onClose={compliance.closeModal}
                    contextLabel="Marketplace Purchase"
                />
            </div>
        </GamePanelShell>
    );
}
