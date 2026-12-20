'use client';

import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { prefersReducedMotion } from '@3077/client/motion';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import type { PlayerColor } from '@3077/engine/types';
import { CtfFlagBeaconIcon } from '../../icons';
import { SEAT_VARS, type ResolvedCharacterVisual } from './characterVisuals';
import type { CharacterReactionSignal } from './useCharacterReactionEngine';
import { useAvatar3DStage } from './three/Avatar3DStageContext';
import { useWebcamFaceTracker } from './three/useWebcamFaceTracker';

export interface CharacterActorRigProps {
    color: PlayerColor;
    visual: ResolvedCharacterVisual;
    isActive: boolean;
    isWinner: boolean;
    isDefeated: boolean;
    /** Optional flag prioritizing the local player's seat under Milestone 1 single-seat cap. */
    isLocal?: boolean;
    side: 'left' | 'right';
    /** True on right-side flanks so the cutout portrait image faces inward toward the board (NEVER mirrors crests or badges). */
    mirrorCutout?: boolean;
    size: 'podium' | 'totem' | 'commander';
    reaction?: CharacterReactionSignal;
    shielded?: boolean;
    boostArmed?: boolean;
    carryingFlag?: boolean;
    pageHidden?: boolean;
    /** Stagger index (0..3) so CSS breathing cycles are never in robotic sync. */
    breathePhaseIndex?: number;
    /** Optional pointer parallax offset (-1..1) from stage container. */
    parallax?: { x: number; y: number };
}

