'use client';

import React from 'react';
import { MARKET_CURRENCIES, formatMarketAmount, type MarketCurrency } from '@3077/web3/marketplacePrices';
import { Button } from '../Button';
import { Chip } from '../Chip';
import { HudProgressGauge, HudSectionLabel } from '../HudPrimitives';
import { PanelTabs, TabCount } from '../PanelTabs';
import { CheckGlyphIcon, ChipsHexIcon } from '../icons';
import { PreviewStage, renderMarketItemPreview } from './ItemPreviews';
import {
    ALL_TAB_ICON,
    RARITY_BEAM,
    SORT_LABELS,
    TAB_META,
    TAB_SINGULAR,
    TOKEN_STANDARD_OPTIONS,
    formatCompact,
    formatCurrencyCompact,
    getItemLastSale,
    normalizeTokenStandard,
    rarityPillClass,
    type MarketCategoryFilter,
    type MarketItem,
    type MarketTab,
    type MarketTelemetry,
    type MarketViewMode,
    type Mode,
    type Rarity,
    type SortKey,
    type StatusFilter,
    type TokenStandardFilter,
} from './marketplaceTypes';

interface MarketplaceBrowseViewProps {
    isDesktop?: boolean;
    isXlDesktop?: boolean;
    isProcessing?: boolean;
    selectedItemId?: string | null;
    mode: Mode;
    activeTab: MarketCategoryFilter;
    viewMode: MarketViewMode;
    currency: MarketCurrency;
    marketData: MarketItem[];
    facetBaseItems: MarketItem[];
    totalOwned: number;
    counts: Record<MarketTab, { total: number; owned: number }>;
    telemetry: MarketTelemetry;
    search: string;
    sort: SortKey;
    statusFilter: StatusFilter;
    rarityFilter: 'all' | Rarity;
    standardFilter: TokenStandardFilter;
    activeFilterCount: number;
    filtersSidebarOpen: boolean;
    inspectorOpen: boolean;
    density: 'comfort' | 'compact';
    visibleItems: MarketItem[];
    tabItems: MarketItem[];
    missing: MarketItem[];
    missingTotal: number;
    cheapestMissing: MarketItem | null;
    wallet: string | null;
    showcasedId: string | null;
    railRef: React.RefObject<HTMLDivElement | null>;
    activeChipRef: React.RefObject<HTMLButtonElement | null>;
    isOwnedId: (id: string) => boolean;
    isEquipped: (item: MarketItem) => boolean;
    hasEnoughFor: (wholeChips: number) => boolean;
    shortfallText: (wholeChips: number) => string;
    onSwitchMode: (m: Mode) => void;
    onSelectTab: (t: MarketCategoryFilter) => void;
    onViewModeChange: (v: MarketViewMode) => void;
    onSelectCurrency: (c: MarketCurrency) => void;
    onSearchChange: (q: string) => void;
    onSortChange: (s: SortKey) => void;
    onStatusFilterChange: (s: StatusFilter) => void;
    onRarityFilterChange: (r: 'all' | Rarity) => void;
    onStandardFilterChange: (std: TokenStandardFilter) => void;
    onToggleFiltersSidebar: () => void;
    onToggleInspector: () => void;
    onOpenFilter: () => void;
    onDensityChange: (d: 'comfort' | 'compact') => void;
    onClearFilters: () => void;
    onBuyItem: (item: MarketItem) => void;
    onOpenSell: (item: MarketItem) => void;
    onSelectItem: (item: MarketItem) => void;
    onConfirmItem: (item: MarketItem) => void;
    onCompleteSet: (missing: MarketItem[], total: number) => void;
}

const RARITY_FACETS: ReadonlyArray<{ id: 'all' | Rarity; label: string; dotClass: string }> = [
    { id: 'all', label: 'All Rarities', dotClass: 'bg-ink-faint' },
    { id: 'legendary', label: 'Legendary', dotClass: 'bg-warn' },
    { id: 'rare', label: 'Rare', dotClass: 'bg-accent' },
    { id: 'common', label: 'Common', dotClass: 'bg-line-strong' },
];

const STATUS_FACETS: ReadonlyArray<{ id: StatusFilter; label: string }> = [
    { id: 'all', label: 'All Status' },
    { id: 'sale', label: 'For Sale' },
    { id: 'owned', label: 'Owned' },
];

