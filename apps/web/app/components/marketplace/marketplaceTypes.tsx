'use client';

import React from 'react';
import { formatUnits } from 'viem';
import {
    formatMarketAmount,
    marketCurrencyDecimals,
    type MarketCurrency,
} from '@3077/web3/marketplacePrices';

export type MarketTab = 'themes' | 'dices' | 'tokens' | 'avatars' | 'items';
export type MarketCategoryFilter = 'all' | MarketTab;
export type MarketViewMode = 'cards' | 'list';
export type TokenStandardFilter = 'all' | 'ERC-721' | 'ERC-1155' | 'SBT';
export type Rarity = 'common' | 'rare' | 'legendary';
export type Mode = 'market' | 'loadout';
export type SortKey = 'featured' | 'price-asc' | 'price-desc' | 'rarity';
export type StatusFilter = 'all' | 'sale' | 'owned';

export const TOKEN_STANDARD_OPTIONS: ReadonlyArray<{ id: TokenStandardFilter; label: string }> = [
    { id: 'all', label: 'All Standards' },
    { id: 'ERC-721', label: 'ERC-721' },
    { id: 'ERC-1155', label: 'ERC-1155' },
    { id: 'SBT', label: 'SBT' },
];

export function normalizeTokenStandard(raw: string): Exclude<TokenStandardFilter, 'all'> {
    const upper = (raw || '').trim().toUpperCase();
    if (upper === 'ERC-721' || upper === 'ERC721') return 'ERC-721';
    if (upper === 'SBT') return 'SBT';
    return 'ERC-1155';
}

export interface MarketActivity {
    event: 'Created' | 'Sale' | 'Transfer' | 'List';
    from: string;
    to: string;
    price?: number;
    currency?: MarketCurrency;
    duration?: string;
    date: string;
}

export interface MarketTrait {
    trait_type: string;
    value: string;
    rarity_percent: number;
}

export interface MarketItem {
    id: string;
    type: MarketTab;
    /** 'theme' | 'dice' | 'tokens' | 'avatar' equip to real systems; 'item' is collectible-only */
    kind: 'theme' | 'dice' | 'tokens' | 'avatar' | 'item';
    /** preference value applied on Equip (themes/dices/tokens) or `avatar:<id>` library ref (avatars) */
    equipValue?: string;
    name: string;
    description: string;
    lore: string;
    price: number;
    owned: boolean;
    rarity: Rarity;
    collection: string;
    collectionStats: {
        floor: number;
        volume: number;
        owners: number;
    };
    creator: string;
    stats: { label: string; value: string; icon?: React.ReactNode }[];
    traits: MarketTrait[];
    activity: MarketActivity[];
    chainInfo: {
        address: string;
        standard: string;
        network: string;
    };
    previewColor: string;
}

export function getItemLastSale(item: MarketItem): number | undefined {
    const sale = item.activity.find((a) => a.event === 'Sale' && typeof a.price === 'number');
    return sale?.price;
}

export interface MarketTelemetry {
    floorChips: number;
    volumeChips: number;
    ownersCount: number;
    ownedCount: number;
    totalCount: number;
}

export function computeMarketTelemetry(
    items: MarketItem[],
    ownedIds: string[],
): MarketTelemetry {
    const ownedSet = new Set(ownedIds);
    let minFloor = Number.POSITIVE_INFINITY;
    const volByCollection = new Map<string, number>();
    let maxOwners = 0;
    let ownedCount = 0;

    for (const item of items) {
        if (ownedSet.has(item.id)) ownedCount++;
        if (item.price > 0 && item.price < minFloor) {
            minFloor = item.price;
        }
        const prevVol = volByCollection.get(item.collection) ?? 0;
        if (item.collectionStats.volume > prevVol) {
            volByCollection.set(item.collection, item.collectionStats.volume);
        }
        if (item.collectionStats.owners > maxOwners) {
            maxOwners = item.collectionStats.owners;
        }
    }

    let volumeChips = 0;
    for (const v of volByCollection.values()) volumeChips += v;

    return {
        floorChips: Number.isFinite(minFloor) ? minFloor : 0,
        volumeChips,
        ownersCount: maxOwners,
        ownedCount,
        totalCount: items.length,
    };
}

