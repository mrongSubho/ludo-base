import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { PlayerColor } from '@3077/engine/types';
import type { CharacterReactionSignal } from '../useCharacterReactionEngine';
import type { CharacterVisualTheme } from '../characterVisuals';
import { Avatar3DExpressionSolver } from './Avatar3DExpressionSolver';
import { disposeAvatarScene, disposeSharedDecoders, loadAvatar3DRig, type LoadedAvatarRig } from './Avatar3DAssetLoader';

export interface SeatRegistrationConfig {
    color: PlayerColor;
    url: string;
    side: 'left' | 'right';
    isActive: boolean;
    isWinner: boolean;
    isDefeated: boolean;
    isLocal: boolean;
    breathePhaseIndex: number;
    reaction?: CharacterReactionSignal;
    emissiveMaterials?: readonly string[];
    cameraDistance?: number;
    cameraOffsetY?: number;
}

export interface Avatar3DTelemetry {
    activeSeats: number;
    maxActiveSeats: number;
    tier: 0 | 1 | 2;
    dpr: number;
    renderMsEma: number;
    drawCalls: number;
    triangles: number;
    decodedGeomBytes: number;
    estVramBytes: number;
    hasNonKtx2Warning: boolean;
    softwareRenderer: boolean;
    contextLost: boolean;
    loadedPilots: Array<{
        color: PlayerColor;
        arkitMatched: number;
        triangles: number;
        drawCalls: number;
        decodedGeomMB: number;
        estVramMB: number;
        hasKtx2: boolean;
        texturedMaterials: number;
        totalMaterials: number;
    }>;
}

interface SeatRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

interface SeatInstance {
    config: SeatRegistrationConfig;
    slotEl: HTMLElement;
    cachedRect: SeatRect | null;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    keyLight: THREE.DirectionalLight;
    fillLight: THREE.DirectionalLight;
    hemiLight: THREE.HemisphereLight;
    rimLight: THREE.DirectionalLight;
    baseRimHex: number;
    baseYaw: number;
    solver: Avatar3DExpressionSolver;
    rig: LoadedAvatarRig | null;
    loading: boolean;
    failed: boolean;
    loadedUrl: string | null;
}

const THEME_LIGHTING: Readonly<
    Record<
        CharacterVisualTheme,
        { key: number; keyInt: number; fill: number; fillInt: number; hemiInt: number; rimActive: number; rimIdle: number }
    >
> = {
    '3077': { key: 0xd8f7ff, keyInt: 1.45, fill: 0x3b5f80, fillInt: 0.45, hemiInt: 0.42, rimActive: 1.9, rimIdle: 0.9 },
    daybreak: { key: 0xfff7ec, keyInt: 1.55, fill: 0xe8eef5, fillInt: 0.65, hemiInt: 0.55, rimActive: 1.4, rimIdle: 0.7 },
    retro: { key: 0xccf6ff, keyInt: 1.4, fill: 0xd966ff, fillInt: 0.55, hemiInt: 0.42, rimActive: 1.8, rimIdle: 0.85 },
};

const FALLBACK_SEAT_HEX: Readonly<Record<PlayerColor, number>> = {
    green: 0x22c55e,
    blue: 0x3b82f6,
    red: 0xef4444,
    yellow: 0xeab308,
};

function resolveSeatHex(slotEl: HTMLElement, color: PlayerColor): number {
    try {
        const raw = getComputedStyle(slotEl).getPropertyValue('--seat-color').trim();
        if (raw && (raw.startsWith('#') || raw.startsWith('rgb'))) {
            return new THREE.Color(raw).getHex();
        }
    } catch {
        /* fallback */
    }
    return FALLBACK_SEAT_HEX[color];
}

function detectSoftwareRenderer(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
    try {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const name = dbg
            ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
            : String(gl.getParameter(gl.RENDERER) || '');
        return /swiftshader|llvmpipe|software|mesa offscreen/i.test(name);
    } catch {
        return false;
    }
}

