'use client';

/**
 * characterVisuals.ts — the single source of truth for the Dynamic Character
 * Stage: theme/variant routing, faction color indirection, AI brand → pilot
 * mapping with per-match uniqueness, facing metadata, and the stage feed
 * contract shared by Board → CommandDeckShell → character components.
 *
 * Invariants (Rev 2, locked):
 * - Faction identity comes from --ludo-base-* ONLY. Never --accent.
 * - AI mapping is deterministic (no randomness), unique per match.
 * - Runtime Daybreak value is 'light'; 'daybreak' is accepted defensively.
 */

import type { Player } from '@/hooks/useGameEngine';
import type { BoardPlayer, GameState, PlayerColor } from '@3077/engine/types';
import type { ReactNode } from 'react';
import { PILOT_AVATAR_IDS, isDirectImage, resolveAvatarDef } from '@3077/protocol/avatars';
import type { TurnRollEntry } from '@3077/tokens/diceVisuals';
import type { EmoteEvent, ProjectileEvent, ProjectileId } from '@3077/tokens/emotes';
import { EMOTE_TTL_MS } from '@3077/tokens/emotes';
import type { PowerVfxEvent } from '@3077/engine/powerVfx';
import type { ChatEvent } from '@3077/client/chat';

export type SeatPlayer = Player | BoardPlayer;
export type FlankSide = 'left' | 'right';

export type CharacterStageVariant = 'plan-a-holo-hex' | 'plan-b-totem' | 'plan-c-1v1-commander';
export type CharacterVisualTheme = '3077' | 'retro' | 'daybreak';

/** Runtime preference values are '3077' | 'retro' | 'light'. */
export function resolveCharacterVisualTheme(theme: string | undefined): CharacterVisualTheme {
    if (theme === 'light' || theme === 'daybreak') return 'daybreak';
    if (theme === 'retro') return 'retro';
    return '3077';
}

export function resolveCharacterStageVariant(
    playerCount: '1v1' | '2v2' | '4P' | string | number,
    theme: string | undefined,
): CharacterStageVariant {
    if (playerCount === '1v1' || playerCount === 2) return 'plan-c-1v1-commander';
    return resolveCharacterVisualTheme(theme) === '3077' ? 'plan-a-holo-hex' : 'plan-b-totem';
}

// ─── Faction colors ──────────────────────────────────────────────────────────

export const SEAT_ORDER: readonly PlayerColor[] = ['green', 'yellow', 'blue', 'red'] as const;

export const FACTION_COLOR_VAR: Record<PlayerColor, string> = {
    green: 'var(--ludo-base-green)',
    blue: 'var(--ludo-base-blue)',
    red: 'var(--ludo-base-red)',
    yellow: 'var(--ludo-base-yellow)',
};

export function factionColorVar(color: PlayerColor): string {
    return FACTION_COLOR_VAR[color] ?? FACTION_COLOR_VAR.green;
}

/** 2v2 teams are Green+Blue vs Red+Yellow (TEAM_PAIRINGS). */
export function teamTagFor(color: PlayerColor): 'A' | 'B' | null {
    if (color === 'green' || color === 'blue') return 'A';
    if (color === 'red' || color === 'yellow') return 'B';
    return null;
}

// ─── Live seat status overlays ──────────────────────────────────────────────

export type CharacterStatus = 'shield' | 'boost' | 'ctf' | 'afk';

export function getSeatStatuses(state: GameState, color: PlayerColor): CharacterStatus[] {
    const statuses: CharacterStatus[] = [];
    if ((state.activeShields ?? []).some((entry) => entry.color === color)) {
        statuses.push('shield');
    }
    if (state.activeBoost === color) statuses.push('boost');
    if (state.ctfState?.carrier === color) statuses.push('ctf');
    const afk = state.afkStats?.[color];
    if (afk?.isAutoPlaying || afk?.mode === 'afk_random_bot') statuses.push('afk');
    return statuses;
}