export function formatBalanceShort(rawWei: bigint, currency: MarketCurrency): string {
    const decimals = marketCurrencyDecimals(currency);
    const num = Number(formatUnits(rawWei, decimals));
    if (!Number.isFinite(num) || num <= 0) return '0';
    if (currency === 'CHIPS') return Math.floor(num).toLocaleString();
    if (currency === 'USDC') return num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return num.toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 5 });
}

export function formatCompact(n: number): string {
    if (n >= 1_000_000) {
        const v = n / 1_000_000;
        return `${Number.isInteger(v) ? v : v.toFixed(1)}M`;
    }
    if (n >= 1000) {
        const v = n / 1000;
        return `${Number.isInteger(v) ? v : v.toFixed(1)}K`;
    }
    return n.toLocaleString();
}

export function formatCurrencyCompact(wholeChips: number, currency: MarketCurrency): string {
    if (wholeChips <= 0) return 'FREE';
    if (currency === 'CHIPS') return `${formatCompact(wholeChips)} CHIPS`;
    return formatMarketAmount(wholeChips, currency);
}

export function sanitizeDecimalInput(raw: string): string {
    const cleaned = raw.replace(/[^0-9.]/g, '');
    const parts = cleaned.split('.');
    if (parts.length <= 1) return cleaned;
    return `${parts[0]}.${parts.slice(1).join('').slice(0, 6)}`;
}

export const ALL_TAB_ICON: React.ReactNode = (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4">
        <rect x="3" y="3" width="6" height="6" rx="1.2" />
        <rect x="15" y="3" width="6" height="6" rx="1.2" />
        <rect x="3" y="15" width="6" height="6" rx="1.2" />
        <rect x="15" y="15" width="6" height="6" rx="1.2" />
        <rect x="9" y="9" width="6" height="6" rx="1.2" />
    </svg>
);

export const TAB_META: { id: MarketTab; label: string; icon: React.ReactNode }[] = [
    {
        id: 'themes',
        label: 'Themes',
        icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4">
                <rect x="3" y="3" width="7" height="7" rx="1.5" />
                <rect x="14" y="3" width="7" height="7" rx="1.5" />
                <rect x="3" y="14" width="7" height="7" rx="1.5" />
                <rect x="14" y="14" width="7" height="7" rx="1.5" />
            </svg>
        ),
    },
    {
        id: 'dices',
        label: 'Dices',
        icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4">
                <rect x="3" y="3" width="18" height="18" rx="4" />
                <circle cx="8.5" cy="8.5" r="1.4" fill="currentColor" stroke="none" />
                <circle cx="15.5" cy="15.5" r="1.4" fill="currentColor" stroke="none" />
                <circle cx="15.5" cy="8.5" r="1.4" fill="currentColor" stroke="none" />
                <circle cx="8.5" cy="15.5" r="1.4" fill="currentColor" stroke="none" />
            </svg>
        ),
    },
    {
        id: 'tokens',
        label: 'Tokens',
        icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4">
                <circle cx="12" cy="12" r="8" />
                <circle cx="12" cy="12" r="3" />
            </svg>
        ),
    },
    {
        id: 'avatars',
        label: 'Avatars',
        icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4">
                <circle cx="12" cy="8" r="4" />
                <path d="M5 20a7 7 0 0 1 14 0" />
            </svg>
        ),
    },
    {
        id: 'items',
        label: 'Relics',
        icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className="w-4 h-4">
                <path d="M12 2l8 4.5v9L12 20l-8-4.5v-9L12 2z" />
                <path d="M12 11L4 6.5M12 11l8-4.5M12 11v9" />
            </svg>
        ),
    },
];

export const RARITY_RANK: Record<Rarity, number> = { common: 1, rare: 2, legendary: 3 };