export interface Avatar3DStageEngineOptions {
    stageEl: HTMLElement;
    canvas: HTMLCanvasElement;
    maxActiveSeats?: number;
    qualityMode: 'auto' | 'high';
    theme: CharacterVisualTheme;
    onLiveColorsChange: (live: ReadonlySet<PlayerColor>) => void;
}

/**
 * Single shared `THREE.WebGLRenderer` rendering 1..4 avatar seats into one transparent
 * overlay canvas using `autoClear = false` + explicit `setScissorTest(true)` + per-seat
 * `clearDepth()`. All DOM slot coordinates are cached via ResizeObserver (never per-frame reflow).
 */
export class Avatar3DStageEngine {
    private readonly stageEl: HTMLElement;
    private readonly canvas: HTMLCanvasElement;
    private readonly renderer: THREE.WebGLRenderer;
    private readonly pmrem: THREE.PMREMGenerator;
    private envRT: THREE.WebGLRenderTarget;
    private readonly onLiveColorsChange: (live: ReadonlySet<PlayerColor>) => void;

    private readonly seats = new Map<PlayerColor, SeatInstance>();
    private readonly slotObserver: ResizeObserver;
    private readonly stageObserver: ResizeObserver;
    private readonly tempQuat = new THREE.Quaternion();
    private readonly tempEuler = new THREE.Euler(0, 0, 0, 'YXZ');

    private maxActiveSeats: number;
    private qualityMode: 'auto' | 'high';
    private theme: CharacterVisualTheme;
    private pageHidden = false;
    private isRolling = false;
    private pointerX = 0;
    private pointerY = 0;
    private webcamSampleProvider: (() => { weights: Float32Array; yaw: number; pitch: number; roll: number } | null) | null = null;

    private stageWidth = 0;
    private stageHeight = 0;
    private tier: 0 | 1 | 2 = 0;
    private activeDpr = 1;
    private rafId: number | null = null;
    private lastFrameMs = 0;
    private lastRenderDispatchMs = 0;
    private renderMsEma = 0;
    private lowFpsAccumSec = 0;
    private softwareRenderer = false;
    private contextLost = false;
    private disposed = false;

    private readonly dprCleanup: () => void;

    constructor(opts: Avatar3DStageEngineOptions) {
        this.stageEl = opts.stageEl;
        this.canvas = opts.canvas;
        this.maxActiveSeats = opts.maxActiveSeats ?? 1;
        this.qualityMode = opts.qualityMode;
        this.theme = opts.theme;
        this.onLiveColorsChange = opts.onLiveColorsChange;

        this.renderer = new THREE.WebGLRenderer({
            canvas: this.canvas,
            alpha: true,
            antialias: true,
            powerPreference: 'high-performance',
            preserveDrawingBuffer: false,
        });
        this.renderer.autoClear = false;
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 0.92;

        this.softwareRenderer = detectSoftwareRenderer(this.renderer.getContext());
        if (this.softwareRenderer && this.qualityMode === 'auto') {
            this.tier = 2;
        }

        this.pmrem = new THREE.PMREMGenerator(this.renderer);
        this.envRT = this.pmrem.fromScene(new RoomEnvironment(), 0.04);

        this.stageObserver = new ResizeObserver(() => this.measureAllRects());
        this.stageObserver.observe(this.stageEl);
        this.slotObserver = new ResizeObserver(() => this.measureAllRects());

        window.addEventListener('resize', this.handleResize);
        this.canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
        this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);

        const dprMql = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
        const onDpr = () => this.applySizeAndDpr();
        dprMql?.addEventListener?.('change', onDpr);
        this.dprCleanup = () => dprMql?.removeEventListener?.('change', onDpr);

