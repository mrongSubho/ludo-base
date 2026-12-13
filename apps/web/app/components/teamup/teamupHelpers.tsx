'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { SquadRoomIcon } from '../icons';

export const parseJoinCodeInput = (rawInput: string): { code: string; secret?: string } => {
    const raw = rawInput.trim();
    if (!raw) return { code: '' };
    let code = '';
    let secret: string | undefined;
    try {
        if (raw.includes('room=') || raw.includes('?')) {
            const u = new URL(raw, typeof window !== 'undefined' ? window.location.origin : 'https://ludobase.com');
            const r = u.searchParams.get('room');
            const s = u.searchParams.get('s');
            if (r) code = r.toUpperCase();
            if (s) secret = s;
        } else if (raw.includes('=') || raw.includes('&')) {
            const u = new URLSearchParams(raw.replace(/^\?/, ''));
            const r = u.get('room');
            const s = u.get('s');
            if (r) code = r.toUpperCase();
            if (s) secret = s;
        }
    } catch { /* fall through */ }
    if (!code) {
        const cleaned = raw.replace(/[^A-Za-z0-9-]/g, '');
        const m = cleaned.match(/^([A-Za-z0-9]{4,8})(?:[sS=]*([A-Fa-f0-9-]{16,}))?/);
        if (m) {
            code = m[1].toUpperCase();
            if (m[2]) secret = m[2].toLowerCase();
        } else {
            code = cleaned.slice(0, 6).toUpperCase();
        }
    }
    return { code, secret };
};

export interface OnlinePlayer {
    wallet_address: string;
    username?: string | null;
    avatar_url?: string | null;
    status?: string | null;
}

export const COLOR_DOT: Record<string, string> = {
    green: '#22c55e',
    red: '#ef4444',
    yellow: '#eab308',
    blue: '#3b82f6',
};

export const LinkIcon = ({ className }: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={className}>
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
);

export const DashedRadarRing = ({ className = "" }: { className?: string }) => (
    <motion.div
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        className={`absolute inset-0 w-full h-full pointer-events-none text-accent ${className}`}
    >
        <motion.svg
            viewBox="0 0 100 100"
            className="w-full h-full"
            animate={{ rotate: 360 }}
            transition={{ duration: 20, repeat: Infinity, ease: "linear" }}
        >
            <circle cx="50" cy="50" r="48" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="4 4" opacity="0.45" />
            <circle cx="50" cy="50" r="38" fill="none" stroke="currentColor" strokeWidth="0.5" strokeDasharray="2 2" opacity="0.25" />
            <circle cx="50" cy="50" r="28" fill="none" stroke="currentColor" strokeWidth="0.5" opacity="0.14" />
        </motion.svg>

        <motion.div
            animate={{ rotate: 360 }}
            transition={{ duration: 4, repeat: Infinity, ease: "linear" }}
            className="absolute inset-0 rounded-full bg-gradient-to-r from-accent/15 to-transparent"
            style={{ clipPath: 'polygon(50% 50%, 100% 0, 100% 50%)' }}
        />
    </motion.div>
);

export const TeamTile = () => (
    <div className="hud-chamfer-sm w-6 h-6 rounded-lg bg-accent-soft border border-accent/35 flex items-center justify-center">
        <SquadRoomIcon className="w-3.5 h-3.5 text-accent" />
    </div>
);

export const PersonPlusIcon = ({ className }: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" />
    </svg>
);
