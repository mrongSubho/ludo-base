'use client';

import React from 'react';
import { resolveAvatarDef } from '@3077/protocol/avatars';
import { ChipsHexIcon } from '../icons';
import { RARITY_HALO, type MarketItem, type Rarity } from './marketplaceTypes';

export const TokenIcon = () => (
    <ChipsHexIcon className="w-3.5 h-3.5 text-accent" active />
);

const PIPS_5 = [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]];

export const DicePreview = ({ face, pip, box = 40 }: { face: string; pip: string; box?: number }) => (
    <div className="rounded-lg flex items-center justify-center shadow-lg" style={{ background: face, width: box, height: box }}>
        <svg viewBox="0 0 100 100" style={{ width: box * 0.72, height: box * 0.72 }}>
            {PIPS_5.map(([cx, cy], i) => (
                <circle key={i} cx={cx} cy={cy} r="11" fill={pip} />
            ))}
        </svg>
    </div>
);

export const OrbPreview = ({ size = 44 }: { size?: number }) => (
    <div
        className="rounded-full"
        style={{
            width: size,
            height: size,
            background: 'radial-gradient(circle at 38% 35%, #60a5fa 0%, #3b82f6 30%, #2563eb 65%, #1d4ed8 100%)',
            border: '1.5px solid rgba(255,255,255,0.6)',
            boxShadow: '0 6px 16px rgba(0,0,0,0.45), inset 0 -3px 6px rgba(0,0,0,0.35), inset 0 3px 6px rgba(255,255,255,0.25)',
        }}
    />
);

export const ItemRelic = ({ px, tint }: { px: number; tint: string }) => (
    <div className="relative flex items-center justify-center" style={{ width: px, height: px }}>
        <div
            className={`absolute inset-[8%] rotate-45 rounded-[22%] ${tint}`}
            style={{ border: '1px solid rgba(255,255,255,0.4)' }}
        />
        <div
            className="absolute inset-[8%] rotate-45 rounded-[22%]"
            style={{ background: 'linear-gradient(135deg, rgba(255,255,255,0.48), transparent 52%, rgba(0,0,0,0.48))' }}
        />
        <div
            className="absolute left-[1%] top-1/2 w-[98%] h-px -rotate-45"
            style={{ background: 'rgba(255,255,255,0.25)' }}
        />
        <div
            className="absolute left-[30%] top-[20%] w-[13%] h-[13%] rounded-full blur-[1px]"
            style={{ background: 'rgba(255,255,255,0.9)' }}
        />
    </div>
);

const BOARD_PALETTES = {
    '3077': {
        bg: '#070a10',
        chassis: '#0c121e',
        rim: '#00e5ff',
        track: '#121b2b',
        trackStroke: 'rgba(0, 229, 255, 0.24)',
        yards: ['#ff1762', '#00e676', '#ffd000', '#00a8ff'],
        core: '#00e5ff',
    },
    retro: {
        bg: '#070d1a',
        chassis: '#0e1930',
        rim: '#5ce1ff',
        track: '#162442',
        trackStroke: 'rgba(92, 225, 255, 0.28)',
        yards: ['#fb7185', '#34d399', '#fbbf24', '#38bdf8'],
        core: '#5ce1ff',
    },
    light: {
        bg: '#f4f1ea',
        chassis: '#faf7f0',
        rim: '#0d6d87',
        track: '#eae5dc',
        trackStroke: 'rgba(13, 109, 135, 0.24)',
        yards: ['#dc2626', '#047857', '#b45309', '#0d6d87'],
        core: '#0d6d87',
    },
} as const;

