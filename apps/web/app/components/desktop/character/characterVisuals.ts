import type React from 'react';
import type { BoardPlayer, PlayerColor } from '@3077/engine/types';
import type { PowerVfxEvent } from '@3077/engine/powerVfx';
import type { EmoteEvent, ProjectileEvent, ProjectileId } from '@3077/tokens/emotes';
import type { TurnRollEntry } from '@3077/tokens/diceVisuals';
import type { ChatEvent } from '@3077/client/chat';
import {
    isDirectImage,
    resolveAvatar3DModelUrl,
    resolveAvatarDef,
    resolveAvatarImageUrl,
    type Avatar3DModelDef,
    type AvatarDef,
} from '@3077/protocol/avatars';
import type { Player } from '@/hooks/useGameEngine';

export type CharacterStageVariant = 'plan-a-holo-hex' | 'plan-b-totem' | 'plan-c-1v1-commander';
export type CharacterVisualTheme = '3077' | 'retro' | 'daybreak';

export interface DesktopStageFeed {
    turnRolls: TurnRollEntry[];
    bustState: { color: PlayerColor; key: number } | null;
    chatBubbles: ChatEvent[];
    emoteFloats: EmoteEvent[];
    projectiles: ProjectileEvent[];
    powerVfxEvents: PowerVfxEvent[];
    canInteract: boolean;
    onQuickThrow?: (toColor: PlayerColor, projectileId: ProjectileId) => void;
    afkReclaimNode?: React.ReactNode;
}

/**
 * Runtime Daybreak preference value is `'light'` (maps to `body.theme-daybreak`).
 * Supports `'daybreak'` alias safely as well.
 */
export function resolveCharacterVisualTheme(theme: string | undefined): CharacterVisualTheme {
    if (theme === 'light' || theme === 'daybreak') return 'daybreak';
    if (theme === 'retro') return 'retro';
    return '3077';
}

/**
 * Locked visual routing matrix:
 * - 1v1 duels (all themes) -> Plan C Full-Height Duel Commanders
 * - 4P / 2v2 in 3077       -> Plan A Holographic Hexagonal Break-Out Podiums
 * - 4P / 2v2 in Retro / Daybreak ('light') -> Plan B Flank Totems
 */
export function resolveCharacterStageVariant(
    playerCount: '1v1' | '2v2' | '4P' | string | number,
    theme: string | undefined,
): CharacterStageVariant {
    if (playerCount === '1v1' || playerCount === 2) return 'plan-c-1v1-commander';
    return resolveCharacterVisualTheme(theme) === '3077' ? 'plan-a-holo-hex' : 'plan-b-totem';
}

export interface SeatTokenVars {
    colorVar: string;
    rgbVar: string;
    name: string;
}

export const SEAT_VARS: Record<PlayerColor, SeatTokenVars> = {
    green: { colorVar: 'var(--seat-green)', rgbVar: 'var(--seat-green-rgb)', name: 'GREEN' },
    blue: { colorVar: 'var(--seat-blue)', rgbVar: 'var(--seat-blue-rgb)', name: 'BLUE' },
    red: { colorVar: 'var(--seat-red)', rgbVar: 'var(--seat-red-rgb)', name: 'RED' },
    yellow: { colorVar: 'var(--seat-yellow)', rgbVar: 'var(--seat-yellow-rgb)', name: 'YELLOW' },
};

/**
 * Curated deterministic AI brand -> android/synth pilot cutout mapping across all 19 LEGION_IDS
 * plus common display-name aliases (`llama`, `gpt-4o`, `kimi`, `glm`, `falcon`).
 */
