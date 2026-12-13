'use client';

import React from 'react';
import { LuClipboardPaste } from 'react-icons/lu';
import { Button } from '../Button';
import { CheckGlyphIcon, CloseReticleIcon, SquadRoomIcon } from '../icons';
import { parseJoinCodeInput } from './teamupHelpers';

interface JoinCodeViewProps {
    joinSecret: string;
    pastedCode: boolean;
    joinInputRef: React.RefObject<HTMLInputElement | null>;
    onJoinSecretChange: (v: string) => void;
    onPasteClick: () => void;
    onJoinSubmit: (code: string, secret?: string) => void;
    onBackToLobby: () => void;
}

export function JoinCodeView({
    joinSecret,
    pastedCode,
    joinInputRef,
    onJoinSecretChange,
    onPasteClick,
    onJoinSubmit,
    onBackToLobby,
}: JoinCodeViewProps) {
    const parsedJoin = parseJoinCodeInput(joinSecret);
    const canJoin = parsedJoin.code.length >= 3;

    return (
        <div className="flex-1 min-h-0 flex flex-col justify-center px-5 py-3 animate-in zoom-in-95 duration-200 overflow-y-auto no-scrollbar">
            <div className="w-full rounded-3xl border border-line-soft bg-surface-panel/90 p-5 flex flex-col gap-4 shadow-xl">
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-accent-soft border border-accent/35 flex items-center justify-center text-accent shrink-0">
                        <SquadRoomIcon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                        <h4 className="text-ludo-lg font-extrabold text-ink-strong uppercase tracking-[0.12em] leading-tight">
                            Join Room
                        </h4>
                        <p className="text-ludo-xs font-bold text-ink-faint uppercase tracking-[0.16em] mt-0.5">
                            Enter code or paste invite link
                        </p>
                    </div>
                </div>

                <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-1.5 rounded-2xl bg-surface-recessed border-2 border-line-soft focus-within:border-accent px-3 py-2 transition-colors">
                        <input
                            ref={joinInputRef}
                            type="text"
                            value={joinSecret}
                            onChange={(e) => onJoinSecretChange(e.target.value.trim())}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && canJoin) {
                                    e.preventDefault();
                                    onJoinSubmit(parsedJoin.code, parsedJoin.secret);
                                }
                            }}
                            placeholder="e.g. 4OA2J5 or invite URL"
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            autoFocus
                            aria-label="Room code or invite link"
                            className="flex-1 min-w-0 bg-transparent py-1.5 text-ludo-base font-mono font-bold text-accent placeholder:text-ink-faint outline-none tracking-[0.08em]"
                        />
                        {joinSecret && (
                            <button
                                type="button"
                                onClick={() => {
                                    onJoinSecretChange('');
                                    joinInputRef.current?.focus();
                                }}
                                aria-label="Clear room code"
                                className="w-7 h-7 rounded-xl flex items-center justify-center text-ink-faint hover:text-ink-strong hover:bg-surface-panel transition-colors shrink-0"
                            >
                                <CloseReticleIcon className="w-3.5 h-3.5" />
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={onPasteClick}
                            aria-label="Paste room code or invite link"
                            title="Paste from clipboard"
                            className={`h-8 px-2.5 rounded-xl border flex items-center justify-center gap-1.5 text-ludo-xs font-extrabold uppercase tracking-wider transition-all active:scale-95 shrink-0 ${
                                pastedCode
                                    ? 'bg-positive/15 border-positive/45 text-positive'
                                    : 'bg-surface-panel border-line-soft text-ink-muted hover:text-accent hover:border-accent/45'
                            }`}
                        >
                            {pastedCode ? (
                                <CheckGlyphIcon className="w-3.5 h-3.5" />
                            ) : (
                                <LuClipboardPaste className="w-3.5 h-3.5" />
                            )}
                        </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 px-1 min-h-[20px]">
                        <span className="text-ludo-xs text-ink-faint leading-snug">
                            6-char room codes and full invite links both work
                        </span>
                        {canJoin && (
                            <span className="shrink-0 px-2 py-0.5 rounded-md bg-accent-soft border border-accent/35 font-mono text-ludo-xs font-extrabold text-accent tracking-[0.14em]">
                                {parsedJoin.code}
                            </span>
                        )}
                    </div>
                </div>

                <div className="flex flex-col gap-2 pt-1">
                    <Button
                        variant="primary"
                        size="lg"
                        fullWidth
                        onClick={() => {
                            if (!canJoin) return;
                            onJoinSubmit(parsedJoin.code, parsedJoin.secret);
                        }}
                        disabled={!canJoin}
                        className="uppercase tracking-[0.2em]"
                    >
                        Join Room
                    </Button>
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={onBackToLobby}
                        className="uppercase tracking-[0.26em]"
                    >
                        Back to Lobby
                    </Button>
                </div>
            </div>
        </div>
    );
}
