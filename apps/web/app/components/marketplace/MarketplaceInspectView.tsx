'use client';

import React, { Suspense, useState } from 'react';
import { MARKET_CURRENCIES, formatMarketAmount, type MarketCurrency } from '@3077/web3/marketplacePrices';
import { resolveAvatar3DModelUrl, resolveAvatarDef } from '@3077/protocol/avatars';
import { Button } from '../Button';
import { HudCornerTicks } from '../HudPrimitives';
import { ChipsHexIcon } from '../icons';
import { LoadoutCompositePreview, PreviewStage, renderMarketItemPreview } from './ItemPreviews';
import {
    formatBalanceShort,
    formatCompact,
    formatCurrencyCompact,
    normalizeTokenStandard,
    rarityPillClass,
    type MarketItem,
    type Mode,
} from './marketplaceTypes';

const LazyAvatar3DInspectorCanvas = React.lazy(
    () => import('../desktop/character/three/Avatar3DInspectorCanvas'),
);

interface MarketplaceInspectViewProps {
    isDesktop?: boolean;
    inspectorPinned?: boolean;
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
    onTogglePinInspector?: () => void;
    onSelectCurrency: (c: MarketCurrency) => void;
    onOpenSell: (item: MarketItem) => void;
    onBuy: () => void;
    onConfirmItem: (item: MarketItem) => void;
}

