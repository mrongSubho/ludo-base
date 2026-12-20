import type { ProjectileId } from '@3077/tokens/emotes';
import type { CharacterReactionSignal } from '../useCharacterReactionEngine';
import {
    ARKIT_52,
    ARKIT_INDEX,
    DEFEATED_HOLD_WEIGHTS,
    REACTION_EXPRESSION_PRESETS,
    VICTORY_HOLD_WEIGHTS,
    type ExpressionPreset,
} from './arkitPresets';

export interface SolverOutput {
    /** Canonical 52 ARKit morph weights clamped [0..1] (reused buffer — do not retain). */
    weights: Float32Array;
    /** Rig root offsets (meters) — all breathing, lunge, and recoil live in Three.js! */
    offsetX: number;
    offsetY: number;
    offsetZ: number;
    /** Head / neck orientation delta (radians, added on top of base flank yaw). */
    headYaw: number;
    headPitch: number;
    headRoll: number;
    /** Eye orientation delta (radians, faster spring than head). */
    eyeYaw: number;
    eyePitch: number;
    /** Active projectile FX state */
    projectileFx: {
        kind: ProjectileId | null;
        /** 1 -> 0 remaining normalized intensity */
        intensity: number;
        /** Emissive flicker multiplier */
        emissiveMult: number;
    };
}

const PROJECTILE_DURATIONS_SEC: Readonly<Record<ProjectileId, number>> = {
    'emp-bomb': 1.2,
    'cryo-balloon': 1.8,
    'holo-ghost': 1.5,
    'plasma-pie': 1.0,
};

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : v > hi ? hi : v;
}

/** Smoothly step a 1D critically-damped-style spring toward target. */
function stepSpring(
    pos: number,
    vel: number,
    target: number,
    stiffness: number,
    damping: number,
    dt: number,
): [number, number] {
    const force = (target - pos) * stiffness - vel * damping;
    const nextVel = vel + force * dt;
    const nextPos = pos + nextVel * dt;
    return [nextPos, nextVel];
}

/**
 * Zero-allocation 60 FPS facial & oculomotor solver driving a single 3D seat.
 *
 * Layers:
 *   1. Staggered breathing, natural asymmetric blinks (18% double-blink), micro-saccades
 *   2. Dual-spring gaze tracking (fast eye spring + lagged neck/head spring)
 *   3. Additive reaction envelopes for all 13 `CharacterReactionKind` events + win/defeat holds
 *   4. Projectile material FX timers (`emp`, `cryo` spring freeze, `ghost`, `pie`)
 */
export class Avatar3DExpressionSolver {
    private readonly sideDir: 1 | -1;
    private readonly phaseOffset: number;
    private readonly weights = new Float32Array(ARKIT_52.length);
    private readonly targets = new Float32Array(ARKIT_52.length);

    private clockSec = 0;
    private nextBlinkSec: number;
    private blinkStartSec = -1;
    private doubleBlinkPending = false;
    private nextSaccadeSec: number;
    private saccadeX = 0;
    private saccadeY = 0;

    // Dual-spring gaze states
    private eyeYaw = 0;
    private eyeYawVel = 0;
    private eyePitch = 0;
    private eyePitchVel = 0;
    private headYaw = 0;
    private headYawVel = 0;
    private headPitch = 0;
    private headPitchVel = 0;
    private headRoll = 0;
    private headRollVel = 0;
    private offsetX = 0;
    private offsetY = 0;
    private offsetZ = 0;

    // Inputs
    private pointerX = 0;
    private pointerY = 0;
    private isWinner = false;
    private isDefeated = false;
    private isRolling = false;

    // Active reaction envelope
    private lastSeq = -1;
    private activePreset: ExpressionPreset | null = null;
    private activeElapsedSec = 0;

    // Projectile FX timer
    private activeProjectile: ProjectileId | null = null;
    private projectileRemainingSec = 0;
    private projectileTotalSec = 1;

