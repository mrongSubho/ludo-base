/**
 * Cross-Platform Client Adapters (`@3077/client`).
 *
 * Defines DOM-free structural interfaces and runtime seams for Web vs Native
 * (Expo / React Native New Architecture):
 *   1. `StorageAdapter`           — Browser `localStorage` (+ cookie fallback) vs `react-native-mmkv`
 *   2. `IdentityKeyStoreAdapter`  — Browser `IndexedDB` non-extractable CryptoKeyPair vs `expo-secure-store` + `react-native-quick-crypto`
 *   3. `HapticsAdapter`           — Browser `navigator.vibrate` vs `expo-haptics`
 *   4. `ConnectivityAdapter`      — Browser `online`/`offline` + `navigator.connection` vs `@react-native-community/netinfo`
 *   5. `AppLifecycleAdapter`      — Browser `visibilitychange` + gesture unlock vs React Native `AppState`
 *   6. `AudioContextFactory`      — Browser `AudioContext` vs `react-native-audio-api`
 *
 * Default implementations dynamically inspect `globalThis` at call time so:
 *   - Browser sessions work out-of-the-box with zero manual setup.
 *   - Node unit tests that stub `globalThis.localStorage` / `navigator` / `document`
 *     inside `beforeEach` continue working seamlessly.
 *   - `@3077/client` compiles cleanly under `tsconfig.base.json` (`"lib": ["ES2022"]`, NO `"dom"`).
 */

// ─── Structural Web Audio & WebSocket Interfaces (DOM-free) ─────────────────

export type AudioContextLifecycleState = 'suspended' | 'running' | 'closed' | 'interrupted';
export type OscillatorWaveType = 'sine' | 'square' | 'sawtooth' | 'triangle' | 'custom';
export type BiquadFilterKind =
    | 'lowpass'
    | 'highpass'
    | 'bandpass'
    | 'lowshelf'
    | 'highshelf'
    | 'peaking'
    | 'notch'
    | 'allpass';

export interface AudioNodeLike {
    connect(destinationNode: AudioNodeLike, output?: number, input?: number): unknown;
    disconnect(): void;
}

export interface AudioParamLike {
    value: number;
    setValueAtTime(value: number, startTime: number): unknown;
    linearRampToValueAtTime(value: number, endTime: number): unknown;
    exponentialRampToValueAtTime(value: number, endTime: number): unknown;
    setTargetAtTime?(target: number, startTime: number, timeConstant: number): unknown;
    cancelScheduledValues?(cancelTime: number): unknown;
}

export interface GainNodeLike extends AudioNodeLike {
    readonly gain: AudioParamLike;
}

export interface OscillatorNodeLike extends AudioNodeLike {
    type: OscillatorWaveType;
    readonly frequency: AudioParamLike;
    readonly detune?: AudioParamLike;
    onended: (() => void) | null;
    start(when?: number): void;
    stop(when?: number): void;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
    type: BiquadFilterKind;
    readonly frequency: AudioParamLike;
    readonly Q: AudioParamLike;
    readonly gain?: AudioParamLike;
}

export interface DelayNodeLike extends AudioNodeLike {
    readonly delayTime: AudioParamLike;
}

export interface StereoPannerNodeLike extends AudioNodeLike {
    readonly pan: AudioParamLike;
}

export interface DynamicsCompressorNodeLike extends AudioNodeLike {
    readonly threshold: AudioParamLike;
    readonly knee: AudioParamLike;
    readonly ratio: AudioParamLike;
    readonly attack: AudioParamLike;
    readonly release: AudioParamLike;
}

export interface AudioBufferLike {
    readonly duration: number;
    getChannelData(channel: number): Float32Array;
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
    buffer: AudioBufferLike | null;
    onended: (() => void) | null;
    start(when?: number, offset?: number, duration?: number): void;
    stop(when?: number): void;
}