const AI_BRAND_TO_PILOT: Readonly<Record<string, string>> = {
    claude: 'pilot-aria',
    anthropic: 'pilot-aria',
    openai: 'pilot-bolt',
    gpt: 'pilot-bolt',
    'gpt-4o': 'pilot-bolt',
    chatgpt: 'pilot-bolt',
    groq: 'pilot-spark',
    qwen: 'pilot-lyra',
    mistral: 'pilot-valkyrie',
    zhipuai: 'pilot-vex',
    glm: 'pilot-vex',
    deepseek: 'pilot-aegis',
    gemini: 'pilot-nova',
    nvidia: 'pilot-stark',
    falcon: 'pilot-stark',
    meta: 'pilot-titan',
    llama: 'pilot-titan',
    xai: 'pilot-jett',
    grok: 'pilot-jett',
    cohere: 'pilot-elena',
    perplexity: 'pilot-vance',
    huggingface: 'pilot-mika',
    alibaba: 'pilot-sora',
    moonshot: 'pilot-kestrel',
    kimi: 'pilot-kestrel',
    minimax: 'pilot-kairo',
    elevenlabs: 'pilot-blaze',
    yi: 'pilot-spark',
};

const AI_BRAND_ALIAS_TO_LEGION: Readonly<Record<string, string>> = {
    llama: 'meta',
    'gpt-4o': 'openai',
    gpt: 'openai',
    chatgpt: 'openai',
    glm: 'zhipuai',
    kimi: 'moonshot',
    grok: 'xai',
    anthropic: 'claude',
    falcon: 'nvidia',
};

/** Fixed deterministic fallback ring guaranteeing zero duplicate AI cutouts in a match. */
const AI_PILOT_RING: readonly string[] = [
    'pilot-aria',
    'pilot-bolt',
    'pilot-aegis',
    'pilot-stark',
    'pilot-vex',
    'pilot-valkyrie',
    'pilot-nova',
    'pilot-spark',
    'pilot-lyra',
    'pilot-titan',
    'pilot-kestrel',
    'pilot-jett',
    'pilot-elena',
    'pilot-vance',
    'pilot-mika',
    'pilot-sora',
    'pilot-kairo',
    'pilot-blaze',
];

const SEAT_ORDER: readonly PlayerColor[] = ['green', 'yellow', 'blue', 'red'];

/** Extract normalized legion key (e.g. 'meta', 'claude', 'openai') from avatar ref or AI display name. */
function extractAiBrandKey(player: Player | BoardPlayer): string | null {
    const raw = (player.avatar || '').trim().toLowerCase();
    if (raw.startsWith('avatar:bot-')) {
        return raw.slice('avatar:bot-'.length);
    }
    const directMatch = raw.match(/\/avatars\/([a-z0-9_-]+)\.(?:png|webp|svg|jpg)$/);
    if (directMatch && !raw.includes('/avatars/pilots/')) {
        return directMatch[1];
    }
    const nameKey = (player.name || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '');
    if (AI_BRAND_ALIAS_TO_LEGION[nameKey]) return AI_BRAND_ALIAS_TO_LEGION[nameKey];
    if (AI_BRAND_TO_PILOT[nameKey]) return nameKey;
    for (const key of Object.keys(AI_BRAND_TO_PILOT)) {
        if (nameKey.includes(key)) return AI_BRAND_ALIAS_TO_LEGION[key] ?? key;
    }
    return null;
}

export interface ResolvedCharacterVisual {
    kind: 'pilot-cutout' | 'direct-image' | 'monogram';
    portraitSrc: string | null;
    portraitLabel: string;
    pilotId: string | null;
    /** Crisp non-mirrored AI brand PNG inside --ai-crest-bg corner medallion (if AI seat). */
    aiBrandSrc: string | null;
    aiBrandLabel: string | null;
    /** Optional Pipeline 2 real-time 3D model metadata & validated URL (Desktop Command Deck only). */
    model3d?: Avatar3DModelDef | null;
    model3dUrl?: string | null;
    monogramBg?: string;
    initial: string;
}

/**
 * Deterministic unique-per-match visual resolver for all seats.
 * Strict resolution precedence:
 *   1. Explicit `avatar:pilot-*` cutout
 *   2. AI seat (`player.isAi` or `series === 'legion'`) -> curated unique android/pilot cutout + brand crest
 *   3. Non-AI direct image (`r2:*`, `https://`, `/`)
 *   4. Monogram fallback
 */
