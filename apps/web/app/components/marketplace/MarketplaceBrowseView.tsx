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
    RARITY_BEAM,
    SORT_LABELS,
    TAB_META,
    TAB_SINGULAR,
    formatCurrencyCompact,
    rarityPillClass,
    type MarketItem,
    type MarketTab,
    type Mode,
    type SortKey,
} from './marketplaceTypes';

interface MarketplaceBrowseViewProps {
    isDesktop?: boolean;
    isProcessing?: boolean;
    selectedItemId?: string | null;
    mode: Mode;
    activeTab: MarketTab;
    currency: MarketCurrency;
    marketData: MarketItem[];
    totalOwned: number;
    counts: Record<MarketTab, { total: number; owned: number }>;
    search: string;
    sort: SortKey;
    activeFilterCount: number;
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
    onSelectTab: (t: MarketTab) => void;
    onSelectCurrency: (c: MarketCurrency) => void;
    onSearchChange: (q: string) => void;
    onSortChange: (s: SortKey) => void;
    onOpenFilter: () => void;
    onDensityChange: (d: 'comfort' | 'compact') => void;
    onClearFilters: () => void;
    onBuyItem: (item: MarketItem) => void;
    onOpenSell: (item: MarketItem) => void;
    onSelectItem: (item: MarketItem) => void;
    onConfirmItem: (item: MarketItem) => void;
    onCompleteSet: (missing: MarketItem[], total: number) => void;
}

