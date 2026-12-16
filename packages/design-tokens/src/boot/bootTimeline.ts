export const BOOT_VIDEO_SRC = '/boot/ludo-3077-boot-v5.mp4';
export const BOOT_POSTER_SRC = '/boot/ludo-3077-boot-v5-poster.jpg';
/** Exact byte length of mastered 10.0s v5 mobile MP4 used when CDN omits Content-Length over HTTP/2. */
export const BOOT_VIDEO_BYTES = 1481989;

/** Minimum time Phase 1 pure-code 3077 lockup charges before auto-launching Phase 2 video. */
export const BOOT_LOCKUP_MIN_MS = 1800;
/** Max network wait to stream the boot MP4 into memory before falling back cleanly. */
export const BOOT_FETCH_TIMEOUT_MS = 12000;
/** Minimum Phase 2 video playback time before the Skip button unlocks (no skipping during Phase 1). */
export const BOOT_SKIP_UNLOCK_MS = 3000;

export const BOOT_DURATION_S = 10.0;
export const BOOT_DURATION_MS = 10000;
/** Synchronized Phase 3 cyber-shutter close + open transition duration into lobby. */
export const BOOT_EXIT_CLOSE_MS = 190;
export const BOOT_EXIT_OPEN_MS = 430;
/** Stall window during playback before falling back cleanly. */
export const BOOT_STALL_TIMEOUT_MS = 6000;
/** Extreme safety ceiling so a broken OS media decoder can never lock boot permanently. */
export const BOOT_MAX_TIMEOUT_MS = 28000;

export const BOOT_SUBSYSTEM_NODES = ['AUTH', 'SYNC', 'VAULT', 'ARENA', 'CORE'] as const;

export interface BootTelemetryCue {
    id: number;
    startS: number;
    telemetry: string;
}

export const BOOT_TELEMETRY_CUES: readonly BootTelemetryCue[] = [
    { id: 1, startS: 0.0, telemetry: 'BOOT // KERNEL INIT' },
    { id: 2, startS: 1.4, telemetry: 'AUTH // SESSION LINK' },
    { id: 3, startS: 2.9, telemetry: 'PROFILE // PILOT SYNC' },
    { id: 4, startS: 4.6, telemetry: 'SOCIAL // FRIENDS & DMS' },
    { id: 5, startS: 6.5, telemetry: 'LEDGER // CHIPS & VAULT' },
    { id: 6, startS: 8.4, telemetry: 'CLAIMS // ENTERING ARENA' },
] as const;

export function getBootTelemetryForTime(seconds: number): string {
    const t = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
    let label = BOOT_TELEMETRY_CUES[0].telemetry;
    for (let i = 0; i < BOOT_TELEMETRY_CUES.length; i++) {
        if (t >= BOOT_TELEMETRY_CUES[i].startS) {
            label = BOOT_TELEMETRY_CUES[i].telemetry;
        } else {
            break;
        }
    }
    return label;
}