/** Latest still-live emote for a seat (2.2s TTL), or null. */
export function latestEmoteFor(feed: DesktopStageFeed, color: PlayerColor): EmoteEvent | null {
    return (
        [...feed.emoteFloats]
            .reverse()
            .find((entry) => entry.color === color && Date.now() - entry.t < EMOTE_TTL_MS) ?? null
    );
}

// ─── AI legions ─────────────────────────────────────────────────────────────

export const LEGION_IDS = [
    'alibaba', 'claude', 'cohere', 'deepseek', 'elevenlabs', 'gemini', 'groq',
    'huggingface', 'meta', 'minimax', 'mistral', 'moonshot', 'nvidia', 'openai',
    'perplexity', 'qwen', 'xai', 'yi', 'zhipuai',
] as const;

export type LegionId = (typeof LEGION_IDS)[number];

/** Curated, deterministic. Covers every LEGION_ID per Rev 2. */
export const LEGION_TO_PILOT: Record<string, string> = {
    claude: 'pilot-aria',
    openai: 'pilot-bolt',
    'gpt-4o': 'pilot-bolt',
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
    xai: 'pilot-jett',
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

/** Display-name aliases for legacy bot names that don't match a legion id. */
const AI_NAME_TO_LEGION: Record<string, string> = {
    'gpt-4o': 'openai',
    'gpt4o': 'openai',
    glm: 'zhipuai',
    'command r': 'cohere',
    'command-r': 'cohere',
    llama: 'meta',
    grok: 'xai',
    kimi: 'moonshot',
    falcon: 'nvidia',
};

/** Fixed deterministic fallback ring (Rev 2 order). */
export const PILOT_PRIORITY_RING: readonly string[] = [
    'pilot-aria', 'pilot-bolt', 'pilot-aegis', 'pilot-stark', 'pilot-vex',
    'pilot-valkyrie', 'pilot-nova', 'pilot-spark', 'pilot-lyra', 'pilot-kestrel',
    'pilot-jett', 'pilot-titan', 'pilot-kairo', 'pilot-mika', 'pilot-sora',
    'pilot-elena', 'pilot-vance', 'pilot-blaze',
];

function hashString(value: string): number {
    let hash = 0;
    for (let i = 0; i < value.length; i += 1) {
        hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
    }
    return hash;
}

/** Derive the legion id from the avatar path first, then the display name. */
export function legionIdFor(player: SeatPlayer): LegionId {
    const avatar = player.avatar || '';
    const pathMatch = /\/avatars\/([a-z0-9_-]+)\.png$/i.exec(avatar);
    if (pathMatch) {
        const candidate = pathMatch[1].toLowerCase();
        if ((LEGION_IDS as readonly string[]).includes(candidate)) return candidate as LegionId;
    }
    const byName = AI_NAME_TO_LEGION[player.name.trim().toLowerCase()];
    if (byName) return byName as LegionId;
    const normalized = player.name.trim().toLowerCase();
    if ((LEGION_IDS as readonly string[]).includes(normalized)) return normalized as LegionId;
    return LEGION_IDS[hashString(normalized) % LEGION_IDS.length];
}

/**
 * Deterministic, unique-per-match pilot assignment.
 * Seats are visited in SEAT_ORDER; human-equipped pilots are reserved first.
 */
export function assignUniqueMatchPilots(players: SeatPlayer[]): Map<PlayerColor, string> {
    const assigned = new Map<PlayerColor, string>();
    const taken = new Set<string>();

    for (const player of players) {
        const def = resolveAvatarDef(player.avatar);
        if (!player.isAi && def?.series === 'pilots') {
            assigned.set(player.color, def.id);
            taken.add(def.id);
        }
    }

    const ordered = [...players].sort(
        (a, b) => SEAT_ORDER.indexOf(a.color) - SEAT_ORDER.indexOf(b.color),
    );

    for (const player of ordered) {
        if (!player.isAi || assigned.has(player.color)) continue;
        const brand = legionIdFor(player);
        let pilot =
            LEGION_TO_PILOT[brand] ??
            PILOT_PRIORITY_RING.find((id) => !taken.has(id)) ??
            PILOT_AVATAR_IDS[hashString(brand) % PILOT_AVATAR_IDS.length];
        if (taken.has(pilot)) {
            pilot = PILOT_PRIORITY_RING.find((id) => !taken.has(id)) ?? pilot;
        }
        assigned.set(player.color, pilot);
        taken.add(pilot);
    }

    return assigned;
}

// ─── Seat visual resolution ─────────────────────────────────────────────────

export interface SeatCharacterVisual {
    kind: 'pilot' | 'image' | 'ai' | 'monogram';
    /** Stable pilot id (`pilot-aria`) when a cutout is used. */
    pilotId: string | null;
    /** Portrait source for the actor rig (pilot cutout or direct image). */
    imageSrc: string | null;
    /** Legion id for the AI brand crest (null for humans). */
    brandId: string | null;
    brandSrc: string | null;
    /** Only ever applied to the inner cutout <img>, never to frames/text. */
    mirrorOnRight: boolean;
}

/** Facing metadata. Default is "mirror on the right flank"; opt out per pilot. */
export const FRONT_FACING_PILOTS: ReadonlySet<string> = new Set<string>();

export function shouldMirrorOnSide(pilotId: string | null, side: FlankSide): boolean {
    if (side !== 'right' || !pilotId) return false;
    return !FRONT_FACING_PILOTS.has(pilotId);
}

export function resolveSeatCharacterVisual(
    player: SeatPlayer,
    assignedPilotId: string | undefined,
    side: FlankSide,
): SeatCharacterVisual {
    const def = resolveAvatarDef(player.avatar);

    if (def?.series === 'pilots' && def.src) {
        return {
            kind: 'pilot',
            pilotId: def.id,
            imageSrc: def.src,
            brandId: null,
            brandSrc: null,
            mirrorOnRight: shouldMirrorOnSide(def.id, side),
        };
    }

    if (isDirectImage(player.avatar)) {
        const src = player.avatar.startsWith('/') || /^https?:\/\//.test(player.avatar)
            ? player.avatar
            : null;
        if (src) {
            return {
                kind: 'image',
                pilotId: null,
                imageSrc: src,
                brandId: null,
                brandSrc: null,
                mirrorOnRight: false,
            };
        }
    }

    if (player.isAi) {
        const pilotId =
            assignedPilotId ??
            LEGION_TO_PILOT[legionIdFor(player)] ??
            PILOT_PRIORITY_RING[0];
        const pilotDef = resolveAvatarDef(`avatar:${pilotId}`);
        const brandId = legionIdFor(player);
        const brandDef = resolveAvatarDef(`avatar:bot-${brandId}`);
        return {
            kind: 'ai',
            pilotId,
            imageSrc: pilotDef?.src ?? `/avatars/pilots/${pilotId.replace('pilot-', '')}.png`,
            brandId,
            brandSrc: brandDef?.src ?? `/avatars/${brandId}.png`,
            mirrorOnRight: shouldMirrorOnSide(pilotId, side),
        };
    }

    return {
        kind: 'monogram',
        pilotId: null,
        imageSrc: null,
        brandId: null,
        brandSrc: null,
        mirrorOnRight: false,
    };
}

// ─── Stage feed contract (Board → CommandDeckShell → characters) ───────────

export interface DesktopStageFeed {
    turnRolls: TurnRollEntry[];
    bustState: { color: PlayerColor; key: number } | null;
    chatBubbles: ChatEvent[];
    emoteFloats: EmoteEvent[];
    projectiles: ProjectileEvent[];
    powerVfxEvents: PowerVfxEvent[];
    canInteract: boolean;
    onQuickThrow?: (toColor: PlayerColor, projectileId: ProjectileId) => void;
    afkReclaimNode?: ReactNode;
}