export interface AudioContextLike {
    readonly currentTime: number;
    readonly sampleRate?: number;
    readonly state: AudioContextLifecycleState;
    readonly destination: AudioNodeLike;
    resume(): Promise<void>;
    suspend?(): Promise<void>;
    close?(): Promise<void>;
    createGain(): GainNodeLike;
    createOscillator(): OscillatorNodeLike;
    createBiquadFilter?(): BiquadFilterNodeLike;
    createDelay?(maxDelayTime?: number): DelayNodeLike;
    createStereoPanner?(): StereoPannerNodeLike;
    createDynamicsCompressor?(): DynamicsCompressorNodeLike;
    createBuffer?(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
    createBufferSource?(): AudioBufferSourceNodeLike;
}

export type AudioContextFactory = () => AudioContextLike | null;

export interface WebSocketCloseEventLike {
    code?: number;
    reason?: string;
}

export interface WebSocketMessageEventLike {
    data: unknown;
}

export interface WebSocketLike {
    readonly readyState: number;
    onopen: (() => void) | null;
    onmessage: ((event: WebSocketMessageEventLike) => void) | null;
    onerror: ((event: unknown) => void) | null;
    onclose: ((event: WebSocketCloseEventLike) => void) | null;
    send(data: string): void;
    close(code?: number, reason?: string): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export const WS_READY_STATE_OPEN = 1;

// ─── Platform Adapter Interfaces ────────────────────────────────────────────

export interface StorageAdapter {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
    /** Optional cookie/SSR preference reader (used by Web cookie-backed preferences). */
    getPreference?(key: string): string | null;
    /** Optional cross-tab / external storage change subscription. */
    subscribeKey?(key: string, listener: (newValue: string | null) => void): () => void;
}

export interface IdentityKeyStoreAdapter {
    getKeyPair(ownerId: string): Promise<CryptoKeyPair | null>;
    putKeyPair(ownerId: string, pair: CryptoKeyPair): Promise<void>;
    clearCache?(): void;
}

export interface HapticsAdapter {
    isSupported(): boolean;
    vibrate(pattern: number | number[]): boolean;
}

export interface ConnectivityAdapter {
    isOnline(): boolean;
    getOriginWsBaseUrl(): string | null;
    subscribe(handlers: {
        onOnline?: () => void;
        onOffline?: () => void;
        onNetworkChange?: () => void;
    }): () => void;
}

export type OsPlatformId = 'macos' | 'windows' | 'ios' | 'android' | 'other';

export interface AppLifecycleAdapter {
    isHidden(): boolean;
    prefersReducedMotion(): boolean;
    detectOsPlatform(): OsPlatformId;
    subscribeVisibility(listener: (hidden: boolean) => void): () => void;
    subscribeUnlockGesture(listener: () => void): () => void;
    subscribeReducedMotion(listener: () => void): () => void;
}

export interface PlatformAdaptersConfig {
    storage?: StorageAdapter;
    identityKeyStore?: IdentityKeyStoreAdapter;
    haptics?: HapticsAdapter;
    connectivity?: ConnectivityAdapter;
    lifecycle?: AppLifecycleAdapter;
    createAudioContext?: AudioContextFactory;
    createWebSocket?: WebSocketFactory;
}

// ─── Safe Runtime `globalThis` Accessors (No DOM lib required) ──────────────

interface BrowserGlobals {
    window?: {
        localStorage?: {
            getItem(k: string): string | null;
            setItem(k: string, v: string): void;
            removeItem(k: string): void;
        };
        sessionStorage?: {
            getItem(k: string): string | null;
            setItem(k: string, v: string): void;
            removeItem(k: string): void;
        };
        location?: {
            protocol?: string;
            host?: string;
            origin?: string;
        };
        innerWidth?: number;
        innerHeight?: number;
        devicePixelRatio?: number;
        AudioContext?: new () => AudioContextLike;
        webkitAudioContext?: new () => AudioContextLike;
        matchMedia?: (query: string) => {
            matches: boolean;
            addEventListener?: (type: string, cb: () => void) => void;
            removeEventListener?: (type: string, cb: () => void) => void;
        };
        addEventListener?: (type: string, cb: (ev?: unknown) => void, opts?: unknown) => void;
        removeEventListener?: (type: string, cb: (ev?: unknown) => void) => void;
        dispatchEvent?: (ev: unknown) => boolean;
    };
    localStorage?: {
        getItem(k: string): string | null;
        setItem(k: string, v: string): void;
        removeItem(k: string): void;
    };
    sessionStorage?: {
        getItem(k: string): string | null;
        setItem(k: string, v: string): void;
        removeItem(k: string): void;
    };
    document?: {
        cookie?: string;
        visibilityState?: string;
        addEventListener?: (type: string, cb: () => void) => void;
        removeEventListener?: (type: string, cb: () => void) => void;
    };
    navigator?: {
        onLine?: boolean;
        userAgent?: string;
        vibrate?: (pattern: number | number[]) => boolean;
        connection?: {
            addEventListener?: (type: string, cb: () => void) => void;
            removeEventListener?: (type: string, cb: () => void) => void;
        };
    };
    indexedDB?: {
        open(name: string, version?: number): {
            result: {
                createObjectStore(name: string): unknown;
                transaction(store: string, mode: 'readonly' | 'readwrite'): {
                    objectStore(name: string): {
                        get(key: string): {
                            result?: unknown;
                            onsuccess: (() => void) | null;
                            onerror: (() => void) | null;
                        };
                        put(value: unknown, key: string): unknown;
                    };
                    oncomplete: (() => void) | null;
                    onerror: (() => void) | null;
                };
            };
            onupgradeneeded: (() => void) | null;
            onsuccess: (() => void) | null;
            onerror: (() => void) | null;
            onblocked: (() => void) | null;
        };
    };
    WebSocket?: new (url: string) => WebSocketLike;
    AudioContext?: new () => AudioContextLike;
    Event?: new (type: string) => unknown;
    CustomEvent?: new (type: string, init?: { detail?: unknown }) => unknown;
}

function g(): BrowserGlobals {
    return globalThis as unknown as BrowserGlobals;
}

function resolveRawLocalStorage() {
    const glob = g();
    try {
        return glob.localStorage ?? glob.window?.localStorage ?? null;
    } catch {
        return null;
    }
}

function readDocumentCookie(key: string): string | null {
    const doc = g().document;
    if (!doc || typeof doc.cookie !== 'string' || !doc.cookie) return null;
    try {
        const prefix = `${key}=`;
        const parts = decodeURIComponent(doc.cookie).split(';');
        for (const raw of parts) {
            const trimmed = raw.trim();
            if (trimmed.startsWith(prefix)) {
                return trimmed.slice(prefix.length);
            }
        }
    } catch {
        /* ignore malformed cookie */
    }
    return null;
}

// ─── Default Browser Adapters ───────────────────────────────────────────────

const defaultStorageAdapter: StorageAdapter = {
    getItem(key: string): string | null {
        try {
            const store = resolveRawLocalStorage();
            return store ? store.getItem(key) : null;
        } catch {
            return null;
        }
    },
    setItem(key: string, value: string): void {
        try {
            const store = resolveRawLocalStorage();
            store?.setItem(key, value);
        } catch {
            /* private mode / quota */
        }
    },
    removeItem(key: string): void {
        try {
            const store = resolveRawLocalStorage();
            store?.removeItem(key);
        } catch {
            /* private mode */
        }
    },
    getPreference(key: string): string | null {
        const cookie = readDocumentCookie(key);
        if (cookie !== null && cookie !== '') return cookie;
        return this.getItem(key);
    },
    subscribeKey(key: string, listener: (newValue: string | null) => void): () => void {
        const win = g().window;
        if (!win || typeof win.addEventListener !== 'function' || typeof win.removeEventListener !== 'function') {
            return () => {};
        }
        const handler = (ev?: unknown) => {
            const e = ev as { key?: string | null; newValue?: string | null } | undefined;
            if (e && e.key === key) {
                listener(e.newValue ?? null);
            }
        };
        win.addEventListener('storage', handler);
        return () => {
            win.removeEventListener?.('storage', handler);
        };
    },
};

const IDB_DB = 'ludo-ecdh';
const IDB_STORE = 'keys';
let idbOpenPromise: Promise<ReturnType<NonNullable<BrowserGlobals['indexedDB']>['open']>['result'] | null> | null = null;

function openDefaultIdb() {
    const idbApi = g().indexedDB;
    if (!idbApi) return Promise.resolve(null);
    if (idbOpenPromise) return idbOpenPromise;
    idbOpenPromise = new Promise((resolve) => {
        try {
            const req = idbApi.open(IDB_DB, 1);
            req.onupgradeneeded = () => {
                req.result.createObjectStore(IDB_STORE);
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => {
                idbOpenPromise = null;
                resolve(null);
            };
            req.onblocked = () => {
                idbOpenPromise = null;
                resolve(null);
            };
        } catch {
            idbOpenPromise = null;
            resolve(null);
        }
    });
    return idbOpenPromise;
}

const defaultIdentityKeyStoreAdapter: IdentityKeyStoreAdapter = {
    async getKeyPair(ownerId: string): Promise<CryptoKeyPair | null> {
        const db = await openDefaultIdb();
        if (!db) return null;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction(IDB_STORE, 'readonly');
                const req = tx.objectStore(IDB_STORE).get(ownerId.toLowerCase());
                req.onsuccess = () => {
                    const v = req.result as CryptoKeyPair | undefined;
                    resolve(v && v.publicKey && v.privateKey ? v : null);
                };
                req.onerror = () => resolve(null);
            } catch {
                resolve(null);
            }
        });
    },
    async putKeyPair(ownerId: string, pair: CryptoKeyPair): Promise<void> {
        const db = await openDefaultIdb();
        if (!db) return;
        await new Promise<void>((resolve) => {
            try {
                const tx = db.transaction(IDB_STORE, 'readwrite');
                tx.objectStore(IDB_STORE).put(pair, ownerId.toLowerCase());
                tx.oncomplete = () => resolve();
                tx.onerror = () => resolve();
            } catch {
                resolve();
            }
        });
    },
    clearCache(): void {
        idbOpenPromise = null;
    },
};

