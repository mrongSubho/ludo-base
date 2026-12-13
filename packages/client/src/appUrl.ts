import { getPublicEnv } from '@3077/protocol/env';

/**
 * Canonical public URL for Ludo 3077 metadata, Farcaster frames, QR handoff,
 * WalletConnect metadata, and share links.
 */
export const CANONICAL_APP_URL = (
    getPublicEnv('APP_URL') || 'https://play.ludobase.live'
).replace(/\/+$/, '');
