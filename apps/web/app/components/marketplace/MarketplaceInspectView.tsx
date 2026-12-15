'use client';

import React from 'react';
import { MARKET_CURRENCIES, formatMarketAmount, type MarketCurrency } from '@3077/web3/marketplacePrices';
import { Button } from '../Button';
import { HudCornerTicks } from '../HudPrimitives';
import { ChipsHexIcon } from '../icons';
import { PreviewStage, renderMarketItemPreview } from './ItemPreviews';
import { formatBalanceShort, rarityPillClass, type MarketItem, type Mode } from './marketplaceTypes';

interface MarketplaceInspectViewProps {
    selectedItem: MarketItem;
    marketData: MarketItem[];
    mode: Mode;
    currency: MarketCurrency;
    activeBalanceWei: bigint;
    owned: boolean;
    equipped: boolean;
    showcased: boolean;
    showcasedId: string | null;
    preferencesTheme: string;
    preferencesDice: string;
    preferencesTokens: string;
    salePrice?: number;
    canAfford: boolean;
    isProcessing?: boolean;
    wallet: string | null;
    transactionResult: 'success' | 'error' | null;
    errorNote: string;
    shortfallText: string;
    onCloseDetail: () => void;
    onSelectCurrency: (c: MarketCurrency) => void;
    onOpenSell: (item: MarketItem) => void;
    onBuy: () => void;
    onConfirmItem: (item: MarketItem) => void;
}

