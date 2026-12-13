'use client';

import React, { useState } from 'react';
import { useSignMessage } from 'wagmi';
import { showAuthPrompt } from '@/hooks/useAuthPrompt';
import { buildStreamMessage } from '@3077/protocol/matchProof';

export const StreamToggle = ({
    matchId,
    roomCode,
    hostAddress,
    isHost,
    small,
}: {
    matchId?: string;
    roomCode?: string | null;
    hostAddress?: string;
    isHost: boolean;
    small?: boolean;
}) => {
    const [isStreaming, setIsStreaming] = useState(false);
    const [isPending, setIsPending] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const { signMessageAsync } = useSignMessage();

    if (!isHost || !matchId || !roomCode) return null;

    const toggleStream = async () => {
        setIsPending(true);
        setErr(null);
        let hidePrompt: (() => void) | undefined;
        try {
            if (!hostAddress) throw new Error('Host wallet unavailable');
            const issuedAt = new Date().toISOString();
            const message = buildStreamMessage({
                matchId,
                roomCode: String(roomCode),
                hostAddress,
                enabled: !isStreaming,
                issuedAt,
            });
            hidePrompt = showAuthPrompt({
                context: 'social',
                title: isStreaming ? 'DISABLE LIVE STREAM' : 'BROADCAST LIVE STREAM',
                badgeText: 'Awaiting Signature',
                statusText: isStreaming
                    ? 'Sign to disable the live match stream.'
                    : 'Sign to enable the live match stream for spectators.',
                explanationText: 'Zero gas fee. Proves host authority over match broadcast.',
            });
            const signature = await signMessageAsync({ account: hostAddress as `0x${string}`, message });
            const res = await fetch('/api/match/stream', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: AbortSignal.timeout(15000),
                body: JSON.stringify({
                    matchId,
                    roomCode,
                    hostAddress,
                    enabled: !isStreaming,
                    message,
                    signature,
                    issuedAt,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
                setIsStreaming(!isStreaming);
            } else {
                setErr(data?.error || 'Stream toggle failed');
            }
        } catch (e) {
            const name = (e as { name?: string })?.name;
            setErr(name === 'TimeoutError' || name === 'AbortError'
                ? 'Timed out — Supabase slow or unreachable'
                : 'Network error');
        } finally {
            hidePrompt?.();
            setIsPending(false);
        }
    };

    return (
        <div className="flex flex-col items-end gap-0.5">
            <button
                onClick={toggleStream}
                disabled={isPending}
                aria-pressed={isStreaming}
                className={`stream-toggle-btn flex items-center gap-1.5 rounded-full font-black tracking-widest transition-all ${small ? 'px-2 py-1 text-ludo-xs' : 'px-3 py-1.5 text-ludo-xs'} ${isStreaming ? 'bg-pink-500/20 text-pink-400 border border-pink-500/30 shadow-[0_0_15px_rgba(236,72,153,0.3)]' : 'bg-white/5 text-white/50 border border-white/10 hover:text-white/80'} ${isPending ? 'opacity-70 cursor-wait' : ''}`}
            >
                <div className={`stream-toggle-dot w-1.5 h-1.5 rounded-full ${isPending ? 'bg-cyan-400 animate-pulse' : isStreaming ? 'bg-pink-400 animate-pulse' : 'bg-white/30'}`} />
                {isPending ? (isStreaming ? 'Stopping…' : 'Going live…') : isStreaming ? 'LIVE' : 'Go live'}
            </button>
            {err && (
                <span className="text-ludo-xs font-bold text-amber-300 max-w-[160px] text-right leading-tight">{err}</span>
            )}
        </div>
    );
};
