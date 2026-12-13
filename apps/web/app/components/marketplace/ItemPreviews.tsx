'use client';

import React from 'react';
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

const TEAM_DOTS = ['#fb7185', '#34d399', '#fbbf24', '#38bdf8'];
const TEAM_DOTS_3077 = ['#ff0055', '#00ff66', '#ffd000', '#0099ff'];

export const ThemeSwatch = ({ mode = 'retro', light: propLight, size = 52 }: { mode?: '3077' | 'retro' | 'light'; light?: boolean; size?: number }) => {
    const is3077 = mode === '3077';
    const light = propLight !== undefined ? propLight : mode === 'light';
    const dots = is3077 ? TEAM_DOTS_3077 : TEAM_DOTS;
    const base = light ? '#dcd9ea' : is3077 ? '#0b0e14' : '#0b1221';
    const neutral = light ? '#c3c0d4' : is3077 ? 'rgba(0, 229, 255, 0.25)' : 'rgba(92, 225, 255, 0.28)';
    const corners = new Set([0, 4, 20, 24]);
    const ringOrder = [0, 1, 2, 3, 4, 9, 14, 19, 24, 23, 22, 21, 20, 15, 10, 5];
    const home: Record<number, string> = { 7: dots[0], 11: dots[1], 13: dots[2], 17: dots[3], 12: is3077 ? '#00e5ff' : light ? '#ffffff' : '#5ce1ff' };
    const cells: string[] = [];
    for (let i = 0; i < 25; i++) {
        if (home[i]) cells.push(home[i]);
        else if (corners.has(i)) cells.push(neutral);
        else if (ringOrder.includes(i)) cells.push(dots[ringOrder.indexOf(i) % 4]);
        else cells.push(base);
    }
    return (
        <div
            className={`relative rounded-xl overflow-hidden shadow-lg border ${is3077 ? 'border-accent/50 shadow-[0_0_15px_color-mix(in_srgb,var(--accent)_25%,transparent)]' : !light ? 'border-accent/40 shadow-[0_0_14px_color-mix(in_srgb,var(--accent)_22%,transparent)]' : 'border-line-soft'}`}
            style={{ width: size, height: size, background: light ? '#e8e6f0' : is3077 ? '#07080b' : '#060b14' }}
        >
            <div className="grid grid-cols-5 w-full h-full" style={{ gap: 1.5, padding: 5 }}>
                {cells.map((c, i) => (
                    <div key={i} className="rounded-xs" style={{ background: c }} />
                ))}
            </div>
            <div
                className="absolute inset-0 pointer-events-none"
                style={{ background: 'linear-gradient(135deg, rgba(255,255,255,0.28), transparent 50%, rgba(0,0,0,0.28))' }}
            />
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
    if (item.kind === 'item') return <ItemRelic px={px} tint={item.previewColor} />;
    return null;
}

export const PreviewStage = ({ haloPx, rarity }: { haloPx: string; rarity: Rarity }) => (
    <>
        <div
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full blur-2xl pointer-events-none"
            style={{ width: haloPx, height: haloPx, background: RARITY_HALO[rarity] }}
        />
        <div className="absolute bottom-[16%] left-1/2 -translate-x-1/2 w-[58%] h-[10px] rounded-full bg-black/55 blur-[6px] pointer-events-none" />
    </>
);
