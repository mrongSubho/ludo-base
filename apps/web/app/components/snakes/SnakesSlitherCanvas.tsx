'use client';

import React, { useEffect, useRef } from 'react';
import { SNAKES_SVG_SIZE, tileToSvgCenter } from '@3077/engine/engine/snakes';
import { SNAKES_SPRITE_MANIFEST, type SnakeSpriteManifestEntry } from '@3077/tokens/snakesSpriteManifest';
import { onReducedMotionChange, prefersReducedMotion } from '@3077/client/motion';
import type { SnakesVisualTheme } from './SnakesOverlaySvg';

interface SnakesSlitherCanvasProps {
    theme: SnakesVisualTheme;
    activeLinkId?: string | null;
    onReadyChange?: (ready: boolean) => void;
}

interface SnakeGeometryMeta {
    entry: SnakeSpriteManifestEntry;
    /** Head position in isotropic sprite-local board units */
    headLx: number;
    headLy: number;
    /** Normalized spine tangent (head -> tail) in sprite-local space */
    tx: number;
    ty: number;
    /** Normalized spine normal (perpendicular to spine) in sprite-local space */
    nx: number;
    ny: number;
    /** Spine length in board units */
    spineLen: number;
    /** Rotation in radians */
    rotRad: number;
    /** Spatial wave frequency along the spine (rad per full spine length) */
    waveFreq: number;
    /** Natural forward slither phase velocity (rad/s) */
    slitherSpeed: number;
    /** Natural lateral undulation amplitude (SVG board units out of 1000) */
    latAmp: number;
    /** Subtle rectilinear ventral-scale crawl amplitude (SVG board units) */
    crawlAmp: number;
    /** Initial phase offset (rad) so all 7 snakes move organically out of sync */
    initialPhase: number;
}

interface SnakeAnimState {
    phase: number;
    speed: number;
    latAmp: number;
    crawlAmp: number;
    lunge: number;
    strikeElapsed: number;
    wasStriking: boolean;
}

const PAD_BOARD_UNITS = 22;

const VERTEX_SHADER_SRC = `
attribute vec2 aUnitPos;
uniform vec2 uCenter;
uniform vec2 uSize;
uniform vec2 uPad;
uniform float uRot;
uniform float uBoardSize;
varying vec2 vLocalPos;

void main() {
    vec2 halfExt = uSize * 0.5 + uPad;
    vec2 localPos = aUnitPos * halfExt;
    vLocalPos = localPos;

    float c = cos(uRot);
    float s = sin(uRot);
    vec2 rotated = vec2(
        localPos.x * c - localPos.y * s,
        localPos.x * s + localPos.y * c
    );
    vec2 boardPos = uCenter + rotated;
    vec2 clipPos = vec2(
        (boardPos.x / uBoardSize) * 2.0 - 1.0,
        1.0 - (boardPos.y / uBoardSize) * 2.0
    );
    gl_Position = vec4(clipPos, 0.0, 1.0);
}
`;

/**
 * Pure biomechanical snake locomotion shader (lateral undulation + rectilinear crawl).
 *
 * Real snakes propel forward by sending a continuous transverse sinusoidal wave
 * from head (s = 0) toward tail (s = 1):
 *   theta(s, t) = k * s - phase(t)
 * Because crests travel backward along the spine while the head stays stabilized
 * on its target tile, the body visibly glides forward without floating or wobbling.
 * A subtle 90-degree phase-shifted longitudinal ripple (cos(theta)) adds natural
 * rectilinear ventral-scale contraction along the torso.
 */
