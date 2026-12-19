'use client';

import React from 'react';
import { Button } from '../Button';
import { Chip } from '../Chip';
import { renderMarketItemPreview } from './ItemPreviews';
import {
    TAB_SINGULAR,
    TOKEN_STANDARD_OPTIONS,
    type MarketItem,
    type MarketTab,
    type Mode,
    type Rarity,
    type StatusFilter,
    type TokenStandardFilter,
} from './marketplaceTypes';

interface ActivationConfirmDrawerProps {
    confirmItem: MarketItem | null;
    loadoutSlots: Array<{ label: string; tab: MarketTab; item: MarketItem | undefined }>;
    showcasedId: string | null;
    marketData: MarketItem[];
    onClose: () => void;
    onConfirm: () => void;
}

export function ActivationConfirmDrawer({
    confirmItem,
    loadoutSlots,
    showcasedId,
    marketData,
    onClose,
    onConfirm,
}: ActivationConfirmDrawerProps) {
    if (!confirmItem) return null;

    const isGear = !!confirmItem.equipValue;
    const slotLabel = TAB_SINGULAR[confirmItem.type];
    const verb = isGear ? 'Activate' : 'Showcase';
    const currentGear = isGear ? loadoutSlots.find(s => s.tab === confirmItem.type)?.item : undefined;
    const currentRelic = !isGear && showcasedId ? marketData.find(i => i.id === showcasedId) : undefined;
    const current = isGear ? currentGear : currentRelic;
    const swapping = current && current.id !== confirmItem.id;

    return (
        <div className="absolute inset-0 z-[125] flex flex-col justify-end">
            <div className="absolute inset-0 bg-surface-page/75 backdrop-blur-[2px]" onClick={onClose} />
            <div className="relative rounded-t-[24px] border-t border-accent/35 bg-surface-panel p-5 pb-7 shadow-2xl">
                <div className="w-10 h-1 rounded-full bg-line-strong mx-auto mb-4" />
                <div className="text-center text-ludo-xs font-extrabold uppercase tracking-[0.24em] text-accent mb-4">
                    {verb} {slotLabel}
                </div>
                <div className="flex items-center justify-center gap-4 mb-4">
                    <div className="flex flex-col items-center gap-1.5">
                        <div className={`w-14 h-14 rounded-2xl ${current?.previewColor ?? 'bg-surface-recessed'} border border-line-soft flex items-center justify-center overflow-hidden opacity-70`}>
                            {current ? renderMarketItemPreview(current, 34) : null}
                        </div>
                        <span className="text-ludo-xs font-bold text-ink-faint max-w-[72px] truncate">{current?.name ?? 'Empty'}</span>
                    </div>
                    <div className="flex flex-col items-center gap-1 pb-4">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5 text-accent"><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></svg>
                        <span className="text-ludo-xs font-extrabold uppercase tracking-widest text-ink-faint">replaces</span>
                    </div>
                    <div className="flex flex-col items-center gap-1.5">
                        <div className={`w-14 h-14 rounded-2xl ${confirmItem.previewColor} border border-accent/60 flex items-center justify-center overflow-hidden shadow-[0_0_24px_color-mix(in_srgb,var(--accent)_28%,transparent)]`}>
                            {renderMarketItemPreview(confirmItem, 34)}
                        </div>
                        <span className="text-ludo-xs font-extrabold text-ink-strong max-w-[72px] truncate">{confirmItem.name}</span>
                    </div>
                </div>
                <p className="text-center text-ludo-sm font-bold text-ink-muted mb-4 px-4">
                    {isGear ? (
                        swapping ? (
                            <>{confirmItem.name} becomes your active {slotLabel.toLowerCase()}. {current?.name} stays in your vault.</>
                        ) : (
                            <>{confirmItem.name} becomes your active {slotLabel.toLowerCase()}.</>
                        )
                    ) : (
                        swapping ? (
                            <>{confirmItem.name} becomes your showcased relic. Replaces {current?.name}.</>
                        ) : (
                            <>{confirmItem.name} becomes your showcased relic.</>
                        )
                    )}
                </p>
                <div className="flex gap-2">
                    <Button
                        variant="secondary" size="lg"
                        onClick={onClose}
                        className="flex-1 uppercase tracking-widest"
                    >
                        Keep current
                    </Button>
                    <Button
                        data-testid="confirm-activate"
                        variant="primary" size="lg"
                        onClick={onConfirm}
                        className="flex-1 uppercase tracking-widest"
                    >
                        {verb === 'Activate' ? 'ACTIVATE' : 'SHOWCASE'}
                    </Button>
                </div>
            </div>
        </div>
    );
}