export function MarketplaceInspectView({
    selectedItem,
    marketData,
    mode,
    currency,
    activeBalanceWei,
    owned,
    equipped,
    showcased,
    showcasedId,
    preferencesTheme,
    preferencesDice,
    preferencesTokens,
    salePrice,
    canAfford,
    isProcessing = false,
    wallet,
    transactionResult,
    errorNote,
    shortfallText,
    onCloseDetail,
    onSelectCurrency,
    onOpenSell: _onOpenSell,
    onBuy,
    onConfirmItem,
}: MarketplaceInspectViewProps) {
    const isLoadout = mode === 'loadout';
    const liveTheme = marketData.find(i => i.kind === 'theme' && i.equipValue === preferencesTheme);
    const liveDice = marketData.find(i => i.kind === 'dice' && i.equipValue === preferencesDice);
    const liveTokens = marketData.find(i => i.kind === 'tokens' && i.equipValue === preferencesTokens);

    const inMatch: { label: string; value: string; live: boolean }[] = (() => {
        if (selectedItem.kind === 'theme') return [
            { label: 'Role', value: 'Arena skin — board, panels, ambient glow', live: false },
            { label: 'Wearing now', value: liveTheme ? liveTheme.name : '—', live: true },
            { label: 'Swap', value: 'Instant, anytime — even mid-session', live: false },
        ];
        if (selectedItem.kind === 'dice') return [
            { label: 'Role', value: 'Your roll — every turn you take', live: false },
            { label: 'Rolling now', value: liveDice ? liveDice.name : '—', live: true },
            { label: 'Odds', value: 'Cosmetic only — never touches the RNG', live: false },
        ];
        if (selectedItem.kind === 'tokens') return [
            { label: 'Role', value: 'Your pawns — all four carry it', live: false },
            { label: 'Wearing now', value: liveTokens ? liveTokens.name : '—', live: true },
            { label: 'Ranks', value: 'Chess set evolves Pawn → King with progress', live: false },
        ];
        return [
            { label: 'Role', value: 'Vault relic — prestige, no in-match effect', live: false },
            { label: 'Showcasing', value: showcasedId ? (marketData.find(i => i.id === showcasedId)?.name ?? '—') : 'None yet', live: true },
            { label: 'Rarity check', value: `${selectedItem.collectionStats.owners.toLocaleString()} owners hold this collection`, live: false },
        ];
    })();
    const statusLive = equipped || showcased;

    return (
        <>
            {/* Sub-bar: Back + rarity */}
            <div className="flex items-center justify-between py-2.5 px-5 border-b border-line-soft bg-surface-recessed/70 shrink-0">
                <Button variant="ghost" size="sm" onClick={onCloseDetail} aria-label="Back to catalog">
                    <span className="inline-flex items-center gap-1.5 text-ink-strong">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4"><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" /></svg>
                        Back
                    </span>
                </Button>
                <span className={`px-2.5 py-1 rounded-full text-ludo-xs font-extrabold uppercase tracking-widest border ${rarityPillClass(selectedItem.rarity)}`}>
                    {selectedItem.rarity}
                </span>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-5 pb-6">
                {/* Hero */}
                <div className={`relative mt-4 rounded-3xl ${selectedItem.previewColor} border border-line-soft overflow-hidden`}>
                    <HudCornerTicks />
                    <div
                        className="absolute inset-0 pointer-events-none"
                        style={{ background: 'radial-gradient(circle at 50% 28%, color-mix(in srgb, var(--ink-strong) 12%, transparent), transparent 65%)' }}
                    />
                    <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-surface-page/55 pointer-events-none" />
                    <PreviewStage haloPx="190px" rarity={selectedItem.rarity} />
                    <div className="relative h-52 flex items-center justify-center">
                        {renderMarketItemPreview(selectedItem, selectedItem.type === 'themes' ? 104 : 88)}
                    </div>
                    {(equipped || showcased) ? (
                        <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-surface-panel/92 border border-positive/60 text-positive text-ludo-xs font-extrabold uppercase tracking-widest shadow-lg backdrop-blur-sm">
                            {equipped ? 'Active' : 'Showcasing'}
                        </div>
                    ) : owned ? (
                        <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-surface-panel/92 border border-line-soft text-ink-strong text-ludo-xs font-extrabold uppercase tracking-widest shadow-lg backdrop-blur-sm">
                            Owned
                        </div>
                    ) : null}
                </div>

                {/* Title */}
                <div className="mt-4">
                    <div className="flex items-center gap-2 mb-1">
                        <span className="text-ludo-xs text-ink-faint font-bold uppercase tracking-wider">{selectedItem.collection}</span>
                        <span className="w-1 h-1 bg-line-strong rounded-full" />
                        <span className="text-ludo-xs text-accent font-bold">@{selectedItem.creator}</span>
                    </div>
                    <h2 className="text-ludo-2xl font-extrabold text-ink-strong">{selectedItem.name}</h2>
                    <p className="text-ink-muted text-ludo-md leading-relaxed mt-1.5">{selectedItem.description}</p>
                </div>

                {/* In match */}
                <div className="mt-4 rounded-2xl border border-accent/25 bg-accent-soft/40 p-4">
                    <div className="flex items-center justify-between mb-2">
                        <h4 className="text-ludo-xs text-accent font-extrabold uppercase tracking-widest">In match</h4>
                        <span className="flex items-center gap-1.5">
                            <span className={`w-1.5 h-1.5 rounded-full ${statusLive ? 'bg-positive shadow-[0_0_8px_color-mix(in_srgb,var(--positive)_75%,transparent)]' : owned ? 'bg-warn shadow-[0_0_8px_color-mix(in_srgb,var(--warn)_75%,transparent)]' : 'bg-line-strong'}`} />
                            <span className="text-ludo-xs font-extrabold uppercase tracking-widest text-ink-muted">
                                {statusLive ? 'Live' : owned ? 'In vault' : 'Not owned'}
                            </span>
                        </span>
                    </div>
                    <div className="flex flex-col gap-2">
                        {inMatch.map((row, i) => (
                            <div key={i} className="flex items-start justify-between gap-3">
                                <span className="text-ludo-xs font-bold text-ink-faint uppercase tracking-wider shrink-0">{row.label}</span>
                                <span className={`text-ludo-sm font-bold text-right leading-snug ${row.live ? 'text-accent' : 'text-ink-strong'}`}>{row.value}</span>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Price box */}
                <div className="mt-4 rounded-2xl border border-line-soft bg-surface-recessed p-4">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-ludo-xs text-ink-faint font-extrabold uppercase tracking-widest">{owned ? 'You own this' : 'Price'}</span>
                        <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-surface-panel border border-line-soft">
                            {MARKET_CURRENCIES.map((cur) => {
                                const active = currency === cur;
                                return (
                                    <button
                                        key={cur}
                                        type="button"
                                        aria-pressed={active}
                                        onClick={() => onSelectCurrency(cur)}
                                        className={`px-2 py-0.5 rounded-md text-ludo-xs font-extrabold uppercase tracking-wider transition-colors ${active ? 'bg-accent text-accent-ink' : 'text-ink-muted hover:text-ink-strong'}`}
                                    >
                                        {cur}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                    <div className="flex items-baseline justify-between gap-2 mt-2">
                        <div className="flex items-center gap-2 min-w-0">
                            {currency === 'CHIPS' && <ChipsHexIcon className="w-4 h-4 text-accent shrink-0" active />}
                            <span className="porcelain-hero text-3xl font-extrabold text-ink-strong font-mono tabular-nums truncate">
                                {formatMarketAmount(selectedItem.price, currency).split(' ')[0]}
                            </span>
                            <span className="text-ludo-sm font-bold text-ink-muted shrink-0">{currency}</span>
                        </div>
                        {salePrice !== undefined && (
                            <span className="text-ludo-xs font-bold text-ink-faint font-mono shrink-0">
                                last sale {salePrice.toLocaleString()}
                            </span>
                        )}
                    </div>
                    <div className="mt-2 flex items-center justify-between text-ludo-xs font-bold text-ink-muted">
                        <span>Base Sepolia Balance</span>
                        <span className="font-mono text-ink-strong tabular-nums">
                            {formatBalanceShort(activeBalanceWei, currency)} {currency}
                        </span>
                    </div>
                    {!owned && wallet && !canAfford && (
                        <p className="mt-1.5 text-ludo-sm font-bold text-negative">
                            You need {shortfallText} more on Base Sepolia.
                        </p>
                    )}
                    {transactionResult === 'error' && (
                        <p role="alert" className="mt-1.5 text-ludo-sm font-bold text-negative">
                            {errorNote || 'Purchase failed — check your connection and try again.'}
                        </p>
                    )}
                </div>

                {/* Traits */}
                {selectedItem.traits.length > 0 && (
                    <div className="mt-5">
                        <h4 className="text-ludo-xs text-ink-faint font-extrabold uppercase tracking-widest mb-2">Properties</h4>
                        <div className="grid grid-cols-3 gap-2">
                            {selectedItem.traits.map((trait, i) => (
                                <div key={i} className="bg-surface-recessed border border-accent/25 rounded-xl p-2.5 flex flex-col items-center text-center">
                                    <span className="text-ludo-xs text-accent font-extrabold uppercase mb-0.5">{trait.trait_type}</span>
                                    <span className="text-ludo-xs text-ink-strong font-bold mb-1 truncate w-full">{trait.value}</span>
                                    <span className="text-ludo-xs text-ink-muted font-mono">{trait.rarity_percent}%</span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Lore */}
                <div className="mt-4 rounded-2xl bg-accent-soft/25 border border-accent/20 p-4">
                    <h4 className="text-ludo-xs text-accent font-extrabold uppercase tracking-widest mb-1.5">Item Lore</h4>
                    <p className="text-ludo-xs text-ink-muted italic leading-relaxed">{selectedItem.lore}</p>
                </div>

                {/* Activity */}
                {selectedItem.activity.length > 0 && (
                    <div className="mt-5">
                        <h4 className="text-ludo-xs text-ink-faint font-extrabold uppercase tracking-widest mb-2">Activity</h4>
                        <div className="bg-surface-recessed border border-line-soft rounded-2xl overflow-hidden text-ludo-xs">
                            {selectedItem.activity.slice(0, 5).map((act, i) => (
                                <div key={i} className={`flex items-center justify-between px-4 py-3 ${i !== 0 ? 'border-t border-line-soft' : ''}`}>
                                    <div className="flex items-center gap-2">
                                        <span className={`w-1.5 h-1.5 rounded-full ${act.event === 'Created' ? 'bg-positive' : act.event === 'Sale' ? 'bg-accent' : act.event === 'List' ? 'bg-warn' : 'bg-line-strong'}`} />
                                        <span className="text-ink-strong font-bold">{act.event}</span>
                                    </div>
                                    <div className="flex items-center gap-2 font-mono text-ink-muted">
                                        {act.price !== undefined && (
                                            <span className="text-ink-strong font-bold">
                                                {act.price.toLocaleString(undefined, { maximumFractionDigits: 6 })} {act.currency ?? 'CHIPS'}
                                            </span>
                                        )}
                                        <span className="text-ink-faint">{act.date}</span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            {/* Footer */}
            <div className="px-5 py-4 border-t border-line-soft bg-surface-panel/95 backdrop-blur-md shrink-0">
                {!owned && !isLoadout ? (
                    <Button
                        variant="primary"
                        size="lg"
                        fullWidth
                        loading={isProcessing}
                        onClick={onBuy}
                        disabled={isProcessing || (Boolean(wallet) && !canAfford)}
                    >
                        {!wallet ? 'CONNECT WALLET TO BUY' : `BUY · ${formatMarketAmount(selectedItem.price, currency)}`}
                    </Button>
                ) : selectedItem.equipValue ? (
                    equipped ? (
                        <div className="flex flex-col gap-1.5">
                            <div className="w-full py-3 rounded-2xl bg-positive/15 border border-positive/40 text-positive font-extrabold text-ludo-sm uppercase tracking-widest text-center">
                                Active in matches
                            </div>
                            <p className="text-center text-ludo-xs text-ink-faint">
                                P2P resale listings unlock on Base mainnet.
                            </p>
                        </div>
                    ) : (
                        <Button variant="primary" size="lg" fullWidth onClick={() => onConfirmItem(selectedItem)} className="uppercase">
                            ACTIVATE
                        </Button>
                    )
                ) : showcased ? (
                    <div className="flex flex-col gap-1.5">
                        <div className="w-full py-3 rounded-2xl bg-positive/15 border border-positive/40 text-positive font-extrabold text-ludo-sm uppercase tracking-widest text-center">
                            Showcasing in vault
                        </div>
                        <p className="text-center text-ludo-xs text-ink-faint">
                            P2P resale listings unlock on Base mainnet.
                        </p>
                    </div>
                ) : (
                    <Button variant="primary" size="lg" fullWidth onClick={() => onConfirmItem(selectedItem)} className="uppercase">
                        SHOWCASE
                    </Button>
                )}
            </div>
        </>
    );
}