const defaultHapticsAdapter: HapticsAdapter = {
    isSupported(): boolean {
        const nav = g().navigator;
        return Boolean(nav && typeof nav.vibrate === 'function');
    },
    vibrate(pattern: number | number[]): boolean {
        const nav = g().navigator;
        if (!nav || typeof nav.vibrate !== 'function') return false;
        try {
            nav.vibrate(pattern);
            return true;
        } catch {
            return false;
        }
    },
};

const defaultConnectivityAdapter: ConnectivityAdapter = {
    isOnline(): boolean {
        const nav = g().navigator;
        if (nav && nav.onLine === false) return false;
        return true;
    },
    getOriginWsBaseUrl(): string | null {
        const loc = g().window?.location;
        if (!loc || !loc.host) return null;
        const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
        return `${proto}//${loc.host}`;
    },
    subscribe(handlers): () => void {
        const win = g().window;
        const navConn = g().navigator?.connection;
        const onOnline = () => handlers.onOnline?.();
        const onOffline = () => handlers.onOffline?.();
        const onChange = () => handlers.onNetworkChange?.();

        if (win && typeof win.addEventListener === 'function') {
            if (handlers.onOnline) win.addEventListener('online', onOnline);
            if (handlers.onOffline) win.addEventListener('offline', onOffline);
        }
        if (navConn && typeof navConn.addEventListener === 'function' && handlers.onNetworkChange) {
            navConn.addEventListener('change', onChange);
        }

        return () => {
            if (win && typeof win.removeEventListener === 'function') {
                if (handlers.onOnline) win.removeEventListener('online', onOnline);
                if (handlers.onOffline) win.removeEventListener('offline', onOffline);
            }
            if (navConn && typeof navConn.removeEventListener === 'function' && handlers.onNetworkChange) {
                navConn.removeEventListener('change', onChange);
            }
        };
    },
};

