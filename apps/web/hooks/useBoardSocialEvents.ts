"use client";

import { useState, useEffect, useCallback } from 'react';
import type { PlayerColor } from '@3077/engine/types';
import {
    createProjectileEvent,
    parseProjectilePayload,
    PROJECTILE_TTL_MS,
    EMOTE_TTL_MS,
    type EmoteEvent,
    type ProjectileEvent,
    type ProjectileId,
} from '@3077/tokens/emotes';
import { parseEmotePayload } from '@/app/components/EmoteTray';
import { parseChatPayload, chatTtlMs, type ChatEvent } from '@3077/client/chat';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { emoteSoundIdFor } from '@3077/engine/audio/boardAudioState';

export function useBoardSocialEvents(params: {
    ownColor: PlayerColor | undefined;
    address: string | undefined;
    broadcastSocial: (type: 'REMATCH' | 'PROJECTILE' | 'EMOTE' | 'CHAT', payload?: Record<string, unknown>) => boolean;
}) {
    const { ownColor, address, broadcastSocial } = params;
    const [emoteFloats, setEmoteFloats] = useState<EmoteEvent[]>([]);
    const [projectiles, setProjectiles] = useState<ProjectileEvent[]>([]);
    const [chatBubbles, setChatBubbles] = useState<ChatEvent[]>([]);

    useEffect(() => {
        const onEmote = (ev: Event) => {
            const parsed = parseEmotePayload((ev as CustomEvent).detail);
            if (!parsed) return;
            const normalized = { ...parsed, t: Date.now() };
            setEmoteFloats((f) => [...f.slice(-4), normalized]);
            getSoundEngine().play(emoteSoundIdFor(normalized.emoteId, normalized.assetUrl));
        };
        window.addEventListener('ludo-emote', onEmote);
        return () => window.removeEventListener('ludo-emote', onEmote);
    }, []);

    useEffect(() => {
        const onChat = (ev: Event) => {
            const parsed = parseChatPayload((ev as CustomEvent).detail);
            if (!parsed) return;
            const normalized = { ...parsed, t: Date.now() };
            setChatBubbles((b) => [...b.slice(-3), normalized]);
            getSoundEngine().play(normalized.audience === 'team' ? 'chat_team' : 'chat_all');
        };
        window.addEventListener('ludo-chat', onChat);
        return () => window.removeEventListener('ludo-chat', onChat);
    }, []);

    useEffect(() => {
        if (chatBubbles.length === 0) return;
        const expiresAt = Math.min(...chatBubbles.map((bubble) => bubble.t + chatTtlMs(bubble.text)));
        const t = window.setTimeout(() => {
            setChatBubbles((b) => b.filter((x) => Date.now() - x.t < chatTtlMs(x.text)));
        }, Math.max(0, expiresAt - Date.now()));
        return () => window.clearTimeout(t);
    }, [chatBubbles]);

    useEffect(() => {
        if (emoteFloats.length === 0) return;
        const expiresAt = Math.min(...emoteFloats.map((e) => e.t + EMOTE_TTL_MS));
        const t = window.setTimeout(() => {
            setEmoteFloats((f) => f.filter((x) => Date.now() - x.t < EMOTE_TTL_MS));
        }, Math.max(0, expiresAt - Date.now()));
        return () => window.clearTimeout(t);
    }, [emoteFloats]);

    useEffect(() => {
        const onProjectile = (ev: Event) => {
            const parsed = parseProjectilePayload((ev as CustomEvent).detail);
            if (!parsed) return;
            setProjectiles((prev) => [...prev.slice(-7), parsed]);
        };
        window.addEventListener('ludo-projectile', onProjectile);
        return () => window.removeEventListener('ludo-projectile', onProjectile);
    }, []);

    useEffect(() => {
        if (projectiles.length === 0) return;
        const t = window.setTimeout(() => {
            setProjectiles((prev) => prev.filter((p) => Date.now() - p.t < PROJECTILE_TTL_MS));
        }, PROJECTILE_TTL_MS);
        return () => window.clearTimeout(t);
    }, [projectiles]);

    const handleThrowProjectile = useCallback(
        (projectileId: ProjectileId, toColor: PlayerColor) => {
            if (!ownColor || toColor === ownColor) return;
            const ev = createProjectileEvent(projectileId, ownColor, toColor, address?.toLowerCase());
            const sent = broadcastSocial('PROJECTILE', ev as unknown as Record<string, unknown>);
            if (sent) {
                setProjectiles((prev) => [...prev.slice(-7), ev]);
            }
        },
        [ownColor, address, broadcastSocial],
    );

    return {
        emoteFloats,
        setEmoteFloats,
        projectiles,
        chatBubbles,
        setChatBubbles,
        handleThrowProjectile,
    };
}