export function CharacterActorRig({
    color,
    visual,
    isActive,
    isWinner,
    isDefeated,
    isLocal = false,
    side,
    mirrorCutout = false,
    size,
    reaction,
    shielded = false,
    boostArmed = false,
    carryingFlag = false,
    pageHidden = false,
    breathePhaseIndex = 0,
    parallax,
}: CharacterActorRigProps) {
    const reduced = useReducedMotion();
    const avatar3d = useAvatar3DStage();
    const webcam = useWebcamFaceTracker(pageHidden);
    const slotRef = useRef<HTMLDivElement>(null);
    const actorRef = useRef<HTMLDivElement>(null);
    const flashRef = useRef<HTMLDivElement>(null);
    const shockwaveRef = useRef<HTMLDivElement>(null);
    const sheenRef = useRef<HTMLDivElement>(null);
    const activeTimelineRef = useRef<gsap.core.Timeline | null>(null);
    const [calloutText, setCalloutText] = useState<string | null>(null);
    const seat = SEAT_VARS[color];
    const model3dUrl = visual.model3dUrl ?? null;
    const is3DLive = Boolean(avatar3d.enabled && model3dUrl && avatar3d.liveColors.has(color));

    // Register local webcam sample reader only while user explicitly enabled live cam.
    useEffect(() => {
        if (!isLocal || !is3DLive || webcam.status !== 'active') return;
        avatar3d.setWebcamSampleProvider(() => webcam.sampleRef.current);
        return () => {
            avatar3d.setWebcamSampleProvider(null);
        };
    }, [isLocal, is3DLive, webcam.status, webcam.sampleRef, avatar3d.setWebcamSampleProvider]);

    // Register non-transformed slot anchor with the shared Desktop Command Deck WebGL engine.
    useEffect(() => {
        const el = slotRef.current;
        if (!avatar3d.enabled || !model3dUrl || !el || reduced || prefersReducedMotion()) return;
        avatar3d.registerSeat(color, el, {
            color,
            url: model3dUrl,
            side,
            isActive,
            isWinner,
            isDefeated,
            isLocal,
            breathePhaseIndex,
            reaction,
            emissiveMaterials: visual.model3d?.emissiveMaterials,
            cameraDistance: visual.model3d?.cameraDistance,
            cameraOffsetY: visual.model3d?.cameraOffsetY,
        });
        return () => {
            avatar3d.unregisterSeat(color);
        };
    }, [avatar3d.enabled, avatar3d.registerSeat, avatar3d.unregisterSeat, color, model3dUrl, side, reduced]);

    useEffect(() => {
        if (!avatar3d.enabled || !model3dUrl) return;
        avatar3d.updateSeat(color, {
            color,
            url: model3dUrl,
            side,
            isActive,
            isWinner,
            isDefeated,
            isLocal,
            breathePhaseIndex,
            reaction,
            emissiveMaterials: visual.model3d?.emissiveMaterials,
            cameraDistance: visual.model3d?.cameraDistance,
            cameraOffsetY: visual.model3d?.cameraOffsetY,
        });
    }, [
        avatar3d.enabled,
        avatar3d.updateSeat,
        color,
        model3dUrl,
        side,
        isActive,
        isWinner,
        isDefeated,
        isLocal,
        breathePhaseIndex,
        reaction,
        visual.model3d,
    ]);

    // Kill any in-flight GSAP timeline cleanly when page hides, switches to 3D, or unmounts
    useEffect(() => {
        if ((pageHidden || is3DLive) && activeTimelineRef.current) {
            activeTimelineRef.current.kill();
            activeTimelineRef.current = null;
        }
    }, [pageHidden, is3DLive]);

    useEffect(() => {
        return () => {
            activeTimelineRef.current?.kill();
            activeTimelineRef.current = null;
        };
    }, []);

    // Subtle pointer parallax via gsap (2D path only; when 3D is live, parallax runs inside Three.js rigRoot)
    useEffect(() => {
        const el = actorRef.current;
        if (!el || is3DLive || reduced || prefersReducedMotion() || pageHidden || !parallax) return;
        gsap.to(el, {
            x: parallax.x * 3.5,
            y: parallax.y * 2.5,
            rotationY: parallax.x * 3.2,
            duration: 0.35,
            ease: 'power2.out',
            overwrite: 'auto',
        });
    }, [parallax, reduced, pageHidden, is3DLive]);

    // Reset any residual actorRef transform once 3D takes over so overlays stay locked to the slot
    useEffect(() => {
        if (is3DLive && actorRef.current) {
            gsap.set(actorRef.current, { x: 0, y: 0, scale: 1, scaleY: 1, rotation: 0, rotationY: 0 });
        }
    }, [is3DLive]);

    // Transient combat reaction choreography (GSAP reserved strictly for 280ms–640ms bursts; compositor-only!)
    useEffect(() => {
        if (!reaction) return;

        if (reaction.callout) {
            setCalloutText(reaction.callout);
            const clearId = window.setTimeout(() => setCalloutText(null), 1350);
            if (reduced || prefersReducedMotion() || pageHidden) {
                return () => window.clearTimeout(clearId);
            }
        }

        if (reduced || prefersReducedMotion() || pageHidden) return;
        const actor = actorRef.current;
        if (!actor) return;

        activeTimelineRef.current?.kill();
        const dir = side === 'left' ? 1 : -1;
        const tl = gsap.timeline({ defaults: { overwrite: 'auto' } });
        activeTimelineRef.current = tl;

        const playSheen = () => {
            if (!sheenRef.current) return;
            gsap.fromTo(
                sheenRef.current,
                { xPercent: -130, opacity: 0.55 },
                { xPercent: 210, opacity: 0, duration: 0.52, ease: 'power2.out' },
            );
        };

        const playShockwave = () => {
            if (!shockwaveRef.current) return;
            gsap.fromTo(
                shockwaveRef.current,
                { scale: 0.55, opacity: 0.85 },
                { scale: 1.55, opacity: 0, duration: 0.48, ease: 'power2.out' },
            );
        };

        const playHitFlash = () => {
            if (!flashRef.current) return;
            gsap.fromTo(
                flashRef.current,
                { opacity: 0.72 },
                { opacity: 0, duration: 0.38, ease: 'power2.out' },
            );
        };

        // When 3D is live, run ONLY non-positional overlay cues (sheen/shockwave/flash);
        // breathing, lunge, recoil, and shake happen directly inside Three.js rigRoot.
        switch (reaction.kind) {
            case 'turn_start':
                playSheen();
                if (!is3DLive) {
                    tl.fromTo(
                        actor,
                        { scale: 0.96, x: 0 },
                        { scale: 1.05, x: dir * 6, duration: 0.22, ease: 'back.out(1.7)' },
                    ).to(actor, { scale: 1, x: 0, duration: 0.26, ease: 'power2.out' });
                }
                break;

            case 'rolling':
                if (!is3DLive) {
                    tl.to(actor, { scaleY: 0.96, y: 3, duration: 0.11, ease: 'power2.in' })
                        .to(actor, { scaleY: 1.03, y: -6, rotation: dir * 2, duration: 0.14, ease: 'power2.out' })
                        .to(actor, { scaleY: 1, y: 0, rotation: 0, duration: 0.18, ease: 'power2.out' });
                }
                break;

            case 'rolled_six':
                playShockwave();
                playSheen();
                if (!is3DLive) {
                    tl.to(actor, { scale: 1.11, y: -10, duration: 0.18, ease: 'back.out(2.2)' })
                        .to(actor, { scale: 1, y: 0, duration: 0.32, ease: 'elastic.out(1, 0.55)' });
                }
                break;

            case 'bust':
                playHitFlash();
                if (!is3DLive) {
                    tl.to(actor, { y: 7, rotation: -dir * 4, duration: 0.14, ease: 'power2.in' })
                        .to(actor, { x: -4, duration: 0.06 })
                        .to(actor, { x: 4, duration: 0.06 })
                        .to(actor, { x: 0, y: 0, rotation: 0, duration: 0.2, ease: 'power2.out' });
                }
                break;

            case 'capture_attacker':
            case 'ctf_steal':
                playShockwave();
                playSheen();
                if (!is3DLive) {
                    tl.to(actor, { x: dir * 20, scale: 1.1, rotation: dir * 4, duration: 0.13, ease: 'power3.out' })
                        .to(actor, { x: 0, scale: 1, rotation: 0, duration: 0.36, ease: 'elastic.out(1, 0.5)' });
                }
                break;

            case 'capture_victim':
            case 'nuke_hit': {
                playHitFlash();
                if (!is3DLive) {
                    const amp = reaction.kind === 'nuke_hit' ? 16 : 12;
                    tl.to(actor, { x: -dir * amp, rotation: -dir * 5, duration: 0.1, ease: 'power3.out' })
                        .to(actor, { x: dir * 5, rotation: dir * 2.5, duration: 0.07 })
                        .to(actor, { x: -dir * 5, rotation: -dir * 2, duration: 0.07 })
                        .to(actor, { x: 0, rotation: 0, duration: 0.24, ease: 'power2.out' });
                }
                break;
            }

            case 'snakes_ladder':
            case 'finish':
                playShockwave();
                if (!is3DLive) {
                    tl.to(actor, { y: -13, scale: 1.09, duration: 0.2, ease: 'power2.out' })
                        .to(actor, { y: 0, scale: 1, duration: 0.28, ease: 'bounce.out' });
                }
                break;

            case 'snakes_bite':
                playHitFlash();
                if (!is3DLive) {
                    tl.to(actor, { y: 9, rotation: -dir * 4, duration: 0.16, ease: 'power2.in' })
                        .to(actor, { y: 0, rotation: 0, duration: 0.28, ease: 'power2.out' });
                }
                break;

            case 'projectile_hit':
                playHitFlash();
                if (!is3DLive) {
                    tl.to(actor, { x: -dir * 9, rotation: -dir * 3.5, scale: 0.96, duration: 0.1, ease: 'power2.out' })
                        .to(actor, { x: 0, rotation: 0, scale: 1, duration: 0.24, ease: 'elastic.out(1, 0.6)' });
                }
                break;

            case 'victory':
                playShockwave();
                playSheen();
                if (!is3DLive) {
                    tl.to(actor, { y: -8, scale: 1.08, duration: 0.3, ease: 'back.out(1.8)' });
                }
                break;
        }

        return () => {
            tl.kill();
        };
    }, [reaction, side, reduced, pageHidden, is3DLive]);

    const imgDimension = size === 'commander' ? 256 : size === 'podium' ? 156 : 136;
    const isCutout = visual.kind === 'pilot-cutout';

    return (
        <div
            className="character-rig-root relative w-full h-full flex items-end justify-center pointer-events-none"
            data-page-hidden={pageHidden ? 'true' : 'false'}
            data-active={isActive ? 'true' : 'false'}
            data-defeated={isDefeated ? 'true' : 'false'}
            data-live-3d={is3DLive ? 'true' : 'false'}
            style={
                {
                    '--seat-color': seat.colorVar,
                    '--seat-rgb': seat.rgbVar,
                    '--breathe-delay': `${-breathePhaseIndex * 0.85}s`,
                } as React.CSSProperties
            }
        >
            {/* Layer 0: Pre-blurred ambient rim glow — animated purely via opacity & scale (zero animated filter!) */}
            <div
                className={`character-rim-aura ${isActive || isWinner ? 'is-lit' : ''}`}
                aria-hidden="true"
            />

            {/* Layer 0.5: Overdrive / Capture radial shockwave ring (opacity + scale only) */}
            <div
                ref={shockwaveRef}
                className="character-shockwave-ring"
                aria-hidden="true"
            />

            {/* Deliberately NON-TRANSFORMED viewport anchor for shared Three.js scissor rendering (zero GSAP/CSS drift) */}
            {model3dUrl && (
                <div
                    ref={slotRef}
                    data-avatar-3d-slot={color}
                    aria-hidden="true"
                    className="character-3d-slot"
                />
            )}

            {/* Layer 2: CSS Breathing Idle Wrapper + GSAP Transient Reaction Actor */}
            <div
                ref={actorRef}
                className={`character-actor-stage relative z-10 w-full h-full flex items-end justify-center ${
                    isDefeated ? 'opacity-55' : ''
                }`}
            >
                <div className="character-idle-breathe relative w-full h-full flex items-end justify-center">
                    {visual.portraitSrc ? (
                        <img
                            src={visual.portraitSrc}
                            alt={visual.portraitLabel}
                            width={imgDimension}
                            height={imgDimension}
                            draggable={false}
                            className={`character-cutout-img character-cutout-fade select-none ${
                                is3DLive ? 'opacity-0' : 'opacity-100'
                            } ${
                                isCutout
                                    ? 'w-full h-full object-contain object-bottom'
                                    : 'w-[82%] h-[82%] rounded-full object-cover mb-2 border border-line-strong'
                            } ${mirrorCutout && isCutout ? 'character-cutout-mirrored' : ''}`}
                        />
                    ) : (
                        <div
                            className={`w-20 h-20 mb-4 rounded-full bg-gradient-to-tr ${
                                visual.monogramBg || 'from-cyan-600 to-teal-400'
                            } border border-line-strong flex items-center justify-center shadow-lg`}
                        >
                            <span className="text-ludo-3xl font-extrabold text-ink-strong select-none">
                                {visual.initial}
                            </span>
                        </div>
                    )}
                </div>

                {/* Specular diagonal sheen (translateX + opacity only) */}
                <div className="character-sheen-clip" aria-hidden="true">
                    <div ref={sheenRef} className="character-sheen-bar" />
                </div>

                {/* Crimson hit-flash overlay (opacity only — zero animated filter!) */}
                <div ref={flashRef} className="character-hit-flash" aria-hidden="true" />
            </div>

            {/* Layer 3: Persistent Status VFX Overlays (Shield / Boost / CTF Flag) */}
            {shielded && (
                <svg
                    viewBox="0 0 120 120"
                    className="character-shield-overlay"
                    aria-hidden="true"
                >
                    <polygon
                        points="60,8 106,34 106,86 60,112 14,86 14,34"
                        fill="rgba(0, 229, 255, 0.08)"
                        stroke="var(--accent)"
                        strokeWidth="2"
                        strokeDasharray="6 4"
                    />
                </svg>
            )}

            {boostArmed && (
                <div className="character-boost-streaks" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                </div>
            )}

            {carryingFlag && (
                <div
                    className={`absolute top-1 ${
                        side === 'left' ? 'right-1' : 'left-1'
                    } z-20 px-1.5 py-1 rounded-lg bg-surface-panel/90 border border-warn/60 text-warn inline-flex items-center gap-1 shadow-md`}
                    title="Carrying Capture Flag"
                >
                    <CtfFlagBeaconIcon className="w-3.5 h-3.5" active />
                    <span className="text-ludo-xs font-mono font-bold">FLAG</span>
                </div>
            )}

            {/* Transient Reaction Micro-Callout ("KICKED!", "ROLL 6!", "HOME!") */}
            {calloutText && (
                <div
                    className="character-reaction-callout"
                    role="status"
                    aria-live="polite"
                >
                    {calloutText}
                </div>
            )}

            {/* Opt-In Local Webcam Mirror Pill (strictly explicit user gesture; zero auto-start, zero upload) */}
            {isLocal && is3DLive && (
                <div
                    className={`absolute bottom-1.5 ${
                        side === 'left' ? 'left-1.5 items-start' : 'right-1.5 items-end'
                    } z-30 flex flex-col gap-1`}
                >
                    <button
                        type="button"
                        onClick={() => {
                            if (webcam.status === 'active' || webcam.status === 'starting') webcam.stop();
                            else void webcam.start();
                        }}
                        data-live={webcam.status === 'active' ? 'true' : 'false'}
                        aria-pressed={webcam.status === 'active'}
                        aria-label={webcam.status === 'active' ? 'Stop local webcam face mirroring' : 'Start local webcam face mirroring'}
                        title={webcam.error ?? (webcam.status === 'active' ? 'Local-only webcam mirror active (click to stop)' : 'Mirror your expressions locally (never uploaded)')}
                        className="character-cam-pill text-ludo-xs font-mono font-bold uppercase tracking-wider"
                    >
                        <span
                            className={`w-1.5 h-1.5 rounded-full ${
                                webcam.status === 'active'
                                    ? 'bg-positive'
                                    : webcam.status === 'starting'
                                      ? 'bg-warn'
                                      : 'bg-ink-faint'
                            }`}
                            aria-hidden="true"
                        />
                        {webcam.status === 'active' ? 'LIVE CAM' : webcam.status === 'starting' ? 'CAM…' : 'CAM'}
                    </button>
                    {webcam.status === 'error' && webcam.error && (
                        <span className="px-1.5 py-0.5 rounded bg-surface-panel/95 border border-line-soft text-ludo-xs font-mono text-warn max-w-[148px] truncate">
                            {webcam.error}
                        </span>
                    )}
                </div>
            )}

            {/* Non-Mirrored High-Contrast AI Brand Crest Medallion (--ai-crest-bg token, outer top corner) */}
            {visual.aiBrandSrc && (
                <div
                    className={`character-ai-crest ${
                        side === 'left' ? 'left-1.5' : 'right-1.5'
                    }`}
                    title={visual.aiBrandLabel ? `${visual.aiBrandLabel} AI Operator` : 'AI Operator'}
                >
                    <img
                        src={visual.aiBrandSrc}
                        alt={visual.aiBrandLabel || 'AI'}
                        width={18}
                        height={18}
                        className="w-4 h-4 object-contain"
                    />
                </div>
            )}
        </div>
    );
}

export default CharacterActorRig;
