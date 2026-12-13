/**
 * Pure 3077 Deployment-Mode Theme Tokens (`@3077/tokens`).
 * Zero React or DOM dependencies so both Web and Native iOS/Android share
 * identical deployment palette constants and guards.
 */

export type DeployModeId = 'arena' | 'team' | 'offline';

export interface DeployThemePalette {
    id: DeployModeId;
    label: string;
    hex: string;
    rgb: string;
    bright: string;
    edge: string;
    ink: string;
}

export const DEPLOY_MODE_STORAGE_KEY = 'ludo-last-mode';

export const DEPLOY_THEMES: Record<DeployModeId, DeployThemePalette> = {
    arena: {
        id: 'arena',
        label: 'ARENA MATCH',
        hex: '#00E5FF',
        rgb: '0, 229, 255',
        bright: '#7CEFFF',
        edge: '#67F3FF',
        ink: '#02090D',
    },
    team: {
        id: 'team',
        label: 'TEAM UP',
        hex: '#F59E0B',
        rgb: '245, 158, 11',
        bright: '#FCD34D',
        edge: '#FBBF24',
        ink: '#120902',
    },
    offline: {
        id: 'offline',
        label: 'OFFLINE MATCH',
        hex: '#00FF66',
        rgb: '0, 255, 102',
        bright: '#6EE7B7',
        edge: '#34D399',
        ink: '#021208',
    },
};

export function isDeployModeId(value: unknown): value is DeployModeId {
    return value === 'arena' || value === 'team' || value === 'offline';
}
