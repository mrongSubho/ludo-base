/**
 * Native Procedural WebAudio Adapter (`react-native-audio-api`).
 *
 * Supplies a JSI `AudioContextLike` instance to `@3077/client` so `SoundEngine`,
 * `MusicDirector`, `sfxCatalog`, and `synthPrimitives` synthesize identical zero-lag
 * tactile pops, hops, captures, dice tumbles, and adaptive stems on iOS and Android.
 */

import { AudioContext as NativeAudioContext } from 'react-native-audio-api';
import type {
  AudioContextFactory,
  AudioContextLifecycleState,
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
  BiquadFilterKind,
  BiquadFilterNodeLike,
  DelayNodeLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
  OscillatorWaveType,
  StereoPannerNodeLike,
} from '@3077/client/platformAdapters';

interface RawParam {
  value: number;
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
  setTargetAtTime?(target: number, startTime: number, timeConstant: number): unknown;
  cancelScheduledValues?(cancelTime: number): unknown;
}

interface RawNode {
  connect(destination: unknown, output?: number, input?: number): unknown;
  disconnect(): void;
  __raw?: unknown;
}

function unwrapRaw(node: AudioNodeLike): unknown {
  return (node as unknown as { __raw?: unknown }).__raw ?? node;
}

function wrapParam(param: RawParam): AudioParamLike {
  return {
    get value() {
      return param.value;
    },
    set value(next: number) {
      param.value = next;
    },
    setValueAtTime: (v, t) => param.setValueAtTime(v, t),
    linearRampToValueAtTime: (v, t) => param.linearRampToValueAtTime(v, t),
    exponentialRampToValueAtTime: (v, t) => param.exponentialRampToValueAtTime(v, t),
    setTargetAtTime: param.setTargetAtTime
      ? (target, t, c) => param.setTargetAtTime?.(target, t, c)
      : undefined,
    cancelScheduledValues: param.cancelScheduledValues
      ? (t) => param.cancelScheduledValues?.(t)
      : undefined,
  };
}

function wrapNodeBase(raw: RawNode): AudioNodeLike & { __raw: RawNode } {
  return {
    __raw: raw,
    connect(dest: AudioNodeLike, output?: number, input?: number) {
      return raw.connect(unwrapRaw(dest), output, input);
    },
    disconnect() {
      raw.disconnect();
    },
  };
}

interface RawNativeAudioContext {
  readonly currentTime: number;
  readonly sampleRate?: number;
  readonly state: string;
  readonly destination: RawNode;
  resume?: () => Promise<void>;
  suspend?: () => Promise<void>;
  close?: () => Promise<void>;
  createGain(): RawNode & { gain: RawParam };
  createOscillator(): RawNode & {
    type: string;
    frequency: RawParam;
    detune?: RawParam;
    onended?: (() => void) | null;
    start(when?: number): void;
    stop(when?: number): void;
  };
  createBiquadFilter?(): RawNode & {
    type: string;
    frequency: RawParam;
    Q: RawParam;
    gain?: RawParam;
  };
  createDelay?(maxDelayTime?: number): RawNode & { delayTime: RawParam };
  createStereoPanner?(): RawNode & { pan: RawParam };
  createDynamicsCompressor?(): RawNode & {
    threshold: RawParam;
    knee: RawParam;
    ratio: RawParam;
    attack: RawParam;
    release: RawParam;
  };
  createBuffer?(channels: number, length: number, sampleRate: number): {
    readonly duration: number;
    getChannelData(channel: number): Float32Array;
  };
  createBufferSource?(): RawNode & {
    buffer: unknown;
    onended?: (() => void) | null;
    start(when?: number, offset?: number, duration?: number): void;
    stop(when?: number): void;
  };
}