interface MarketFilterDrawerProps {
    open: boolean;
    mode: Mode;
    statusFilter: StatusFilter;
    rarityFilter: 'all' | Rarity;
    standardFilter?: TokenStandardFilter;
    visibleCount: number;
    onStatusChange: (s: StatusFilter) => void;
    onRarityChange: (r: 'all' | Rarity) => void;
    onStandardChange?: (std: TokenStandardFilter) => void;
    onClearAll: () => void;
    onClose: () => void;
}

export function MarketFilterDrawer({
    open,
    mode,
    statusFilter,
    rarityFilter,
    standardFilter = 'all',
    visibleCount,
    onStatusChange,
    onRarityChange,
    onStandardChange,
    onClearAll,
    onClose,
}: MarketFilterDrawerProps) {
    if (!open) return null;

    return (
        <div className="absolute inset-0 z-[125] flex flex-col justify-end">
            <div className="absolute inset-0 bg-surface-page/75 backdrop-blur-[2px]" onClick={onClose} />
            <div className="relative rounded-t-[24px] border-t border-line-strong bg-surface-panel p-5 pb-8 shadow-2xl">
                <div className="w-10 h-1 rounded-full bg-line-strong mx-auto mb-4" />
                <div className="flex items-center justify-between mb-4">
                    <h3 className="text-base font-extrabold text-ink-strong uppercase tracking-wide">Filters</h3>
                    <Button variant="ghost" size="sm" onClick={onClearAll} className="text-accent uppercase tracking-widest">
                        Clear all
                    </Button>
                </div>
                {mode === 'market' && (
                    <div className="mb-4">
                        <div className="text-ludo-xs font-extrabold uppercase tracking-widest text-ink-faint mb-2">Status</div>
                        <div className="flex gap-2">
                            {([['all', 'All'], ['sale', 'For sale'], ['owned', 'Owned by you']] as [StatusFilter, string][]).map(([v, label]) => (
                                <Chip
                                    key={v}
                                    type="filter"
                                    size="sm"
                                    active={statusFilter === v}
                                    onClick={() => onStatusChange(v)}
                                    className="flex-1 justify-center rounded-xl py-2.5 text-xs"
                                >
                                    {label}
                                </Chip>
                            ))}
                        </div>
                    </div>
                )}
                <div className="mb-4">
                    <div className="text-ludo-xs font-extrabold uppercase tracking-widest text-ink-faint mb-2">Rarity</div>
                    <div className="flex gap-2">
                        {([['all', 'All'], ['common', 'Common'], ['rare', 'Rare'], ['legendary', 'Legendary']] as ['all' | Rarity, string][]).map(([v, label]) => (
                            <Chip
                                key={v}
                                type="filter"
                                size="sm"
                                active={rarityFilter === v}
                                onClick={() => onRarityChange(v)}
                                className="flex-1 justify-center rounded-xl py-2.5 text-xs"
                            >
                                {label}
                            </Chip>
                        ))}
                    </div>
                </div>
                {onStandardChange && (
                    <div className="mb-5">
                        <div className="text-ludo-xs font-extrabold uppercase tracking-widest text-ink-faint mb-2">Token Standard</div>
                        <div className="flex gap-2">
                            {TOKEN_STANDARD_OPTIONS.map((opt) => (
                                <Chip
                                    key={opt.id}
                                    type="filter"
                                    size="sm"
                                    active={standardFilter === opt.id}
                                    onClick={() => onStandardChange(opt.id)}
                                    className="flex-1 justify-center rounded-xl py-2.5 text-xs"
                                >
                                    {opt.id === 'all' ? 'All' : opt.label}
                                </Chip>
                            ))}
                        </div>
                    </div>
                )}
                <Button variant="primary" size="lg" fullWidth onClick={onClose} className="uppercase tracking-wide">
                    Show {visibleCount} {visibleCount === 1 ? 'piece' : 'pieces'}
                </Button>
            </div>
        </div>
    );
}
