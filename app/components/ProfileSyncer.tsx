"use client";

import { useEffect, useState } from 'react';
import { useAccount } from 'wagmi';
import { sdk } from '@farcaster/frame-sdk';
import { useGameData } from '@/hooks/GameDataContext';
import { useOnchainIdentity } from '@/hooks/useOnchainIdentity';

interface FarcasterUser {
    displayName?: string;
    username?: string;
    pfpUrl?: string;
}

export default function ProfileSyncer() {
    const { address, isConnected } = useAccount();
    const [fcContext, setFcContext] = useState<{ user?: FarcasterUser } | null>(null);
    const [neynarResult, setNeynarResult] = useState<{ checked: boolean; name: string | null; avatar: string | null }>({
        checked: false,
        name: null,
        avatar: null,
    });
    const { updateMyProfileOptimistic, isBootComplete, myProfile } = useGameData();

    useEffect(() => {
        let cancelled = false;
        const loadSdk = async () => {
            try {
                const context = await sdk.context;
                if (!cancelled) setFcContext(context as { user?: FarcasterUser } | null);
            } catch {
                // Outside Farcaster frame
            }
        };
        loadSdk();
        return () => {
            cancelled = true;
        };
    }, []);

    const fcName = fcContext?.user?.displayName || fcContext?.user?.username || null;
    const fcAvatar = fcContext?.user?.pfpUrl || null;

    useEffect(() => {
        if (!isBootComplete || !isConnected || !address || fcName) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch(`/api/farcaster?wallet=${encodeURIComponent(address)}`);
                if (!cancelled && res.ok) {
                    const fcData = (await res.json()) as { displayName?: string; username?: string; avatarUrl?: string };
                    setNeynarResult({
                        checked: true,
                        name: fcData.displayName || fcData.username || null,
                        avatar: fcData.avatarUrl || null,
                    });
                    return;
                }
            } catch {
                // Non-fatal fallback
            }
            if (!cancelled) setNeynarResult({ checked: true, name: null, avatar: null });
        })();
        return () => {
            cancelled = true;
        };
    }, [isBootComplete, isConnected, address, fcName]);

    // Wave 9.1: Only query ENS/Basename via viem when both Farcaster SDK & Neynar yield nothing
    const needsOnchainFallback = Boolean(
        isBootComplete && isConnected && address && !fcName && neynarResult.checked && !neynarResult.name,
    );
    const { data: onchainIdentity } = useOnchainIdentity(
        address as `0x${string}` | undefined,
        needsOnchainFallback,
    );

    useEffect(() => {
        if (!isBootComplete || !isConnected || !address) return;

        const finalName = fcName || neynarResult.name || onchainIdentity?.name || null;
        const finalAvatar = fcAvatar || neynarResult.avatar || onchainIdentity?.avatar || null;

        const updateData: { wallet_address: string; avatar_url: string | null; username?: string } = {
            wallet_address: address.toLowerCase(),
            avatar_url: finalAvatar,
        };
        if (finalName) {
            updateData.username = finalName;
        }

        const isNameDifferent = Boolean(updateData.username && myProfile?.username !== updateData.username);
        const isAvatarDifferent = Boolean(updateData.avatar_url && myProfile?.avatar_url !== updateData.avatar_url);

        if (!myProfile || isNameDifferent || isAvatarDifferent) {
            updateMyProfileOptimistic(updateData);
        }
    }, [
        isBootComplete,
        isConnected,
        address,
        fcName,
        fcAvatar,
        neynarResult.name,
        neynarResult.avatar,
        onchainIdentity?.name,
        onchainIdentity?.avatar,
        myProfile,
        updateMyProfileOptimistic,
    ]);

    return null;
}