    // Optional live local webcam override (Milestone 5 — strictly gesture-gated)
    private webcamWeights: Float32Array | null = null;
    private webcamYaw = 0;
    private webcamPitch = 0;
    private webcamRoll = 0;

    private readonly out: SolverOutput;

    constructor(side: 'left' | 'right', breathePhaseIndex = 0) {
        this.sideDir = side === 'left' ? 1 : -1;
        this.phaseOffset = breathePhaseIndex * 0.85;
        this.nextBlinkSec = 1.6 + ((breathePhaseIndex * 0.73) % 2.1);
        this.nextSaccadeSec = 0.8 + ((breathePhaseIndex * 0.41) % 1.2);
        this.out = {
            weights: this.weights,
            offsetX: 0,
            offsetY: 0,
            offsetZ: 0,
            headYaw: 0,
            headPitch: 0,
            headRoll: 0,
            eyeYaw: 0,
            eyePitch: 0,
            projectileFx: { kind: null, intensity: 0, emissiveMult: 1 },
        };
    }

    setWebcamOverride(frame: { weights: Float32Array; yaw: number; pitch: number; roll: number } | null): void {
        if (!frame) {
            this.webcamWeights = null;
            return;
        }
        this.webcamWeights = frame.weights;
        this.webcamYaw = frame.yaw;
        this.webcamPitch = frame.pitch;
        this.webcamRoll = frame.roll;
    }

    setInputs(input: {
        pointerX?: number;
        pointerY?: number;
        isWinner?: boolean;
        isDefeated?: boolean;
        isRolling?: boolean;
        reaction?: CharacterReactionSignal;
    }): void {
        if (typeof input.pointerX === 'number') this.pointerX = clamp(input.pointerX, -1, 1);
        if (typeof input.pointerY === 'number') this.pointerY = clamp(input.pointerY, -1, 1);
        if (typeof input.isWinner === 'boolean') this.isWinner = input.isWinner;
        if (typeof input.isDefeated === 'boolean') this.isDefeated = input.isDefeated;
        if (typeof input.isRolling === 'boolean') this.isRolling = input.isRolling;

        const r = input.reaction;
        if (r && r.seq !== this.lastSeq) {
            this.lastSeq = r.seq;
            this.activePreset = REACTION_EXPRESSION_PRESETS[r.kind] ?? null;
            this.activeElapsedSec = 0;
            if (r.kind === 'projectile_hit' && r.projectileId) {
                this.activeProjectile = r.projectileId;
                this.projectileTotalSec = PROJECTILE_DURATIONS_SEC[r.projectileId] ?? 1.2;
                this.projectileRemainingSec = this.projectileTotalSec;
            }
        }
    }

