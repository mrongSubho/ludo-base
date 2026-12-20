'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ARKIT_52, ARKIT_INDEX } from './arkitPresets';
import { OneEuroFilterBank } from './oneEuroFilter';

export interface WebcamFaceSample {
    /** Canonical 52 ARKit morph weights [0..1] (reused buffer — do not retain across frames). */
    weights: Float32Array;
    /** Head orientation delta (radians). */
    yaw: number;
    pitch: number;
    roll: number;
    timestampMs: number;
}

export type WebcamTrackerStatus = 'idle' | 'starting' | 'active' | 'error';

export interface UseWebcamFaceTrackerResult {
    status: WebcamTrackerStatus;
    error: string | null;
    /** Live latest filtered sample read directly by the Three.js rAF (zero React re-renders per frame). */
    sampleRef: React.MutableRefObject<WebcamFaceSample | null>;
    /** MUST be invoked strictly from an explicit user click gesture during the active session. */
    start: () => Promise<void>;
    stop: () => void;
}

const MEDIAPIPE_WASM_DIR = '/3d/mediapipe/wasm';
const MEDIAPIPE_MODEL_URL = '/3d/mediapipe/face_landmarker.task';

function extractEulerFromMatrix4(m: ArrayLike<number>): { yaw: number; pitch: number; roll: number } {
    // Column-major 4x4 transformation matrix (MediaPipe facialTransformationMatrixes)
    const r00 = m[0];
    const r10 = m[1];
    const r20 = m[2];
    const r21 = m[6];
    const r22 = m[10];
    const sy = Math.sqrt(r00 * r00 + r10 * r10);
    const pitch = Math.atan2(r21, r22);
    const yaw = Math.atan2(-r20, sy);
    const roll = Math.atan2(r10, r00);
    return {
        yaw: Math.max(-0.48, Math.min(0.48, yaw)),
        pitch: Math.max(-0.36, Math.min(0.36, pitch)),
        roll: Math.max(-0.36, Math.min(0.36, roll)),
    };
}

/**
 * Strictly opt-in, 100% local client-side MediaPipe FaceLandmarker webcam mirroring hook.
 *
 * Privacy invariants:
 *   1. Camera capture and WASM loading NEVER run on mount or from any persisted preference.
 *      Only an explicit click calling `start()` initiates `getUserMedia`.
 *   2. All WASM + model binaries load strictly from self-hosted `/3d/mediapipe/` (`connect-src 'self'`).
 *   3. Zero video frames ever leave the browser.
 *   4. Tracks are stopped immediately on `stop()`, tab hide (`pageHidden`), or unmount.
 */