export function MarketplaceBrowseView({
    isDesktop = false,
    isProcessing = false,
    selectedItemId = null,
    mode,
    activeTab,
    currency,
    marketData,
    totalOwned,
    counts,
    search,
    sort,
    activeFilterCount,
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
    onSelectCurrency,
    onSearchChange,
    onSortChange,
    onOpenFilter,
    onDensityChange,
    onClearFilters,
    onBuyItem,
    onOpenSell,
    onSelectItem,
    onConfirmItem,
    onCompleteSet,
}: MarketplaceBrowseViewProps) {
    if (isDesktop) {
        return (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                {/* Row 1: Underline Store/Loadout Tabs + Pay Currency Pills + Base Sepolia Pill */}
                <div className="h-[52px] shrink-0 px-6 border-b border-line-soft bg-surface-panel/45 flex items-center justify-between gap-4">
                    <div role="tablist" aria-label="Marketplace mode" className="flex items-center gap-6 h-full min-w-0">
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

                    <div className="flex items-center gap-3 shrink-0">
                        <div className="inline-flex items-center gap-1 p-0.5 rounded-xl bg-surface-recessed border border-line-soft">
                            {MARKET_CURRENCIES.map((cur) => {
                                const active = currency === cur;
                                return (
                                    <button
                                        key={cur}
                                        type="button"
                                        aria-pressed={active}
                                        onClick={() => onSelectCurrency(cur)}
                                        className={`px-2.5 py-1 rounded-lg text-ludo-xs font-extrabold uppercase tracking-wider transition-colors cursor-pointer ${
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
                        <span className="hidden 2xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-bold text-ink-muted">
                            <span className="w-1.5 h-1.5 rounded-full bg-positive" />
                            <span>Base Sepolia</span>
                        </span>
                    </div>
                </div>

                {/* Row 2: Category Chips + Search / Sort / Filter */}
                <div className="shrink-0 px-6 py-3 border-b border-line-soft bg-surface-panel/30 flex flex-wrap items-center justify-between gap-3">
                    <div ref={railRef} role="tablist" aria-label="Gear categories" className="flex items-center gap-2 flex-wrap">
                        {TAB_META.map((t) => {
                            const active = activeTab === t.id;
                            const n = mode === 'loadout' ? counts[t.id].owned : counts[t.id].total;
                            return (
                                <button
                                    key={t.id}
                                    ref={active ? activeChipRef : undefined}
                                    type="button"
                                    role="tab"
                                    aria-selected={active}
                                    onClick={() => onSelectTab(t.id)}
                                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-ludo-xs font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                                        active
                                            ? 'bg-accent-soft border-accent/45 text-accent'
                                            : 'bg-surface-recessed border-line-soft text-ink-muted hover:text-ink-strong hover:border-line-strong'
                                    }`}
                                >
                                    <span className="shrink-0">{t.icon}</span>
                                    <span>{t.label}</span>
                                    <span className="font-mono text-ludo-xs opacity-75 tabular-nums">{n}</span>
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                        <div className="search-shell w-[180px] flex items-center gap-1.5 bg-surface-recessed border border-line-soft rounded-lg px-2.5 h-8 focus-within:border-accent/60 transition-colors overflow-hidden">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="w-3.5 h-3.5 shrink-0 text-ink-faint">
                                <circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.5" y2="16.5" />
                            </svg>
                            <input
                                type="text"
                                value={search}
                                onChange={(e) => onSearchChange(e.target.value)}
                                aria-label="Search gear"
                                placeholder="Search gear…"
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
                                    className="shrink-0 w-4 h-4 flex items-center justify-center rounded-full bg-surface-hover text-ink-muted hover:text-ink-strong"
                                    aria-label="Clear search"
                                >
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className="w-2.5 h-2.5"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                                </button>
                            )}
                        </div>

                        <div className="relative">
                            <select
                                value={sort}
                                onChange={(e) => onSortChange(e.target.value as SortKey)}
                                className="appearance-none h-8 bg-surface-recessed border border-line-soft rounded-lg pl-2.5 pr-7 text-ludo-xs font-bold text-ink-strong focus:outline-none focus:border-accent/60 cursor-pointer"
                                aria-label="Sort items"
                            >
                                {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
                                    <option key={k} value={k} className="bg-surface-panel text-ink-strong">
                                        {SORT_LABELS[k]}
                                    </option>
                                ))}
                            </select>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-3 h-3 absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none"><polyline points="6 9 12 15 18 9" /></svg>
                        </div>

                        <button
                            type="button"
                            onClick={onOpenFilter}
                            className={`relative shrink-0 w-8 h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                                activeFilterCount > 0
                                    ? 'border-accent/60 bg-accent-soft text-accent'
                                    : 'border-line-soft bg-surface-recessed text-ink-muted hover:text-ink-strong'
                            }`}
                            aria-label="Open filters"
                        >
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="w-4 h-4"><line x1="4" y1="6" x2="20" y2="6" /><line x1="7" y1="12" x2="17" y2="12" /><line x1="10" y1="18" x2="14" y2="18" /></svg>
                            {activeFilterCount > 0 && (
                                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-accent text-accent-ink text-ludo-xs font-extrabold flex items-center justify-center">
                                    {activeFilterCount}
                                </span>
                            )}
                        </button>
                    </div>
                </div>

                {/* Scrollable Desktop Showcase Grid */}
                <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-6 py-5">
                    {visibleItems.length === 0 ? (
                        <div className="flex flex-col items-center justify-center text-center py-16 px-6 rounded-2xl border border-line-soft bg-surface-panel/45">
                            <div className="w-16 h-16 rounded-2xl bg-surface-recessed border border-line-soft flex items-center justify-center mb-4 text-ink-faint">
                                {TAB_META.find((t) => t.id === activeTab)?.icon}
                            </div>
                            <h3 className="text-ink-strong font-extrabold text-ludo-md mb-1">
                                {mode === 'loadout' ? `No ${activeTab} in your vault yet` : 'Nothing matches those filters'}
                            </h3>
                            <p className="text-ink-muted text-ludo-xs mb-5 max-w-[260px]">
                                {mode === 'loadout'
                                    ? 'Grab gear from the store — anything you acquire lands here, ready to equip.'
                                    : 'Try a different search or clear the active filters.'}
                            </p>
                            {mode === 'loadout' ? (
                                <Button variant="secondary" size="md" onClick={() => onSwitchMode('market')} className="px-5 uppercase tracking-widest">
                                    Browse Store
                                </Button>
                            ) : (
                                <Button variant="secondary" size="md" onClick={onClearFilters} className="px-5 uppercase tracking-widest">
                                    Clear Filters
                                </Button>
                            )}
                        </div>
                    ) : (
                        <div className="grid grid-cols-2 2xl:grid-cols-3 gap-4 pb-2">
                            {visibleItems.map((item) => {
                                const owned = isOwnedId(item.id);
                                const equipped = isEquipped(item);
                                const isLoadout = mode === 'loadout';
                                const showcased = showcasedId === item.id;
                                const isSelected = selectedItemId === item.id;
                                const marked = equipped || showcased;
                                const canActivateOwned = (Boolean(item.equipValue) && !equipped) || (!item.equipValue && !showcased);
                                const quickLabel = !isLoadout
                                    ? owned
                                        ? canActivateOwned
                                            ? item.equipValue
                                                ? 'Equip'
                                                : 'Showcase'
                                            : 'Inspect'
                                        : `Buy · ${formatCurrencyCompact(item.price, currency)}`
                                    : item.equipValue
                                      ? equipped
                                          ? null
                                          : 'Equip Now'
                                      : showcased
                                        ? null
                                        : 'Showcase';

                                const runQuick = (e: React.MouseEvent) => {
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
                                    }
                                };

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
                                        aria-label={`Inspect ${item.name}`}
                                        className={`card-3077 group relative rounded-2xl bg-surface-panel/80 border overflow-hidden cursor-pointer transition-all hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent ${
                                            isSelected
                                                ? 'border-accent ring-1 ring-accent'
                                                : marked
                                                  ? 'border-positive/55 ring-1 ring-positive/40'
                                                  : 'border-line-soft hover:border-line-strong'
                                        }`}
                                    >
                                        <div className={`absolute left-0 top-3 bottom-3 w-[3px] rounded-full z-20 ${RARITY_BEAM[item.rarity]}`} />

                                        {/* Large Miniature Visual Stage */}
                                        <div className={`relative ${item.previewColor} aspect-[16/11] flex items-center justify-center overflow-hidden`}>
                                            <div
                                                className="absolute inset-0 pointer-events-none"
                                                style={{ background: 'radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--ink-strong) 10%, transparent), transparent 68%)' }}
                                            />
                                            <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-surface-page/50 pointer-events-none" />
                                            {item.rarity === 'legendary' && <div className="absolute inset-0 bg-warn/10 pointer-events-none" />}
                                            <PreviewStage haloPx="136px" rarity={item.rarity} />

                                            {/* Full Rarity Label (opaque panel backing for Daybreak contrast) */}
                                            <div className={`absolute top-2.5 left-3 z-20 px-2 py-0.5 rounded-md font-mono text-ludo-xs font-extrabold uppercase tracking-wider bg-surface-panel/92 backdrop-blur-sm border ${rarityPillClass(item.rarity)}`}>
                                                {item.rarity}
                                            </div>

                                            {/* Status Pill */}
                                            {marked ? (
                                                <div className="absolute top-2.5 right-3 z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface-panel/92 border border-positive/55 text-positive text-ludo-xs font-mono font-extrabold uppercase tracking-wider backdrop-blur-sm">
                                                    <CheckGlyphIcon className="w-3 h-3" />
                                                    <span>{equipped ? 'Equipped' : 'Showcased'}</span>
                                                </div>
                                            ) : owned ? (
                                                <div className="absolute top-2.5 right-3 z-20 px-2 py-0.5 rounded-md bg-surface-panel/92 border border-line-soft backdrop-blur-sm text-ludo-xs font-mono font-extrabold uppercase tracking-wider text-ink-strong">
                                                    Owned
                                                </div>
                                            ) : null}

                                            <div className="relative z-10 transition-transform duration-300 group-hover:scale-105 group-hover:-translate-y-0.5">
                                                {renderMarketItemPreview(item, 108)}
                                            </div>
                                        </div>

                                        {/* Clean Card Footer */}
                                        <div className="p-3.5 flex items-center justify-between gap-2.5">
                                            <div className="min-w-0">
                                                <h3 className="text-ludo-sm font-extrabold text-ink-strong truncate">
                                                    {item.name}
                                                </h3>
                                                <div className="flex items-center gap-1.5 mt-1 min-w-0">
                                                    {currency === 'CHIPS' && (
                                                        <ChipsHexIcon className="w-3.5 h-3.5 text-accent shrink-0" active />
                                                    )}
                                                    <span className="text-ludo-sm font-extrabold text-ink-strong font-mono tabular-nums truncate">
                                                        {formatCurrencyCompact(item.price, currency)}
                                                    </span>
                                                </div>
                                            </div>

                                            {quickLabel && (
                                                <button
                                                    type="button"
                                                    disabled={isProcessing}
                                                    onClick={runQuick}
                                                    className="shrink-0 px-2.5 py-1.5 rounded-lg border border-line-soft bg-surface-recessed hover:border-accent/50 hover:bg-accent-soft hover:text-accent text-ludo-xs font-extrabold uppercase tracking-wider text-ink-strong transition-colors cursor-pointer disabled:opacity-50"
                                                >
                                                    {quickLabel}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Crisp Set Completion Bar */}
                {mode === 'market' && tabItems.length > 0 && (
                    <div className="shrink-0 px-6 py-3 border-t border-line-soft bg-surface-panel/60">
                        {missing.length === 0 ? (
                            <div className="flex items-center gap-3 rounded-xl border border-positive/35 bg-positive/10 px-4 py-2.5">
                                <div className="w-8 h-8 rounded-full bg-positive/20 flex items-center justify-center shrink-0">
                                    <CheckGlyphIcon className="w-4 h-4 text-positive" />
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="text-ludo-xs font-extrabold text-positive uppercase tracking-[0.14em]">
                                        Set Complete
                                    </div>
                                    <div className="text-ludo-xs font-bold text-ink-muted truncate">
                                        Every {TAB_SINGULAR[activeTab]} piece is unlocked in your vault.
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className="flex items-center justify-between gap-4 rounded-xl border border-line-soft bg-surface-recessed/70 px-4 py-2.5">
                                <div className="flex-1 min-w-0 space-y-1.5">
                                    <div className="flex items-center justify-between gap-2 text-ludo-xs">
                                        <span className="inline-flex items-center gap-2 font-extrabold uppercase tracking-[0.14em] text-ink-muted">
                                            <span>{TAB_META.find((t) => t.id === activeTab)?.label} Set</span>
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
                                    className="shrink-0 px-4 whitespace-nowrap"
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
        );
    }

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

            {/* Category rail */}
            <div className="px-5 pt-3 relative z-10 shrink-0">
                <div ref={railRef} className="market-cat-rail flex gap-2 w-full">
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
                                className="chip-market flex-1 min-w-0 justify-center whitespace-nowrap"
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

            {/* Toolbar: search / sort / filter / density */}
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
                        {(['comfort', 'compact'] as const).map(d => (
                            <button
                                key={d}
                                onClick={() => onDensityChange(d)}
                                className={`shrink-0 h-full aspect-square rounded-md flex items-center justify-center transition-colors ${density === d ? 'bg-surface-active text-ink-strong' : 'text-ink-muted hover:text-ink-strong hover:bg-surface-hover'}`}
                                aria-label={d === 'comfort' ? 'Comfortable grid' : 'Compact grid'}
                            >
                                {d === 'comfort' ? (
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-[18px] h-[18px]"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg>
                                ) : (
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-[18px] h-[18px]"><rect x="3" y="3" width="5" height="5" rx="1" /><rect x="10" y="3" width="5" height="5" rx="1" /><rect x="17" y="3" width="5" height="5" rx="1" /><rect x="3" y="10" width="5" height="5" rx="1" /><rect x="10" y="10" width="5" height="5" rx="1" /><rect x="17" y="10" width="5" height="5" rx="1" /><rect x="3" y="17" width="5" height="5" rx="1" /><rect x="10" y="17" width="5" height="5" rx="1" /><rect x="17" y="17" width="5" height="5" rx="1" /></svg>
                                )}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="mt-2.5 mb-0.5">
                    <HudSectionLabel
                        right={mode === 'loadout' ? <span className="text-ludo-xs font-bold uppercase tracking-widest text-ink-faint">in your vault</span> : undefined}
                    >
                        {visibleItems.length} {visibleItems.length === 1 ? 'PIECE' : 'PIECES'}
                    </HudSectionLabel>
                </div>
            </div>

            {/* Scrollable grid */}
            <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar pt-2 px-5 mb-2 relative z-10">
                {visibleItems.length === 0 ? (
                    <div className="flex flex-col items-center justify-center text-center py-14 px-6">
                        <div className="w-16 h-16 rounded-2xl bg-surface-recessed border border-line-soft flex items-center justify-center mb-4 text-ink-faint">
                            {TAB_META.find(t => t.id === activeTab)?.icon}
                        </div>
                        <h3 className="text-ink-strong font-extrabold text-sm mb-1">
                            {mode === 'loadout' ? `No ${activeTab} in your vault yet` : 'Nothing matches those filters'}
                        </h3>
                        <p className="text-ink-muted text-xs mb-5 max-w-[220px]">
                            {mode === 'loadout'
                                ? 'Grab gear from the store — anything you buy lands here, ready to equip.'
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
                                    <div className={`relative ${item.previewColor} aspect-[5/4] flex items-center justify-center overflow-hidden`}>
                                        <div
                                            className="absolute inset-0 pointer-events-none"
                                            style={{ background: 'radial-gradient(circle at 50% 30%, rgba(255,255,255,0.12), transparent 65%)' }}
                                        />
                                        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-black/45 pointer-events-none" />
                                        {item.rarity === 'legendary' && <div className="absolute inset-0 bg-warn/10 pointer-events-none" />}
                                        <PreviewStage haloPx={density === 'comfort' ? '120px' : '88px'} rarity={item.rarity} />
                                        <div className={`absolute top-2 left-2.5 z-20 rounded-md flex items-center justify-center font-extrabold backdrop-blur-sm border ${density === 'comfort' ? 'w-5 h-5 text-ludo-xs' : 'w-4 h-4 text-ludo-xs'} ${rarityPillClass(item.rarity)}`}>
                                            {item.rarity === 'common' ? 'C' : item.rarity === 'rare' ? 'R' : 'L'}
                                        </div>
                                        <div className="relative z-10 transition-transform duration-300 group-hover:scale-110 group-hover:-translate-y-0.5 drop-shadow-[0_10px_16px_rgba(0,0,0,0.5)]">
                                            {renderMarketItemPreview(item, density === 'comfort' ? 76 : 60)}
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
                                    Every {TAB_SINGULAR[activeTab]} piece is yours. Flex accordingly.
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="relative rounded-2xl border border-line-soft bg-surface-recessed px-4 py-2.5 shadow-lg">
                            <div className="flex items-center gap-2 mb-2">
                                <span className="shrink-0 text-ludo-xs font-extrabold uppercase tracking-[0.16em] text-ink-muted">
                                    {TAB_META.find(t => t.id === activeTab)?.label} set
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
