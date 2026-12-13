"use client";

import { WagmiProvider, createConfig } from "wagmi";
import { createFallbackRpcTransport } from "@3077/web3/rpcTransport";
import { hasAnalyticsConsent, onAnalyticsConsentChange } from "@3077/client/complianceClient";
import { base, baseSepolia } from "wagmi/chains";
import { ACTIVE_CHAIN } from "@3077/web3/chains";
import { baseAccount, coinbaseWallet, injected, walletConnect, metaMask, safe } from "wagmi/connectors";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import { ReactNode, useEffect, useState } from "react";
import { usePreferences } from "@/hooks/usePreferences";
import { DATA_SUFFIX } from "@3077/web3/builderCode";
import { initTelemetry } from "@3077/client/telemetry";
import { ToastProvider } from "./components/Toast";
import { TactilePressProvider } from "./components/TactilePressProvider";
import { CdpAuthProvider } from "./components/CdpAuthProvider";
import { prefetchSiweNonce } from "@/hooks/useBaseAccountSigner";
import { installWagmiConnectorGuards, installBrowserWindowGuard } from "@/lib/walletGuard";

const config = createConfig({
    chains: [ACTIVE_CHAIN],
    connectors: [
        baseAccount({
            appName: "Ludo 3077",
            appLogoUrl:
                typeof window !== "undefined"
                    ? `${window.location.origin}/ludo-base-logo.svg`
                    : "/ludo-base-logo.svg",
        }),
        coinbaseWallet({
            appName: "Ludo 3077",
            preference: "smartWalletOnly",
            appLogoUrl:
                typeof window !== "undefined"
                    ? `${window.location.origin}/ludo-base-logo.svg`
                    : "/ludo-base-logo.svg",
        }),
        injected(),
        walletConnect({
            projectId: process.env.NEXT_PUBLIC_WC_PROJECT_ID || "",
        }),
        metaMask(),
        safe(),
    ],
    transports: {
        [base.id]: createFallbackRpcTransport(base.id),
        [baseSepolia.id]: createFallbackRpcTransport(baseSepolia.id),
    },
    ssr: true,
    ...(DATA_SUFFIX ? { dataSuffix: DATA_SUFFIX } : {}),
});

installWagmiConnectorGuards(config);

export function Providers({ children }: { children: ReactNode }) {
    const [queryClient] = useState(
        () =>
            new QueryClient({
                defaultOptions: {
                    queries: {
                        staleTime: 30_000,
                        gcTime: 5 * 60_000,
                        retry: 1,
                        refetchOnWindowFocus: false,
                    },
                },
            }),
    );

    const { preferences } = usePreferences();
    const framerReducedMotion =
        preferences.motion === "full"
            ? "never"
            : preferences.motion === "reduced"
              ? "always"
              : "user";

    useEffect(() => {
        if (hasAnalyticsConsent()) {
            initTelemetry();
        }
        const unsubscribeConsent = onAnalyticsConsentChange((enabled) => {
            if (enabled) {
                initTelemetry();
            }
        });
        installBrowserWindowGuard();
        prefetchSiweNonce();
        return () => {
            unsubscribeConsent();
        };
    }, []);

    return (
        <MotionConfig reducedMotion={framerReducedMotion}>
            <WagmiProvider config={config}>
                <QueryClientProvider client={queryClient}>
                    <CdpAuthProvider>
                        <ToastProvider>
                            <TactilePressProvider />
                            {children}
                        </ToastProvider>
                    </CdpAuthProvider>
                </QueryClientProvider>
            </WagmiProvider>
        </MotionConfig>
    );
}