const REDUCED_MOTION_MEDIA = '(prefers-reduced-motion: reduce)';

const defaultLifecycleAdapter: AppLifecycleAdapter = {
    isHidden(): boolean {
        return g().document?.visibilityState === 'hidden';
    },
    prefersReducedMotion(): boolean {
        const win = g().window;
        if (!win || typeof win.matchMedia !== 'function') return false;
        try {
            return Boolean(win.matchMedia(REDUCED_MOTION_MEDIA)?.matches);
        } catch {
            return false;
        }
    },
    detectOsPlatform(): OsPlatformId {
        const ua = g().navigator?.userAgent || '';
        if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
        if (/Android/i.test(ua)) return 'android';
        if (/Macintosh|Mac OS X/i.test(ua)) return 'macos';
        if (/Windows/i.test(ua)) return 'windows';
        return 'other';
    },
    subscribeVisibility(listener: (hidden: boolean) => void): () => void {
        const doc = g().document;
        if (!doc || typeof doc.addEventListener !== 'function' || typeof doc.removeEventListener !== 'function') {
            return () => {};
        }
        const onVis = () => listener(doc.visibilityState === 'hidden');
        doc.addEventListener('visibilitychange', onVis);
        return () => {
            doc.removeEventListener?.('visibilitychange', onVis);
        };
    },
    subscribeUnlockGesture(listener: () => void): () => void {
        const win = g().window;
        if (!win || typeof win.addEventListener !== 'function' || typeof win.removeEventListener !== 'function') {
            return () => {};
        }
        const events = ['pointerdown', 'keydown', 'touchstart'] as const;
        events.forEach((ev) => win.addEventListener?.(ev, listener, { passive: true }));
        return () => {
            events.forEach((ev) => win.removeEventListener?.(ev, listener));
        };
    },
    subscribeReducedMotion(listener: () => void): () => void {
        const win = g().window;
        if (!win || typeof win.matchMedia !== 'function') return () => {};
        const mq = win.matchMedia(REDUCED_MOTION_MEDIA);
        mq.addEventListener?.('change', listener);
        win.addEventListener?.('ludo-prefs-change', listener);
        return () => {
            mq.removeEventListener?.('change', listener);
            win.removeEventListener?.('ludo-prefs-change', listener);
        };
    },
};

