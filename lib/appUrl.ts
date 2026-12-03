/**
 * Canonical public URL for Ludo 3077 metadata, Farcaster frames, QR handoff,
 * WalletConnect metadata, and share links.
 */
export const CANONICAL_APP_URL = (
    process.env.NEXT_PUBLIC_APP_URL || 'https://play.ludobase.live'
).replace(/\/+$/, '');
