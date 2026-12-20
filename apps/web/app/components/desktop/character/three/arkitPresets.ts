import type { CharacterReactionKind } from '../useCharacterReactionEngine';

export const ARKIT_52 = [
    'eyeBlinkLeft', 'eyeLookDownLeft', 'eyeLookInLeft', 'eyeLookOutLeft', 'eyeLookUpLeft',
    'eyeSquintLeft', 'eyeWideLeft',
    'eyeBlinkRight', 'eyeLookDownRight', 'eyeLookInRight', 'eyeLookOutRight', 'eyeLookUpRight',
    'eyeSquintRight', 'eyeWideRight',
    'jawForward', 'jawLeft', 'jawRight', 'jawOpen',
    'mouthClose', 'mouthFunnel', 'mouthPucker', 'mouthLeft', 'mouthRight',
    'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight',
    'mouthDimpleLeft', 'mouthDimpleRight', 'mouthStretchLeft', 'mouthStretchRight',
    'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper',
    'mouthPressLeft', 'mouthPressRight', 'mouthLowerDownLeft', 'mouthLowerDownRight',
    'mouthUpperUpLeft', 'mouthUpperUpRight',
    'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
    'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
    'noseSneerLeft', 'noseSneerRight',
    'tongueOut',
] as const;

export type ArkitBlendshape = (typeof ARKIT_52)[number];

export const ARKIT_INDEX: Readonly<Record<ArkitBlendshape, number>> = ARKIT_52.reduce(
    (acc, name, idx) => {
        acc[name] = idx;
        return acc;
    },
    {} as Record<ArkitBlendshape, number>,
);

const ARKIT_BY_LOWER = new Map<string, ArkitBlendshape>(
    ARKIT_52.map((name) => [name.toLowerCase(), name]),
);

/**
 * Normalize ARKit camelCase (`eyeBlinkLeft`), UE LiveLink PascalCase/underscore (`EyeBlink_L`),
 * and MetaHuman ControlRig (`CTRL_expressions_eyeBlinkL`) names onto canonical ARKit 52 names.
 */
export function normalizeMorphTargetName(raw: string): ArkitBlendshape | null {
    if (typeof raw !== 'string') return null;
    let s = raw.trim();
    if (!s) return null;
    s = s.replace(/^(CTRL_expressions_|mh_|head_|mesh_|FACIAL_)/i, '');
    s = s.replace(/_L$/i, 'Left').replace(/_R$/i, 'Right');
    if (/[a-z]L$/.test(s)) s = s.slice(0, -1) + 'Left';
    else if (/[a-z]R$/.test(s)) s = s.slice(0, -1) + 'Right';
    s = s.replace(/[_\s-]+/g, '');
    return ARKIT_BY_LOWER.get(s.toLowerCase()) ?? null;
}

export interface HeadImpulse {
    /** Radians */
    yaw: number;
    pitch: number;
    roll: number;
    /** Normalized rig-local nudge in meters */
    offsetX?: number;
    offsetY?: number;
    offsetZ?: number;
    /** Optional damped sinusoidal head shake amplitude (radians) */
    shakeYaw?: number;
    shakeHz?: number;
}

export interface ExpressionPreset {
    weights: Partial<Record<ArkitBlendshape, number>>;
    head: HeadImpulse;
    attackMs: number;
    holdMs: number;
    releaseMs: number;
    /** Override gaze target briefly during peak of expression */
    gazeOverride?: 'center-dice' | 'rival-glare' | 'recoil-away';
}

