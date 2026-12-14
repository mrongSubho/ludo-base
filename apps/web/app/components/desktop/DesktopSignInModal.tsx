'use client';

import React, { useEffect } from 'react';
import WalletConnectCard from '../WalletConnectCard';
import { Button } from '../Button';
import { CloseReticleIcon } from '../icons';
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
            className="fixed inset-0 z-[1200] bg-surface-page/75 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
            role="dialog"
            aria-modal="true"
            aria-label="Connect wallet or continue as guest"
        >
            <div className="relative flex flex-col items-end gap-2">
                <Button
                    variant="secondary"
                    size="icon"
                    onClick={onClose}
                    aria-label="Close sign-in modal"
                    className="!w-9 !h-9 rounded-full"
                >
                    <CloseReticleIcon className="w-4 h-4" />
                </Button>
                <WalletConnectCard
                    onConnect={onClose}
                    onGuest={() => {
                        enterGuest();
                        onClose();
                    }}
                />
            </div>
        </div>
    );
}

export default DesktopSignInModal;
