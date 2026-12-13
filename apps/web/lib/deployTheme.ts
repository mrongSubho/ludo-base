import { useEffect, useSyncExternalStore } from 'react';
import {
    DEPLOY_MODE_STORAGE_KEY,
    DEPLOY_THEMES,
    isDeployModeId,
    type DeployModeId,
    type DeployThemePalette,
} from '@3077/tokens/deployThemeTokens';

export {
    DEPLOY_MODE_STORAGE_KEY,
    DEPLOY_THEMES,
    isDeployModeId,
    type DeployModeId,
    type DeployThemePalette,
};

export function readStoredDeployMode(): DeployModeId {
    try {
        if (typeof localStorage === 'undefined') return 'arena';
        const raw = localStorage.getItem(DEPLOY_MODE_STORAGE_KEY);
        if (raw === 'quick') return 'arena';
        return isDeployModeId(raw) ? raw : 'arena';
    } catch {
        return 'arena';
    }
}

let currentDeployMode: DeployModeId = 'arena';
const listeners = new Set<() => void>();

function notifyDeployListeners(): void {
    listeners.forEach((fn) => fn());
}

/** Sync active deployment mode to React subscribers and `body[data-deploy-mode]`. */
export function setDeployModeTheme(mode: DeployModeId, persist = true): void {
    const changed = currentDeployMode !== mode;
    currentDeployMode = mode;

    if (typeof document !== 'undefined' && document.body) {
        if (document.body.dataset.deployMode !== mode) {
            document.body.dataset.deployMode = mode;
        }
    }

    if (persist) {
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem(DEPLOY_MODE_STORAGE_KEY, mode);
            }
        } catch {
            /* ignore storage restrictions */
        }
    }

    if (changed) {
        notifyDeployListeners();
    }
}

function subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => {
        listeners.delete(cb);
    };
}

function getSnapshot(): DeployModeId {
    return currentDeployMode;
}

function getServerSnapshot(): DeployModeId {
    return 'arena';
}

/**
 * Subscribe to the live 3077 deployment-mode palette without triggering SSR
 * hydration mismatches (hydrates stored preference cleanly on mount).
 */
export function useDeployTheme(): { mode: DeployModeId; theme: DeployThemePalette } {
    const mode = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

    useEffect(() => {
        const stored = readStoredDeployMode();
        if (typeof document !== 'undefined' && document.body && !document.body.dataset.deployMode) {
            document.body.dataset.deployMode = stored;
        }
        if (stored !== currentDeployMode) {
            currentDeployMode = stored;
            notifyDeployListeners();
        }
    }, []);

    return {
        mode,
        theme: DEPLOY_THEMES[mode],
    };
}
