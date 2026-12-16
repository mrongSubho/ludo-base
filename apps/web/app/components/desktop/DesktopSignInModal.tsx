'use client';

import React, { useEffect } from 'react';
import { DesktopSignInPanel } from '../DesktopSignInPanel';
import { enterGuest } from '@3077/client/guest';

interface DesktopSignInModalProps {
    open: boolean;
    onClose: () => void;
}

export function DesktopSignInModal({ open, onClose }: DesktopSignInModalProps) {
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);

    if (!open) return null;

    return (
        <div
            className="fixed inset-0 z-[1200] bg-surface-page/78 backdrop-blur-md flex items-center justify-center p-4"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
            role="dialog"
            aria-modal="true"
            aria-label="Sign in to Ludo 3077 Arena"
        >
            <DesktopSignInPanel
                onClose={onClose}
                onGuest={() => {
                    enterGuest();
                    onClose();
                }}
            />
        </div>
    );
}

export default DesktopSignInModal;
