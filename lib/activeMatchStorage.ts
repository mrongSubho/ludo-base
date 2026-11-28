export const ACTIVE_MATCH_STORAGE_KEY = 'ludo_active_online_match_v1';
export const DISMISSED_KICKED_STORAGE_KEY = 'ludo_dismissed_kicked_matches_v1';

export function saveActiveOnlineMatch(matchId: string): void {
    if (typeof window === 'undefined') return;
    if (!matchId || matchId === 'local' || matchId.startsWith('local-')) return;
    try {
        window.localStorage.setItem(ACTIVE_MATCH_STORAGE_KEY, matchId);
    } catch {
        // Ignore storage quota / private-mode errors
    }
}

export function readActiveOnlineMatch(): string | null {
    if (typeof window === 'undefined') return null;
    try {
        const val = window.localStorage.getItem(ACTIVE_MATCH_STORAGE_KEY);
        if (!val || val === 'local' || val.startsWith('local-')) return null;
        return val;
    } catch {
        return null;
    }
}

export function clearActiveOnlineMatch(onlyIfMatchId?: string): void {
    if (typeof window === 'undefined') return;
    try {
        if (onlyIfMatchId) {
            const cur = window.localStorage.getItem(ACTIVE_MATCH_STORAGE_KEY);
            if (cur && cur !== onlyIfMatchId) return;
        }
        window.localStorage.removeItem(ACTIVE_MATCH_STORAGE_KEY);
    } catch {
        // Ignore storage errors
    }
}

export function readDismissedKickedMatches(): string[] {
    if (typeof window === 'undefined') return [];
    try {
        const raw = window.localStorage.getItem(DISMISSED_KICKED_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
        return [];
    }
}

export function markKickedMatchDismissed(matchId: string): void {
    if (typeof window === 'undefined' || !matchId) return;
    try {
        const existing = readDismissedKickedMatches();
        const next = Array.from(new Set([...existing.slice(-19), matchId]));
        window.localStorage.setItem(DISMISSED_KICKED_STORAGE_KEY, JSON.stringify(next));
    } catch {
        // Ignore storage errors
    }
}

export function isKickedMatchDismissed(matchId: string): boolean {
    if (!matchId) return false;
    return readDismissedKickedMatches().includes(matchId);
}
