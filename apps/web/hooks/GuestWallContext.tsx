'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { exitGuest, WallAction } from '@3077/client/guest';
import GuestWall from '@/app/components/GuestWall';

interface GuestWallContextType {
    /**
     * Run `fn` only for wallet-connected users. Guests or unconnected desktop
     * visitors see the wall popup instead and `fn` never runs. Returns true when `fn` ran.
     */
    guard: (action: WallAction, fn?: () => void) => boolean;
    showWall: (action: WallAction) => void;
    closeWall: () => void;
}

const GuestWallContext = createContext<GuestWallContextType | undefined>(undefined);

export function GuestWallProvider({
    children,
    onRequestConnect,
}: {
    children: React.ReactNode;
    /** Optional desktop hook to open the non-blocking sign-in modal instead of dropping the shell. */
    onRequestConnect?: () => void;
}) {
    const { isGuest, isConnected } = useCurrentUser();
    const [wall, setWall] = useState<WallAction | null>(null);

    const showWall = useCallback((action: WallAction) => setWall(action), []);
    const closeWall = useCallback(() => setWall(null), []);

    const guard = useCallback((action: WallAction, fn?: () => void) => {
        if (isGuest || !isConnected) {
            setWall(action);
            return false;
        }
        fn?.();
        return true;
    }, [isGuest, isConnected]);

    const handleConnect = useCallback(() => {
        setWall(null);
        if (onRequestConnect) {
            onRequestConnect();
            return;
        }
        exitGuest();
    }, [onRequestConnect]);

    const value = useMemo(() => ({ guard, showWall, closeWall }), [guard, showWall, closeWall]);

    return (
        <GuestWallContext.Provider value={value}>
            {children}
            {wall && (
                <GuestWall action={wall} onClose={closeWall} onConnect={handleConnect} />
            )}
        </GuestWallContext.Provider>
    );
}

export function useGuestWall(): GuestWallContextType {
    const ctx = useContext(GuestWallContext);
    if (!ctx) throw new Error('useGuestWall must be used within a GuestWallProvider');
    return ctx;
}
