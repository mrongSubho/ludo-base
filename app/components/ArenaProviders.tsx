"use client";

import type { ReactNode } from "react";
import FrameProvider from "./FrameProvider";
import { GameDataProvider } from "@/hooks/GameDataContext";
import { TeamUpProvider } from "@/hooks/TeamUpContext";
import ProfileSyncer from "./ProfileSyncer";
import NetworkAutoSwitcher from "./NetworkAutoSwitcher";
import { InviteNotification } from "./InviteNotification";
import BootLock from "./BootLock";
import GlobalSignWaitModal from "./GlobalSignWaitModal";

/**
 * Wave 9.2 — Arena-scoped providers & realtime side-effect mounts.
 * Mounted on interactive arena routes (`/`, `/wc`) so static/utility routes
 * (`/about`, `/privacy`, `/terms`, `/burn`) avoid realtime match & social subscriptions.
 */
export function ArenaProviders({ children }: { children: ReactNode }) {
    return (
        <FrameProvider>
            <GameDataProvider>
                <TeamUpProvider>
                    <ProfileSyncer />
                    <NetworkAutoSwitcher />
                    <InviteNotification />
                    <BootLock />
                    <GlobalSignWaitModal />
                    {children}
                </TeamUpProvider>
            </GameDataProvider>
        </FrameProvider>
    );
}