const FRAGMENT_SHADER_SRC = `
precision mediump float;

uniform sampler2D uTex;
uniform vec2 uSize;
uniform vec2 uHeadLocal;
uniform vec2 uTangent;
uniform vec2 uNormal;
uniform float uSpineLen;
uniform float uPhase;
uniform float uFreq;
uniform float uLatAmp;
uniform float uCrawlAmp;
uniform float uLunge;

varying vec2 vLocalPos;

void main() {
    vec2 rel = vLocalPos - uHeadLocal;
    float s = clamp(dot(rel, uTangent) / uSpineLen, 0.0, 1.0);

    // Grounded biological envelope:
    // - Head remains stabilized on the 'from' tile (tiny micro-tracking only).
    // - Torso carries the full muscular traveling S-wave.
    // - Tail tapers smoothly back onto the 'to' tile with a natural tip follow-through.
    float headAnchor = mix(0.04, 1.0, smoothstep(0.0, 0.26, s));
    float tailAnchor = mix(0.12, 1.0, smoothstep(1.0, 0.80, s));
    float env = headAnchor * tailAnchor;

    // Traveling wave propagating head -> tail produces natural forward slithering.
    float theta = s * uFreq - uPhase;
    float primaryWave = sin(theta);
    float harmonicWave = 0.20 * sin(theta * 1.85 + 0.6);

    // Lateral undulation perpendicular to spine + subtle rectilinear ventral scale crawl.
    float latDisp = (primaryWave + harmonicWave) * uLatAmp * env;
    float crawlDisp = cos(theta) * uCrawlAmp * env;

    // Brief forward strike lunge concentrated at head & neck when actively biting.
    float lungeDisp = uLunge * exp(-s * 3.8);

    vec2 sampleLocal = vLocalPos - uNormal * latDisp - uTangent * (crawlDisp - lungeDisp);
    vec2 uv = sampleLocal / uSize + 0.5;

    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
        discard;
    }

    vec4 col = texture2D(uTex, uv);
    if (col.a < 0.004) {
        discard;
    }
    gl_FragColor = col;
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
    }
    return shader;
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram | null {
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        return null;
    }
    const program = gl.createProgram();
    if (!program) {
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        return null;
    }
    return program;
}

function buildSnakeGeometryMeta(): SnakeGeometryMeta[] {
    // Draw regular snakes first, Dragon-Serpent Boss (S3) last so it renders cleanly on top.
    const ordered = [...SNAKES_SPRITE_MANIFEST].sort((a, b) => Number(a.isBoss) - Number(b.isBoss));

    return ordered.map((entry, idx) => {
        const rotRad = (entry.rotateDeg * Math.PI) / 180;
        const cosR = Math.cos(rotRad);
        const sinR = Math.sin(rotRad);

        const toLocal = (bx: number, by: number) => {
            const dx = bx - entry.cx;
            const dy = by - entry.cy;
            return {
                lx: dx * cosR + dy * sinR,
                ly: -dx * sinR + dy * cosR,
            };
        };

        const headLoc = toLocal(entry.headX, entry.headY);
        const tailBoard = tileToSvgCenter(entry.to);
        const tailLoc = toLocal(tailBoard.x, tailBoard.y);

        const dvx = tailLoc.lx - headLoc.lx;
        const dvy = tailLoc.ly - headLoc.ly;
        const spineLen = Math.hypot(dvx, dvy) || 1;
        const tx = dvx / spineLen;
        const ty = dvy / spineLen;
        const nx = -ty;
        const ny = tx;

        return {
            entry,
            headLx: headLoc.lx,
            headLy: headLoc.ly,
            tx,
            ty,
            nx,
            ny,
            spineLen,
            rotRad,
            // ~1.7-1.9 natural S-wave cycles along the spine; Boss S3 carries a longer weighty wavelength
            waveFreq: entry.isBoss ? 10.4 : 11.6,
            // Steady, calm forward slither cadence; Boss moves slightly slower and heavier
            slitherSpeed: entry.isBoss ? 1.85 : ((2 * Math.PI) / Math.max(2.8, entry.idleSec)) * 1.4,
            // Grounded natural lateral amplitude (~0.5% of board = crisp slither without leaving tiles)
            latAmp: entry.isBoss ? 5.4 : 4.6,
            // Subtle rectilinear scale-crawl wave synchronized 90 deg out of phase
            crawlAmp: entry.isBoss ? 2.7 : 2.2,
            initialPhase: Math.abs(entry.idleDelaySec) * 2.1 + idx * 0.95,
        };
    });
}

const SNAKE_METAS = buildSnakeGeometryMeta();

export const SnakesSlitherCanvas: React.FC<SnakesSlitherCanvasProps> = React.memo(function SnakesSlitherCanvas({
    theme,
    activeLinkId = null,
    onReadyChange,
}) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const activeLinkRef = useRef<string | null>(activeLinkId);
    const onReadyRef = useRef(onReadyChange);

    activeLinkRef.current = activeLinkId;
    onReadyRef.current = onReadyChange;

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const gl = canvas.getContext('webgl', {
            alpha: true,
            antialias: true,
            premultipliedAlpha: true,
            preserveDrawingBuffer: false,
            powerPreference: 'default',
        });

        if (!gl) {
            onReadyRef.current?.(false);
            return;
        }

        const program = createProgram(gl);
        if (!program) {
            onReadyRef.current?.(false);
            return;
        }

        const quadBuf = gl.createBuffer();
        if (!quadBuf) {
            gl.deleteProgram(program);
            onReadyRef.current?.(false);
            return;
        }

        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
        gl.bufferData(
            gl.ARRAY_BUFFER,
            new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
            gl.STATIC_DRAW,
        );

        const locs = {
            aUnitPos: gl.getAttribLocation(program, 'aUnitPos'),
            uCenter: gl.getUniformLocation(program, 'uCenter'),
            uSize: gl.getUniformLocation(program, 'uSize'),
            uPad: gl.getUniformLocation(program, 'uPad'),
            uRot: gl.getUniformLocation(program, 'uRot'),
            uBoardSize: gl.getUniformLocation(program, 'uBoardSize'),
            uTex: gl.getUniformLocation(program, 'uTex'),
            uHeadLocal: gl.getUniformLocation(program, 'uHeadLocal'),
            uTangent: gl.getUniformLocation(program, 'uTangent'),
            uNormal: gl.getUniformLocation(program, 'uNormal'),
            uSpineLen: gl.getUniformLocation(program, 'uSpineLen'),
            uPhase: gl.getUniformLocation(program, 'uPhase'),
            uFreq: gl.getUniformLocation(program, 'uFreq'),
            uLatAmp: gl.getUniformLocation(program, 'uLatAmp'),
            uCrawlAmp: gl.getUniformLocation(program, 'uCrawlAmp'),
            uLunge: gl.getUniformLocation(program, 'uLunge'),
        };

        const animStates: SnakeAnimState[] = SNAKE_METAS.map((meta) => ({
            phase: meta.initialPhase,
            speed: meta.slitherSpeed,
            latAmp: meta.latAmp,
            crawlAmp: meta.crawlAmp,
            lunge: 0,
            strikeElapsed: 0,
            wasStriking: false,
        }));

        const textures = new Map<string, WebGLTexture>();
        let cancelled = false;
        let ready = false;
        let reduced = prefersReducedMotion();
        let rafId: number | null = null;
        let lastTime = 0;

        const syncCanvasSize = () => {
            const rect = canvas.getBoundingClientRect();
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const w = Math.max(1, Math.round(rect.width * dpr));
            const h = Math.max(1, Math.round(rect.height * dpr));
            if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
            }
            gl.viewport(0, 0, canvas.width, canvas.height);
        };

        const drawFrame = (dt: number, staticOnly: boolean) => {
            if (!ready || cancelled) return;

            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

            gl.useProgram(program);
            gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
            gl.enableVertexAttribArray(locs.aUnitPos);
            gl.vertexAttribPointer(locs.aUnitPos, 2, gl.FLOAT, false, 0, 0);
            gl.uniform1f(locs.uBoardSize, SNAKES_SVG_SIZE);
            gl.uniform2f(locs.uPad, PAD_BOARD_UNITS, PAD_BOARD_UNITS);
            gl.uniform1i(locs.uTex, 0);

            const activeId = activeLinkRef.current;
            const blend = 1 - Math.exp(-dt * 6.5);

            for (let i = 0; i < SNAKE_METAS.length; i++) {
                const meta = SNAKE_METAS[i]!;
                const state = animStates[i]!;
                const tex = textures.get(meta.entry.id);
                if (!tex) continue;

                const isStriking = activeId === meta.entry.id;

                if (staticOnly) {
                    gl.uniform1f(locs.uLatAmp, 0);
                    gl.uniform1f(locs.uCrawlAmp, 0);
                    gl.uniform1f(locs.uLunge, 0);
                    gl.uniform1f(locs.uPhase, 0);
                } else {
                    const targetSpeed = isStriking
                        ? meta.entry.isBoss
                            ? 5.8
                            : 6.8
                        : meta.slitherSpeed;
                    const targetLatAmp = isStriking ? meta.latAmp * 1.45 : meta.latAmp;
                    const targetCrawlAmp = isStriking ? meta.crawlAmp * 1.6 : meta.crawlAmp;

                    state.speed += (targetSpeed - state.speed) * blend;
                    state.latAmp += (targetLatAmp - state.latAmp) * blend;
                    state.crawlAmp += (targetCrawlAmp - state.crawlAmp) * blend;
                    state.phase += dt * state.speed;

                    if (isStriking) {
                        if (!state.wasStriking) {
                            state.strikeElapsed = 0;
                        }
                        state.strikeElapsed += dt;
                        // Single smooth forward strike thrust peaking at ~0.16s, then settling cleanly
                        const strikePulse = Math.sin(Math.min(1, state.strikeElapsed / 0.34) * Math.PI);
                        state.lunge = strikePulse * (meta.entry.isBoss ? 12 : 9.5);
                    } else {
                        state.lunge *= Math.exp(-dt * 9);
                    }
                    state.wasStriking = isStriking;

                    gl.uniform1f(locs.uLatAmp, state.latAmp);
                    gl.uniform1f(locs.uCrawlAmp, state.crawlAmp);
                    gl.uniform1f(locs.uLunge, state.lunge);
                    gl.uniform1f(locs.uPhase, state.phase);
                }

                gl.uniform2f(locs.uCenter, meta.entry.cx, meta.entry.cy);
                gl.uniform2f(locs.uSize, meta.entry.width, meta.entry.height);
                gl.uniform1f(locs.uRot, meta.rotRad);
                gl.uniform2f(locs.uHeadLocal, meta.headLx, meta.headLy);
                gl.uniform2f(locs.uTangent, meta.tx, meta.ty);
                gl.uniform2f(locs.uNormal, meta.nx, meta.ny);
                gl.uniform1f(locs.uSpineLen, meta.spineLen);
                gl.uniform1f(locs.uFreq, meta.waveFreq);

                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.drawArrays(gl.TRIANGLES, 0, 6);
            }
        };

        const stopLoop = () => {
            if (rafId !== null) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
        };

        const tick = (now: number) => {
            rafId = null;
            if (cancelled || reduced || document.visibilityState === 'hidden') return;
            const dt = lastTime > 0 ? Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000)) : 1 / 60;
            lastTime = now;
            drawFrame(dt, false);
            rafId = requestAnimationFrame(tick);
        };

        const startOrRenderStatic = () => {
            stopLoop();
            if (!ready || cancelled) return;
            syncCanvasSize();
            if (reduced) {
                drawFrame(0, true);
            } else if (document.visibilityState !== 'hidden') {
                lastTime = 0;
                rafId = requestAnimationFrame(tick);
            }
        };

        let loadedCount = 0;
        const images: HTMLImageElement[] = [];
        for (const meta of SNAKE_METAS) {
            const img = new Image();
            img.decoding = 'async';
            img.onload = () => {
                if (cancelled) return;
                const tex = gl.createTexture();
                if (!tex) return;
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
                textures.set(meta.entry.id, tex);

                loadedCount++;
                if (loadedCount === SNAKE_METAS.length) {
                    ready = true;
                    onReadyRef.current?.(true);
                    startOrRenderStatic();
                }
            };
            img.onerror = () => {
                if (!cancelled) onReadyRef.current?.(false);
            };
            img.src = `/snakes/${theme}/${meta.entry.id}.png`;
            images.push(img);
        }

        const ro = new ResizeObserver(() => {
            if (!ready || cancelled) return;
            syncCanvasSize();
            if (reduced) drawFrame(0, true);
        });
        ro.observe(canvas);

        const handleVisibility = () => {
            if (document.visibilityState === 'hidden') {
                stopLoop();
            } else {
                startOrRenderStatic();
            }
        };
        document.addEventListener('visibilitychange', handleVisibility);

        const unsubMotion = onReducedMotionChange((nextReduced) => {
            reduced = nextReduced;
            startOrRenderStatic();
        });

        return () => {
            cancelled = true;
            stopLoop();
            ro.disconnect();
            document.removeEventListener('visibilitychange', handleVisibility);
            unsubMotion();
            for (const img of images) {
                img.onload = null;
                img.onerror = null;
            }
            for (const tex of textures.values()) {
                gl.deleteTexture(tex);
            }
            textures.clear();
            gl.deleteBuffer(quadBuf);
            gl.deleteProgram(program);
        };
    }, [theme]);

    return <canvas ref={canvasRef} className="snakes-slither-canvas" aria-hidden="true" />;
});
