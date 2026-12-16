"use client";

import React, { ReactNode, createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { Button } from "./Button";
import { HudCornerTicks } from "./HudPrimitives";
import { CloseReticleIcon } from "./icons";
import { getSoundEngine } from "@3077/client/audio/SoundEngine";
import { useIsDesktop } from "@/hooks/useIsDesktop";

export type DesktopPanelMode = "workspace" | "drawer" | "modal";

const DesktopPanelModeContext = createContext<DesktopPanelMode | null>(null);

export function DesktopPanelModeProvider({
    mode,
    children,
}: {
    mode: DesktopPanelMode;
    children: ReactNode;
}) {
    return (
        <DesktopPanelModeContext.Provider value={mode}>
            {children}
        </DesktopPanelModeContext.Provider>
    );
}

type Props = {
    scopeClass?: string;
    title: ReactNode;
    subtitle?: ReactNode;
    kicker?: string;
    onClose: () => void;
    children: ReactNode;
    maxWClass?: string;
    maxWidthPx?: number;
    hideOrbs?: boolean;
    /** Full-screen modal-level overlay (used above pre-login cards/modals where no header/footer exists). */
    overlay?: boolean;
    /** Tightens the panel header spacing for dense directories such as Live Arena. */
    compactHeader?: boolean;
    /** Set false when a child view owns its own single scroller + pinned footer. */
    bodyScroll?: boolean;
    /** Explicit desktop mounting override (defaults to DesktopPanelModeContext when on >= 1024px fine-pointer). */
    desktopMode?: DesktopPanelMode;
    /** Optional trailing toolbar slot inside desktop workspace headers. */
    headerActions?: ReactNode;
    /** When true in desktop workspace mode, omits the redundant shell title/kicker header so the workspace owns its single integrated toolbar. */
    hideWorkspaceHeader?: boolean;
    /** Optional custom width (px) for desktop slide-over drawer mode (defaults to --desktop-drawer-w / 420px). */
    drawerWidthPx?: number;
};

export function GamePanelShell({
    scopeClass = "",
    title,
    subtitle,
    kicker,
    onClose,
    children,
    maxWidthPx = 500,
    hideOrbs = false,
    overlay = false,
    compactHeader = false,
    bodyScroll = true,
    desktopMode,
    headerActions,
    hideWorkspaceHeader = false,
    drawerWidthPx,
}: Props) {
    const isDesktop = useIsDesktop();
    const contextMode = useContext(DesktopPanelModeContext);
    const resolvedDesktopMode: DesktopPanelMode | null =
        isDesktop && !overlay ? (desktopMode ?? contextMode) : null;

    const [mounted, setMounted] = useState(false);
    const drawerRef = useRef<HTMLElement | null>(null);
    const titleId = useId();

    useEffect(() => {
        setMounted(true);
        if (resolvedDesktopMode === "workspace") {
            return;
        }
        const engine = getSoundEngine();
        engine.play("ui_sheet_open");
        // B6: side drawers are ambient chrome over a live match, not modal
        // interruptions, so only true modals/sheets duck the match bed.
        if (resolvedDesktopMode === "drawer") {
            return;
        }
        engine.pushModalDuck();
        return () => {
            engine.popModalDuck();
        };
    }, [resolvedDesktopMode]);

    // B6: focus management for desktop drawers and centered modals. Move focus
    // in on open, keep Tab inside, and return focus to the trigger on close.
    const isDesktopOverlay = resolvedDesktopMode === "drawer" || resolvedDesktopMode === "modal";

    useEffect(() => {
        if (!isDesktopOverlay) return;
        const node = drawerRef.current;
        const previouslyFocused = document.activeElement as HTMLElement | null;
        node?.focus();

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== "Tab" || !node) return;
            const focusables = Array.from(
                node.querySelectorAll<HTMLElement>(
                    'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
                ),
            ).filter((el) => el.offsetParent !== null);
            if (focusables.length === 0) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && (document.activeElement === first || document.activeElement === node)) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
            }
        };

        window.addEventListener("keydown", onKeyDown);
        return () => {
            window.removeEventListener("keydown", onKeyDown);
            const active = document.activeElement as HTMLElement | null;
            const movedToAnotherDialog = Boolean(
                active && active !== node && active.closest('[role="dialog"]'),
            );
            if (!movedToAnotherDialog && previouslyFocused && previouslyFocused.isConnected) {
                previouslyFocused.focus?.();
            }
        };
    }, [isDesktopOverlay]);

    useEffect(() => {
        if (!isDesktopOverlay) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                getSoundEngine().play("ui_sheet_close");
                onClose();
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [isDesktopOverlay, onClose]);

    const handleClose = () => {
        getSoundEngine().play("ui_sheet_close");
        onClose();
    };

    // ── Desktop Inline Widescreen Workspace Mode ─────────────────────────────
    if (resolvedDesktopMode === "workspace") {
        return (
            <div className={`${scopeClass} desktop-workspace-surface`}>
                {!hideWorkspaceHeader && (
                    <div className="desktop-workspace-header">
                        <div className="min-w-0 flex flex-col gap-0.5">
                            {kicker && (
                                <p className="text-ludo-xs font-mono uppercase tracking-[0.2em] text-accent truncate">
                                    {kicker}
                                </p>
                            )}
                            <div className="flex items-center gap-3 flex-wrap">
                                <h2 className="text-ludo-lg font-bold text-ink-strong flex items-center gap-2">
                                    {title}
                                </h2>
                                {subtitle && (
                                    <div className="text-ludo-xs text-ink-muted flex items-center gap-2">
                                        {subtitle}
                                    </div>
                                )}
                            </div>
                        </div>
                        {headerActions && <div className="flex items-center gap-2 shrink-0">{headerActions}</div>}
                    </div>
                )}

                <div
                    className={
                        bodyScroll
                            ? "desktop-workspace-body overflow-y-auto"
                            : "flex-1 min-h-0 w-full flex flex-col overflow-hidden"
                    }
                >
                    {children}
                </div>
            </div>
        );
    }

    if (!mounted) return null;

    // ── Desktop Contextual Right Slide-Over Drawer Mode (420px) ──────────────
    if (resolvedDesktopMode === "drawer") {
        return createPortal(
            <>
                <div
                    onClick={handleClose}
                    className="desktop-drawer-backdrop"
                    aria-hidden="true"
                />
                <motion.aside
                    ref={drawerRef}
                    tabIndex={-1}
                    initial={{ opacity: 0, x: 24 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.16, ease: [0.2, 0, 0, 1] }}
                    className={`${scopeClass} desktop-drawer-sheet`}
                    style={drawerWidthPx ? { width: drawerWidthPx } : undefined}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby={titleId}
                >
                    <div className="px-5 py-3.5 border-b border-line-soft flex items-center justify-between gap-3 shrink-0">
                        <div className="min-w-0 flex flex-col">
                            {kicker && (
                                <p className="text-ludo-xs font-mono uppercase tracking-[0.2em] text-accent mb-0.5 truncate">
                                    {kicker}
                                </p>
                            )}
                            <h2 id={titleId} className="text-ludo-lg font-bold text-ink-strong flex items-center gap-2">
                                {title}
                            </h2>
                            {subtitle && (
                                <div className="mt-0.5 text-ludo-xs text-ink-muted flex items-center gap-2">
                                    {subtitle}
                                </div>
                            )}
                        </div>
                        <Button
                            variant="ghost"
                            size="icon"
                            sound="none"
                            onClick={handleClose}
                            aria-label="Close drawer"
                            className="bg-surface-recessed border border-line-soft shrink-0 !w-9 !h-9"
                        >
                            <CloseReticleIcon className="icon-md" />
                        </Button>
                    </div>

                    <div
                        className={`panel-body-3077 flex-1 min-h-0 relative z-10 flex flex-col ${
                            bodyScroll
                                ? "overflow-y-auto no-scrollbar px-5 pt-3.5 pb-5 gap-4"
                                : "overflow-hidden px-0 pt-0 pb-0 gap-0"
                        }`}
                    >
                        {children}
                    </div>
                </motion.aside>
            </>,
            document.body,
        );
    }

    // ── Desktop Centered Widescreen Modal Mode (860px–960px) ─────────────────
    if (resolvedDesktopMode === "modal") {
        const modalMaxWidth = maxWidthPx > 500 ? maxWidthPx : 900;
        return createPortal(
            <>
                <div
                    onClick={handleClose}
                    className="desktop-modal-backdrop"
                    aria-hidden="true"
                />
                <div className="desktop-modal-host">
                    <motion.section
                        ref={drawerRef}
                        tabIndex={-1}
                        initial={{ opacity: 0, y: 10, scale: 0.985 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        transition={{ duration: 0.16, ease: [0.2, 0, 0, 1] }}
                        className={`${scopeClass} desktop-modal-sheet`}
                        style={{ maxWidth: modalMaxWidth }}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby={titleId}
                    >
                        <div className="px-6 py-4 border-b border-line-soft flex items-center justify-between gap-4 shrink-0">
                            <div className="min-w-0 flex flex-col gap-0.5">
                                {kicker && (
                                    <p className="text-ludo-xs font-mono uppercase tracking-[0.2em] text-accent truncate">
                                        {kicker}
                                    </p>
                                )}
                                <div className="flex items-center gap-3 flex-wrap min-w-0">
                                    <h2
                                        id={titleId}
                                        className="text-ludo-lg font-bold text-ink-strong flex items-center gap-2"
                                    >
                                        {title}
                                    </h2>
                                    {subtitle && (
                                        <div className="text-ludo-xs text-ink-muted flex items-center gap-2">
                                            {subtitle}
                                        </div>
                                    )}
                                </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                {headerActions}
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    sound="none"
                                    onClick={handleClose}
                                    aria-label="Close modal"
                                    className="bg-surface-recessed border border-line-soft shrink-0 !w-9 !h-9"
                                >
                                    <CloseReticleIcon className="icon-md" />
                                </Button>
                            </div>
                        </div>

                        <div
                            className={`panel-body-3077 flex-1 min-h-0 relative z-10 flex flex-col ${
                                bodyScroll
                                    ? "overflow-y-auto no-scrollbar px-6 py-5 gap-5"
                                    : "overflow-hidden px-0 pt-0 pb-0 gap-0"
                            }`}
                        >
                            {children}
                        </div>
                    </motion.section>
                </div>
            </>,
            document.body,
        );
    }

    // ── Default Mobile Sandwich Sheet & Full-Viewport Overlay Modal ──────────
    return createPortal(
        <>
            {overlay ? (
                <div
                    onClick={handleClose}
                    className="fixed inset-0 z-[1090] bg-surface-page/75 backdrop-blur-sm"
                    aria-hidden="true"
                />
            ) : (
                <div className="fixed top-[64px] bottom-[80px] left-0 right-0 z-40 bg-transparent" />
            )}
            <div
                className={`fixed inset-0 ${overlay ? "z-[1100]" : "z-[110]"} flex justify-center pointer-events-none`}
                style={{ alignItems: "stretch" }}
            >
                <div
                    className="relative h-full"
                    style={{ width: "100%", maxWidth: maxWidthPx }}
                >
                    <motion.div
                        initial={{ opacity: 0, y: 12, scale: 0.99 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
                        className={`${scopeClass} panel-shell-3077 pointer-events-auto absolute ${
                            overlay ? "top-4 bottom-4 sm:top-7 sm:bottom-7" : "top-[64px] bottom-[80px]"
                        } left-[8px] right-[8px] rounded-[32px] flex flex-col overflow-hidden`}
                        style={{
                            background: "var(--panel-bg)",
                            border: "1px solid var(--panel-border)",
                            boxShadow: "var(--panel-shadow)",
                            color: "var(--ink-strong)",
                            backdropFilter: "blur(32px)",
                            WebkitBackdropFilter: "blur(32px)",
                        }}
                    >
                        <HudCornerTicks />

                        {!hideOrbs && (
                            <>
                                <div className="absolute top-[-20%] left-[-20%] w-full h-full cosmic-orb cosmic-orb-1 opacity-20 scale-150 pointer-events-none" />
                                <div className="absolute bottom-[-20%] right-[-20%] w-full h-full cosmic-orb cosmic-orb-2 opacity-15 scale-150 pointer-events-none" />
                            </>
                        )}

                        <div className={`w-full flex justify-center ${compactHeader ? "pt-1.5 pb-0.5" : "pt-2 pb-1"} relative z-10`}>
                            <div
                                className="panel-handle-bar w-12 h-1.5 rounded-full"
                                style={{ background: "var(--line-strong)" }}
                            />
                        </div>

                        <div
                            className={`${compactHeader ? "px-4 pb-2" : "px-5 pb-3"} relative z-10`}
                            style={{ borderBottom: "1px solid var(--line-soft)" }}
                        >
                            <div className={`flex items-center justify-between ${compactHeader ? "mb-0.5 mt-0.5" : "mb-1 mt-1"} gap-2`}>
                                <div className="min-w-0 flex flex-col">
                                    {kicker && (
                                        <p className="text-ludo-xs font-mono uppercase tracking-[0.22em] text-accent mb-0.5 truncate">
                                            {kicker}
                                        </p>
                                    )}
                                    <h2
                                        className="text-xl font-bold flex items-center gap-2"
                                        style={{ color: "var(--ink-strong)" }}
                                    >
                                        {title}
                                    </h2>
                                </div>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    sound="none"
                                    onClick={handleClose}
                                    aria-label="Close panel"
                                    className="panel-close-3077 bg-surface-recessed border border-line-soft shrink-0"
                                >
                                    <CloseReticleIcon className="icon-md" />
                                </Button>
                            </div>
                            {subtitle && (
                                <div className="flex items-center justify-between gap-2 w-full px-0.5" style={{ color: "var(--ink-muted)" }}>
                                    {subtitle}
                                </div>
                            )}
                        </div>

                        <div
                            className={`panel-body-3077 flex-1 min-h-0 relative z-10 flex flex-col ${
                                bodyScroll
                                    ? "overflow-y-auto no-scrollbar px-5 pt-3 pb-4 gap-4"
                                    : "overflow-hidden px-0 pt-0 pb-0 gap-0"
                            }`}
                        >
                            {children}
                        </div>
                    </motion.div>
                </div>
            </div>
        </>,
        document.body,
    );
}

export default GamePanelShell;