const defaultAudioContextFactory: AudioContextFactory = () => {
    const glob = g();
    const Ctor = glob.AudioContext ?? glob.window?.AudioContext ?? glob.window?.webkitAudioContext;
    if (!Ctor) return null;
    try {
        return new Ctor();
    } catch {
        return null;
    }
};

const defaultWebSocketFactory: WebSocketFactory = (url: string): WebSocketLike => {
    const Ctor = g().WebSocket;
    if (!Ctor) {
        throw new Error('WebSocket constructor is not available in this runtime');
    }
    return new Ctor(url);
};

// ─── Active Adapter Registry ────────────────────────────────────────────────

let customAdapters: PlatformAdaptersConfig = {};

export function configurePlatformAdapters(
    overrides: PlatformAdaptersConfig,
    replace = false,
): void {
    customAdapters = replace ? { ...overrides } : { ...customAdapters, ...overrides };
}

export function resetPlatformAdaptersForTest(): void {
    customAdapters = {};
}

export function getStorageAdapter(): StorageAdapter {
    return customAdapters.storage ?? defaultStorageAdapter;
}

export function getIdentityKeyStoreAdapter(): IdentityKeyStoreAdapter {
    return customAdapters.identityKeyStore ?? defaultIdentityKeyStoreAdapter;
}

export function getHapticsAdapter(): HapticsAdapter {
    return customAdapters.haptics ?? defaultHapticsAdapter;
}

export function getConnectivityAdapter(): ConnectivityAdapter {
    return customAdapters.connectivity ?? defaultConnectivityAdapter;
}

export function getLifecycleAdapter(): AppLifecycleAdapter {
    return customAdapters.lifecycle ?? defaultLifecycleAdapter;
}

export function getAudioContextFactory(): AudioContextFactory {
    return customAdapters.createAudioContext ?? defaultAudioContextFactory;
}

export function getWebSocketFactory(): WebSocketFactory {
    return customAdapters.createWebSocket ?? defaultWebSocketFactory;
}

/** Optional legacy browser CustomEvent bridge for web components listening on `window`. */
export function dispatchBrowserCompatEvent(eventName: string, detail?: unknown): void {
    const glob = g();
    const win = glob.window;
    if (!win || typeof win.dispatchEvent !== 'function') return;
    try {
        if (detail !== undefined && typeof glob.CustomEvent === 'function') {
            win.dispatchEvent(new glob.CustomEvent(eventName, { detail }));
        } else if (typeof glob.Event === 'function') {
            win.dispatchEvent(new glob.Event(eventName));
        }
    } catch {
        /* ignore non-DOM environments */
    }
}