export const RARITY_BEAM: Record<Rarity, string> = {
    common: 'bg-line-strong',
    rare: 'bg-accent shadow-[0_0_12px_rgba(0,229,255,0.7)]',
    legendary: 'bg-warn shadow-[0_0_12px_rgba(245,158,11,0.75)]',
};

export const SORT_LABELS: Record<SortKey, string> = {
    featured: 'Featured',
    'price-asc': 'Price ↑',
    'price-desc': 'Price ↓',
    rarity: 'Top rarity',
};

export const RARITY_HALO: Record<Rarity, string> = {
    common: 'rgba(148,163,184,0.16)',
    rare: 'rgba(0,229,255,0.28)',
    legendary: 'rgba(245,158,11,0.34)',
};

export const TAB_SINGULAR: Record<MarketTab, string> = {
    themes: 'Theme',
    dices: 'Dice',
    tokens: 'Token',
    avatars: 'Avatar',
    items: 'Relic',
};

export function rarityPillClass(rarity: Rarity): string {
    if (rarity === 'legendary') return 'border-warn/50 text-warn bg-warn/15';
    if (rarity === 'rare') return 'border-accent/45 text-accent bg-accent-soft';
    return 'border-line-soft text-ink-muted bg-surface-recessed';
}

export const INITIAL_MARKET_ITEMS: MarketItem[] = [
    {
        id: 'theme-3077', type: 'themes', kind: 'theme', equipValue: '3077',
        name: 'Cyber-Tactical 3077',
        description: 'Flagship matte carbon chassis with hyper-cyan HUD telemetry.',
        lore: 'Calibrated in Year 3077 for high-stakes onchain combatants who demand razor-sharp mechanical focus.',
        price: 0, owned: true, rarity: 'legendary', collection: '3077 Protocol', creator: 'CyberSyndicate',
        collectionStats: { floor: 0, volume: 250000, owners: 75000 },
        stats: [{ label: 'Mode', value: 'HUD' }, { label: 'Applies', value: 'Instant' }],
        traits: [{ trait_type: 'Style', value: 'Cyber-Tactical', rarity_percent: 100 }],
        activity: [{ event: 'Created', from: 'Protocol 3077', to: 'Arena', date: 'Genesis' }],
        chainInfo: { address: '0x307...777', standard: 'SBT', network: 'Base Sepolia' },
        previewColor: 'bg-[#07080b]',
    },
    {
        id: 'theme-retro', type: 'themes', kind: 'theme', equipValue: 'retro',
        name: 'Retro Night',
        description: 'Deep space terminal aesthetic for focused gaming.',
        lore: 'Forged in the heart of a dying star, Retro Night brings the calm of the void to your board.',
        price: 0, owned: true, rarity: 'common', collection: 'Foundations', creator: 'LudoCorp',
        collectionStats: { floor: 0, volume: 100000, owners: 50000 },
        stats: [{ label: 'Mode', value: 'Dark' }, { label: 'Applies', value: 'Instant' }],
        traits: [{ trait_type: 'Style', value: 'Terminal', rarity_percent: 100 }],
        activity: [{ event: 'Created', from: 'System', to: 'Player', date: 'Genesis' }],
        chainInfo: { address: '0x000...000', standard: 'SBT', network: 'Base Sepolia' },
        previewColor: 'bg-[#0a0b14]',
    },
    {
        id: 'theme-daybreak', type: 'themes', kind: 'theme', equipValue: 'light',
        name: 'Daybreak Porcelain',
        description: 'Soft-UI daylight porcelain for daytime grinders.',
        lore: 'When the void gets too dark, Daybreak opens a sunlit window onto a porcelain arena.',
        price: 500, owned: false, rarity: 'rare', collection: 'Prism', creator: 'Lux',
        collectionStats: { floor: 420, volume: 8600, owners: 1930 },
        stats: [{ label: 'Mode', value: 'Light' }, { label: 'Applies', value: 'Instant' }],
        traits: [{ trait_type: 'Style', value: 'Daybreak', rarity_percent: 35 }],
        activity: [{ event: 'Created', from: 'System', to: 'Market', date: 'Genesis' }],
        chainInfo: { address: '0x111...222', standard: 'ERC-1155', network: 'Base Sepolia' },
        previewColor: 'bg-[#e8e6f0]',
    },
    {
        id: 'dice-classic', type: 'dices', kind: 'dice', equipValue: 'classic',
        name: 'Classic D6',
        description: 'The reliable choice for every player.',
        lore: 'Sometimes, the old ways are the best. Balanced, weighted, and ready for action.',
        price: 0, owned: true, rarity: 'common', collection: 'Foundations', creator: 'LudoCorp',
        collectionStats: { floor: 0, volume: 100000, owners: 50000 },
        stats: [{ label: 'Reliability', value: 'Tier 1' }, { label: 'Applies', value: 'Instant' }],
        traits: [{ trait_type: 'Finish', value: 'Ivory', rarity_percent: 100 }],
        activity: [{ event: 'Created', from: 'System', to: 'Player', date: 'Genesis' }],
        chainInfo: { address: '0x000...000', standard: 'SBT', network: 'Base Sepolia' },
        previewColor: 'bg-surface-recessed',
    },
    {
        id: 'dice-midnight', type: 'dices', kind: 'dice', equipValue: 'midnight',
        name: 'Midnight D6',
        description: 'Cold neon pips on a void-black cube.',
        lore: 'Rolled in the dark between stars. The cyan pips glow faintly with every tumble.',
        price: 300, owned: false, rarity: 'rare', collection: 'Prism', creator: 'Lux',
        collectionStats: { floor: 260, volume: 5400, owners: 1210 },
        stats: [{ label: 'Glow', value: 'Neon' }, { label: 'Applies', value: 'Instant' }],
        traits: [{ trait_type: 'Finish', value: 'Void', rarity_percent: 25 }],
        activity: [{ event: 'Created', from: 'System', to: 'Market', date: 'Genesis' }],
        chainInfo: { address: '0x333...444', standard: 'ERC-1155', network: 'Base Sepolia' },
        previewColor: 'bg-[#0b1220]',
    },
    {
        id: 'dice-gold', type: 'dices', kind: 'dice', equipValue: 'gold',
        name: 'Royal Gold D6',
        description: 'A dice fit for the High King of Ludo-Land.',
        lore: 'Every face plated in digital gold. Victory tastes sweeter when rolled in style.',
        price: 800, owned: false, rarity: 'legendary', collection: 'Royal Treasury', creator: 'MidasTouch',
        collectionStats: { floor: 740, volume: 1900, owners: 320 },
        stats: [{ label: 'Prestige', value: '99' }, { label: 'Applies', value: 'Instant' }],
        traits: [{ trait_type: 'Material', value: '24k Gold', rarity_percent: 3 }],
        activity: [{ event: 'Created', from: 'System', to: 'Market', date: 'Genesis' }],
        chainInfo: { address: '0x555...666', standard: 'ERC-721', network: 'Base Sepolia' },
        previewColor: 'bg-[#451a03]',
    },
    {
        id: 'tokens-pawn', type: 'tokens', kind: 'tokens', equipValue: 'pawn',
        name: 'Chess Pieces',
        description: 'Classic ranked chess-piece tokens.',
        lore: 'From pawn to king — your rank rides with every piece on the board.',
        price: 0, owned: true, rarity: 'common', collection: 'Foundations', creator: 'LudoCorp',
        collectionStats: { floor: 0, volume: 100000, owners: 50000 },
        stats: [{ label: 'Style', value: 'Ranked' }, { label: 'Applies', value: 'Instant' }],
        traits: [{ trait_type: 'Set', value: 'Full Chess', rarity_percent: 100 }],
        activity: [{ event: 'Created', from: 'System', to: 'Player', date: 'Genesis' }],
        chainInfo: { address: '0x000...000', standard: 'SBT', network: 'Base Sepolia' },
        previewColor: 'bg-surface-recessed',
    },
    {
        id: 'tokens-orb-prism', type: 'tokens', kind: 'tokens', equipValue: 'orb',
        name: 'Prism Orbs',
        description: 'Refractive holographic orbs with prismatic arena luminescence.',
        lore: 'Precision-cut crystalline spheres tuned to resonate across the 3077 grid.',
        price: 300, owned: false, rarity: 'rare', collection: 'Elemental', creator: 'Vulcan',
        collectionStats: { floor: 260, volume: 4800, owners: 1140 },
        stats: [{ label: 'Finish', value: 'Prism' }, { label: 'Applies', value: 'Instant' }],
        traits: [{ trait_type: 'Core', value: 'Arcane', rarity_percent: 25 }],
        activity: [{ event: 'Created', from: 'System', to: 'Market', date: 'Genesis' }],
        chainInfo: { address: '0x777...888', standard: 'ERC-1155', network: 'Base Sepolia' },
        previewColor: 'bg-surface-recessed',
    },
    {
        id: 'avatar-pilot-aegis', type: 'avatars', kind: 'avatar', equipValue: 'avatar:pilot-aegis',
        name: 'Aegis (3D)',
        description: 'Real-time 52-ARKit Titan Android commander with live gaze and expressions.',
        lore: 'MIT-licensed Rocketbox Male_Adult_01 proof rig wired for Desktop Command Deck 3D rendering.',
        price: 0, owned: true, rarity: 'legendary', collection: 'Vanguard 3D', creator: 'Rocketbox / Ludo Base',
        collectionStats: { floor: 0, volume: 0, owners: 1 },
        stats: [{ label: 'Rig', value: '52 ARKit' }, { label: 'Tris', value: '7,440' }],
        traits: [
            { trait_type: 'Blendshapes', value: '52 ARKit', rarity_percent: 10 },
            { trait_type: 'License', value: 'MIT', rarity_percent: 100 },
        ],
        activity: [{ event: 'Created', from: 'System', to: 'Vault', date: 'Milestone 0' }],
        chainInfo: { address: '0x000...000', standard: 'SBT', network: 'Base Sepolia' },
        previewColor: 'bg-surface-recessed',
    },
    {
        id: 'avatar-pilot-aria', type: 'avatars', kind: 'avatar', equipValue: 'avatar:pilot-aria',
        name: 'Aria-7 (3D)',
        description: 'Real-time 52-ARKit Synth Tactician commander with live gaze and expressions.',
        lore: 'MIT-licensed Rocketbox Female_Adult_01 proof rig wired for Desktop Command Deck 3D rendering.',
        price: 0, owned: true, rarity: 'legendary', collection: 'Vanguard 3D', creator: 'Rocketbox / Ludo Base',
        collectionStats: { floor: 0, volume: 0, owners: 1 },
        stats: [{ label: 'Rig', value: '52 ARKit' }, { label: 'Tris', value: '8,732' }],
        traits: [
            { trait_type: 'Blendshapes', value: '52 ARKit', rarity_percent: 10 },
            { trait_type: 'License', value: 'MIT', rarity_percent: 100 },
        ],
        activity: [{ event: 'Created', from: 'System', to: 'Vault', date: 'Milestone 0' }],
        chainInfo: { address: '0x000...000', standard: 'SBT', network: 'Base Sepolia' },
        previewColor: 'bg-surface-recessed',
    },
    {
        id: 's1', type: 'items', kind: 'item', name: 'Crystal',
        description: 'Translucent tokens with prismatic reflections.',
        lore: 'Carved from the ice of the Northern Peaks, these Crystal tokens refract light into a dazzling spectrum of colors. Fragile in appearance, but unbreakable in spirit.',
        price: 180, owned: false, rarity: 'rare', collection: 'Elemental', creator: 'FrostByte',
        collectionStats: { floor: 150, volume: 12000, owners: 4500 },
        stats: [{ label: 'Clarity', value: '98%' }, { label: 'Durability', value: 'Hard' }],
        traits: [
            { trait_type: 'Element', value: 'Ice', rarity_percent: 25 },
            { trait_type: 'Transparency', value: '98%', rarity_percent: 15 },
        ],
        activity: [
            { event: 'Sale', from: '0x441...111', to: '0x222...333', price: 175, date: '6h ago' },
            { event: 'Created', from: 'System', to: '0x441...111', date: '1w ago' },
        ],
        chainInfo: { address: '0x123...456', standard: 'ERC-1155', network: 'Base Sepolia' },
        previewColor: 'bg-accent/25',
    },
    {
        id: 's2', type: 'items', kind: 'item', name: 'Magma',
        description: 'Tokens born from volcanic fire.',
        lore: 'Don\'t touch the edges. These tokens are literal chunks of cooled magma, still glowing with the inner heat of the earth. Perfect for players with a fiery competitive streak.',
        price: 300, owned: false, rarity: 'rare', collection: 'Elemental', creator: 'Vulcan',
        collectionStats: { floor: 260, volume: 12000, owners: 4500 },
        stats: [{ label: 'Heat', value: 'High' }, { label: 'Mass', value: 'Heavy' }],
        traits: [
            { trait_type: 'Element', value: 'Fire', rarity_percent: 25 },
            { trait_type: 'Temperature', value: 'Extreme', rarity_percent: 10 },
        ],
        activity: [
            { event: 'Transfer', from: '0x888...999', to: '0x222...333', date: '12h ago' },
            { event: 'Sale', from: '0x555...666', to: '0x888...999', price: 290, date: '1d ago' },
        ],
        chainInfo: { address: '0x987...654', standard: 'ERC-1155', network: 'Base Sepolia' },
        previewColor: 'bg-orange-600/80',
    },
    {
        id: 's3', type: 'items', kind: 'item', name: 'Void',
        description: 'Tokens that absorb all surrounding light.',
        lore: 'Nothingness. The Void tokens occupy space without reflecting a single photon. They are a reminder that in the end, the board always wins. Use with caution.',
        price: 2000, owned: false, rarity: 'legendary', collection: 'The Unknown', creator: 'Shadow',
        collectionStats: { floor: 1800, volume: 500, owners: 120 },
        stats: [{ label: 'Stealth', value: '100' }, { label: 'Gravity', value: 'Stable' }],
        traits: [
            { trait_type: 'Material', value: 'Dark Matter', rarity_percent: 1 },
            { trait_type: 'Reflection', value: '0%', rarity_percent: 1 },
        ],
        activity: [
            { event: 'Sale', from: '0xaaa...bbb', to: '0xccc...ddd', price: 1950, date: '3d ago' },
            { event: 'Created', from: 'System', to: '0xaaa...bbb', date: '1mo ago' },
        ],
        chainInfo: { address: '0xabc...def', standard: 'ERC-1155', network: 'Base Sepolia' },
        previewColor: 'bg-[#050608]',
    },
    { id: 's4', type: 'items', kind: 'item', name: 'Neon-X', description: 'Electric skin.', lore: 'Pulsing neon.', price: 100, owned: false, rarity: 'common', collection: 'Core', creator: 'G', collectionStats: { floor: 80, volume: 2000, owners: 4100 }, stats: [], traits: [], activity: [], chainInfo: { address: '0x1', standard: 'ERC', network: 'Base Sepolia' }, previewColor: 'bg-sky-600/70' },
    { id: 's5', type: 'items', kind: 'item', name: 'Cyber-V', description: 'Matrix skin.', lore: 'The digital frontier.', price: 240, owned: false, rarity: 'rare', collection: 'Core', creator: 'G', collectionStats: { floor: 200, volume: 1800, owners: 1900 }, stats: [], traits: [], activity: [], chainInfo: { address: '0x1', standard: 'ERC', network: 'Base Sepolia' }, previewColor: 'bg-accent/40' },
    { id: 's6', type: 'items', kind: 'item', name: 'Steel-Z', description: 'Metal skin.', lore: 'Cold steel.', price: 60, owned: false, rarity: 'common', collection: 'Core', creator: 'G', collectionStats: { floor: 45, volume: 900, owners: 5200 }, stats: [], traits: [], activity: [], chainInfo: { address: '0x1', standard: 'ERC', network: 'Base Sepolia' }, previewColor: 'bg-slate-600/70' },
];