        this.measureAllRects();
        this.startLoop();
    }

    private readonly handleResize = (): void => {
        this.measureAllRects();
    };

    private readonly handleContextLost = (e: Event): void => {
        e.preventDefault();
        this.contextLost = true;
        this.stopLoop();
        this.emitLiveColors();
        this.publishTelemetry(0, 0);
    };

    private readonly handleContextRestored = (): void => {
        if (this.disposed) return;
        this.contextLost = false;
        this.envRT.dispose();
        this.envRT = this.pmrem.fromScene(new RoomEnvironment(), 0.04);
        for (const seat of this.seats.values()) {
            seat.scene.environment = this.envRT.texture;
        }
        this.applySizeAndDpr();
        this.emitLiveColors();
        this.startLoop();
    };

    setTheme(theme: CharacterVisualTheme): void {
        if (this.theme === theme) return;
        this.theme = theme;
        const preset = THEME_LIGHTING[theme];
        for (const seat of this.seats.values()) {
            seat.keyLight.color.setHex(preset.key);
            seat.keyLight.intensity = preset.keyInt;
            seat.fillLight.color.setHex(preset.fill);
            seat.fillLight.intensity = preset.fillInt;
            seat.hemiLight.intensity = preset.hemiInt;
            seat.rimLight.intensity = seat.config.isActive || seat.config.isWinner ? preset.rimActive : preset.rimIdle;
        }
    }

    setQualityMode(mode: 'auto' | 'high'): void {
        this.qualityMode = mode;
        if (mode === 'high') {
            this.tier = 0;
            this.lowFpsAccumSec = 0;
        } else if (this.softwareRenderer) {
            this.tier = 2;
        }
        this.applySizeAndDpr();
        this.emitLiveColors();
    }

    setMaxActiveSeats(max: number): void {
        this.maxActiveSeats = Math.max(1, max);
        this.reconcileActiveLoads();
        this.emitLiveColors();
    }

    setPageHidden(hidden: boolean): void {
        this.pageHidden = hidden;
        if (hidden) {
            this.stopLoop();
        } else if (!this.disposed && !this.contextLost) {
            this.lastFrameMs = performance.now();
            this.startLoop();
        }
    }

    setGlobalState(pointer: { x: number; y: number }, isRolling: boolean): void {
        this.pointerX = pointer.x;
        this.pointerY = pointer.y;
        this.isRolling = isRolling;
    }

    setWebcamSampleProvider(
        provider: (() => { weights: Float32Array; yaw: number; pitch: number; roll: number } | null) | null,
    ): void {
        this.webcamSampleProvider = provider;
    }

    registerSeat(color: PlayerColor, slotEl: HTMLElement, config: SeatRegistrationConfig): void {
        const existing = this.seats.get(color);
        if (existing) {
            if (existing.slotEl !== slotEl) {
                this.slotObserver.unobserve(existing.slotEl);
                existing.slotEl = slotEl;
                this.slotObserver.observe(slotEl);
            }
            existing.config = config;
            this.syncSeatState(existing);
            this.measureAllRects();
            this.reconcileActiveLoads();
            return;
        }

        const scene = new THREE.Scene();
        scene.environment = this.envRT.texture;
        scene.environmentIntensity = 0.45;
        const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 12);
        camera.position.set(0, 0, 1.0);

        const lighting = THEME_LIGHTING[this.theme];
        const keyLight = new THREE.DirectionalLight(lighting.key, lighting.keyInt);
        keyLight.position.set(config.side === 'left' ? 1.4 : -1.4, 1.6, 2.2);
        scene.add(keyLight);

        const fillLight = new THREE.DirectionalLight(lighting.fill, lighting.fillInt);
        fillLight.position.set(config.side === 'left' ? -1.8 : 1.8, 0.4, 1.6);
        scene.add(fillLight);

        const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x334155, lighting.hemiInt);
        scene.add(hemiLight);

        const rimColor = resolveSeatHex(slotEl, color);
        const rimLight = new THREE.DirectionalLight(
            rimColor,
            config.isActive || config.isWinner ? lighting.rimActive : lighting.rimIdle,
        );
        rimLight.position.set(config.side === 'left' ? -1.2 : 1.2, 1.1, -2.0);
        scene.add(rimLight);

        const seat: SeatInstance = {
            config,
            slotEl,
            cachedRect: null,
            scene,
            camera,
            keyLight,
            fillLight,
            hemiLight,
            rimLight,
            baseRimHex: rimColor,
            baseYaw: config.side === 'left' ? 0.24 : -0.24, // +14° / -14° inward facing (no scaleX flip!)
            solver: new Avatar3DExpressionSolver(config.side, config.breathePhaseIndex),
            rig: null,
            loading: false,
            failed: false,
            loadedUrl: null,
        };

        this.seats.set(color, seat);
        this.slotObserver.observe(slotEl);
        this.measureAllRects();
        this.reconcileActiveLoads();
    }

    updateSeat(color: PlayerColor, config: SeatRegistrationConfig): void {
        const seat = this.seats.get(color);
        if (!seat) return;
        const urlChanged = seat.config.url !== config.url;
        seat.config = config;
        this.syncSeatState(seat);
        if (urlChanged) {
            seat.failed = false;
            this.disposeSeatRig(seat);
            this.reconcileActiveLoads();
            this.emitLiveColors();
        }
    }

    unregisterSeat(color: PlayerColor): void {
        const seat = this.seats.get(color);
        if (!seat) return;
        this.slotObserver.unobserve(seat.slotEl);
        this.disposeSeatRig(seat);
        this.seats.delete(color);
        this.emitLiveColors();
    }

    private syncSeatState(seat: SeatInstance): void {
        const lighting = THEME_LIGHTING[this.theme];
        seat.baseRimHex = resolveSeatHex(seat.slotEl, seat.config.color);
        seat.rimLight.color.setHex(seat.baseRimHex);
        seat.rimLight.intensity = seat.config.isActive || seat.config.isWinner ? lighting.rimActive : lighting.rimIdle;
        seat.solver.setInputs({
            isWinner: seat.config.isWinner,
            isDefeated: seat.config.isDefeated,
            reaction: seat.config.reaction,
        });
    }

    /** Pick up to `maxActiveSeats` seats to render in 3D (local player prioritized). */
    private selectAllowedColors(): Set<PlayerColor> {
        if (this.tier === 2 || this.contextLost) return new Set();
        const ordered = Array.from(this.seats.values()).sort((a, b) => {
            if (a.config.isLocal !== b.config.isLocal) return a.config.isLocal ? -1 : 1;
            return a.config.breathePhaseIndex - b.config.breathePhaseIndex;
        });
        const allowed = new Set<PlayerColor>();
        for (const s of ordered) {
            if (allowed.size >= this.maxActiveSeats) break;
            if (!s.failed && s.config.url) allowed.add(s.config.color);
        }
        return allowed;
    }

    private reconcileActiveLoads(): void {
        const allowed = this.selectAllowedColors();
        for (const seat of this.seats.values()) {
            if (!allowed.has(seat.config.color) || seat.rig || seat.loading || seat.failed) continue;
            void this.loadSeatRig(seat);
        }
    }

    private async loadSeatRig(seat: SeatInstance): Promise<void> {
        seat.loading = true;
        const targetUrl = seat.config.url;
        try {
            const rig = await loadAvatar3DRig(targetUrl, this.renderer, {
                emissiveMaterials: seat.config.emissiveMaterials,
                cameraDistance: seat.config.cameraDistance,
                cameraOffsetY: seat.config.cameraOffsetY,
            });
            if (this.disposed || this.seats.get(seat.config.color) !== seat || seat.config.url !== targetUrl) {
                disposeAvatarScene(rig.scene);
                return;
            }
            seat.rig = rig;
            seat.loadedUrl = targetUrl;
            seat.scene.add(rig.rigRoot);
            seat.camera.position.set(0, rig.focusY, rig.recommendedDistance);
            seat.camera.lookAt(0, rig.focusY, 0);

            if (!rig.hasKtx2 && rig.estVramBytes > 12 * 1024 * 1024) {
                console.warn(
                    `[Avatar3D] ${seat.config.color} decoded VRAM estimate ${(rig.estVramBytes / (1024 * 1024)).toFixed(1)} MB exceeds 12 MB gate (WebP/uncompressed textures; convert to KTX2).`,
                );
            }
            this.emitLiveColors();
        } catch (err) {
            if (!this.disposed && this.seats.get(seat.config.color) === seat) {
                seat.failed = true;
                console.warn(`[Avatar3D] Falling back to static 2D portrait for ${seat.config.color}:`, err);
                this.emitLiveColors();
            }
        } finally {
            seat.loading = false;
        }
    }

    private disposeSeatRig(seat: SeatInstance): void {
        if (!seat.rig) return;
        seat.scene.remove(seat.rig.rigRoot);
        disposeAvatarScene(seat.rig.scene);
        seat.rig = null;
        seat.loadedUrl = null;
    }

    private emitLiveColors(): void {
        const allowed = this.selectAllowedColors();
        const live = new Set<PlayerColor>();
        for (const color of allowed) {
            if (this.seats.get(color)?.rig) live.add(color);
        }
        this.onLiveColorsChange(live);
    }

    private measureAllRects(): void {
        const stageRect = this.stageEl.getBoundingClientRect();
        this.stageWidth = Math.max(0, Math.round(stageRect.width));
        this.stageHeight = Math.max(0, Math.round(stageRect.height));
        for (const seat of this.seats.values()) {
            const r = seat.slotEl.getBoundingClientRect();
            seat.cachedRect = {
                left: r.left - stageRect.left,
                top: r.top - stageRect.top,
                width: r.width,
                height: r.height,
            };
        }
        this.applySizeAndDpr();
    }

    private applySizeAndDpr(): void {
        if (this.stageWidth <= 0 || this.stageHeight <= 0) return;
        const maxDpr = this.tier === 1 ? 1.25 : 2.0;
        this.activeDpr = Math.min(window.devicePixelRatio || 1, maxDpr);
        this.renderer.setPixelRatio(this.activeDpr);
        // Pass updateStyle=false so CSS layout owns canvas sizing.
        this.renderer.setSize(this.stageWidth, this.stageHeight, false);
    }

    private startLoop(): void {
        if (this.rafId !== null || this.disposed || this.pageHidden || this.contextLost) return;
        this.lastFrameMs = performance.now();
        this.rafId = window.requestAnimationFrame(this.tick);
    }

    private stopLoop(): void {
        if (this.rafId !== null) {
            window.cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
    }

    private readonly tick = (nowMs: number): void => {
        if (this.disposed || this.pageHidden || this.contextLost) {
            this.rafId = null;
            return;
        }
        this.rafId = window.requestAnimationFrame(this.tick);

        // Tier 1 caps 3D rendering to 30 Hz to keep gameplay smooth on constrained laptops.
        if (this.tier === 1 && nowMs - this.lastRenderDispatchMs < 32) return;
        this.lastRenderDispatchMs = nowMs;

        const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
        this.lastFrameMs = nowMs;

        const t0 = performance.now();
        const { calls, tris } = this.renderFrame(dtSec);
        const renderMs = performance.now() - t0;

        this.renderMsEma = this.renderMsEma === 0 ? renderMs : this.renderMsEma * 0.92 + renderMs * 0.08;
        this.evaluateDegradation(dtSec, renderMs);
        this.publishTelemetry(calls, tris);
    };

    private renderFrame(dtSec: number): { calls: number; tris: number } {
        if (this.stageWidth <= 0 || this.stageHeight <= 0 || this.tier === 2) {
            return { calls: 0, tris: 0 };
        }

        // 1. Clear full transparent canvas ONCE with scissor test disabled
        this.renderer.setScissorTest(false);
        this.renderer.setViewport(0, 0, this.stageWidth, this.stageHeight);
        this.renderer.clear(true, true, true);

        const allowed = this.selectAllowedColors();
        if (allowed.size === 0) return { calls: 0, tris: 0 };

        // 2. Enable scissoring for isolated per-seat rendering
        this.renderer.setScissorTest(true);
        let totalCalls = 0;
        let totalTris = 0;

        for (const color of allowed) {
            const seat = this.seats.get(color);
            if (!seat?.rig || !seat.cachedRect) continue;
            const slot = seat.cachedRect;
            if (slot.width <= 1 || slot.height <= 1) continue;

            // 3. Convert top-down DOM CSS coords -> bottom-up WebGL CSS coords (Three.js scales by DPR internally)
            const glX = Math.max(0, Math.floor(slot.left));
            const glW = Math.min(Math.ceil(slot.width), Math.floor(this.stageWidth - glX));
            const domBottom = slot.top + slot.height;
            const glY = Math.max(0, Math.floor(this.stageHeight - domBottom));
            const glH = Math.min(Math.ceil(slot.height), Math.floor(this.stageHeight - glY));
            if (glW <= 1 || glH <= 1) continue;

            seat.solver.setWebcamOverride(
                seat.config.isLocal && this.webcamSampleProvider ? this.webcamSampleProvider() : null,
            );
            seat.solver.setInputs({
                pointerX: this.pointerX,
                pointerY: this.pointerY,
                isRolling: this.isRolling,
                isWinner: seat.config.isWinner,
                isDefeated: seat.config.isDefeated,
                reaction: seat.config.reaction,
            });
            const pose = seat.solver.step(dtSec);
            this.applyPoseToRig(seat, pose);

            this.renderer.setViewport(glX, glY, glW, glH);
            this.renderer.setScissor(glX, glY, glW, glH);
            this.renderer.clearDepth();

            const aspect = glW / glH;
            if (Math.abs(seat.camera.aspect - aspect) > 1e-4) {
                seat.camera.aspect = aspect;
                seat.camera.updateProjectionMatrix();
            }

            this.renderer.render(seat.scene, seat.camera);
            totalCalls += seat.rig.drawCalls;
            totalTris += seat.rig.triangles;
        }

        this.renderer.setScissorTest(false);
        return { calls: totalCalls, tris: totalTris };
    }

    private applyPoseToRig(seat: SeatInstance, pose: ReturnType<Avatar3DExpressionSolver['step']>): void {
        const rig = seat.rig!;
        // In-scene motion (breathing, lunge, recoil, shake) on rigRoot — zero DOM transform drift!
        rig.rigRoot.position.set(pose.offsetX, pose.offsetY, pose.offsetZ);
        rig.rigRoot.rotation.set(0, seat.baseYaw, 0);

        if (rig.headBone) {
            this.tempEuler.set(pose.headPitch * 0.72, pose.headYaw * 0.72, pose.headRoll * 0.72, 'YXZ');
            this.tempQuat.setFromEuler(this.tempEuler);
            rig.headBone.quaternion.copy(rig.headRestQuat).multiply(this.tempQuat);
        } else {
            rig.rigRoot.rotation.set(pose.headPitch, seat.baseYaw + pose.headYaw, pose.headRoll, 'YXZ');
        }
        if (rig.neckBone) {
            this.tempEuler.set(pose.headPitch * 0.28, pose.headYaw * 0.28, pose.headRoll * 0.28, 'YXZ');
            this.tempQuat.setFromEuler(this.tempEuler);
            rig.neckBone.quaternion.copy(rig.neckRestQuat).multiply(this.tempQuat);
        }
        if (rig.leftEyeBone && rig.rightEyeBone) {
            const relYaw = (pose.eyeYaw - pose.headYaw) * 0.6;
            const relPitch = (pose.eyePitch - pose.headPitch) * 0.6;
            this.tempEuler.set(relPitch, relYaw, 0, 'YXZ');
            this.tempQuat.setFromEuler(this.tempEuler);
            rig.leftEyeBone.quaternion.copy(rig.leftEyeRestQuat).multiply(this.tempQuat);
            rig.rightEyeBone.quaternion.copy(rig.rightEyeRestQuat).multiply(this.tempQuat);
        }

        // Apply ARKit morph targets
        for (const binding of rig.morphBindings) {
            const inf = binding.mesh.morphTargetInfluences!;
            for (const [morphIdx, arkitIdx] of binding.pairs) {
                inf[morphIdx] = pose.weights[arkitIdx];
            }
        }

        // Faction emissive tint + projectile FX (restore base rim cleanly every frame so FX never stick)
        const fx = pose.projectileFx;
        const lighting = THEME_LIGHTING[this.theme];
        const baseRimIntensity = seat.config.isActive || seat.config.isWinner ? lighting.rimActive : lighting.rimIdle;
        seat.rimLight.color.setHex(seat.baseRimHex);
        seat.rimLight.intensity = baseRimIntensity;

        if (fx.kind === 'cryo-balloon' && fx.intensity > 0) {
            seat.rimLight.color.setHex(0x67e8f9);
            seat.rimLight.intensity = 2.6 * fx.intensity + lighting.rimIdle;
        } else if (fx.kind === 'holo-ghost' && fx.intensity > 0) {
            seat.rimLight.color.setHex(0xa78bfa);
        }

        if (rig.emissiveMaterials.length > 0) {
            const rimColor = seat.rimLight.color;
            for (const mat of rig.emissiveMaterials) {
                mat.emissive.copy(rimColor);
                mat.emissiveIntensity = (seat.config.isActive || seat.config.isWinner ? 1.1 : 0.45) * fx.emissiveMult;
            }
        }
    }

    private evaluateDegradation(dtSec: number, renderMs: number): void {
        if (this.qualityMode !== 'auto') return;
        const fps = 1 / Math.max(0.001, dtSec);
        if (this.tier === 0 && (renderMs > 6.5 || fps < 45)) {
            this.lowFpsAccumSec += dtSec;
            if (this.lowFpsAccumSec >= 3.0) {
                this.tier = 1;
                this.lowFpsAccumSec = 0;
                this.applySizeAndDpr();
            }
        } else if (this.tier === 1 && fps < 30) {
            this.lowFpsAccumSec += dtSec;
            if (this.lowFpsAccumSec >= 4.0) {
                this.tier = 2;
                this.lowFpsAccumSec = 0;
                for (const seat of this.seats.values()) this.disposeSeatRig(seat);
                this.emitLiveColors();
            }
        } else {
            this.lowFpsAccumSec = Math.max(0, this.lowFpsAccumSec - dtSec * 0.5);
        }
    }

    private publishTelemetry(drawCalls: number, triangles: number): void {
        let decodedGeomBytes = 0;
        let estVramBytes = 0;
        let hasNonKtx2Warning = false;
        const loadedPilots: Avatar3DTelemetry['loadedPilots'] = [];
        for (const seat of this.seats.values()) {
            if (!seat.rig) continue;
            decodedGeomBytes += seat.rig.decodedGeomBytes;
            estVramBytes += seat.rig.estVramBytes;
            if (!seat.rig.hasKtx2 && seat.rig.estVramBytes > 12 * 1024 * 1024) hasNonKtx2Warning = true;
            loadedPilots.push({
                color: seat.config.color,
                arkitMatched: seat.rig.matchedArkitCount,
                triangles: seat.rig.triangles,
                drawCalls: seat.rig.drawCalls,
                decodedGeomMB: Number((seat.rig.decodedGeomBytes / (1024 * 1024)).toFixed(2)),
                estVramMB: Number((seat.rig.estVramBytes / (1024 * 1024)).toFixed(2)),
                hasKtx2: seat.rig.hasKtx2,
                texturedMaterials: seat.rig.texturedMaterials,
                totalMaterials: seat.rig.totalMaterials,
            });
        }
        (window as unknown as { __LUDO_AVATAR_3D_TELEMETRY__?: Avatar3DTelemetry }).__LUDO_AVATAR_3D_TELEMETRY__ = {
            activeSeats: loadedPilots.length,
            maxActiveSeats: this.maxActiveSeats,
            tier: this.tier,
            dpr: this.activeDpr,
            renderMsEma: Number(this.renderMsEma.toFixed(2)),
            drawCalls,
            triangles,
            decodedGeomBytes,
            estVramBytes,
            hasNonKtx2Warning,
            softwareRenderer: this.softwareRenderer,
            contextLost: this.contextLost,
            loadedPilots,
        };
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.stopLoop();
        this.stageObserver.disconnect();
        this.slotObserver.disconnect();
        window.removeEventListener('resize', this.handleResize);
        this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
        this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
        this.dprCleanup();

        for (const seat of this.seats.values()) {
            this.disposeSeatRig(seat);
        }
        this.seats.clear();
        this.envRT.dispose();
        this.pmrem.dispose();
        this.renderer.dispose();
        disposeSharedDecoders();
    }
}