    step(rawDtSec: number): SolverOutput {
        const clampedDt = clamp(rawDtSec, 0, 0.05);

        // Cryo projectile temporarily freezes spring/expression rate to 0.15x before thawing.
        let fxIntensity = 0;
        let emissiveMult = 1;
        if (this.activeProjectile && this.projectileRemainingSec > 0) {
            this.projectileRemainingSec = Math.max(0, this.projectileRemainingSec - clampedDt);
            fxIntensity = this.projectileRemainingSec / Math.max(0.01, this.projectileTotalSec);
            if (this.activeProjectile === 'emp-bomb') {
                emissiveMult = Math.sin(this.clockSec * 58) > 0.15 ? 0.25 : 1.75;
            } else if (this.activeProjectile === 'holo-ghost') {
                emissiveMult = 0.65 + 0.55 * Math.sin(this.clockSec * 12);
            }
            if (this.projectileRemainingSec === 0) {
                this.activeProjectile = null;
            }
        }

        const timeScale =
            this.activeProjectile === 'cryo-balloon' && fxIntensity > 0.2 ? 0.15 : 1;
        const dt = clampedDt * timeScale;
        this.clockSec += dt;

        // Clear target weights
        this.targets.fill(0);

        // Layer 1a: Staggered breathing
        const breathe = Math.sin((this.clockSec + this.phaseOffset) * ((Math.PI * 2) / 3.6));
        const breatheOffsetY = breathe * 0.0055;
        const breathePitch = breathe * 0.016;

        // Layer 1b: Natural asymmetric blinks (18% double-blink)
        if (this.clockSec >= this.nextBlinkSec && this.blinkStartSec < 0) {
            this.blinkStartSec = this.clockSec;
            const pseudoRand = Math.abs(Math.sin(this.clockSec * 12.9898 + this.phaseOffset));
            if (!this.doubleBlinkPending && pseudoRand < 0.18) {
                this.doubleBlinkPending = true;
            }
        }
        let blinkL = 0;
        let blinkR = 0;
        if (this.blinkStartSec >= 0) {
            const bt = this.clockSec - this.blinkStartSec;
            const dur = 0.19;
            // Asymmetric 12ms offset between left and right eyelid
            const curve = (t: number) => {
                if (t <= 0 || t >= dur) return 0;
                const u = t / dur;
                return u < 0.42 ? u / 0.42 : 1 - (u - 0.42) / 0.58;
            };
            blinkL = curve(bt);
            blinkR = curve(bt - 0.012);
            if (bt >= dur + 0.02) {
                this.blinkStartSec = -1;
                if (this.doubleBlinkPending) {
                    this.doubleBlinkPending = false;
                    this.nextBlinkSec = this.clockSec + 0.11;
                } else {
                    const r = Math.abs(Math.sin((this.clockSec + 1.37) * 78.233));
                    this.nextBlinkSec = this.clockSec + 2.4 + r * 3.0;
                }
            }
        }

        // Layer 1c: Micro-saccades
        if (this.clockSec >= this.nextSaccadeSec) {
            const rx = Math.sin(this.clockSec * 31.7 + this.phaseOffset);
            const ry = Math.cos(this.clockSec * 23.3 + this.phaseOffset * 1.7);
            this.saccadeX = rx * 0.026; // ~1.5°
            this.saccadeY = ry * 0.02;
            this.nextSaccadeSec = this.clockSec + 0.9 + Math.abs(rx) * 1.5;
        }

        // Layer 3: Sustained win/defeat poses
        if (this.isWinner) {
            for (const [k, v] of Object.entries(VICTORY_HOLD_WEIGHTS)) {
                this.targets[ARKIT_INDEX[k as keyof typeof ARKIT_INDEX]] = v ?? 0;
            }
        } else if (this.isDefeated) {
            for (const [k, v] of Object.entries(DEFEATED_HOLD_WEIGHTS)) {
                this.targets[ARKIT_INDEX[k as keyof typeof ARKIT_INDEX]] = v ?? 0;
            }
        }

        // Layer 3b: Transient reaction envelope
        let impYaw = 0;
        let impPitch = 0;
        let impRoll = 0;
        let impX = 0;
        let impY = 0;
        let impZ = 0;
        let gazeOverride: ExpressionPreset['gazeOverride'] = undefined;

        if (this.activePreset) {
            const p = this.activePreset;
            this.activeElapsedSec += dt;
            const atk = p.attackMs / 1000;
            const hold = p.holdMs / 1000;
            const rel = p.releaseMs / 1000;
            const total = atk + hold + rel;

            let env = 0;
            if (this.activeElapsedSec < atk) {
                env = this.activeElapsedSec / Math.max(0.001, atk);
            } else if (this.activeElapsedSec < atk + hold) {
                env = 1;
            } else if (this.activeElapsedSec < total) {
                const u = (this.activeElapsedSec - atk - hold) / Math.max(0.001, rel);
                env = 1 - u * u * (3 - 2 * u); // smoothstep release
            } else {
                this.activePreset = null;
            }

            if (env > 0) {
                gazeOverride = p.gazeOverride;
                for (const [k, v] of Object.entries(p.weights)) {
                    const idx = ARKIT_INDEX[k as keyof typeof ARKIT_INDEX];
                    this.targets[idx] = Math.max(this.targets[idx], (v ?? 0) * env);
                }
                const shake =
                    p.head.shakeYaw && p.head.shakeHz
                        ? Math.sin(this.activeElapsedSec * p.head.shakeHz * Math.PI * 2) *
                          p.head.shakeYaw *
                          env
                        : 0;
                impYaw = (p.head.yaw * this.sideDir + shake) * env;
                impPitch = p.head.pitch * env;
                impRoll = p.head.roll * this.sideDir * env;
                impX = (p.head.offsetX ?? 0) * this.sideDir * env;
                impY = (p.head.offsetY ?? 0) * env;
                impZ = (p.head.offsetZ ?? 0) * env;
            }
        }

        // Layer 5 (optional Milestone 5): Local webcam override mixed additively with active game reactions
        const hasWebcam = Boolean(this.webcamWeights);
        if (this.webcamWeights) {
            for (let i = 0; i < this.targets.length; i++) {
                this.targets[i] = Math.max(this.targets[i], this.webcamWeights[i]);
            }
        }

        // Apply blink + subtle cheekSquint coupling (skip synthetic blink while live webcam drives real eyelids)
        if (!hasWebcam) {
            this.targets[ARKIT_INDEX.eyeBlinkLeft] = Math.max(this.targets[ARKIT_INDEX.eyeBlinkLeft], blinkL);
            this.targets[ARKIT_INDEX.eyeBlinkRight] = Math.max(this.targets[ARKIT_INDEX.eyeBlinkRight], blinkR);
            this.targets[ARKIT_INDEX.cheekSquintLeft] = Math.max(
                this.targets[ARKIT_INDEX.cheekSquintLeft],
                blinkL * 0.14,
            );
            this.targets[ARKIT_INDEX.cheekSquintRight] = Math.max(
                this.targets[ARKIT_INDEX.cheekSquintRight],
                blinkR * 0.14,
            );
        }

        // Layer 2: Dual-spring gaze (eyes snap fast; head/neck trails naturally)
        let targetGazeYaw = hasWebcam ? this.webcamYaw : this.pointerX * 0.24 + this.saccadeX;
        let targetGazePitch = hasWebcam ? this.webcamPitch : this.pointerY * 0.16 + this.saccadeY;
        if (!hasWebcam) {
            if (gazeOverride === 'center-dice' || this.isRolling) {
                targetGazeYaw = this.sideDir * 0.22;
                targetGazePitch = 0.12;
            } else if (gazeOverride === 'rival-glare') {
                targetGazeYaw = this.sideDir * 0.28;
                targetGazePitch = -0.04;
            } else if (gazeOverride === 'recoil-away') {
                targetGazeYaw = -this.sideDir * 0.2;
                targetGazePitch = -0.08;
            }
        }

        const clampedEyeYaw = clamp(targetGazeYaw, -0.31, 0.31);
        const clampedEyePitch = clamp(targetGazePitch, -0.22, 0.22);
        const clampedHeadYaw = clamp(
            (hasWebcam ? this.webcamYaw : targetGazeYaw * 0.62) + impYaw,
            -0.38,
            0.38,
        );
        const clampedHeadPitch = clamp(
            (hasWebcam ? this.webcamPitch : targetGazePitch * 0.55) + breathePitch + (this.isDefeated ? 0.15 : 0) + impPitch,
            -0.32,
            0.32,
        );
        const targetHeadRoll = clamp((hasWebcam ? this.webcamRoll : 0) + impRoll, -0.36, 0.36);

        [this.eyeYaw, this.eyeYawVel] = stepSpring(this.eyeYaw, this.eyeYawVel, clampedEyeYaw, 220, 26, dt);
        [this.eyePitch, this.eyePitchVel] = stepSpring(this.eyePitch, this.eyePitchVel, clampedEyePitch, 220, 26, dt);
        [this.headYaw, this.headYawVel] = stepSpring(this.headYaw, this.headYawVel, clampedHeadYaw, hasWebcam ? 120 : 48, hasWebcam ? 18 : 12, dt);
        [this.headPitch, this.headPitchVel] = stepSpring(this.headPitch, this.headPitchVel, clampedHeadPitch, hasWebcam ? 120 : 48, hasWebcam ? 18 : 12, dt);
        [this.headRoll, this.headRollVel] = stepSpring(this.headRoll, this.headRollVel, targetHeadRoll, hasWebcam ? 120 : 56, hasWebcam ? 18 : 13, dt);

        // Couple eye-look morph targets for rigs without separate eye bones
        const relEyeYaw = this.eyeYaw - this.headYaw * 0.5;
        const relEyePitch = this.eyePitch - this.headPitch * 0.4;
        const lookRight = clamp(relEyeYaw / 0.28, 0, 1);
        const lookLeft = clamp(-relEyeYaw / 0.28, 0, 1);
        const lookDown = clamp(relEyePitch / 0.22, 0, 1);
        const lookUp = clamp(-relEyePitch / 0.22, 0, 1);

        this.targets[ARKIT_INDEX.eyeLookInLeft] = Math.max(this.targets[ARKIT_INDEX.eyeLookInLeft], lookRight);
        this.targets[ARKIT_INDEX.eyeLookOutRight] = Math.max(this.targets[ARKIT_INDEX.eyeLookOutRight], lookRight);
        this.targets[ARKIT_INDEX.eyeLookOutLeft] = Math.max(this.targets[ARKIT_INDEX.eyeLookOutLeft], lookLeft);
        this.targets[ARKIT_INDEX.eyeLookInRight] = Math.max(this.targets[ARKIT_INDEX.eyeLookInRight], lookLeft);
        this.targets[ARKIT_INDEX.eyeLookDownLeft] = Math.max(this.targets[ARKIT_INDEX.eyeLookDownLeft], lookDown);
        this.targets[ARKIT_INDEX.eyeLookDownRight] = Math.max(this.targets[ARKIT_INDEX.eyeLookDownRight], lookDown);
        this.targets[ARKIT_INDEX.eyeLookUpLeft] = Math.max(this.targets[ARKIT_INDEX.eyeLookUpLeft], lookUp);
        this.targets[ARKIT_INDEX.eyeLookUpRight] = Math.max(this.targets[ARKIT_INDEX.eyeLookUpRight], lookUp);

        // Smooth morph weights & rig offsets (exponential damping, zero allocations)
        const morphAlpha = 1 - Math.exp(-dt * 18);
        for (let i = 0; i < this.weights.length; i++) {
            this.weights[i] = clamp(this.weights[i] + (this.targets[i] - this.weights[i]) * morphAlpha, 0, 1);
        }

        const empJitterX =
            this.activeProjectile === 'emp-bomb' && fxIntensity > 0
                ? Math.sin(this.clockSec * 72) * 0.008 * fxIntensity
                : 0;

        const targetX = impX + empJitterX;
        const targetY = breatheOffsetY + impY;
        const targetZ = impZ;
        const posAlpha = 1 - Math.exp(-dt * 14);
        this.offsetX += (targetX - this.offsetX) * posAlpha;
        this.offsetY += (targetY - this.offsetY) * posAlpha;
        this.offsetZ += (targetZ - this.offsetZ) * posAlpha;

        this.out.offsetX = this.offsetX;
        this.out.offsetY = this.offsetY;
        this.out.offsetZ = this.offsetZ;
        this.out.headYaw = this.headYaw;
        this.out.headPitch = this.headPitch;
        this.out.headRoll = this.headRoll;
        this.out.eyeYaw = this.eyeYaw;
        this.out.eyePitch = this.eyePitch;
        this.out.projectileFx.kind = this.activeProjectile;
        this.out.projectileFx.intensity = fxIntensity;
        this.out.projectileFx.emissiveMult = emissiveMult;

        return this.out;
    }
}
