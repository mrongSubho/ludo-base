"use client";

import React from 'react';
import { Button } from '../Button';
import { HudCornerTicks } from '../HudPrimitives';
import { ThinkingOrb } from '../ThinkingOrb';

export function LobbyJoinModals({
    pendingJoin,
    joinError,
    canRetry,
    onDismissError,
    onRetryJoin,
}: {
    pendingJoin: { code: string; since: number } | null;
    joinError: string | null;
    canRetry: boolean;
    onDismissError: () => void;
    onRetryJoin: () => void;
}) {
    return (
        <>
            {pendingJoin && (
                <div className="fixed inset-0 z-[250] flex items-center justify-center px-6 bg-surface-page/75 backdrop-blur-sm">
                    <div
                        className="panel-shell-3077 relative w-full max-w-[320px] rounded-[24px] border border-line-strong bg-surface-panel px-6 py-8 flex flex-col items-center gap-4 text-center shadow-2xl overflow-hidden"
                        style={{ backdropFilter: 'blur(32px)' }}
                    >
                        <HudCornerTicks />
                        <ThinkingOrb state="searching" size={32} tone="accent" label="Joining room" />
                        <p className="text-ludo-xs font-extrabold uppercase tracking-[0.3em] text-accent">
                            Joining room
                        </p>
                        <p className="text-2xl font-extrabold text-ink-strong tracking-[0.25em]">{pendingJoin.code}</p>
                        <p className="text-ludo-sm text-ink-muted font-bold uppercase tracking-wider">
                            Waiting for host…
                        </p>
                    </div>
                </div>
            )}

            {joinError && (
                <div
                    className="fixed inset-0 z-[200] flex items-center justify-center px-6 bg-surface-page/75 backdrop-blur-sm"
                    onClick={onDismissError}
                >
                    <div
                        className="panel-shell-3077 relative w-full max-w-[340px] rounded-[24px] border border-line-strong bg-surface-panel px-6 py-6 flex flex-col items-center gap-2.5 text-center shadow-2xl overflow-hidden"
                        style={{ backdropFilter: 'blur(32px)' }}
                        onClick={e => e.stopPropagation()}
                    >
                        <HudCornerTicks />
                        <p className="text-ludo-xs font-extrabold uppercase tracking-[0.3em] text-warn">
                            Room unavailable
                        </p>
                        <p className="text-ludo-md font-bold text-ink-strong leading-relaxed">
                            {joinError}
                        </p>
                        <p className="text-ludo-sm text-ink-muted leading-relaxed">
                            Use the full invite link (with the secret), or ask the host to copy it again.
                        </p>
                        {canRetry && (
                            <Button
                                variant="primary"
                                size="md"
                                fullWidth
                                onClick={onRetryJoin}
                                className="mt-1 uppercase tracking-[0.2em]"
                            >
                                Try again
                            </Button>
                        )}
                        <Button
                            variant="secondary"
                            size="md"
                            fullWidth
                            onClick={onDismissError}
                            className="mt-1 uppercase tracking-[0.2em]"
                        >
                            Got it
                        </Button>
                    </div>
                </div>
            )}
        </>
    );
}
