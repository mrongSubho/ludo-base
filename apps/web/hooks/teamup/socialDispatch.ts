"use client";

import { filterProfanity } from '@3077/tokens/profanity';

export function dispatchInboundSocialEvent(
    socialType: 'EMOTE' | 'CHAT' | 'REMATCH' | 'PROJECTILE',
    rawPayload: Record<string, unknown>,
    meta?: { fromColor?: string; wallet?: string },
): void {
    if (typeof window === 'undefined') return;
    const receivedAt = Date.now();

    if (socialType === 'EMOTE') {
        const customText =
            typeof rawPayload.customText === 'string'
                ? filterProfanity(rawPayload.customText)
                : undefined;
        window.dispatchEvent(
            new CustomEvent('ludo-emote', {
                detail: {
                    ...rawPayload,
                    t: receivedAt,
                    ...(meta?.fromColor ? { color: meta.fromColor } : {}),
                    ...(meta?.wallet ? { actor: meta.wallet } : {}),
                    ...(customText !== undefined ? { customText } : {}),
                },
            }),
        );
        return;
    }

    if (socialType === 'CHAT') {
        const cleanText = typeof rawPayload.text === 'string' ? filterProfanity(rawPayload.text) : '';
        if (!cleanText.trim()) return;
        window.dispatchEvent(
            new CustomEvent('ludo-chat', {
                detail: {
                    ...rawPayload,
                    text: cleanText,
                    t: receivedAt,
                    ...(meta?.fromColor ? { color: meta.fromColor } : {}),
                    ...(meta?.wallet ? { actor: meta.wallet } : {}),
                },
            }),
        );
        return;
    }

    if (socialType === 'REMATCH') {
        window.dispatchEvent(
            new CustomEvent('ludo-rematch', {
                detail: {
                    ...rawPayload,
                    t: receivedAt,
                    ...(meta?.fromColor ? { color: meta.fromColor } : {}),
                    ...(meta?.wallet ? { wallet: meta.wallet } : {}),
                },
            }),
        );
        return;
    }

    if (socialType === 'PROJECTILE') {
        window.dispatchEvent(
            new CustomEvent('ludo-projectile', {
                detail: {
                    ...rawPayload,
                    t: receivedAt,
                    ...(meta?.fromColor ? { fromColor: meta.fromColor } : {}),
                },
            }),
        );
    }
}