export const REACTION_EXPRESSION_PRESETS: Readonly<Record<CharacterReactionKind, ExpressionPreset>> = {
    turn_start: {
        weights: {
            browOuterUpLeft: 0.35,
            browOuterUpRight: 0.35,
            eyeWideLeft: 0.25,
            eyeWideRight: 0.25,
            mouthPressLeft: 0.2,
            mouthPressRight: 0.2,
        },
        head: { yaw: 0, pitch: -0.07, roll: 0, offsetZ: 0.018 },
        attackMs: 140,
        holdMs: 350,
        releaseMs: 450,
    },
    rolling: {
        weights: {
            browInnerUp: 0.25,
            eyeSquintLeft: 0.35,
            eyeSquintRight: 0.35,
            mouthPucker: 0.18,
        },
        head: { yaw: 0, pitch: 0.085, roll: 0, offsetY: -0.008 },
        attackMs: 120,
        holdMs: 500,
        releaseMs: 350,
        gazeOverride: 'center-dice',
    },
    rolled_six: {
        weights: {
            browOuterUpRight: 0.75,
            browOuterUpLeft: 0.18,
            mouthSmileRight: 0.72,
            mouthSmileLeft: 0.28,
            cheekSquintLeft: 0.38,
            cheekSquintRight: 0.44,
        },
        head: { yaw: 0.04, pitch: -0.105, roll: 0.105, offsetY: 0.016, offsetZ: 0.022 },
        attackMs: 110,
        holdMs: 700,
        releaseMs: 550,
    },
    bust: {
        weights: {
            browDownLeft: 0.82,
            browDownRight: 0.82,
            noseSneerLeft: 0.5,
            noseSneerRight: 0.5,
            mouthFrownLeft: 0.75,
            mouthFrownRight: 0.75,
            jawOpen: 0.25,
        },
        head: { yaw: 0, pitch: 0.05, roll: 0, offsetY: -0.014, shakeYaw: 0.19, shakeHz: 6.5 },
        attackMs: 100,
        holdMs: 650,
        releaseMs: 500,
    },
    capture_attacker: {
        weights: {
            browDownLeft: 0.48,
            browDownRight: 0.48,
            mouthSmileLeft: 0.85,
            mouthSmileRight: 0.85,
            jawOpen: 0.22,
            cheekSquintLeft: 0.55,
            cheekSquintRight: 0.55,
        },
        head: { yaw: 0.06, pitch: 0.11, roll: 0, offsetX: 0.026, offsetZ: 0.032 },
        attackMs: 90,
        holdMs: 750,
        releaseMs: 550,
        gazeOverride: 'rival-glare',
    },
    ctf_steal: {
        weights: {
            browDownLeft: 0.45,
            browDownRight: 0.45,
            mouthSmileLeft: 0.88,
            mouthSmileRight: 0.88,
            jawOpen: 0.25,
            cheekSquintLeft: 0.58,
            cheekSquintRight: 0.58,
        },
        head: { yaw: 0.05, pitch: 0.09, roll: 0.05, offsetX: 0.028, offsetZ: 0.03 },
        attackMs: 90,
        holdMs: 750,
        releaseMs: 550,
        gazeOverride: 'rival-glare',
    },
    capture_victim: {
        weights: {
            eyeBlinkLeft: 0.85,
            eyeBlinkRight: 0.85,
            mouthFrownLeft: 0.72,
            mouthFrownRight: 0.72,
            mouthStretchLeft: 0.55,
            mouthStretchRight: 0.55,
            jawOpen: 0.35,
            browInnerUp: 0.65,
        },
        head: { yaw: -0.22, pitch: -0.06, roll: -0.14, offsetX: -0.024, offsetZ: -0.02 },
        attackMs: 70,
        holdMs: 450,
        releaseMs: 500,
        gazeOverride: 'recoil-away',
    },
    snakes_bite: {
        weights: {
            eyeBlinkLeft: 0.8,
            eyeBlinkRight: 0.8,
            mouthFrownLeft: 0.68,
            mouthFrownRight: 0.68,
            mouthStretchLeft: 0.5,
            mouthStretchRight: 0.5,
            jawOpen: 0.38,
            browInnerUp: 0.62,
        },
        head: { yaw: -0.14, pitch: 0.12, roll: -0.1, offsetY: -0.022 },
        attackMs: 70,
        holdMs: 460,
        releaseMs: 520,
        gazeOverride: 'recoil-away',
    },
    nuke_hit: {
        weights: {
            eyeBlinkLeft: 1.0,
            eyeBlinkRight: 1.0,
            browDownLeft: 0.9,
            browDownRight: 0.9,
            jawOpen: 0.6,
            mouthStretchLeft: 0.8,
            mouthStretchRight: 0.8,
            noseSneerLeft: 0.6,
            noseSneerRight: 0.6,
        },
        head: { yaw: 0, pitch: -0.21, roll: -0.08, offsetX: -0.03, offsetZ: -0.035, shakeYaw: 0.14, shakeHz: 11 },
        attackMs: 60,
        holdMs: 600,
        releaseMs: 650,
        gazeOverride: 'recoil-away',
    },
    snakes_ladder: {
        weights: {
            browInnerUp: 0.5,
            eyeWideLeft: 0.45,
            eyeWideRight: 0.45,
            mouthSmileLeft: 0.8,
            mouthSmileRight: 0.8,
            jawOpen: 0.3,
        },
        head: { yaw: 0, pitch: -0.15, roll: 0.04, offsetY: 0.024 },
        attackMs: 120,
        holdMs: 700,
        releaseMs: 550,
    },
    finish: {
        weights: {
            browInnerUp: 0.48,
            eyeWideLeft: 0.42,
            eyeWideRight: 0.42,
            mouthSmileLeft: 0.82,
            mouthSmileRight: 0.82,
            jawOpen: 0.28,
        },
        head: { yaw: 0, pitch: -0.14, roll: 0.05, offsetY: 0.022 },
        attackMs: 120,
        holdMs: 720,
        releaseMs: 550,
    },
    projectile_hit: {
        weights: {
            eyeWideLeft: 0.4,
            eyeWideRight: 0.4,
            eyeBlinkLeft: 0.72,
            eyeBlinkRight: 0.72,
            jawOpen: 0.45,
            mouthFunnel: 0.4,
        },
        head: { yaw: -0.18, pitch: -0.09, roll: -0.09, offsetX: -0.022, offsetZ: -0.018 },
        attackMs: 70,
        holdMs: 550,
        releaseMs: 500,
        gazeOverride: 'recoil-away',
    },
    victory: {
        weights: {
            mouthSmileLeft: 0.78,
            mouthSmileRight: 0.78,
            cheekSquintLeft: 0.45,
            cheekSquintRight: 0.45,
            browOuterUpLeft: 0.32,
            browOuterUpRight: 0.32,
        },
        head: { yaw: 0, pitch: -0.09, roll: 0.03, offsetY: 0.014 },
        attackMs: 180,
        holdMs: 900,
        releaseMs: 600,
    },
};

export const VICTORY_HOLD_WEIGHTS: Readonly<Partial<Record<ArkitBlendshape, number>>> = {
    mouthSmileLeft: 0.72,
    mouthSmileRight: 0.72,
    cheekSquintLeft: 0.4,
    cheekSquintRight: 0.4,
    browOuterUpLeft: 0.25,
    browOuterUpRight: 0.25,
};

export const DEFEATED_HOLD_WEIGHTS: Readonly<Partial<Record<ArkitBlendshape, number>>> = {
    browInnerUp: 0.45,
    mouthFrownLeft: 0.42,
    mouthFrownRight: 0.42,
    eyeBlinkLeft: 0.32,
    eyeBlinkRight: 0.32,
};