export function useWebcamFaceTracker(pageHidden = false): UseWebcamFaceTrackerResult {
    const [status, setStatus] = useState<WebcamTrackerStatus>('idle');
    const [error, setError] = useState<string | null>(null);
    const sampleRef = useRef<WebcamFaceSample | null>(null);

    const streamRef = useRef<MediaStream | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const landmarkerRef = useRef<{
        detectForVideo: (
            video: HTMLVideoElement,
            ts: number,
        ) => {
            faceBlendshapes?: Array<{ categories?: Array<{ categoryName: string; score: number }> }>;
            facialTransformationMatrixes?: Array<{ data?: ArrayLike<number> }>;
        };
        close?: () => void;
    } | null>(null);
    const rafRef = useRef<number | null>(null);
    const lastVideoTimeRef = useRef<number>(-1);
    const lastSampleTsRef = useRef<number>(0);
    const weightsBufRef = useRef<Float32Array>(new Float32Array(ARKIT_52.length));
    const filterBankRef = useRef<OneEuroFilterBank>(new OneEuroFilterBank(ARKIT_52.length + 3, 1.4, 0.08));

    const stop = useCallback(() => {
        if (rafRef.current !== null) {
            window.cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        if (streamRef.current) {
            for (const track of streamRef.current.getTracks()) {
                track.stop();
            }
            streamRef.current = null;
        }
        if (videoRef.current) {
            videoRef.current.srcObject = null;
            videoRef.current = null;
        }
        if (landmarkerRef.current?.close) {
            try {
                landmarkerRef.current.close();
            } catch {
                /* safe cleanup */
            }
        }
        landmarkerRef.current = null;
        sampleRef.current = null;
        lastVideoTimeRef.current = -1;
        lastSampleTsRef.current = 0;
        filterBankRef.current.resetAll();
        setStatus('idle');
    }, []);

    const start = useCallback(async () => {
        if (status === 'starting' || status === 'active') return;
        setError(null);

        if (
            typeof navigator === 'undefined' ||
            !navigator.mediaDevices ||
            typeof navigator.mediaDevices.getUserMedia !== 'function'
        ) {
            setError('Camera unavailable in this browser');
            setStatus('error');
            return;
        }

        setStatus('starting');
        try {
            // 1. Dynamically load self-hosted @mediapipe/tasks-vision (zero external CDN calls)
            const visionMod = await import('@mediapipe/tasks-vision');
            const fileset = await visionMod.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_DIR);
            const landmarker = await visionMod.FaceLandmarker.createFromOptions(fileset, {
                baseOptions: {
                    modelAssetPath: MEDIAPIPE_MODEL_URL,
                    delegate: 'GPU',
                },
                runningMode: 'VIDEO',
                numFaces: 1,
                outputFaceBlendshapes: true,
                outputFacialTransformationMatrixes: true,
            });
            landmarkerRef.current = landmarker;

            // 2. Request low-res local-only front camera stream (strictly inside explicit user gesture!)
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { width: { ideal: 320 }, height: { ideal: 240 }, facingMode: 'user' },
                audio: false,
            });
            streamRef.current = stream;

            const video = document.createElement('video');
            video.srcObject = stream;
            video.muted = true;
            video.playsInline = true;
            await video.play();
            videoRef.current = video;

            setStatus('active');

            const loop = () => {
                const v = videoRef.current;
                const lm = landmarkerRef.current;
                if (!v || !lm) return;

                if (v.readyState >= 2 && v.currentTime !== lastVideoTimeRef.current) {
                    lastVideoTimeRef.current = v.currentTime;
                    const nowMs = performance.now();
                    const dtSec = lastSampleTsRef.current > 0 ? (nowMs - lastSampleTsRef.current) / 1000 : 1 / 30;
                    lastSampleTsRef.current = nowMs;

                    const res = lm.detectForVideo(v, nowMs);
                    const cats = res.faceBlendshapes?.[0]?.categories;
                    const weights = weightsBufRef.current;
                    if (cats && cats.length > 0) {
                        for (const c of cats) {
                            const idx = ARKIT_INDEX[c.categoryName as keyof typeof ARKIT_INDEX];
                            if (idx !== undefined) {
                                const smoothed = filterBankRef.current.filterAt(idx, c.score, dtSec);
                                weights[idx] = Math.max(0, Math.min(1, smoothed));
                            }
                        }
                    }

                    let yaw = 0;
                    let pitch = 0;
                    let roll = 0;
                    const matData = res.facialTransformationMatrixes?.[0]?.data;
                    if (matData && matData.length >= 16) {
                        const rawEuler = extractEulerFromMatrix4(matData);
                        yaw = filterBankRef.current.filterAt(ARKIT_52.length, rawEuler.yaw, dtSec);
                        pitch = filterBankRef.current.filterAt(ARKIT_52.length + 1, rawEuler.pitch, dtSec);
                        roll = filterBankRef.current.filterAt(ARKIT_52.length + 2, rawEuler.roll, dtSec);
                    }

                    sampleRef.current = { weights, yaw, pitch, roll, timestampMs: nowMs };
                }

                rafRef.current = window.requestAnimationFrame(loop);
            };
            rafRef.current = window.requestAnimationFrame(loop);
        } catch (err) {
            stop();
            const msg = err instanceof Error ? err.message : 'Unable to start camera mirror';
            setError(
                /denied|permission/i.test(msg)
                    ? 'Camera permission denied'
                    : /404|fetch|wasm|task/i.test(msg)
                      ? 'Run pnpm run sync:mediapipe to enable local cam'
                      : msg,
            );
            setStatus('error');
        }
    }, [status, stop]);

    // Auto-stop camera stream immediately whenever the tab hides or component unmounts
    useEffect(() => {
        if (pageHidden && (status === 'active' || status === 'starting')) {
            stop();
        }
    }, [pageHidden, status, stop]);

    useEffect(() => {
        return () => {
            stop();
        };
    }, [stop]);

    return { status, error, sampleRef, start, stop };
}