export function createNativeAudioContextFactory(): AudioContextFactory {
  return (): AudioContextLike | null => {
    try {
      const ctx = new NativeAudioContext() as unknown as RawNativeAudioContext;
      const destination = wrapNodeBase(ctx.destination);

      return {
        get currentTime() {
          return ctx.currentTime;
        },
        get sampleRate() {
          return ctx.sampleRate;
        },
        get state(): AudioContextLifecycleState {
          const s = ctx.state;
          if (s === 'running' || s === 'suspended' || s === 'closed' || s === 'interrupted') {
            return s;
          }
          return 'running';
        },
        destination,
        async resume() {
          if (typeof ctx.resume === 'function') {
            await ctx.resume();
          }
        },
        async suspend() {
          if (typeof ctx.suspend === 'function') {
            await ctx.suspend();
          }
        },
        async close() {
          if (typeof ctx.close === 'function') {
            await ctx.close();
          }
        },
        createGain(): GainNodeLike {
          const g = ctx.createGain();
          return {
            ...wrapNodeBase(g),
            gain: wrapParam(g.gain),
          };
        },
        createOscillator(): OscillatorNodeLike {
          const osc = ctx.createOscillator();
          let endedCb: (() => void) | null = null;
          return {
            ...wrapNodeBase(osc),
            get type(): OscillatorWaveType {
              return osc.type as OscillatorWaveType;
            },
            set type(next: OscillatorWaveType) {
              osc.type = next;
            },
            frequency: wrapParam(osc.frequency),
            ...(osc.detune ? { detune: wrapParam(osc.detune) } : {}),
            get onended() {
              return endedCb;
            },
            set onended(cb: (() => void) | null) {
              endedCb = cb;
              osc.onended = cb;
            },
            start: (when?: number) => osc.start(when),
            stop: (when?: number) => osc.stop(when),
          };
        },
        createBiquadFilter: ctx.createBiquadFilter
          ? (): BiquadFilterNodeLike => {
              const f = ctx.createBiquadFilter!();
              return {
                ...wrapNodeBase(f),
                get type(): BiquadFilterKind {
                  return f.type as BiquadFilterKind;
                },
                set type(next: BiquadFilterKind) {
                  f.type = next;
                },
                frequency: wrapParam(f.frequency),
                Q: wrapParam(f.Q),
                ...(f.gain ? { gain: wrapParam(f.gain) } : {}),
              };
            }
          : undefined,
        createDelay: ctx.createDelay
          ? (maxDelayTime?: number): DelayNodeLike => {
              const d = ctx.createDelay!(maxDelayTime);
              return {
                ...wrapNodeBase(d),
                delayTime: wrapParam(d.delayTime),
              };
            }
          : undefined,
        createStereoPanner: ctx.createStereoPanner
          ? (): StereoPannerNodeLike => {
              const p = ctx.createStereoPanner!();
              return {
                ...wrapNodeBase(p),
                pan: wrapParam(p.pan),
              };
            }
          : undefined,
        createDynamicsCompressor: ctx.createDynamicsCompressor
          ? (): DynamicsCompressorNodeLike => {
              const c = ctx.createDynamicsCompressor!();
              return {
                ...wrapNodeBase(c),
                threshold: wrapParam(c.threshold),
                knee: wrapParam(c.knee),
                ratio: wrapParam(c.ratio),
                attack: wrapParam(c.attack),
                release: wrapParam(c.release),
              };
            }
          : undefined,
        createBuffer: ctx.createBuffer
          ? (channels: number, length: number, sampleRate: number) =>
              ctx.createBuffer!(channels, length, sampleRate)
          : undefined,
        createBufferSource: ctx.createBufferSource
          ? () => {
              const src = ctx.createBufferSource!();
              let endedCb: (() => void) | null = null;
              return {
                ...wrapNodeBase(src),
                get buffer() {
                  return src.buffer as ReturnType<NonNullable<AudioContextLike['createBuffer']>> | null;
                },
                set buffer(buf) {
                  src.buffer = buf;
                },
                get onended() {
                  return endedCb;
                },
                set onended(cb: (() => void) | null) {
                  endedCb = cb;
                  src.onended = cb;
                },
                start: (when?: number, offset?: number, duration?: number) =>
                  src.start(when, offset, duration),
                stop: (when?: number) => src.stop(when),
              };
            }
          : undefined,
      };
    } catch {
      return null;
    }
  };
}
