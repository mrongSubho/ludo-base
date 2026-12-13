"use client";

import React from 'react';

export function BoardReconnectOverlay({
    roomStatus,
    roomError,
    onRetry,
    onExit,
}: {
    roomStatus: string;
    roomError: string | null;
    onRetry: () => void;
    onExit: () => void;
}) {
    return (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 rounded-2xl bg-black/75 backdrop-blur-sm px-5 text-center">
            {roomStatus !== 'failed' && (
                <div className="w-7 h-7 border-[3px] border-cyan-500/30 border-t-cyan-400 rounded-full animate-spin" />
            )}
            <span className="font-mono text-xs font-black uppercase tracking-[0.18em] text-cyan-300">
                {roomStatus === 'failed'
                    ? roomError === 'not-deployed'
                        ? 'Room server unavailable on this host'
                        : roomError === 'auth-expired'
                            ? 'Session expired — re-authenticate to resume'
                            : roomError === 'protocol-mismatch'
                                ? 'Client protocol update required — reload page'
                                : 'Match Room connection lost'
                    : 'Reconnecting to Match Room…'}
            </span>
            {roomStatus === 'failed' && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                    {roomError === 'protocol-mismatch' ? (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                window.location.reload();
                            }}
                            className="px-4 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black font-mono text-xs font-black uppercase tracking-[0.16em] transition-all active:scale-95"
                        >
                            Reload
                        </button>
                    ) : (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                onRetry();
                            }}
                            className="px-4 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black font-mono text-xs font-black uppercase tracking-[0.16em] transition-all active:scale-95"
                        >
                            {roomError === 'auth-expired' ? 'Sign In & Retry' : 'Retry'}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            onExit();
                        }}
                        className="px-4 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-mono text-xs font-black uppercase tracking-[0.16em] transition-all active:scale-95"
                    >
                        Exit Match
                    </button>
                </div>
            )}
        </div>
    );
}