export function MarketplaceInspectView({
    isDesktop = false,
    inspectorPinned = false,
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
    onTogglePinInspector,
    onSelectCurrency,
    onOpenSell: _onOpenSell,
    onBuy,
    onConfirmItem,
}: MarketplaceInspectViewProps) {
    const [stageView, setStageView] = useState<'asset' | 'tryon'>('asset');
    const isLoadout = mode === 'loadout';
    const liveTheme = marketData.find(i => i.kind === 'theme' && i.equipValue === preferencesTheme);
    const liveDice = marketData.find(i => i.kind === 'dice' && i.equipValue === preferencesDice);
    const liveTokens = marketData.find(i => i.kind === 'tokens' && i.equipValue === preferencesTokens);
    const avatarDef = selectedItem.kind === 'avatar' ? resolveAvatarDef(selectedItem.equipValue) : null;
    const avatarGlbUrl = avatarDef ? resolveAvatar3DModelUrl(avatarDef) : null;
    const canTryOn3d = Boolean(selectedItem.equipValue) && (selectedItem.kind !== 'avatar' || Boolean(avatarGlbUrl));
    const tokenStandard = normalizeTokenStandard(selectedItem.chainInfo.standard);

    const tryOnThemeMode: '3077' | 'retro' | 'light' =
        selectedItem.kind === 'theme' && (selectedItem.equipValue === '3077' || selectedItem.equipValue === 'retro' || selectedItem.equipValue === 'light')
            ? selectedItem.equipValue
            : preferencesTheme === '3077' || preferencesTheme === 'light' || preferencesTheme === 'retro'
              ? preferencesTheme
              : '3077';
    const avatarInspectorTheme: '3077' | 'retro' | 'daybreak' =
        tryOnThemeMode === 'light' ? 'daybreak' : tryOnThemeMode;
    const tryOnDice = selectedItem.kind === 'dice' ? selectedItem : liveDice;
    const tryOnTokens = selectedItem.kind === 'tokens' ? selectedItem : liveTokens;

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
        if (selectedItem.kind === 'avatar') return [
            { label: 'Role', value: 'Live 3D commander on Desktop Command Deck', live: false },
            { label: 'Rig', value: avatarDef?.model3d?.supportsArkit ? '52 ARKit blendshapes + live gaze' : '2D portrait', live: true },
            { label: 'License', value: avatarDef?.model3d?.license ?? 'Built-in library portrait', live: false },
        ];
        return [
            { label: 'Role', value: 'Vault relic — prestige, no in-match effect', live: false },
            { label: 'Showcasing', value: showcasedId ? (marketData.find(i => i.id === showcasedId)?.name ?? '—') : 'None yet', live: true },
            { label: 'Holders', value: `${selectedItem.collectionStats.owners.toLocaleString()} owners hold this collection`, live: false },
        ];
    })();
    const statusLive = equipped || showcased;

    return (
        <>
            {/* Sub-bar: Back + NFT Standard + Rarity + Desktop Collapse/Pin */}
            <div className="flex items-center justify-between gap-2 py-2.5 px-4 border-b border-line-soft bg-surface-recessed/70 shrink-0">
                <Button variant="ghost" size="sm" onClick={onCloseDetail} aria-label="Back to loadout preview">
                    <span className="inline-flex items-center gap-1.5 text-ink-strong">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
                            <line x1="19" y1="12" x2="5" y2="12" />
                            <polyline points="12 19 5 12 12 5" />
                        </svg>
                        <span>{isDesktop && inspectorPinned ? 'Loadout' : 'Back'}</span>
                    </span>
                </Button>

                <div className="flex items-center gap-1.5 shrink-0">
                    <span className="px-2 py-0.5 rounded-md font-mono text-ludo-xs font-bold uppercase tracking-wider bg-surface-panel border border-line-soft text-ink-muted">
                        {tokenStandard}
                    </span>
                    <span className={`px-2 py-0.5 rounded-md font-mono text-ludo-xs font-extrabold uppercase tracking-wider border ${rarityPillClass(selectedItem.rarity)}`}>
                        {selectedItem.rarity}
                    </span>
                    {isDesktop && onTogglePinInspector && (
                        <button
                            type="button"
                            onClick={onTogglePinInspector}
                            aria-label={inspectorPinned ? 'Collapse inspector panel' : 'Pin inspector panel'}
                            title={inspectorPinned ? 'Collapse inspector (unlocks 6-col grid)' : 'Pin inspector open'}
                            className="w-7 h-7 rounded-lg border border-line-soft bg-surface-panel hover:border-accent/55 hover:text-accent text-ink-muted inline-flex items-center justify-center transition-colors cursor-pointer"
                        >
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
                                {inspectorPinned ? (
                                    <>
                                        <rect x="3" y="4" width="18" height="16" rx="2" />
                                        <line x1="15" y1="4" x2="15" y2="20" />
                                        <polyline points="9 9 12 12 9 15" />
                                    </>
                                ) : (
                                    <>
                                        <rect x="3" y="4" width="18" height="16" rx="2" />
                                        <line x1="15" y1="4" x2="15" y2="20" />
                                        <polyline points="12 9 9 12 12 15" />
                                    </>
                                )}
                            </svg>
                        </button>
                    )}
                </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-4 pb-5">
                {/* Hero Stage (with live 3D Try-On / 3D Orbit Inspector for equippable NFTs & 3D Avatars) */}
                {canTryOn3d && stageView === 'tryon' ? (
                    <div className="relative mt-3.5">
                        {selectedItem.kind === 'avatar' && avatarGlbUrl ? (
                            <Suspense
                                fallback={
                                    <div className="h-[220px] w-full rounded-2xl border border-line-soft bg-surface-recessed flex items-center justify-center">
                                        {renderMarketItemPreview(selectedItem, 112)}
                                    </div>
                                }
                            >
                                <LazyAvatar3DInspectorCanvas
                                    glbUrl={avatarGlbUrl}
                                    fallbackSrc={avatarDef?.src}
                                    label={selectedItem.name}
                                    defaultTheme={avatarInspectorTheme}
                                    emissiveMaterials={avatarDef?.model3d?.emissiveMaterials}
                                    cameraDistance={avatarDef?.model3d?.cameraDistance}
                                    cameraOffsetY={avatarDef?.model3d?.cameraOffsetY}
                                />
                            </Suspense>
                        ) : (
                            <LoadoutCompositePreview
                                themeMode={tryOnThemeMode}
                                diceItem={tryOnDice}
                                tokenItem={tryOnTokens}
                            />
                        )}
                        <div className="absolute top-2.5 left-2.5 z-20 px-2 py-0.5 rounded-md bg-surface-panel/90 border border-accent/40 text-accent text-ludo-xs font-mono font-bold uppercase tracking-wider backdrop-blur-sm">
                            {selectedItem.kind === 'avatar' ? '3D Orbit Rig' : '3D Try-On'}
                        </div>
                        <button
                            type="button"
                            onClick={() => setStageView('asset')}
                            className="absolute top-2.5 right-2.5 z-20 px-2 py-0.5 rounded-md bg-surface-panel/90 border border-line-soft hover:border-accent text-ink-strong text-ludo-xs font-mono font-bold uppercase tracking-wider backdrop-blur-sm transition-colors cursor-pointer"
                        >
                            Asset View
                        </button>
                    </div>
                ) : (
                    <div className={`relative mt-3.5 rounded-2xl ${selectedItem.previewColor} border border-line-soft overflow-hidden`}>
                        <HudCornerTicks />
                        <div
                            className="absolute inset-0 pointer-events-none"
                            style={{ background: 'radial-gradient(circle at 50% 28%, color-mix(in srgb, var(--ink-strong) 12%, transparent), transparent 65%)' }}
                        />
                        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-surface-page/55 pointer-events-none" />
                        <PreviewStage haloPx={isDesktop ? '164px' : '190px'} rarity={selectedItem.rarity} />
                        <div className={`relative ${isDesktop ? 'h-44' : 'h-52'} flex items-center justify-center`}>
                            {renderMarketItemPreview(selectedItem, selectedItem.type === 'themes' ? 96 : 84)}
                        </div>
                        {(equipped || showcased) ? (
                            <div className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-md bg-surface-panel/92 border border-positive/60 text-positive text-ludo-xs font-mono font-extrabold uppercase tracking-wider shadow-lg backdrop-blur-sm">
                                {equipped ? 'Equipped' : 'Showcased'}
                            </div>
                        ) : owned ? (
                            <div className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-md bg-surface-panel/92 border border-line-soft text-ink-strong text-ludo-xs font-mono font-extrabold uppercase tracking-wider shadow-lg backdrop-blur-sm">
                                Owned
                            </div>
                        ) : null}
                        {canTryOn3d && (
                            <button
                                type="button"
                                onClick={() => setStageView('tryon')}
                                className="absolute top-2.5 right-2.5 z-20 px-2 py-0.5 rounded-md bg-surface-panel/92 border border-accent/45 hover:bg-accent-soft text-accent text-ludo-xs font-mono font-bold uppercase tracking-wider backdrop-blur-sm transition-colors cursor-pointer"
                            >
                                3D Try-On
                            </button>
                        )}
                    </div>
                )}

                {/* Title */}
                <div className="mt-3.5">
                    <div className="flex items-center gap-2 mb-1">
                        <span className="text-ludo-xs text-ink-faint font-mono font-bold uppercase tracking-wider">{selectedItem.collection}</span>
                        <span className="w-1 h-1 bg-line-strong rounded-full" />
                        <span className="text-ludo-xs text-accent font-bold">@{selectedItem.creator}</span>
                    </div>
                    <h2 className="text-ludo-xl font-extrabold text-ink-strong leading-tight">{selectedItem.name}</h2>
                    <p className="text-ink-muted text-ludo-sm leading-relaxed mt-1">{selectedItem.description}</p>
                </div>

                {/* Onchain NFT Provenance Strip */}
                <div className="mt-3.5 grid grid-cols-3 gap-1.5">
                    <div className="rounded-xl border border-line-soft bg-surface-recessed/75 px-2.5 py-2">
                        <span className="block text-ludo-xs font-mono uppercase text-ink-faint leading-none">Floor</span>
                        <span className="block text-ludo-xs font-mono font-bold text-ink-strong tabular-nums truncate mt-1">
                            {formatCurrencyCompact(selectedItem.collectionStats.floor, currency)}
                        </span>
                    </div>
                    <div className="rounded-xl border border-line-soft bg-surface-recessed/75 px-2.5 py-2">
                        <span className="block text-ludo-xs font-mono uppercase text-ink-faint leading-none">Owners</span>
                        <span className="block text-ludo-xs font-mono font-bold text-ink-strong tabular-nums truncate mt-1">
                            {formatCompact(selectedItem.collectionStats.owners)}
                        </span>
                    </div>
                    <div className="rounded-xl border border-line-soft bg-surface-recessed/75 px-2.5 py-2">
                        <span className="block text-ludo-xs font-mono uppercase text-ink-faint leading-none">Contract</span>
                        <span className="block text-ludo-xs font-mono font-bold text-accent tabular-nums truncate mt-1" title={`${selectedItem.chainInfo.address} · ${selectedItem.chainInfo.network}`}>
                            {selectedItem.chainInfo.address}
                        </span>
                    </div>
                </div>

                {/* In match */}
                <div className="mt-3.5 rounded-2xl border border-accent/25 bg-accent-soft/40 p-3.5">
                    <div className="flex items-center justify-between mb-2">
                        <h4 className="text-ludo-xs text-accent font-mono font-extrabold uppercase tracking-widest">In match</h4>
                        <span className="flex items-center gap-1.5">
                            <span className={`w-1.5 h-1.5 rounded-full ${statusLive ? 'bg-positive shadow-[0_0_8px_color-mix(in_srgb,var(--positive)_75%,transparent)]' : owned ? 'bg-warn shadow-[0_0_8px_color-mix(in_srgb,var(--warn)_75%,transparent)]' : 'bg-line-strong'}`} />
                            <span className="text-ludo-xs font-mono font-extrabold uppercase tracking-widest text-ink-muted">
                                {statusLive ? 'Live' : owned ? 'In vault' : 'Not owned'}
                            </span>
                        </span>
                    </div>
                    <div className="flex flex-col gap-1.5">
                        {inMatch.map((row, i) => (
                            <div key={i} className="flex items-start justify-between gap-3">
                                <span className="text-ludo-xs font-bold text-ink-faint uppercase tracking-wider shrink-0">{row.label}</span>
                                <span className={`text-ludo-xs font-bold text-right leading-snug ${row.live ? 'text-accent' : 'text-ink-strong'}`}>{row.value}</span>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Price box */}
                <div className="mt-3.5 rounded-2xl border border-line-soft bg-surface-recessed p-3.5">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-ludo-xs text-ink-faint font-mono font-extrabold uppercase tracking-widest">{owned ? 'You own this' : 'Price'}</span>
                        <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-surface-panel border border-line-soft">
                            {MARKET_CURRENCIES.map((cur) => {
                                const active = currency === cur;
                                return (
                                    <button
                                        key={cur}
                                        type="button"
                                        aria-pressed={active}
                                        onClick={() => onSelectCurrency(cur)}
                                        className={`px-2 py-0.5 rounded-md text-ludo-xs font-extrabold uppercase tracking-wider transition-colors cursor-pointer ${active ? 'bg-accent text-accent-ink' : 'text-ink-muted hover:text-ink-strong'}`}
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
                            <span className="porcelain-hero text-ludo-2xl font-extrabold text-ink-strong font-mono tabular-nums truncate">
                                {selectedItem.price <= 0 ? 'FREE' : formatMarketAmount(selectedItem.price, currency).split(' ')[0]}
                            </span>
                            {selectedItem.price > 0 && (
                                <span className="text-ludo-xs font-bold text-ink-muted shrink-0">{currency}</span>
                            )}
                        </div>
                        {salePrice !== undefined && (
                            <span className="text-ludo-xs font-bold text-ink-faint font-mono shrink-0">
                                last {formatCurrencyCompact(salePrice, currency)}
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
                        <p className="mt-1.5 text-ludo-xs font-bold text-negative">
                            You need {shortfallText} more on Base Sepolia.
                        </p>
                    )}
                    {transactionResult === 'error' && (
                        <p role="alert" className="mt-1.5 text-ludo-xs font-bold text-negative">
                            {errorNote || 'Purchase failed — check your connection and try again.'}
                        </p>
                    )}
                </div>

                {/* Traits */}
                {selectedItem.traits.length > 0 && (
                    <div className="mt-4">
                        <h4 className="text-ludo-xs text-ink-faint font-mono font-extrabold uppercase tracking-widest mb-2">Properties</h4>
                        <div className="grid grid-cols-3 gap-2">
                            {selectedItem.traits.map((trait, i) => (
                                <div key={i} className="bg-surface-recessed border border-accent/25 rounded-xl p-2 flex flex-col items-center text-center">
                                    <span className="text-ludo-xs text-accent font-mono font-extrabold uppercase mb-0.5 truncate w-full">{trait.trait_type}</span>
                                    <span className="text-ludo-xs text-ink-strong font-bold mb-0.5 truncate w-full">{trait.value}</span>
                                    <span className="text-ludo-xs text-ink-muted font-mono tabular-nums">{trait.rarity_percent}%</span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Lore */}
                <div className="mt-3.5 rounded-2xl bg-accent-soft/25 border border-accent/20 p-3.5">
                    <h4 className="text-ludo-xs text-accent font-mono font-extrabold uppercase tracking-widest mb-1">Item Lore</h4>
                    <p className="text-ludo-xs text-ink-muted italic leading-relaxed">{selectedItem.lore}</p>
                </div>

                {/* Activity */}
                {selectedItem.activity.length > 0 && (
                    <div className="mt-4">
                        <h4 className="text-ludo-xs text-ink-faint font-mono font-extrabold uppercase tracking-widest mb-2">Activity</h4>
                        <div className="bg-surface-recessed border border-line-soft rounded-2xl overflow-hidden text-ludo-xs">
                            {selectedItem.activity.slice(0, 5).map((act, i) => (
                                <div key={i} className={`flex items-center justify-between px-3.5 py-2.5 ${i !== 0 ? 'border-t border-line-soft' : ''}`}>
                                    <div className="flex items-center gap-2">
                                        <span className={`w-1.5 h-1.5 rounded-full ${act.event === 'Created' ? 'bg-positive' : act.event === 'Sale' ? 'bg-accent' : act.event === 'List' ? 'bg-warn' : 'bg-line-strong'}`} />
                                        <span className="text-ink-strong font-bold">{act.event}</span>
                                    </div>
                                    <div className="flex items-center gap-2 font-mono text-ink-muted tabular-nums">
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
            <div className="px-4 py-3.5 border-t border-line-soft bg-surface-panel/95 backdrop-blur-md shrink-0">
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
                            <div className="w-full py-2.5 rounded-xl bg-positive/15 border border-positive/40 text-positive font-extrabold text-ludo-xs font-mono uppercase tracking-widest text-center">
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
                        <div className="w-full py-2.5 rounded-xl bg-positive/15 border border-positive/40 text-positive font-extrabold text-ludo-xs font-mono uppercase tracking-widest text-center">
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
