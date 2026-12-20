'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PlayerColor } from '@3077/engine/types';
import type { CharacterVisualTheme } from '../characterVisuals';
import type { Avatar3DStageEngine, SeatRegistrationConfig } from './Avatar3DStageEngine';

export interface Avatar3DStageContextValue {
    enabled: boolean;
    liveColors: ReadonlySet<PlayerColor>;
    registerSeat: (color: PlayerColor, slotEl: HTMLElement, config: SeatRegistrationConfig) => void;
    updateSeat: (color: PlayerColor, config: SeatRegistrationConfig) => void;
    unregisterSeat: (color: PlayerColor) => void;
    setWebcamSampleProvider: (
        provider: (() => { weights: Float32Array; yaw: number; pitch: number; roll: number } | null) | null,
    ) => void;
}

const EMPTY_SET: ReadonlySet<PlayerColor> = new Set();

const DEFAULT_CTX: Avatar3DStageContextValue = {
    enabled: false,
    liveColors: EMPTY_SET,
    registerSeat: () => {},
    updateSeat: () => {},
    unregisterSeat: () => {},
    setWebcamSampleProvider: () => {},
};

const Avatar3DStageContext = createContext<Avatar3DStageContextValue>(DEFAULT_CTX);

export function useAvatar3DStage(): Avatar3DStageContextValue {
    return useContext(Avatar3DStageContext);
}

export interface Avatar3DStageProviderProps {
    stageRef: React.RefObject<HTMLDivElement | null>;
    enabled: boolean;
    qualityMode: 'auto' | 'high';
    /** Shared scissored renderer seat cap (4 seats in Milestone 2). */
    maxActiveSeats?: number;
    theme: CharacterVisualTheme;
    pageHidden: boolean;
    isRolling: boolean;
    parallax: { x: number; y: number };
    children: React.ReactNode;
}

/**
 * Lazily mounts the shared Three.js `Avatar3DStageEngine` strictly on Desktop Command Deck
 * when >= 1 seat resolves a `model3d` and 3D avatars are enabled. Zero `three` bundle cost
 * when disabled or on mobile `<PlayerRow>` views.
 */
export function Avatar3DStageProvider({
    stageRef,
    enabled,
    qualityMode,
    maxActiveSeats = 4,
    theme,
    pageHidden,
    isRolling,
    parallax,
    children,
}: Avatar3DStageProviderProps) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const engineRef = useRef<Avatar3DStageEngine | null>(null);
    const pendingRegsRef = useRef<Map<PlayerColor, { el: HTMLElement; config: SeatRegistrationConfig }>>(new Map());
    const webcamProviderRef = useRef<(() => { weights: Float32Array; yaw: number; pitch: number; roll: number } | null) | null>(null);
    const [liveColors, setLiveColors] = useState<ReadonlySet<PlayerColor>>(EMPTY_SET);

    useEffect(() => {
        if (!enabled) {
            if (engineRef.current) {
                engineRef.current.dispose();
                engineRef.current = null;
            }
            setLiveColors(EMPTY_SET);
            return;
        }

        let cancelled = false;
        const stageEl = stageRef.current;
        const canvas = canvasRef.current;
        if (!stageEl || !canvas) return;

        void import('./Avatar3DStageEngine').then(({ Avatar3DStageEngine: Engine }) => {
            if (cancelled || !stageRef.current || !canvasRef.current) return;
            const engine = new Engine({
                stageEl: stageRef.current,
                canvas: canvasRef.current,
                maxActiveSeats,
                qualityMode,
                theme,
                onLiveColorsChange: (next) => {
                    if (!cancelled) setLiveColors(new Set(next));
                },
            });
            engineRef.current = engine;
            engine.setPageHidden(pageHidden);
            engine.setGlobalState(parallax, isRolling);
            engine.setWebcamSampleProvider(webcamProviderRef.current);
            for (const [color, reg] of pendingRegsRef.current.entries()) {
                engine.registerSeat(color, reg.el, reg.config);
            }
        });

        return () => {
            cancelled = true;
            if (engineRef.current) {
                engineRef.current.dispose();
                engineRef.current = null;
            }
            setLiveColors(EMPTY_SET);
        };
    }, [enabled, stageRef, maxActiveSeats]);

    useEffect(() => {
        engineRef.current?.setTheme(theme);
    }, [theme]);

    useEffect(() => {
        engineRef.current?.setQualityMode(qualityMode);
    }, [qualityMode]);

    useEffect(() => {
        engineRef.current?.setPageHidden(pageHidden);
    }, [pageHidden]);

    useEffect(() => {
        engineRef.current?.setGlobalState(parallax, isRolling);
    }, [parallax, isRolling]);

    const registerSeat = useCallback((color: PlayerColor, slotEl: HTMLElement, config: SeatRegistrationConfig) => {
        pendingRegsRef.current.set(color, { el: slotEl, config });
        engineRef.current?.registerSeat(color, slotEl, config);
    }, []);

    const updateSeat = useCallback((color: PlayerColor, config: SeatRegistrationConfig) => {
        const cur = pendingRegsRef.current.get(color);
        if (cur) pendingRegsRef.current.set(color, { el: cur.el, config });
        engineRef.current?.updateSeat(color, config);
    }, []);

    const unregisterSeat = useCallback((color: PlayerColor) => {
        pendingRegsRef.current.delete(color);
        engineRef.current?.unregisterSeat(color);
    }, []);

    const setWebcamSampleProvider = useCallback(
        (provider: (() => { weights: Float32Array; yaw: number; pitch: number; roll: number } | null) | null) => {
            webcamProviderRef.current = provider;
            engineRef.current?.setWebcamSampleProvider(provider);
        },
        [],
    );

    const value = useMemo<Avatar3DStageContextValue>(
        () => ({ enabled, liveColors, registerSeat, updateSeat, unregisterSeat, setWebcamSampleProvider }),
        [enabled, liveColors, registerSeat, updateSeat, unregisterSeat, setWebcamSampleProvider],
    );

    return (
        <Avatar3DStageContext.Provider value={value}>
            {children}
            {enabled && (
                <canvas
                    ref={canvasRef}
                    className="character-3d-canvas"
                    aria-hidden="true"
                />
            )}
        </Avatar3DStageContext.Provider>
    );
}
