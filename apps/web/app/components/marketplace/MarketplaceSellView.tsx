'use client';

import React from 'react';
import { MARKET_CURRENCIES, formatCustomCurrencyAmount, type MarketCurrency } from '@3077/web3/marketplacePrices';
import { Button } from '../Button';
import { Chip } from '../Chip';
import { renderMarketItemPreview } from './ItemPreviews';
import { sanitizeDecimalInput, type MarketItem } from './marketplaceTypes';

interface MarketplaceSellViewProps {
    selectedItem: MarketItem;
    sellCurrency: MarketCurrency;
    sellPrice: string;
    listingDuration: '7d' | '30d' | 'indefinite';
    onBack: () => void;
    onSellCurrencyChange: (c: MarketCurrency) => void;
    onSellPriceChange: (v: string) => void;
    onListingDurationChange: (d: '7d' | '30d' | 'indefinite') => void;
    onConfirmListing: () => void;
}

export function MarketplaceSellView({
    selectedItem,
    sellCurrency,
    sellPrice,
    listingDuration,
    onBack,
    onSellCurrencyChange,
    onSellPriceChange,
    onListingDurationChange,
    onConfirmListing,
}: MarketplaceSellViewProps) {
    return (
        <>
            <div className="flex items-center justify-between py-2.5 px-5 border-b border-line-soft bg-surface-recessed/70 shrink-0">
                <Button variant="ghost" size="sm" onClick={onBack} aria-label="Back to inspect">
                    <span className="inline-flex items-center gap-1.5 text-ink-strong">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4"><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" /></svg>
                        Back to inspect
                    </span>
                </Button>
                <span className="text-ludo-xs font-extrabold uppercase tracking-widest text-ink-faint">Marketplace Listing</span>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-5 pt-5 pb-6">
                <div className="flex items-center gap-4 bg-surface-recessed p-4 rounded-2xl border border-line-soft mb-6">
                    <div className={`w-16 h-16 rounded-2xl ${selectedItem.previewColor} flex items-center justify-center shadow-lg border border-line-soft overflow-hidden shrink-0`}>
                        {renderMarketItemPreview(selectedItem, 36)}
                    </div>
                    <div className="min-w-0">
                        <h4 className="text-sm font-extrabold text-ink-strong truncate">{selectedItem.name}</h4>
                        <p className="text-ludo-xs text-ink-faint font-bold tracking-wider uppercase">{selectedItem.collection}</p>
                    </div>
                </div>

                <div className="mb-5">
                    <label className="text-ludo-xs text-ink-faint font-extrabold uppercase tracking-widest mb-2 block">Currency</label>
                    <div className="flex bg-surface-recessed p-1 rounded-2xl border border-line-soft gap-1">
                        {MARKET_CURRENCIES.map(cur => (
                            <Chip
                                key={cur}
                                type="filter"
                                size="sm"
                                active={sellCurrency === cur}
                                onClick={() => onSellCurrencyChange(cur)}
                                className="flex-1 justify-center rounded-xl py-2.5 tracking-wider"
                            >
                                {cur}
                            </Chip>
                        ))}
                    </div>
                </div>

                <div className="mb-5">
                    <label className="text-ludo-xs text-ink-faint font-extrabold uppercase tracking-widest mb-2 block">Set price ({sellCurrency})</label>
                    <div className="relative">
                        <input
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            placeholder="0"
                            value={sellPrice}
                            onChange={e => onSellPriceChange(sanitizeDecimalInput(e.target.value))}
                            className="w-full bg-surface-recessed border border-line-soft rounded-2xl p-5 pr-24 text-3xl font-mono font-extrabold text-ink-strong focus:outline-none focus:border-accent/60 transition-all placeholder:text-ink-faint"
                        />
                        <div className="absolute right-5 top-1/2 -translate-y-1/2 text-sm font-extrabold text-ink-faint uppercase">{sellCurrency}</div>
                    </div>
                </div>

                <div className="mb-6">
                    <label className="text-ludo-xs text-ink-faint font-extrabold uppercase tracking-widest mb-2 block">Duration</label>
                    <div className="flex bg-surface-recessed p-1 rounded-2xl border border-line-soft gap-1">
                        {(['7d', '30d', 'indefinite'] as const).map(d => (
                            <Chip
                                key={d}
                                type="filter"
                                size="sm"
                                active={listingDuration === d}
                                onClick={() => onListingDurationChange(d)}
                                className="flex-1 justify-center rounded-xl py-2.5 tracking-wider"
                            >
                                {d === '7d' ? '7 Days' : d === '30d' ? '30 Days' : 'No expiry'}
                            </Chip>
                        ))}
                    </div>
                </div>

                <div className="rounded-2xl border border-line-soft bg-surface-recessed p-4 mb-6">
                    <div className="flex justify-between text-ludo-sm font-medium mb-2">
                        <span className="text-ink-muted">Marketplace fee</span>
                        <span className="text-ink-strong font-mono">2.5%</span>
                    </div>
                    <div className="h-px bg-line-soft my-2" />
                    <div className="flex justify-between items-center">
                        <span className="text-xs font-extrabold text-ink-strong uppercase tracking-wider">You receive</span>
                        <span className="text-2xl font-extrabold font-mono text-positive">
                            {sellPrice && Number(sellPrice) > 0
                                ? formatCustomCurrencyAmount(Number(sellPrice) * 0.975, sellCurrency)
                                : `0 ${sellCurrency}`}
                        </span>
                    </div>
                </div>

                <Button
                    variant="primary" size="lg" fullWidth
                    onClick={onConfirmListing}
                    disabled={!sellPrice || Number(sellPrice) <= 0}
                    className="uppercase"
                >
                    CONFIRM LISTING
                </Button>
            </div>
        </>
    );
}