export function MarketplaceBrowseView({
    isDesktop = false,
    isXlDesktop = false,
    isProcessing = false,
    selectedItemId = null,
    mode,
    activeTab,
    viewMode,
    currency,
    marketData,
    facetBaseItems,
    totalOwned,
    counts,
    telemetry,
    search,
    sort,
    statusFilter,
    rarityFilter,
    standardFilter,
    activeFilterCount,
    filtersSidebarOpen,
    inspectorOpen,
    density,
    visibleItems,
    tabItems,
    missing,
    missingTotal,
    cheapestMissing,
    wallet,
    showcasedId,
    railRef,
    activeChipRef,
    isOwnedId,
    isEquipped,
    hasEnoughFor,
    shortfallText,
    onSwitchMode,
    onSelectTab,
    onViewModeChange,
    onSelectCurrency,
    onSearchChange,
    onSortChange,
    onStatusFilterChange,
    onRarityFilterChange,
    onStandardFilterChange,
    onToggleFiltersSidebar,
    onToggleInspector,
    onOpenFilter,
    onDensityChange,
    onClearFilters,
    onBuyItem,
    onOpenSell,
    onSelectItem,
    onConfirmItem,
    onCompleteSet,
}: MarketplaceBrowseViewProps) {
    const scopeLabel =
        activeTab === 'all'
            ? 'Vault Collection'
            : `${TAB_META.find((t) => t.id === activeTab)?.label ?? 'Category'} Set`;
    const scopeSingular = activeTab === 'all' ? 'NFT' : TAB_SINGULAR[activeTab];

    const getQuickAction = (item: MarketItem) => {
        const owned = isOwnedId(item.id);
        const equipped = isEquipped(item);
        const isLoadout = mode === 'loadout';
        const showcased = showcasedId === item.id;
        const marked = equipped || showcased;
        const canActivateOwned = (Boolean(item.equipValue) && !equipped) || (!item.equipValue && !showcased);

        const label = !isLoadout
            ? owned
                ? canActivateOwned
                    ? item.equipValue
                        ? 'Equip'
                        : 'Showcase'
                    : marked
                      ? equipped
                          ? 'Equipped'
                          : 'Showcased'
                      : 'Inspect'
                : 'Buy Now'
            : item.equipValue
              ? equipped
                  ? 'Equipped'
                  : 'Equip'
              : showcased
                ? 'Showcased'
                : 'Showcase';

        const isPrimaryBuy = !isLoadout && !owned;
        const isPassiveState = (owned && !canActivateOwned) || (isLoadout && marked);

        const run = (e: React.MouseEvent) => {
            e.stopPropagation();
            if (isProcessing) return;
            if (!isLoadout) {
                if (!owned) {
                    if (!wallet || hasEnoughFor(item.price)) onBuyItem(item);
                    else onSelectItem(item);
                } else if (canActivateOwned) {
                    onConfirmItem(item);
                } else {
                    onSelectItem(item);
                }
            } else if (canActivateOwned) {
                onConfirmItem(item);
            } else {
                onSelectItem(item);
            }
        };

        return { owned, equipped, showcased, marked, label, isPrimaryBuy, isPassiveState, run };
    };

    if (isDesktop) {
        const allTabCount = mode === 'loadout' ? totalOwned : marketData.length;
        const openSidebarsCount = (filtersSidebarOpen ? 1 : 0) + (inspectorOpen ? 1 : 0);

        const rarityCounts: Record<'all' | Rarity, number> = {
            all: facetBaseItems.length,
            legendary: facetBaseItems.filter((i) => i.rarity === 'legendary').length,
            rare: facetBaseItems.filter((i) => i.rarity === 'rare').length,
            common: facetBaseItems.filter((i) => i.rarity === 'common').length,
        };
        const statusCounts: Record<StatusFilter, number> = {
            all: facetBaseItems.length,
            sale: facetBaseItems.filter((i) => !isOwnedId(i.id)).length,
            owned: facetBaseItems.filter((i) => isOwnedId(i.id)).length,
        };
        const standardCounts: Record<TokenStandardFilter, number> = {
            all: facetBaseItems.length,
            'ERC-721': facetBaseItems.filter((i) => normalizeTokenStandard(i.chainInfo.standard) === 'ERC-721').length,
            'ERC-1155': facetBaseItems.filter((i) => normalizeTokenStandard(i.chainInfo.standard) === 'ERC-1155').length,
            SBT: facetBaseItems.filter((i) => normalizeTokenStandard(i.chainInfo.standard) === 'SBT').length,
        };

        const togglePriceSort = () => {
            onSortChange(sort === 'price-asc' ? 'price-desc' : 'price-asc');
        };

        return (
            <div className="flex-1 min-h-0 flex flex-row overflow-hidden">
                {/* ── Concept A: Collapsible Left Facet Filter Sidebar ── */}
                {filtersSidebarOpen && (
                    <aside
                        aria-label="Marketplace filters"
                        className="desktop-market-sidebar"
                    >
                        <div className="flex items-center justify-between gap-2 px-3.5 py-3 border-b border-line-soft shrink-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="w-3.5 h-3.5 text-accent shrink-0">
                                    <line x1="4" y1="6" x2="20" y2="6" />
                                    <line x1="7" y1="12" x2="17" y2="12" />
                                    <line x1="10" y1="18" x2="14" y2="18" />
                                </svg>
                                <span className="text-ludo-xs font-mono font-extrabold uppercase tracking-[0.14em] text-ink-strong">
                                    Filters
                                </span>
                                {activeFilterCount > 0 && (
                                    <span className="px-1.5 py-0.5 rounded bg-accent text-accent-ink text-ludo-xs font-mono font-extrabold leading-none tabular-nums">
                                        {activeFilterCount}
                                    </span>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={onToggleFiltersSidebar}
                                aria-label="Collapse filters sidebar"
                                title="Hide filter sidebar (expands NFT grid)"
                                className="w-6 h-6 rounded-md border border-line-soft bg-surface-recessed hover:border-accent/55 hover:text-accent text-ink-muted inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                            >
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
                                    <polyline points="15 18 9 12 15 6" />
                                </svg>
                            </button>
                        </div>

                        <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar p-3 space-y-4">
                            {/* Facet 1: Categories (All + 4 NFT Types) */}
                            <div className="space-y-1">
                                <span className="block px-1.5 text-ludo-xs font-mono font-bold uppercase tracking-[0.14em] text-ink-faint">
                                    Categories
                                </span>
                                <div role="tablist" aria-label="NFT categories" className="flex flex-col gap-0.5">
                                    <button
                                        type="button"
                                        role="tab"
                                        aria-selected={activeTab === 'all'}
                                        onClick={() => onSelectTab('all')}
                                        data-active={activeTab === 'all' ? 'true' : 'false'}
                                        className="desktop-market-facet-row"
                                    >
                                        <span className="inline-flex items-center gap-2 min-w-0">
                                            <span className="shrink-0 opacity-85">{ALL_TAB_ICON}</span>
                                            <span className="truncate">All</span>
                                        </span>
                                        <span className="font-mono text-ludo-xs tabular-nums opacity-80">
                                            {allTabCount}
                                        </span>
                                    </button>
                                    {TAB_META.map((t) => {
                                        const active = activeTab === t.id;
                                        const n = mode === 'loadout' ? counts[t.id].owned : counts[t.id].total;
                                        return (
                                            <button
                                                key={t.id}
                                                type="button"
                                                role="tab"
                                                aria-selected={active}
                                                onClick={() => onSelectTab(t.id)}
                                                data-active={active ? 'true' : 'false'}
                                                className="desktop-market-facet-row"
                                            >
                                                <span className="inline-flex items-center gap-2 min-w-0">
                                                    <span className="shrink-0 opacity-85">{t.icon}</span>
                                                    <span className="truncate">{t.label}</span>
                                                </span>
                                                <span className="font-mono text-ludo-xs tabular-nums opacity-80">
                                                    {n}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Facet 2: Rarity */}
                            <div className="space-y-1 pt-2 border-t border-line-soft">
                                <span className="block px-1.5 text-ludo-xs font-mono font-bold uppercase tracking-[0.14em] text-ink-faint">
                                    Rarity
                                </span>
                                <div role="radiogroup" aria-label="Filter by rarity" className="flex flex-col gap-0.5">
                                    {RARITY_FACETS.map((r) => {
                                        const active = rarityFilter === r.id;
                                        return (
                                            <button
                                                key={r.id}
                                                type="button"
                                                role="radio"
                                                aria-checked={active}
                                                onClick={() => onRarityFilterChange(r.id)}
                                                data-active={active ? 'true' : 'false'}
                                                className="desktop-market-facet-row"
                                            >
                                                <span className="inline-flex items-center gap-2 min-w-0">
                                                    <span className={`w-2 h-2 rounded-full shrink-0 ${r.dotClass}`} aria-hidden="true" />
                                                    <span className="truncate">{r.label}</span>
                                                </span>
                                                <span className="font-mono text-ludo-xs tabular-nums opacity-75">
                                                    {rarityCounts[r.id]}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Facet 3: Status (Store mode only) */}
                            {mode === 'market' && (
                                <div className="space-y-1 pt-2 border-t border-line-soft">
                                    <span className="block px-1.5 text-ludo-xs font-mono font-bold uppercase tracking-[0.14em] text-ink-faint">
                                        Status
                                    </span>
                                    <div role="radiogroup" aria-label="Filter by ownership status" className="flex flex-col gap-0.5">
                                        {STATUS_FACETS.map((st) => {
                                            const active = statusFilter === st.id;
                                            return (
                                                <button
                                                    key={st.id}
                                                    type="button"
                                                    role="radio"
                                                    aria-checked={active}
                                                    onClick={() => onStatusFilterChange(st.id)}
                                                    data-active={active ? 'true' : 'false'}
                                                    className="desktop-market-facet-row"
                                                >
                                                    <span className="truncate">{st.label}</span>
                                                    <span className="font-mono text-ludo-xs tabular-nums opacity-75">
                                                        {statusCounts[st.id]}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Facet 4: Token Standard (ERC-721 / ERC-1155 / SBT) */}
                            <div className="space-y-1 pt-2 border-t border-line-soft">
                                <span className="block px-1.5 text-ludo-xs font-mono font-bold uppercase tracking-[0.14em] text-ink-faint">
                                    Token Standard
                                </span>
                                <div role="radiogroup" aria-label="Filter by NFT token standard" className="flex flex-col gap-0.5">
                                    {TOKEN_STANDARD_OPTIONS.map((opt) => {
                                        const active = standardFilter === opt.id;
                                        return (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                role="radio"
                                                aria-checked={active}
                                                onClick={() => onStandardFilterChange(opt.id)}
                                                data-active={active ? 'true' : 'false'}
                                                className="desktop-market-facet-row"
                                            >
                                                <span className="font-mono truncate">{opt.label}</span>
                                                <span className="font-mono text-ludo-xs tabular-nums opacity-75">
                                                    {standardCounts[opt.id]}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>

                        {(activeFilterCount > 0 || search.trim().length > 0 || activeTab !== 'all') && (
                            <div className="p-2.5 border-t border-line-soft shrink-0">
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    fullWidth
                                    onClick={() => {
                                        onSelectTab('all');
                                        onClearFilters();
                                    }}
                                    className="uppercase tracking-wider"
                                >
                                    Clear All
                                </Button>
                            </div>
                        )}
                    </aside>
                )}

                {/* ── Concept A: Main NFT Trading Floor Workspace ── */}
                <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
                    {/* Row 1: Mode Tabs + Collection Telemetry KPI Strip + Currency + Inspector Toggle */}
                    <div className="shrink-0 px-4 min-h-[54px] border-b border-line-soft bg-surface-panel/50 flex items-center justify-between gap-3 flex-wrap">
                        <div role="tablist" aria-label="Marketplace mode" className="flex items-center gap-5 h-[54px] shrink-0">
                            {([
                                { value: 'market', label: 'Store', count: marketData.length },
                                { value: 'loadout', label: 'My Loadout', count: totalOwned },
                            ] as const).map((tab) => {
                                const active = mode === tab.value;
                                return (
                                    <button
                                        key={tab.value}
                                        type="button"
                                        role="tab"
                                        aria-selected={active}
                                        onClick={() => onSwitchMode(tab.value)}
                                        className={`relative h-full inline-flex items-center gap-2 text-ludo-xs font-extrabold uppercase tracking-[0.12em] transition-colors cursor-pointer shrink-0 ${
                                            active ? 'text-ink-strong' : 'text-ink-muted hover:text-ink-strong'
                                        }`}
                                    >
                                        <span>{tab.label}</span>
                                        <span
                                            className={`px-1.5 py-0.5 rounded-md font-mono text-ludo-xs tabular-nums ${
                                                active
                                                    ? 'bg-accent-soft text-accent border border-accent/35'
                                                    : 'bg-surface-recessed text-ink-faint border border-line-soft'
                                            }`}
                                        >
                                            {tab.count}
                                        </span>
                                        {active && (
                                            <span className="absolute bottom-0 inset-x-0 h-[2px] bg-accent rounded-full" />
                                        )}
                                    </button>
                                );
                            })}
                        </div>

                        {/* Collection Telemetry KPI Strip */}
                        <div className="desktop-market-kpi-strip" aria-label="Collection statistics">
                            <div className="desktop-market-kpi">
                                <span className="desktop-market-kpi-label">Floor</span>
                                <span className="desktop-market-kpi-val text-accent">
                                    {formatCurrencyCompact(telemetry.floorChips, currency)}
                                </span>
                            </div>
                            <div className="desktop-market-kpi">
                                <span className="desktop-market-kpi-label">Volume</span>
                                <span className="desktop-market-kpi-val">
                                    {formatCurrencyCompact(telemetry.volumeChips, currency)}
                                </span>
                            </div>
                            <div className="desktop-market-kpi hidden xl:flex">
                                <span className="desktop-market-kpi-label">Owners</span>
                                <span className="desktop-market-kpi-val">
                                    {formatCompact(telemetry.ownersCount)}
                                </span>
                            </div>
                            <div className="desktop-market-kpi">
                                <span className="desktop-market-kpi-label">Collected</span>
                                <span className="desktop-market-kpi-val text-positive">
                                    {telemetry.ownedCount}/{telemetry.totalCount}
                                </span>
                            </div>
                        </div>

                        {/* Currency Pills + Pin/Collapse Right Inspector Toggle */}
                        <div className="flex items-center gap-2 shrink-0">
                            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-surface-recessed border border-line-soft">
                                {MARKET_CURRENCIES.map((cur) => {
                                    const active = currency === cur;
                                    return (
                                        <button
                                            key={cur}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => onSelectCurrency(cur)}
                                            className={`px-2 py-1 rounded-md text-ludo-xs font-extrabold uppercase tracking-wider transition-colors cursor-pointer ${
                                                active
                                                    ? 'bg-accent text-accent-ink shadow-sm'
                                                    : 'text-ink-muted hover:text-ink-strong'
                                            }`}
                                        >
                                            {cur}
                                        </button>
                                    );
                                })}
                            </div>

                            {isXlDesktop && (
                                <button
                                    type="button"
                                    onClick={onToggleInspector}
                                    aria-pressed={inspectorOpen}
                                    aria-label={inspectorOpen ? 'Collapse 3D inspector panel' : 'Open 3D inspector panel'}
                                    title={inspectorOpen ? 'Collapse 3D Inspector (6-col full width)' : 'Open 3D Loadout Inspector'}
                                    className={`h-8 px-2.5 rounded-lg border inline-flex items-center gap-1.5 text-ludo-xs font-mono font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                                        inspectorOpen
                                            ? 'border-accent/45 bg-accent-soft text-accent'
                                            : 'border-line-soft bg-surface-recessed text-ink-muted hover:text-ink-strong hover:border-line-strong'
                                    }`}
                                >
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5 shrink-0">
                                        <rect x="3" y="4" width="18" height="16" rx="2" />
                                        <line x1="15" y1="4" x2="15" y2="20" />
                                    </svg>
                                    <span className="hidden 2xl:inline">Inspector</span>
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Row 2: Command Toolbar (Filters Toggle + Search + Quick Categories when sidebar closed + Sort + Cards/List View Switcher) */}
                    <div className="shrink-0 px-4 py-2.5 border-b border-line-soft bg-surface-panel/30 flex items-center justify-between gap-2.5 flex-wrap">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                            {/* Left Filter Sidebar Toggle */}
                            <button
                                type="button"
                                onClick={onToggleFiltersSidebar}
                                aria-expanded={filtersSidebarOpen}
                                aria-label={filtersSidebarOpen ? 'Hide filters sidebar' : 'Show filters sidebar'}
                                className={`relative h-8 px-2.5 rounded-lg border inline-flex items-center gap-1.5 text-ludo-xs font-mono font-bold uppercase tracking-wider transition-colors cursor-pointer shrink-0 ${
                                    filtersSidebarOpen || activeFilterCount > 0
                                        ? 'border-accent/50 bg-accent-soft text-accent'
                                        : 'border-line-soft bg-surface-recessed text-ink-muted hover:text-ink-strong hover:border-line-strong'
                                }`}
                            >
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" className="w-3.5 h-3.5 shrink-0">
                                    <line x1="4" y1="6" x2="20" y2="6" />
                                    <line x1="7" y1="12" x2="17" y2="12" />
                                    <line x1="10" y1="18" x2="14" y2="18" />
                                </svg>
                                <span>Filters</span>
                                {activeFilterCount > 0 && (
                                    <span className="px-1 rounded bg-accent text-accent-ink text-ludo-xs font-extrabold leading-4 tabular-nums">
                                        {activeFilterCount}
                                    </span>
                                )}
                            </button>

                            {/* Compact Search Input */}
                            <div className="search-shell w-[200px] xl:w-[240px] max-w-full flex items-center gap-1.5 bg-surface-recessed border border-line-soft rounded-lg px-2.5 h-8 focus-within:border-accent/60 transition-colors overflow-hidden shrink-0">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="w-3.5 h-3.5 shrink-0 text-ink-faint">
                                    <circle cx="11" cy="11" r="7" />
                                    <line x1="21" y1="21" x2="16.5" y2="16.5" />
                                </svg>
                                <input
                                    type="text"
                                    value={search}
                                    onChange={(e) => onSearchChange(e.target.value)}
                                    aria-label="Search NFTs"
                                    placeholder="Search NFTs, traits, ERC…"
                                    autoComplete="off"
                                    autoCorrect="off"
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    className="flex-1 min-w-0 bg-transparent border-0 p-0 text-ludo-xs font-bold text-ink-strong placeholder:text-ink-faint focus:outline-none"
                                />
                                {search && (
                                    <button
                                        type="button"
                                        onClick={() => onSearchChange('')}
                                        className="shrink-0 w-4 h-4 flex items-center justify-center rounded-full bg-surface-hover text-ink-muted hover:text-ink-strong cursor-pointer"
                                        aria-label="Clear search"
                                    >
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className="w-2.5 h-2.5">
                                            <line x1="18" y1="6" x2="6" y2="18" />
                                            <line x1="6" y1="6" x2="18" y2="18" />
                                        </svg>
                                    </button>
                                )}
                            </div>

                            {/* Inline Category Pills when Left Filter Sidebar is collapsed */}
                            {!filtersSidebarOpen && (
                                <div role="tablist" aria-label="Quick categories" className="hidden lg:flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar">
                                    <button
                                        type="button"
                                        role="tab"
                                        aria-selected={activeTab === 'all'}
                                        onClick={() => onSelectTab('all')}
                                        className={`px-2.5 h-8 rounded-lg border text-ludo-xs font-mono font-bold uppercase tracking-wider transition-colors cursor-pointer shrink-0 ${
                                            activeTab === 'all'
                                                ? 'bg-accent-soft border-accent/45 text-accent'
                                                : 'bg-surface-recessed border-line-soft text-ink-muted hover:text-ink-strong'
                                        }`}
                                    >
                                        All {allTabCount}
                                    </button>
                                    {TAB_META.map((t) => {
                                        const active = activeTab === t.id;
                                        const n = mode === 'loadout' ? counts[t.id].owned : counts[t.id].total;
                                        return (
                                            <button
                                                key={t.id}
                                                type="button"
                                                role="tab"
                                                aria-selected={active}
                                                onClick={() => onSelectTab(t.id)}
                                                className={`px-2.5 h-8 rounded-lg border text-ludo-xs font-mono font-bold uppercase tracking-wider transition-colors cursor-pointer shrink-0 ${
                                                    active
                                                        ? 'bg-accent-soft border-accent/45 text-accent'
                                                        : 'bg-surface-recessed border-line-soft text-ink-muted hover:text-ink-strong'
                                                }`}
                                            >
                                                {t.label} {n}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                            <span className="hidden xl:inline text-ludo-xs font-mono font-bold text-ink-faint tabular-nums">
                                {visibleItems.length} {visibleItems.length === 1 ? 'NFT' : 'NFTs'}
                            </span>

                            {/* Sort Dropdown */}
                            <div className="relative">
                                <select
                                    value={sort}
                                    onChange={(e) => onSortChange(e.target.value as SortKey)}
                                    className="appearance-none h-8 bg-surface-recessed border border-line-soft rounded-lg pl-2.5 pr-7 text-ludo-xs font-bold text-ink-strong focus:outline-none focus:border-accent/60 cursor-pointer"
                                    aria-label="Sort NFTs"
                                >
                                    {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
                                        <option key={k} value={k} className="bg-surface-panel text-ink-strong">
                                            {SORT_LABELS[k]}
                                        </option>
                                    ))}
                                </select>
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-3 h-3 absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none">
                                    <polyline points="6 9 12 15 18 9" />
                                </svg>
                            </div>

                            {/* Segmented View Mode Switcher: Cards View | List View */}
                            <div
                                role="group"
                                aria-label="Marketplace view mode"
                                className="inline-flex items-center h-8 p-0.5 rounded-lg bg-surface-recessed border border-line-soft gap-0.5"
                            >
                                <button
                                    type="button"
                                    aria-pressed={viewMode === 'cards'}
                                    aria-label="Cards view"
                                    onClick={() => onViewModeChange('cards')}
                                    className={`h-full px-2.5 rounded-md inline-flex items-center gap-1.5 text-ludo-xs font-mono font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                                        viewMode === 'cards'
                                            ? 'bg-accent text-accent-ink shadow-sm'
                                            : 'text-ink-muted hover:text-ink-strong'
                                    }`}
                                >
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-3.5 h-3.5 shrink-0">
                                        <rect x="3" y="3" width="7" height="7" rx="1.2" />
                                        <rect x="14" y="3" width="7" height="7" rx="1.2" />
                                        <rect x="3" y="14" width="7" height="7" rx="1.2" />
                                        <rect x="14" y="14" width="7" height="7" rx="1.2" />
                                    </svg>
                                    <span>Cards</span>
                                </button>
                                <button
                                    type="button"
                                    aria-pressed={viewMode === 'list'}
                                    aria-label="List view"
                                    onClick={() => onViewModeChange('list')}
                                    className={`h-full px-2.5 rounded-md inline-flex items-center gap-1.5 text-ludo-xs font-mono font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                                        viewMode === 'list'
                                            ? 'bg-accent text-accent-ink shadow-sm'
                                            : 'text-ink-muted hover:text-ink-strong'
                                    }`}
                                >
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="w-3.5 h-3.5 shrink-0">
                                        <line x1="8" y1="6" x2="21" y2="6" />
                                        <line x1="8" y1="12" x2="21" y2="12" />
                                        <line x1="8" y1="18" x2="21" y2="18" />
                                        <circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" />
                                        <circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" />
                                        <circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" />
                                    </svg>
                                    <span>List</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Scrollable NFT Browse Stage: Dense 5/6-Col Cards View OR Sortable Orderbook List View */}
                    <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-4 py-3.5">
                        {visibleItems.length === 0 ? (
                            <div className="flex flex-col items-center justify-center text-center py-14 px-6 rounded-2xl border border-line-soft bg-surface-panel/45">
                                <div className="w-14 h-14 rounded-2xl bg-surface-recessed border border-line-soft flex items-center justify-center mb-3.5 text-ink-faint">
                                    {activeTab === 'all' ? ALL_TAB_ICON : TAB_META.find((t) => t.id === activeTab)?.icon}
                                </div>
                                <h3 className="text-ink-strong font-extrabold text-ludo-md mb-1">
                                    {mode === 'loadout' ? 'No owned NFTs match this view' : 'No NFTs match those filters'}
                                </h3>
                                <p className="text-ink-muted text-ludo-xs mb-4 max-w-[280px]">
                                    {mode === 'loadout'
                                        ? 'Acquire NFTs from the Store — anything you own appears here, ready to equip or showcase.'
                                        : 'Try clearing a facet filter or adjusting your search query.'}
                                </p>
                                {mode === 'loadout' ? (
                                    <Button variant="secondary" size="md" onClick={() => onSwitchMode('market')} className="px-5 uppercase tracking-widest">
                                        Browse Store
                                    </Button>
                                ) : (
                                    <Button
                                        variant="secondary"
                                        size="md"
                                        onClick={() => {
                                            onSelectTab('all');
                                            onClearFilters();
                                        }}
                                        className="px-5 uppercase tracking-widest"
                                    >
                                        Clear Filters
                                    </Button>
                                )}
                            </div>
                        ) : viewMode === 'cards' ? (
                            /* ── CARDS VIEW: High-Density 5-Col / 6-Col Square 1:1 NFT Grid ── */
                            <div
                                className="desktop-market-grid"
                                data-sidebars={String(openSidebarsCount)}
                            >
                                {visibleItems.map((item) => {
                                    const qa = getQuickAction(item);
                                    const isSelected = selectedItemId === item.id;
                                    const std = normalizeTokenStandard(item.chainInfo.standard);

                                    return (
                                        <div
                                            key={item.id}
                                            role="button"
                                            tabIndex={0}
                                            onClick={() => onSelectItem(item)}
                                            onKeyDown={(e) => {
                                                if (e.target !== e.currentTarget) return;
                                                if (e.key === 'Enter' || e.key === ' ') {
                                                    e.preventDefault();
                                                    onSelectItem(item);
                                                }
                                            }}
                                            aria-label={`Inspect ${item.name} (${std}, ${item.rarity})`}
                                            data-selected={isSelected ? 'true' : 'false'}
                                            data-marked={qa.marked ? 'true' : 'false'}
                                            className="desktop-market-card card-3077 group"
                                        >
                                            <div className={`absolute left-0 top-2.5 bottom-2.5 w-[2.5px] rounded-full z-20 ${RARITY_BEAM[item.rarity]}`} />

                                            {/* Compact 1:1 Square NFT Artwork Chamber */}
                                            <div className={`relative ${item.previewColor} aspect-square flex items-center justify-center overflow-hidden`}>
                                                <div
                                                    className="absolute inset-0 pointer-events-none"
                                                    style={{ background: 'radial-gradient(circle at 50% 34%, color-mix(in srgb, var(--ink-strong) 10%, transparent), transparent 68%)' }}
                                                />
                                                <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-surface-page/55 pointer-events-none" />
                                                {item.rarity === 'legendary' && <div className="absolute inset-0 bg-warn/10 pointer-events-none" />}
                                                <PreviewStage haloPx="84px" rarity={item.rarity} />

                                                {/* Top-Left: Token Standard Micro-Badge */}
                                                <span className="absolute top-1.5 left-2 z-20 px-1.5 py-0.5 rounded bg-surface-panel/90 border border-line-soft font-mono text-ludo-xs font-bold text-ink-muted leading-none backdrop-blur-sm">
                                                    {std}
                                                </span>

                                                {/* Top-Right: Rarity Badge */}
                                                <span className={`absolute top-1.5 right-1.5 z-20 px-1.5 py-0.5 rounded font-mono text-ludo-xs font-extrabold uppercase leading-none bg-surface-panel/92 border backdrop-blur-sm ${rarityPillClass(item.rarity)}`}>
                                                    {item.rarity === 'legendary' ? 'Leg.' : item.rarity}
                                                </span>

                                                {/* Center: Scaled Miniature NFT Preview */}
                                                <div className="relative z-10 desktop-market-card-media">
                                                    {renderMarketItemPreview(item, 60)}
                                                </div>

                                                {/* Bottom-Right: Equipped / Showcased / Owned Status Pill */}
                                                {qa.marked ? (
                                                    <span className="absolute bottom-1.5 right-1.5 z-20 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-surface-panel/92 border border-positive/55 text-positive font-mono text-ludo-xs font-extrabold uppercase leading-none backdrop-blur-sm">
                                                        <CheckGlyphIcon className="w-2.5 h-2.5 shrink-0" />
                                                        <span>{qa.equipped ? 'Active' : 'Shown'}</span>
                                                    </span>
                                                ) : qa.owned ? (
                                                    <span className="absolute bottom-1.5 right-1.5 z-20 px-1.5 py-0.5 rounded bg-surface-panel/92 border border-line-soft text-ink-strong font-mono text-ludo-xs font-bold uppercase leading-none backdrop-blur-sm">
                                                        Owned
                                                    </span>
                                                ) : null}
                                            </div>

                                            {/* Stacked 3-Line Compact Footer (Zero Horizontal Cramping at 5–6 Cols) */}
                                            <div className="p-2.5 flex flex-col gap-1.5 bg-surface-panel/85">
                                                <div className="min-w-0">
                                                    <h3 className="text-ludo-xs font-extrabold text-ink-strong truncate leading-snug" title={item.name}>
                                                        {item.name}
                                                    </h3>
                                                    <div className="flex items-center justify-between gap-1 mt-0.5 min-w-0">
                                                        <span className="inline-flex items-center gap-1 min-w-0">
                                                            {currency === 'CHIPS' && item.price > 0 && (
                                                                <ChipsHexIcon className="w-3 h-3 text-accent shrink-0" active />
                                                            )}
                                                            <span className="text-ludo-xs font-extrabold text-ink-strong font-mono tabular-nums truncate">
                                                                {formatCurrencyCompact(item.price, currency)}
                                                            </span>
                                                        </span>
                                                        <span className="text-ludo-xs font-mono text-ink-faint truncate shrink-0">
                                                            {TAB_SINGULAR[item.type]}
                                                        </span>
                                                    </div>
                                                </div>

                                                <button
                                                    type="button"
                                                    disabled={isProcessing}
                                                    onClick={qa.run}
                                                    data-tone={qa.isPrimaryBuy ? 'buy' : qa.isPassiveState ? 'passive' : 'equip'}
                                                    className="desktop-market-card-cta"
                                                >
                                                    {qa.label}
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : (
                            /* ── LIST VIEW: Sortable NFT Orderbook Table ── */
                            <div className="desktop-market-table-wrap">
                                <table className="desktop-market-table" aria-label="NFT Marketplace orderbook">
                                    <thead>
                                        <tr>
                                            <th scope="col" className="text-left pl-3">Asset</th>
                                            <th scope="col" className="text-left">Collection &amp; Std</th>
                                            <th scope="col" className="text-left">
                                                <button
                                                    type="button"
                                                    onClick={() => onSortChange('rarity')}
                                                    className="inline-flex items-center gap-1 hover:text-ink-strong transition-colors cursor-pointer uppercase"
                                                >
                                                    <span>Rarity</span>
                                                    {sort === 'rarity' && <span className="text-accent">↓</span>}
                                                </button>
                                            </th>
                                            <th scope="col" className="text-right">Floor</th>
                                            <th scope="col" className="text-right hidden xl:table-cell">Last Sale</th>
                                            <th scope="col" className="text-right">
                                                <button
                                                    type="button"
                                                    onClick={togglePriceSort}
                                                    className="inline-flex items-center gap-1 hover:text-ink-strong transition-colors cursor-pointer uppercase"
                                                >
                                                    <span>Price</span>
                                                    {sort === 'price-asc' && <span className="text-accent">↑</span>}
                                                    {sort === 'price-desc' && <span className="text-accent">↓</span>}
                                                </button>
                                            </th>
                                            <th scope="col" className="text-left">Status</th>
                                            <th scope="col" className="text-right pr-3">Action</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {visibleItems.map((item) => {
                                            const qa = getQuickAction(item);
                                            const isSelected = selectedItemId === item.id;
                                            const std = normalizeTokenStandard(item.chainInfo.standard);
                                            const sale = getItemLastSale(item);

                                            return (
                                                <tr
                                                    key={item.id}
                                                    tabIndex={0}
                                                    onClick={() => onSelectItem(item)}
                                                    onKeyDown={(e) => {
                                                        if (e.target !== e.currentTarget) return;
                                                        if (e.key === 'Enter' || e.key === ' ') {
                                                            e.preventDefault();
                                                            onSelectItem(item);
                                                        }
                                                    }}
                                                    data-selected={isSelected ? 'true' : 'false'}
                                                    className="desktop-market-row"
                                                >
                                                    {/* Asset: 36x36 Thumbnail + Name + Type */}
                                                    <td className="pl-3">
                                                        <div className="flex items-center gap-2.5 min-w-0">
                                                            <div className={`w-9 h-9 rounded-lg ${item.previewColor} border border-line-soft flex items-center justify-center overflow-hidden shrink-0`}>
                                                                {renderMarketItemPreview(item, 24)}
                                                            </div>
                                                            <div className="min-w-0">
                                                                <div className="text-ludo-sm font-extrabold text-ink-strong truncate">
                                                                    {item.name}
                                                                </div>
                                                                <div className="text-ludo-xs font-mono text-ink-faint uppercase">
                                                                    {TAB_SINGULAR[item.type]}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </td>

                                                    {/* Collection & Token Standard */}
                                                    <td>
                                                        <div className="flex items-center gap-1.5 min-w-0">
                                                            <span className="px-1.5 py-0.5 rounded bg-surface-recessed border border-line-soft font-mono text-ludo-xs font-bold text-ink-muted shrink-0">
                                                                {std}
                                                            </span>
                                                            <span className="text-ludo-xs font-semibold text-ink-muted truncate">
                                                                {item.collection}
                                                            </span>
                                                        </div>
                                                    </td>

                                                    {/* Rarity */}
                                                    <td>
                                                        <span className={`inline-flex px-2 py-0.5 rounded-md font-mono text-ludo-xs font-extrabold uppercase border ${rarityPillClass(item.rarity)}`}>
                                                            {item.rarity}
                                                        </span>
                                                    </td>

                                                    {/* Floor */}
                                                    <td className="text-right font-mono text-ludo-xs text-ink-muted tabular-nums whitespace-nowrap">
                                                        {item.collectionStats.floor > 0
                                                            ? formatCurrencyCompact(item.collectionStats.floor, currency)
                                                            : '—'}
                                                    </td>

                                                    {/* Last Sale */}
                                                    <td className="text-right font-mono text-ludo-xs text-ink-faint tabular-nums whitespace-nowrap hidden xl:table-cell">
                                                        {sale !== undefined
                                                            ? formatCurrencyCompact(sale, currency)
                                                            : '—'}
                                                    </td>

                                                    {/* Price */}
                                                    <td className="text-right font-mono text-ludo-xs font-extrabold text-ink-strong tabular-nums whitespace-nowrap">
                                                        <span className="inline-flex items-center justify-end gap-1">
                                                            {currency === 'CHIPS' && item.price > 0 && (
                                                                <ChipsHexIcon className="w-3 h-3 text-accent shrink-0" active />
                                                            )}
                                                            <span>{formatCurrencyCompact(item.price, currency)}</span>
                                                        </span>
                                                    </td>

                                                    {/* Status */}
                                                    <td>
                                                        {qa.marked ? (
                                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-positive/12 border border-positive/40 text-positive font-mono text-ludo-xs font-extrabold uppercase whitespace-nowrap">
                                                                <CheckGlyphIcon className="w-2.5 h-2.5 shrink-0" />
                                                                <span>{qa.equipped ? 'Equipped' : 'Showcased'}</span>
                                                            </span>
                                                        ) : qa.owned ? (
                                                            <span className="inline-flex px-2 py-0.5 rounded-md bg-surface-recessed border border-line-soft text-ink-strong font-mono text-ludo-xs font-bold uppercase whitespace-nowrap">
                                                                Owned
                                                            </span>
                                                        ) : (
                                                            <span className="text-ludo-xs font-mono text-ink-muted whitespace-nowrap">
                                                                Available
                                                            </span>
                                                        )}
                                                    </td>

                                                    {/* 1-Click Action */}
                                                    <td className="text-right pr-3">
                                                        <button
                                                            type="button"
                                                            disabled={isProcessing}
                                                            onClick={qa.run}
                                                            data-tone={qa.isPrimaryBuy ? 'buy' : qa.isPassiveState ? 'passive' : 'equip'}
                                                            className="desktop-market-row-cta"
                                                        >
                                                            {qa.label}
                                                        </button>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>

                    {/* Pinned Slim Set / Vault Completion Bar */}
                    {mode === 'market' && tabItems.length > 0 && (
                        <div className="shrink-0 px-4 py-2.5 border-t border-line-soft bg-surface-panel/65">
                            {missing.length === 0 ? (
                                <div className="flex items-center gap-3 rounded-xl border border-positive/35 bg-positive/10 px-3.5 py-2">
                                    <div className="w-7 h-7 rounded-full bg-positive/20 flex items-center justify-center shrink-0">
                                        <CheckGlyphIcon className="w-3.5 h-3.5 text-positive" />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="text-ludo-xs font-mono font-extrabold text-positive uppercase tracking-[0.14em]">
                                            Set Complete
                                        </div>
                                        <div className="text-ludo-xs font-bold text-ink-muted truncate">
                                            Every {scopeSingular} piece is unlocked in your vault.
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <div className="flex items-center justify-between gap-3 rounded-xl border border-line-soft bg-surface-recessed/70 px-3.5 py-2">
                                    <div className="flex-1 min-w-0 space-y-1">
                                        <div className="flex items-center justify-between gap-2 text-ludo-xs">
                                            <span className="inline-flex items-center gap-2 font-mono font-extrabold uppercase tracking-[0.12em] text-ink-muted">
                                                <span>{scopeLabel}</span>
                                                <span className="px-1.5 py-0.5 rounded bg-surface-panel border border-line-soft font-mono text-ink-strong tabular-nums">
                                                    {tabItems.length - missing.length}/{tabItems.length}
                                                </span>
                                            </span>
                                            {cheapestMissing && (
                                                <span className="truncate font-bold text-ink-faint">
                                                    Next: <span className="text-ink-strong">{cheapestMissing.name}</span> ·{' '}
                                                    <span className="text-warn font-mono">{formatCurrencyCompact(cheapestMissing.price, currency)}</span>
                                                </span>
                                            )}
                                        </div>
                                        <HudProgressGauge
                                            percent={((tabItems.length - missing.length) / tabItems.length) * 100}
                                            tone="accent"
                                        />
                                    </div>

                                    <Button
                                        variant="primary"
                                        size="sm"
                                        onClick={() => onCompleteSet(missing, missingTotal)}
                                        disabled={isProcessing || (Boolean(wallet) && !hasEnoughFor(missingTotal))}
                                        className="shrink-0 px-3.5 whitespace-nowrap"
                                    >
                                        {!wallet || hasEnoughFor(missingTotal)
                                            ? `Complete Set · ${formatCurrencyCompact(missingTotal, currency)}`
                                            : `Locked · Need ${shortfallText(missingTotal)}`}
                                    </Button>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
        );
    }

    // ─── Mobile Browse View (supports All tab + Cards / List switcher) ───
    const mobileAllCount = mode === 'loadout' ? totalOwned : marketData.length;

    return (
        <>
            {/* Mode switcher: STORE vs LOADOUT */}
            <div className="px-5 pt-3 relative z-10 shrink-0">
                <PanelTabs
                    value={mode}
                    onPick={onSwitchMode}
                    options={[
                        { value: 'market', label: 'Store', badge: <TabCount active={mode === 'market'}>{marketData.length}</TabCount> },
                        { value: 'loadout', label: 'Loadout', badge: <TabCount active={mode === 'loadout'}>{totalOwned}</TabCount> },
                    ]}
                />
            </div>

            {/* Category rail (All + Themes/Dices/Tokens/Relics) */}
            <div className="px-5 pt-3 relative z-10 shrink-0">
                <div ref={railRef} className="market-cat-rail flex gap-1.5 w-full overflow-x-auto no-scrollbar">
                    <Chip
                        ref={activeTab === 'all' ? activeChipRef : undefined}
                        type="filter"
                        active={activeTab === 'all'}
                        onClick={() => onSelectTab('all')}
                        className="chip-market shrink-0 justify-center whitespace-nowrap"
                    >
                        <span className={`market-chip-icon shrink-0 ${activeTab === 'all' ? 'is-active' : ''}`}>{ALL_TAB_ICON}</span>
                        All
                        <span className={`market-chip-count shrink-0 px-1.5 rounded-md text-ludo-xs font-mono ${activeTab === 'all' ? 'is-active' : ''}`}>{mobileAllCount}</span>
                    </Chip>
                    {TAB_META.map(t => {
                        const active = activeTab === t.id;
                        const n = mode === 'loadout' ? counts[t.id].owned : counts[t.id].total;
                        return (
                            <Chip
                                key={t.id}
                                ref={active ? activeChipRef : undefined}
                                type="filter"
                                active={active}
                                onClick={() => onSelectTab(t.id)}
                                className="chip-market shrink-0 justify-center whitespace-nowrap"
                            >
                                <span className={`market-chip-icon shrink-0 ${active ? 'is-active' : ''}`}>{t.icon}</span>
                                {t.label}
                                <span className={`market-chip-count shrink-0 px-1.5 rounded-md text-ludo-xs font-mono ${active ? 'is-active' : ''}`}>{n}</span>
                            </Chip>
                        );
                    })}
                </div>
            </div>

            {/* Payment currency toggle: CHIPS / USDC / ETH on Base Sepolia */}
            <div className="px-5 pt-2.5 relative z-10 shrink-0 flex items-center justify-between gap-2">
                <span className="text-ludo-xs font-extrabold uppercase tracking-widest text-ink-faint">Pay with</span>
                <div className="inline-flex items-center gap-1 p-0.5 rounded-xl bg-surface-recessed border border-line-soft">
                    {MARKET_CURRENCIES.map((cur) => {
                        const active = currency === cur;
                        return (
                            <button
                                key={cur}
                                type="button"
                                onClick={() => onSelectCurrency(cur)}
                                className={`px-2.5 py-1 rounded-lg text-ludo-xs font-extrabold uppercase tracking-wider transition-colors ${active ? 'bg-accent text-accent-ink shadow-sm' : 'text-ink-muted hover:text-ink-strong'}`}
                            >
                                {cur}
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Toolbar: search / sort / filter / view mode */}
            <div className="px-5 pt-3 relative z-10 shrink-0">
                <div className="flex items-stretch gap-1.5">
                    <div className="search-shell flex w-[124px] items-center gap-1.5 bg-surface-recessed border border-line-soft rounded-lg pl-2 pr-1 h-9 focus-within:border-accent/60 transition-colors overflow-hidden">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="w-3.5 h-3.5 shrink-0 text-ink-faint">
                            <circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.5" y2="16.5" />
                        </svg>
                        <textarea
                            value={search}
                            rows={1}
                            onChange={e => onSearchChange(e.target.value)}
                            placeholder="Search"
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            enterKeyHint="search"
                            className="flex-1 min-w-0 resize-none overflow-hidden bg-transparent border-0 p-0 text-ludo-sm font-bold text-ink-strong placeholder:text-ink-faint outline-none focus:outline-none focus-visible:outline-none focus:ring-0 shadow-none"
                        />
                        {search && (
                            <button
                                onClick={() => onSearchChange('')}
                                className="shrink-0 w-5 h-5 flex items-center justify-center rounded-full bg-surface-hover text-ink-muted hover:text-ink-strong"
                                aria-label="Clear search"
                            >
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className="w-2.5 h-2.5"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                            </button>
                        )}
                    </div>

                    <div className="relative flex-1 min-w-0">
                        <select
                            value={sort}
                            onChange={e => onSortChange(e.target.value as SortKey)}
                            className="appearance-none w-full h-9 bg-surface-recessed border border-line-soft rounded-lg pl-2 pr-6 text-ludo-sm font-bold text-ink-strong truncate focus:outline-none focus:border-accent/60 transition-colors"
                            aria-label="Sort items"
                        >
                            {(Object.keys(SORT_LABELS) as SortKey[]).map(k => (
                                <option key={k} value={k} className="bg-surface-panel text-ink-strong">{SORT_LABELS[k]}</option>
                            ))}
                        </select>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-3 h-3 absolute right-1.5 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none"><polyline points="6 9 12 15 18 9" /></svg>
                    </div>

                    <button
                        onClick={onOpenFilter}
                        className={`relative shrink-0 w-9 h-9 rounded-lg border flex items-center justify-center transition-colors ${activeFilterCount > 0 ? 'border-accent/60 bg-accent-soft text-accent' : 'border-line-soft bg-surface-recessed text-ink-muted hover:text-ink-strong'}`}
                        aria-label="Open filters"
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="w-[18px] h-[18px]"><line x1="4" y1="6" x2="20" y2="6" /><line x1="7" y1="12" x2="17" y2="12" /><line x1="10" y1="18" x2="14" y2="18" /></svg>
                        {activeFilterCount > 0 && (
                            <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-accent text-accent-ink text-ludo-xs font-extrabold flex items-center justify-center">
                                {activeFilterCount}
                            </span>
                        )}
                    </button>

                    <div className="flex shrink-0 items-center h-9 bg-surface-recessed border border-line-soft rounded-lg p-0.5 gap-0.5">
                        <button
                            type="button"
                            onClick={() => {
                                if (viewMode === 'cards') onDensityChange(density === 'compact' ? 'comfort' : 'compact');
                                else onViewModeChange('cards');
                            }}
                            className={`shrink-0 h-full aspect-square rounded-md flex items-center justify-center transition-colors ${viewMode === 'cards' ? 'bg-surface-active text-ink-strong' : 'text-ink-muted hover:text-ink-strong hover:bg-surface-hover'}`}
                            aria-label="Cards view"
                        >
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" className="w-[17px] h-[17px]">
                                <rect x="3" y="3" width="7" height="7" rx="1" />
                                <rect x="14" y="3" width="7" height="7" rx="1" />
                                <rect x="3" y="14" width="7" height="7" rx="1" />
                                <rect x="14" y="14" width="7" height="7" rx="1" />
                            </svg>
                        </button>
                        <button
                            type="button"
                            onClick={() => onViewModeChange('list')}
                            className={`shrink-0 h-full aspect-square rounded-md flex items-center justify-center transition-colors ${viewMode === 'list' ? 'bg-surface-active text-ink-strong' : 'text-ink-muted hover:text-ink-strong hover:bg-surface-hover'}`}
                            aria-label="List view"
                        >
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" className="w-[17px] h-[17px]">
                                <line x1="8" y1="6" x2="21" y2="6" />
                                <line x1="8" y1="12" x2="21" y2="12" />
                                <line x1="8" y1="18" x2="21" y2="18" />
                                <circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" />
                                <circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" />
                                <circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" />
                            </svg>
                        </button>
                    </div>
                </div>

                <div className="mt-2.5 mb-0.5">
                    <HudSectionLabel
                        right={mode === 'loadout' ? <span className="text-ludo-xs font-bold uppercase tracking-widest text-ink-faint">in your vault</span> : undefined}
                    >
                        {visibleItems.length} {visibleItems.length === 1 ? 'NFT' : 'NFTS'}
                    </HudSectionLabel>
                </div>
            </div>

            {/* Scrollable grid or list */}
            <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar pt-2 px-5 mb-2 relative z-10">
                {visibleItems.length === 0 ? (
                    <div className="flex flex-col items-center justify-center text-center py-14 px-6">
                        <div className="w-16 h-16 rounded-2xl bg-surface-recessed border border-line-soft flex items-center justify-center mb-4 text-ink-faint">
                            {activeTab === 'all' ? ALL_TAB_ICON : TAB_META.find(t => t.id === activeTab)?.icon}
                        </div>
                        <h3 className="text-ink-strong font-extrabold text-sm mb-1">
                            {mode === 'loadout' ? 'No owned NFTs in this view yet' : 'Nothing matches those filters'}
                        </h3>
                        <p className="text-ink-muted text-xs mb-5 max-w-[220px]">
                            {mode === 'loadout'
                                ? 'Grab NFTs from the store — anything you buy lands here, ready to equip.'
                                : 'Try a different search or clear the active filters.'}
                        </p>
                        {mode === 'loadout' ? (
                            <Button variant="secondary" size="md" onClick={() => onSwitchMode('market')} className="px-5 uppercase tracking-widest">
                                Browse store
                            </Button>
                        ) : (
                            <Button variant="secondary" size="md" onClick={onClearFilters} className="px-5 uppercase tracking-widest">
                                Clear filters
                            </Button>
                        )}
                    </div>
                ) : viewMode === 'list' ? (
                    <div className="flex flex-col gap-2 pb-2">
                        {visibleItems.map((item) => {
                            const qa = getQuickAction(item);
                            const std = normalizeTokenStandard(item.chainInfo.standard);
                            return (
                                <div
                                    key={item.id}
                                    onClick={() => onSelectItem(item)}
                                    className={`card-3077 flex items-center gap-3 p-2.5 rounded-xl bg-surface-panel border cursor-pointer transition-colors ${
                                        qa.marked ? 'border-positive/55' : 'border-line-soft hover:border-line-strong'
                                    }`}
                                >
                                    <div className={`w-11 h-11 rounded-lg ${item.previewColor} border border-line-soft flex items-center justify-center shrink-0 overflow-hidden`}>
                                        {renderMarketItemPreview(item, 28)}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                            <span className="text-ludo-sm font-extrabold text-ink-strong truncate">{item.name}</span>
                                            <span className="px-1 py-0.5 rounded bg-surface-recessed border border-line-soft font-mono text-ludo-xs text-ink-faint shrink-0">
                                                {std}
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-2 mt-0.5">
                                            <span className="text-ludo-xs font-mono font-bold text-ink-strong tabular-nums">
                                                {formatCurrencyCompact(item.price, currency)}
                                            </span>
                                            <span className={`px-1.5 py-0.5 rounded font-mono text-ludo-xs font-bold uppercase border ${rarityPillClass(item.rarity)}`}>
                                                {item.rarity}
                                            </span>
                                        </div>
                                    </div>
                                    <Button variant={qa.isPrimaryBuy ? 'primary' : 'secondary'} size="sm" onClick={qa.run} className="shrink-0 uppercase">
                                        {qa.label}
                                    </Button>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className={`grid ${density === 'comfort' ? 'grid-cols-2 gap-3' : 'grid-cols-3 gap-2'} pb-2`}>
                        {visibleItems.map(item => {
                            const owned = isOwnedId(item.id);
                            const equipped = isEquipped(item);
                            const isLoadout = mode === 'loadout';
                            const showcased = showcasedId === item.id;
                            const marked = isLoadout && (equipped || showcased);
                            const quickLabel = !isLoadout
                                ? (owned ? 'SELL' : `BUY · ${formatCurrencyCompact(item.price, currency)}`)
                                : (item.equipValue ? (equipped ? null : 'ACTIVATE') : (showcased ? null : 'SHOWCASE'));
                            const runQuick = (e: React.MouseEvent) => {
                                e.stopPropagation();
                                if (!isLoadout) {
                                    if (!owned) {
                                        if (wallet && hasEnoughFor(item.price)) onBuyItem(item);
                                        else onSelectItem(item);
                                    } else onOpenSell(item);
                                } else if ((item.equipValue && !equipped) || (!item.equipValue && !showcased)) {
                                    onConfirmItem(item);
                                }
                            };
                            const onTap = () => {
                                if (isLoadout && ((item.equipValue && !equipped) || (!item.equipValue && !showcased))) onConfirmItem(item);
                                else onSelectItem(item);
                            };
                            return (
                                <div
                                    key={item.id}
                                    onClick={onTap}
                                    className={`card-3077 group relative rounded-2xl bg-surface-panel border border-line-soft overflow-hidden cursor-pointer transition-all hover:border-line-strong hover:bg-surface-hover active:scale-[0.98] ${marked ? 'ring-1 ring-positive/60 shadow-[0_0_20px_rgba(74,222,128,0.16)]' : ''}`}
                                >
                                    <div className={`absolute left-0 top-3 bottom-3 w-[3px] rounded-full z-20 ${RARITY_BEAM[item.rarity]}`} />
                                    <div className={`relative ${item.previewColor} aspect-square flex items-center justify-center overflow-hidden`}>
                                        <div
                                            className="absolute inset-0 pointer-events-none"
                                            style={{ background: 'radial-gradient(circle at 50% 30%, color-mix(in srgb, var(--ink-strong) 12%, transparent), transparent 65%)' }}
                                        />
                                        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-surface-page/55 pointer-events-none" />
                                        {item.rarity === 'legendary' && <div className="absolute inset-0 bg-warn/10 pointer-events-none" />}
                                        <PreviewStage haloPx={density === 'comfort' ? '110px' : '78px'} rarity={item.rarity} />
                                        <div className={`absolute top-2 left-2.5 z-20 rounded-md flex items-center justify-center font-extrabold backdrop-blur-sm border ${density === 'comfort' ? 'w-5 h-5 text-ludo-xs' : 'w-4 h-4 text-ludo-xs'} ${rarityPillClass(item.rarity)}`}>
                                            {item.rarity === 'common' ? 'C' : item.rarity === 'rare' ? 'R' : 'L'}
                                        </div>
                                        <div className="relative z-10 transition-transform duration-300 group-hover:scale-110 group-hover:-translate-y-0.5">
                                            {renderMarketItemPreview(item, density === 'comfort' ? 72 : 56)}
                                        </div>
                                        {!isLoadout && owned && (
                                            <div className="absolute top-2 right-2 z-20 px-1.5 py-0.5 rounded-md bg-surface-panel/90 border border-line-soft backdrop-blur-sm text-ludo-xs font-extrabold tracking-[0.14em] text-ink-strong">
                                                OWNED
                                            </div>
                                        )}
                                        {marked && (
                                            <>
                                                <div className="absolute bottom-2 left-2 z-20 px-2 py-0.5 rounded-full bg-positive/20 border border-positive/60 text-positive text-ludo-xs font-extrabold uppercase tracking-[0.14em] shadow-lg whitespace-nowrap backdrop-blur-sm">
                                                    {equipped ? 'Active' : 'Showcasing'}
                                                </div>
                                                <div className="porcelain-holo-tick absolute top-2 right-2 w-5 h-5 rounded-full bg-positive flex items-center justify-center shadow-lg z-20">
                                                    <CheckGlyphIcon className="w-3 h-3 text-accent-ink" />
                                                </div>
                                            </>
                                        )}
                                    </div>
                                    <div className={density === 'comfort' ? 'p-3' : 'p-2'}>
                                        <h3 className={`font-extrabold text-ink-strong ${density === 'comfort' ? 'text-ludo-md leading-tight line-clamp-2 min-h-[2.1em]' : 'text-ludo-sm truncate'}`}>
                                            {item.name}
                                        </h3>
                                        <div className="flex items-center gap-1 mt-1">
                                            <ChipsHexIcon className="w-3.5 h-3.5 text-accent shrink-0" active />
                                            <span className={`font-extrabold text-ink-strong font-mono tabular-nums truncate ${density === 'comfort' ? 'text-ludo-md' : 'text-ludo-sm'}`}>
                                                {formatCurrencyCompact(item.price, currency)}
                                            </span>
                                        </div>
                                    </div>
                                    {quickLabel && (
                                        <div className="absolute inset-x-0 bottom-0 z-20 translate-y-[102%] group-hover:translate-y-0 group-focus-within:translate-y-0 transition-transform duration-200">
                                            <Button
                                                variant="secondary" size="sm" fullWidth onClick={runQuick}
                                                className="rounded-none tracking-[0.16em] uppercase"
                                            >
                                                {quickLabel}
                                            </Button>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* Set-completion bar (store only) */}
            {mode === 'market' && tabItems.length > 0 && (
                <div className="px-5 pb-3 pt-1 relative z-10 shrink-0">
                    {missing.length === 0 ? (
                        <div className="flex items-center gap-3 rounded-2xl border border-positive/35 bg-positive/10 px-4 py-2.5">
                            <div className="w-8 h-8 rounded-full bg-positive/20 flex items-center justify-center shrink-0">
                                <CheckGlyphIcon className="w-4 h-4 text-positive" />
                            </div>
                            <div className="flex-1 min-w-0">
                                <div className="text-xs font-extrabold text-positive uppercase tracking-[0.14em]">Set complete</div>
                                <div className="text-ludo-sm font-bold text-ink-muted truncate">
                                    Every {scopeSingular} piece is yours. Flex accordingly.
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="relative rounded-2xl border border-line-soft bg-surface-recessed px-4 py-2.5 shadow-lg">
                            <div className="flex items-center gap-2 mb-2">
                                <span className="shrink-0 text-ludo-xs font-extrabold uppercase tracking-[0.16em] text-ink-muted">
                                    {scopeLabel}
                                </span>
                                <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-surface-panel border border-line-soft text-ludo-xs font-extrabold font-mono text-ink-strong">
                                    {tabItems.length - missing.length}/{tabItems.length}
                                </span>
                                <div className="flex-1 min-w-0 text-right">
                                    {cheapestMissing && (
                                        <span className="block truncate text-ludo-xs font-bold text-ink-faint">
                                            next: <span className="text-ink-strong">{cheapestMissing.name}</span>
                                            {' · '}<span className="text-warn font-mono">{formatCurrencyCompact(cheapestMissing.price, currency)}</span>
                                        </span>
                                    )}
                                </div>
                            </div>
                            <div className="flex items-center gap-3">
                                <div className="flex-1 min-w-0">
                                    <HudProgressGauge
                                        percent={((tabItems.length - missing.length) / tabItems.length) * 100}
                                        tone="accent"
                                    />
                                    <div className="mt-1.5 text-ludo-xs font-bold text-ink-faint truncate">
                                        {missing.length} to go · {formatMarketAmount(missingTotal, currency)} total
                                    </div>
                                </div>
                                <Button
                                    variant="primary" size="sm"
                                    onClick={() => onCompleteSet(missing, missingTotal)}
                                    disabled={!wallet || !hasEnoughFor(missingTotal)}
                                    className="shrink-0 px-3 shadow-md whitespace-nowrap"
                                >
                                    {hasEnoughFor(missingTotal)
                                        ? `Complete Set · ${formatCurrencyCompact(missingTotal, currency)}`
                                        : `Locked · Need ${shortfallText(missingTotal)}`}
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </>
    );
}
