'use client';

import React from 'react';

interface QuitMatchDialogProps {
    open: boolean;
    roomAuthority: boolean;
    playerCount: '1v1' | '2v2' | '4P';
    onCancel: () => void;
    onConfirmQuit: () => void;
}

export function QuitMatchDialog({
    open,
    roomAuthority,
    playerCount,
    onCancel,
    onConfirmQuit,
}: QuitMatchDialogProps) {
    if (!open) return null;

    return (
        <div className="absolute inset-0 z-[999] bg-black/60 backdrop-blur-md flex items-center justify-center p-5">
            <div
                className="ludo-quit-scope border border-white/10 rounded-[32px] shadow-2xl max-w-sm w-full text-center p-5"
                style={{
                    background: 'var(--panel-bg-image, var(--ludo-bg-cosmic))',
                    backgroundColor: 'var(--panel-bg, rgba(13,13,13,0.92))',
                    backdropFilter: 'blur(32px)',
                }}
            >
                <h2 className="text-xl font-bold text-white mb-1">Leave &amp; Forfeit Match?</h2>
                <p className="text-white/60 text-sm font-medium mb-4">
                    {roomAuthority
                        ? playerCount === '1v1'
                            ? 'Leaving forfeits 100% of your entry fee and awards immediate victory to your opponent.'
                            : playerCount === '2v2'
                                ? 'Leaving forfeits 100% of your entry fee (0 rewards) while our bot continues your seat. If your teammate also leaves, opponents win immediately.'
                                : 'Leaving forfeits 100% of your entry fee, records you as 4th, and replaces your seat with an AI.'
                        : 'All progress will be lost. Are you sure you want to quit?'}
                </p>
                <div className="flex gap-2 justify-center">
                    <button
                        onClick={onCancel}
                        className="flex-1 py-3 px-4 rounded-2xl text-sm font-black uppercase tracking-[0.2em] text-white bg-white/10 hover:bg-white/20 transition-all active:scale-95"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={onConfirmQuit}
                        className="flex-1 py-3 px-4 rounded-2xl text-sm font-black uppercase tracking-[0.2em] text-white bg-red-600/80 hover:bg-red-500 transition-all active:scale-95"
                    >
                        Quit Game
                    </button>
                </div>
            </div>
        </div>
    );
}