export const ThemeSwatch = ({ mode = 'retro', light: propLight, size = 52 }: { mode?: '3077' | 'retro' | 'light'; light?: boolean; size?: number }) => {
    const resolvedMode: '3077' | 'retro' | 'light' =
        propLight === true ? 'light' : mode === '3077' || mode === 'light' || mode === 'retro' ? mode : 'retro';
    const pal = BOARD_PALETTES[resolvedMode];

    return (
        <div
            className="relative flex items-center justify-center select-none"
            style={{ width: size, height: size }}
        >
            <svg
                viewBox="0 0 120 120"
                width={size}
                height={size}
                aria-hidden="true"
                className="block drop-shadow-md"
            >
                {/* Octagonal CNC Chassis */}
                <polygon
                    points="20,4 100,4 116,20 116,100 100,116 20,116 4,100 4,20"
                    fill={pal.bg}
                    stroke={pal.rim}
                    strokeWidth="2.5"
                    strokeOpacity="0.85"
                />
                <polygon
                    points="23,9 97,9 111,23 111,97 97,111 23,111 9,97 9,23"
                    fill={pal.chassis}
                    stroke={pal.trackStroke}
                    strokeWidth="1"
                />

                {/* Cross Track Lanes */}
                <rect x="46" y="12" width="28" height="96" rx="3" fill={pal.track} stroke={pal.trackStroke} strokeWidth="0.9" />
                <rect x="12" y="46" width="96" height="28" rx="3" fill={pal.track} stroke={pal.trackStroke} strokeWidth="0.9" />

                {/* Home Run Columns */}
                <rect x="56" y="16" width="8" height="32" rx="1.5" fill={pal.yards[1]} fillOpacity="0.72" />
                <rect x="72" y="56" width="32" height="8" rx="1.5" fill={pal.yards[2]} fillOpacity="0.72" />
                <rect x="56" y="72" width="8" height="32" rx="1.5" fill={pal.yards[3]} fillOpacity="0.72" />
                <rect x="16" y="56" width="32" height="8" rx="1.5" fill={pal.yards[0]} fillOpacity="0.72" />

                {/* Four Corner Yards + 4 Token Sockets Each */}
                {[
                    { x: 15, y: 15, color: pal.yards[0] },
                    { x: 77, y: 15, color: pal.yards[1] },
                    { x: 77, y: 77, color: pal.yards[2] },
                    { x: 15, y: 77, color: pal.yards[3] },
                ].map((yard, idx) => (
                    <g key={idx}>
                        <rect
                            x={yard.x}
                            y={yard.y}
                            width="28"
                            height="28"
                            rx="5"
                            fill={yard.color}
                            fillOpacity="0.18"
                            stroke={yard.color}
                            strokeWidth="1.6"
                        />
                        <circle cx={yard.x + 9} cy={yard.y + 9} r="3.4" fill={yard.color} />
                        <circle cx={yard.x + 19} cy={yard.y + 9} r="3.4" fill={yard.color} />
                        <circle cx={yard.x + 9} cy={yard.y + 19} r="3.4" fill={yard.color} />
                        <circle cx={yard.x + 19} cy={yard.y + 19} r="3.4" fill={yard.color} />
                    </g>
                ))}

                {/* Center Quantum Core */}
                <polygon
                    points="60,44 76,60 60,76 44,60"
                    fill={pal.bg}
                    stroke={pal.core}
                    strokeWidth="2"
                />
                <circle cx="60" cy="60" r="5" fill={pal.core} />
            </svg>
        </div>
    );
};

export function renderMarketItemPreview(item: MarketItem, px = 44): React.ReactNode {
    if (item.type === 'dices') {
        const skin = item.id === 'dice-midnight'
            ? { face: '#0b1220', pip: '#22d3ee' }
            : item.id === 'dice-gold'
                ? { face: '#451a03', pip: '#fcd34a' }
                : { face: '#ffffff', pip: '#0F172A' };
        return (
            <div className="-rotate-6">
                <DicePreview face={skin.face} pip={skin.pip} box={px} />
            </div>
        );
    }
    if (item.type === 'tokens' && (item.id === 'tokens-orb' || item.id === 'tokens-orb-prism')) {
        return <OrbPreview size={px} />;
    }
    if (item.type === 'tokens') {
        return (
            <img
                loading="lazy"
                decoding="async"
                src="/tokens/king.png"
                alt={item.name}
                width={px}
                height={px}
                style={{ width: px, height: px, objectFit: 'contain' }}
            />
        );
    }
    if (item.type === 'themes') return <ThemeSwatch mode={item.equipValue as '3077' | 'retro' | 'light'} size={px} />;
    if (item.type === 'avatars') {
        const def = resolveAvatarDef(item.equipValue);
        if (def?.src) {
            return (
                <img
                    loading="lazy"
                    decoding="async"
                    src={def.src}
                    alt={item.name}
                    width={px}
                    height={px}
                    style={{ width: px, height: px, objectFit: 'contain', objectPosition: 'bottom center' }}
                />
            );
        }
    }
    if (item.kind === 'item') return <ItemRelic px={px} tint={item.previewColor} />;
    return null;
}

export const LoadoutCompositePreview = ({
    themeMode,
    diceItem,
    tokenItem,
}: {
    themeMode: '3077' | 'retro' | 'light';
    diceItem?: MarketItem;
    tokenItem?: MarketItem;
}) => (
    <div className="relative h-[196px] w-full rounded-2xl border border-line-soft bg-surface-recessed/80 overflow-hidden flex items-center justify-center">
        <div
            className="absolute inset-0 pointer-events-none"
            style={{
                background: 'radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--accent) 18%, transparent), transparent 68%)',
            }}
        />
        <div
            className="relative z-10 flex items-center justify-center"
            style={{ perspective: '700px' }}
        >
            <div style={{ transform: 'rotateX(34deg) rotateZ(-8deg)' }}>
                <ThemeSwatch mode={themeMode} size={148} />
            </div>
        </div>
        {diceItem && (
            <div className="absolute right-5 bottom-4 z-20 p-2 rounded-xl bg-surface-panel/90 border border-line-soft shadow-lg">
                {renderMarketItemPreview(diceItem, 36)}
            </div>
        )}
        {tokenItem && (
            <div className="absolute left-5 bottom-4 z-20 p-2 rounded-xl bg-surface-panel/90 border border-line-soft shadow-lg">
                {renderMarketItemPreview(tokenItem, 36)}
            </div>
        )}
    </div>
);

export const PreviewStage = ({ haloPx, rarity }: { haloPx: string; rarity: Rarity }) => (
    <>
        <div
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full blur-2xl pointer-events-none"
            style={{ width: haloPx, height: haloPx, background: RARITY_HALO[rarity] }}
        />
        <div
            className="absolute bottom-[16%] left-1/2 -translate-x-1/2 w-[58%] h-[10px] rounded-full blur-[6px] pointer-events-none"
            style={{ background: 'color-mix(in srgb, var(--ink-strong) 22%, transparent)' }}
        />
    </>
);
