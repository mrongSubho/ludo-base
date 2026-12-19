'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PowerItem, PowerType } from '@3077/engine/types';
import {
    POWER_META,
    formatPowerCountdown,
    getPowerExpiryRingState,
    getPowerLockReason,
    resolvePowerOrbTapAction,
} from '@3077/engine/powerDockLogic';
import { prefersReducedMotion } from '@3077/client/motion';
import { PowerEmblem, PowerTrackSimulator } from '../PowerInventoryDock';
import { TerminalTypeText } from '../TerminalTypeText';
import { OverdriveBoltIcon } from '../icons';

export interface PowerArmoryProps {
    variant: 'strip' | 'grid';
    items: PowerItem[];
    canUsePowers: boolean;
    targetingType: PowerType | null;
    onUsePower?: (type: PowerType) => void;
    readOnly?: boolean;
    isMyTurn?: boolean;
    gamePhase?: string;
    powerSpentThisTurn?: boolean;
}

const POWER_SLOTS: ReadonlyArray<{ type: PowerType; keycap: string }> = [
    { type: 'boost', keycap: 'Q' },
    { type: 'shield', keycap: 'W' },
    { type: 'teleport', keycap: 'E' },
    { type: 'nuke', keycap: 'R' },
];

const RING_RADIUS = 16;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function PowerArmory({
    variant,
    items,
    canUsePowers,
    targetingType,
    onUsePower,
    readOnly = false,
    isMyTurn = canUsePowers,
    gamePhase = 'rolling',
    powerSpentThisTurn = false,
}: PowerArmoryProps) {
    const [now, setNow] = useState(() => Date.now());
    const [inspected, setInspected] = useState<PowerType | null>(null);
    const [anchorPos, setAnchorPos] = useState<{
        x: number;
        y: number;
        below: boolean;
        caretX: number;
        maxHeight: number;
    } | null>(null);
    const [mounted, setMounted] = useState(false);
    const btnRefs = useRef<Partial<Record<PowerType, HTMLButtonElement | null>>>({});

    useEffect(() => {
        setMounted(true);
    }, []);

    useEffect(() => {
        if (items.length === 0) return;
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [items.length]);

    // Dismiss inspect dossier when targeting arms
    useEffect(() => {
        if (targetingType !== null) setInspected(null);
    }, [targetingType]);

    // Escape closes the inspect dossier
    useEffect(() => {
        if (!inspected) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopImmediatePropagation();
                setInspected(null);
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [inspected]);

    const activePowers = items.filter((p) => p.expiresAt > now);

    const openInspectFor = (type: PowerType) => {
        const el = btnRefs.current[type];
        if (el && typeof window !== 'undefined') {
            const rect = el.getBoundingClientRect();
            // Match the real rendered width so clamping is exact at every size.
            const width = Math.min(328, window.innerWidth - 24);
            const half = width / 2;
            const centerX = rect.left + rect.width / 2;
            const x = Math.max(
                half + 12,
                Math.min(window.innerWidth - half - 12, centerX),
            );

            // Flip below the slot when there is more room beneath it, and cap
            // the dossier to the available space so it can never leave the
            // viewport (the old code always grew upward from a fixed y).
            const spaceAbove = rect.top - 12;
            const spaceBelow = window.innerHeight - rect.bottom - 12;
            const below = spaceAbove < 340 && spaceBelow > spaceAbove;
            const y = below ? rect.bottom + 12 : rect.top - 12;
            const maxHeight = Math.max(240, below ? spaceBelow : spaceAbove);

            setAnchorPos({
                x,
                y,
                below,
                caretX: Math.max(18, Math.min(width - 18, centerX - (x - half))),
                maxHeight,
            });
        }
        setInspected(type);
    };

    const handleSlotClick = (type: PowerType, count: number) => {
        const outcome = resolvePowerOrbTapAction({
            type,
            count,
            canSpend: !readOnly && canUsePowers,
            inspected,
        });
        if (outcome === 'cast') {
            setInspected(null);
            onUsePower?.(type);
            return;
        }
        if (outcome === 'close') {
            setInspected(null);
            return;
        }
        openInspectFor(type);
    };

    const inspectedMatching = inspected
        ? activePowers.filter((p) => p.type === inspected)
        : [];
    const inspectedCount = inspectedMatching.length;
    const inspectedSoonest =
        inspectedCount > 0 ? Math.min(...inspectedMatching.map((p) => p.expiresAt)) : 0;
    const inspectedMeta = inspected ? POWER_META[inspected] : null;
    const inspectedRing =
        inspected && inspectedCount > 0
            ? getPowerExpiryRingState(inspected, inspectedSoonest, now)
            : { progress: 0, remainingMs: 0, urgency: 'none' as const };
    const inspectedLockReason = inspected
        ? getPowerLockReason({
              count: inspectedCount,
              isMyTurn: !readOnly && isMyTurn,
              gamePhase,
              powerSpentThisTurn,
          })
        : null;
    const reduced = prefersReducedMotion();

    const inspectPopover =
        mounted && inspected && inspectedMeta
            ? createPortal(
                  <>
                      <div
                          className="power-armory-popover-backdrop"
                          onClick={() => setInspected(null)}
                          aria-hidden="true"
                      />
                      <div
                          className="power-armory-popover-wrap"
                          data-placement={anchorPos?.below ? 'below' : 'above'}
                          style={
                              anchorPos
                                  ? ({
                                        left: `${anchorPos.x}px`,
                                        top: `${anchorPos.y}px`,
                                        maxHeight: `${anchorPos.maxHeight}px`,
                                        '--caret-x': `${anchorPos.caretX}px`,
                                    } as React.CSSProperties)
                                  : undefined
                          }
                      >
                          <div
                              role="dialog"
                              aria-label={`${inspectedMeta.title} power details`}
                              className={`power-popover power-dossier power-popover-${inspected} !static !transform-none`}
                          >
                              <span className="power-dossier-beam" aria-hidden="true" />

                              <div className="power-dossier-head">
                                  <div className="power-dossier-emblem-bay" aria-hidden="true">
                                      <PowerEmblem type={inspected} size="card" />
                                  </div>
                                  <div className="power-dossier-heading">
                                      <div className="power-dossier-title-row">
                                          <h3 className="power-dossier-title">{inspectedMeta.title}</h3>
                                          <span className="power-dossier-spec">
                                              {inspectedMeta.shortTag}
                                          </span>
                                      </div>
                                      <p className="power-dossier-desc">{inspectedMeta.summary}</p>
                                  </div>
                                  <button
                                      type="button"
                                      className="power-dossier-close"
                                      onClick={() => setInspected(null)}
                                      aria-label="Close power details"
                                  >
                                      <svg
                                          viewBox="0 0 16 16"
                                          fill="none"
                                          stroke="currentColor"
                                          strokeWidth="2"
                                          strokeLinecap="round"
                                          className="power-close-svg"
                                      >
                                          <path d="M4 4l8 8M12 4l-8 8" />
                                      </svg>
                                  </button>
                              </div>

                              <div className="power-sim-stage">
                                  <PowerTrackSimulator type={inspected} reduced={reduced} />
                                  <div className="power-sim-caption">
                                      <span className="power-sim-dot" aria-hidden="true" />
                                      <TerminalTypeText
                                          key={inspected}
                                          text={inspectedMeta.simCaption}
                                          charMs={14}
                                          showCursor={false}
                                          className="power-sim-type"
                                      />
                                  </div>
                              </div>

                              <div className="power-dossier-rail">
                                  <div className="power-dossier-inventory">
                                      <div className="power-dossier-stock-row">
                                          <div className="power-charge-pips" aria-hidden="true">
                                              {[0, 1, 2].map((pipIdx) => (
                                                  <span
                                                      key={pipIdx}
                                                      className={`power-charge-pip ${
                                                          pipIdx < Math.min(3, inspectedCount)
                                                              ? 'is-filled'
                                                              : ''
                                                      }`}
                                                  />
                                              ))}
                                          </div>
                                          {inspectedCount > 0 && inspectedRing.remainingMs > 0 ? (
                                              <span
                                                  className={`power-dossier-stock-text is-timed urgency-${inspectedRing.urgency}`}
                                              >
                                                  <span>×{inspectedCount}</span>
                                                  <span className="power-dossier-sep" aria-hidden="true">
                                                      ·
                                                  </span>
                                                  <span className="power-dossier-timer">
                                                      {formatPowerCountdown(inspectedRing.remainingMs)}
                                                  </span>
                                              </span>
                                          ) : (
                                              <span className="power-dossier-stock-text is-empty">
                                                  {inspectedCount > 0
                                                      ? `×${inspectedCount} HELD`
                                                      : '0 HELD'}
                                              </span>
                                          )}
                                      </div>
                                      {inspectedCount > 0 && inspectedRing.remainingMs > 0 && (
                                          <div
                                              className={`power-decay-track urgency-${inspectedRing.urgency}`}
                                              aria-hidden="true"
                                          >
                                              <div
                                                  className="power-decay-fill"
                                                  style={{
                                                      transform: `scaleX(${inspectedRing.progress})`,
                                                  }}
                                              />
                                          </div>
                                      )}
                                  </div>

                                  <div className="power-dossier-action">
                                      {!readOnly && canUsePowers && inspectedCount > 0 ? (
                                          <button
                                              type="button"
                                              className="power-dossier-cta"
                                              onClick={() => {
                                                  const toSpend = inspected;
                                                  setInspected(null);
                                                  onUsePower?.(toSpend);
                                              }}
                                          >
                                              {inspectedMeta.ctaLabel}
                                          </button>
                                      ) : (
                                          <div className="power-dossier-lock">
                                              <span
                                                  className="power-dossier-lock-dot"
                                                  aria-hidden="true"
                                              />
                                              <span>
                                                  {inspectedLockReason ?? inspectedMeta.shortTag}
                                              </span>
                                          </div>
                                      )}
                                  </div>
                              </div>
                          </div>
                      </div>
                  </>,
                  document.body,
              )
            : null;

    const renderSlotButton = ({
        type,
        keycap,
        sizeCls,
    }: {
        type: PowerType;
        keycap: string;
        sizeCls: string;
    }) => {
        const matching = activePowers.filter((p) => p.type === type);
        const count = matching.length;
        const soonest = count > 0 ? Math.min(...matching.map((p) => p.expiresAt)) : 0;
        const ringState = count > 0 ? getPowerExpiryRingState(type, soonest, now) : null;
        const isArmed = targetingType === type;
        const isInspected = inspected === type;
        const hasCard = count > 0;
        const eligible = !readOnly && hasCard && canUsePowers;
        const meta = POWER_META[type];
        const hoverText = isArmed
            ? `${meta.title} (${keycap}) · Pick target`
            : eligible
              ? `${meta.title} (${keycap}) · Click to cast`
              : hasCard && ringState && ringState.remainingMs > 0
                ? `${meta.title} (${keycap}) · ${formatPowerCountdown(ringState.remainingMs)}`
                : `${meta.title} (${keycap}) · Click to inspect`;

        return (
            <button
                key={type}
                ref={(el) => {
                    btnRefs.current[type] = el;
                }}
                type="button"
                onClick={() => handleSlotClick(type, count)}
                onContextMenu={(e) => {
                    e.preventDefault();
                    openInspectFor(type);
                }}
                aria-label={`${meta.title}, ${count} held, hotkey ${keycap}. ${eligible ? 'Click to cast' : 'Click to inspect'}`}
                aria-expanded={isInspected}
                title={hoverText}
                data-power-type={type}
                className={`power-armory-slot ${sizeCls} relative rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                    isArmed
                        ? 'bg-warn/15 border-warn'
                        : isInspected
                          ? 'bg-accent-soft border-accent'
                          : eligible
                            ? 'bg-surface-recessed border-accent hover:bg-surface-hover'
                            : hasCard
                              ? 'bg-surface-recessed border-line-strong hover:border-accent/60'
                              : 'bg-surface-recessed/55 border-line-soft opacity-65 hover:opacity-100 hover:border-line-strong'
                }`}
            >
                {hasCard && ringState && ringState.remainingMs > 0 && (
                    <svg
                        className={`power-armory-ring ring-${ringState.urgency}`}
                        viewBox="0 0 36 36"
                        aria-hidden="true"
                    >
                        <circle
                            className="power-orb-ring-track"
                            cx="18"
                            cy="18"
                            r={RING_RADIUS}
                        />
                        <circle
                            className="power-orb-ring-arc"
                            cx="18"
                            cy="18"
                            r={RING_RADIUS}
                            strokeDasharray={RING_CIRCUMFERENCE}
                            strokeDashoffset={RING_CIRCUMFERENCE * (1 - ringState.progress)}
                        />
                    </svg>
                )}

                <span className="w-5 h-5 flex items-center justify-center shrink-0" aria-hidden="true">
                    <PowerEmblem type={type} size="dock" />
                </span>

                <span
                    className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full border text-ludo-xs font-mono font-bold tabular-nums leading-none inline-flex items-center justify-center ${
                        hasCard
                            ? 'bg-surface-panel border-accent text-ink-strong'
                            : 'bg-surface-recessed border-line-soft text-ink-faint'
                    }`}
                    aria-hidden="true"
                >
                    {count}
                </span>

                <span
                    className={`keycap-badge absolute -bottom-1.5 -left-1 !px-1 !py-0 leading-tight ${
                        eligible ? 'keycap-badge-active' : ''
                    }`}
                    aria-hidden="true"
                >
                    {keycap}
                </span>

                {!isInspected && (
                    <span className="power-armory-tooltip" role="tooltip">
                        {meta.title}
                        {hasCard && ringState && ringState.remainingMs > 0
                            ? ` · ${formatPowerCountdown(ringState.remainingMs)}`
                            : ''}
                    </span>
                )}
            </button>
        );
    };

    if (variant === 'strip') {
        return (
            <>
                <div
                    className="desktop-card px-2.5 py-2 flex items-center justify-center gap-2.5 w-fit mx-auto shrink-0"
                    aria-label="Power Armory"
                >
                    <span
                        className="flex items-center justify-center text-accent pr-2 border-r border-line-soft shrink-0"
                        title={targetingType ? `Armed: ${POWER_META[targetingType].title}` : 'Power Inventory — click any icon to inspect or cast'}
                    >
                        <OverdriveBoltIcon className="w-4 h-4" active />
                    </span>

                    <div className="flex items-center gap-2.5">
                        {POWER_SLOTS.map(({ type, keycap }) =>
                            renderSlotButton({ type, keycap, sizeCls: 'w-10 h-10' }),
                        )}
                    </div>
                </div>
                {inspectPopover}
            </>
        );
    }

    // Icon-only 4-slot / 2×2 Grid variant docked cleanly BELOW local commander nameplate in 1v1 Plan C
    return (
        <>
            <div
                className="desktop-card p-2.5 flex flex-col gap-2 w-full shrink-0"
                aria-label="Power Armory"
            >
                <div className="flex items-center justify-between border-b border-line-soft pb-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                        <OverdriveBoltIcon className="w-3.5 h-3.5 text-accent shrink-0" active />
                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-strong truncate">
                            Powers
                        </span>
                    </div>
                    <span className="text-ludo-xs font-mono text-accent tabular-nums shrink-0">
                        {targetingType ? targetingType.toUpperCase() : `${activePowers.length} HELD`}
                    </span>
                </div>

                <div className="grid grid-cols-4 gap-2 py-0.5">
                    {POWER_SLOTS.map(({ type, keycap }) =>
                        renderSlotButton({ type, keycap, sizeCls: 'h-10 w-full' }),
                    )}
                </div>
            </div>
            {inspectPopover}
        </>
    );
}

export default PowerArmory;