export function resolveMatchCharacterVisuals(
    players: ReadonlyArray<Player | BoardPlayer>,
): Record<PlayerColor, ResolvedCharacterVisual> {
    const usedPilots = new Set<string>();
    const sorted = [...players].sort(
        (a, b) => SEAT_ORDER.indexOf(a.color) - SEAT_ORDER.indexOf(b.color),
    );

    // Pass 1: reserve explicit human pilot cutouts first so AI seats never collide with human players
    for (const p of sorted) {
        const def = resolveAvatarDef(p.avatar);
        if (def?.series === 'pilots') {
            usedPilots.add(def.id);
        }
    }

    const result = {} as Record<PlayerColor, ResolvedCharacterVisual>;

    for (const p of sorted) {
        const initial = ((p.name || 'P').trim()[0] || 'P').toUpperCase();
        const def: AvatarDef | null = resolveAvatarDef(p.avatar);

        // 1. Explicit pilot cutout
        if (def?.series === 'pilots' && def.src) {
            result[p.color] = {
                kind: 'pilot-cutout',
                portraitSrc: def.src,
                portraitLabel: def.label,
                pilotId: def.id,
                aiBrandSrc: null,
                aiBrandLabel: null,
                model3d: def.model3d ?? null,
                model3dUrl: resolveAvatar3DModelUrl(def),
                initial,
            };
            continue;
        }

        // 2. AI seat (or legacy legion avatar) -> curated unique pilot cutout + brand crest medallion
        if (p.isAi || def?.series === 'legion') {
            const brandKey = extractAiBrandKey(p);
            const legionKey = brandKey ? (AI_BRAND_ALIAS_TO_LEGION[brandKey] ?? brandKey) : null;
            const preferredPilotId =
                (brandKey && AI_BRAND_TO_PILOT[brandKey]) ||
                (legionKey && AI_BRAND_TO_PILOT[legionKey]) ||
                AI_PILOT_RING[SEAT_ORDER.indexOf(p.color) % AI_PILOT_RING.length];

            let chosenPilotId = preferredPilotId;
            if (usedPilots.has(chosenPilotId)) {
                const free = AI_PILOT_RING.find((id) => !usedPilots.has(id));
                if (free) chosenPilotId = free;
            }
            usedPilots.add(chosenPilotId);

            const pilotDef = resolveAvatarDef(`avatar:${chosenPilotId}`);
            const legionDef = legionKey ? resolveAvatarDef(`avatar:bot-${legionKey}`) : null;
            const directBrandSrc =
                legionDef?.src ??
                (def?.series === 'legion' ? def.src ?? null : null) ??
                (isDirectImage(p.avatar) ? resolveAvatarImageUrl(p.avatar) : null);

            result[p.color] = {
                kind: 'pilot-cutout',
                portraitSrc: pilotDef?.src ?? '/avatars/pilots/aria.png',
                portraitLabel: pilotDef?.label ?? p.name,
                pilotId: chosenPilotId,
                aiBrandSrc: directBrandSrc,
                aiBrandLabel: legionDef?.label ?? p.name,
                model3d: pilotDef?.model3d ?? null,
                model3dUrl: resolveAvatar3DModelUrl(pilotDef),
                initial,
            };
            continue;
        }

        // 3. Human direct image (`r2:*`, `https://`, `/`)
        const directSrc = isDirectImage(p.avatar) ? resolveAvatarImageUrl(p.avatar) : null;
        if (directSrc) {
            result[p.color] = {
                kind: 'direct-image',
                portraitSrc: directSrc,
                portraitLabel: p.name,
                pilotId: null,
                aiBrandSrc: null,
                aiBrandLabel: null,
                model3d: null,
                model3dUrl: null,
                initial,
            };
            continue;
        }

        // 4. Monogram fallback
        result[p.color] = {
            kind: 'monogram',
            portraitSrc: null,
            portraitLabel: p.name,
            pilotId: null,
            aiBrandSrc: null,
            aiBrandLabel: null,
            model3d: null,
            model3dUrl: null,
            monogramBg: def?.bg,
            initial,
        };
    }

    return result;
}
