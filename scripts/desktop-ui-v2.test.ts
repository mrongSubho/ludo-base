/**
 * Desktop UI v3 & Landing Page Verification Suite.
 *
 * Verifies:
 *  1. Landing-First Desktop Entry Flow (`useDesktopLandingGate` presents `DesktopLandingPage`
 *     on fresh desktop visits to `/`, bypasses landing on `?room=` / `?spectate=` / `?play=1`
 *     deep-links, persists client entry per session via `enterArena`, and supports `returnToLanding`).
 *  2. Redesigned Editorial Landing Page (`DesktopLandingPage`, `LandingNavbar`, `LandingHero`,
 *     `LandingTelemetryStrip`, `LandingCombatModes`, `LandingRulesSandbox`, `LandingSecurityMatrix`,
 *     `LandingArenaRadar`, `LandingFooter`, `LandingQrModal`, `landing.css`) — zero emojis,
 *     zero `DARK_FIRST` utilities, zero `text-[Npx]`, `Ludo3077Emblem` brand mark intact.
 *  3. High-Breathing-Room Desktop Client (`DesktopAppShell`, `DesktopNavRail`, `DesktopTopBar`,
 *     `QueueStatusPill`, `DesktopPlayCenter` single 420px dock with `Online`/`Squad`/`Practice` tabs,
 *     frameless `DesktopArenaShowcase`, widescreen workspaces, docked `SpectatorHUD`, and 100%
 *     preserved `< 1024px` mobile branch).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname ?? __dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

const DESKTOP_COMPONENTS = [
    'apps/web/app/components/desktop/DesktopAccountMenu.tsx',
    'apps/web/app/components/desktop/DesktopAppShell.tsx',
    'apps/web/app/components/desktop/DesktopTopBar.tsx',
    'apps/web/app/components/desktop/DesktopNavRail.tsx',
    'apps/web/app/components/desktop/QueueStatusPill.tsx',
    'apps/web/app/components/desktop/DesktopSignInModal.tsx',
    'apps/web/app/components/desktop/DesktopArenaShowcase.tsx',
    'apps/web/app/components/desktop/DesktopPlayCenter.tsx',
    'apps/web/app/components/desktop/DesktopSquadStage.tsx',
    'apps/web/app/components/desktop/DesktopOverviewWorkspace.tsx',
    'apps/web/app/components/desktop/PowerArmory.tsx',
    'apps/web/app/components/desktop/CommandDeckShell.tsx',
    'apps/web/app/components/desktop/CommandDeckConsole.tsx',
    'apps/web/app/components/desktop/CommandDeckRightWing.tsx',
] as const;

const CHARACTER_STAGE_FILES = [
    'apps/web/app/components/desktop/character/characterVisuals.ts',
    'apps/web/app/components/desktop/character/useCharacterReactionEngine.ts',
    'apps/web/app/components/desktop/character/CharacterActorRig.tsx',
    'apps/web/app/components/desktop/character/CharacterQuickThrowBar.tsx',
    'apps/web/app/components/desktop/character/CharacterHexPodiumSvg.tsx',
    'apps/web/app/components/desktop/character/CharacterHoloPodium.tsx',
    'apps/web/app/components/desktop/character/CharacterFlankTotem.tsx',
    'apps/web/app/components/desktop/character/CharacterSocialCallout.tsx',
    'apps/web/app/components/desktop/character/DuelCommanderRig.tsx',
    'apps/web/app/components/desktop/character/DuelVsTetherSvg.tsx',
    'apps/web/app/components/desktop/character/DesktopCharacterStage.tsx',
] as const;

const SHOWCASE_STAGE_FILES = [
    'apps/web/app/components/desktop/showcase/showcaseTypes.ts',
    'apps/web/app/components/desktop/showcase/BoardRadarOverlay.tsx',
    'apps/web/app/components/desktop/showcase/BoardCornerSeatsOverlay.tsx',
    'apps/web/app/components/desktop/showcase/Showcase3DInspectorLayer.tsx',
    'apps/web/app/components/desktop/showcase/ShowcaseTrainingBanner.tsx',
    'apps/web/app/components/desktop/showcase/LiveTableCommsBar.tsx',
    'apps/web/app/components/desktop/showcase/TableSettingOverlay.tsx',
] as const;

const LANDING_COMPONENTS = [
    'apps/web/app/components/landing/DesktopLandingPage.tsx',
    'apps/web/app/components/landing/LandingNavbar.tsx',
    'apps/web/app/components/landing/LandingHero.tsx',
    'apps/web/app/components/landing/LandingTelemetryStrip.tsx',
    'apps/web/app/components/landing/LandingCombatModes.tsx',
    'apps/web/app/components/landing/LandingRulesSandbox.tsx',
    'apps/web/app/components/landing/LandingSecurityMatrix.tsx',
    'apps/web/app/components/landing/LandingArenaRadar.tsx',
    'apps/web/app/components/landing/LandingFooter.tsx',
    'apps/web/app/components/landing/LandingQrModal.tsx',
] as const;

const DARK_FIRST_RE =
    /\btext-white\b|\bbg-white\/|\bborder-white\/|\bdivide-white\/|\bring-white\/|\btext-cyan-[0-9]|\btext-amber-[0-9]|\btext-green-[0-9]|\btext-red-[0-9]|\btext-emerald-[0-9]/;

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

describe('Desktop Landing Page & Desktop Client v3', () => {
    it('Landing-First Entry Flow: opens DesktopLandingPage on fresh / and bypasses on deep-links', () => {
        const gateSrc = read('apps/web/hooks/useDesktopLandingGate.ts');
        assert.match(gateSrc, /function shouldShowDesktopLanding\(\):\s*boolean/);
        assert.match(gateSrc, /params\.has\('room'\)/);
        assert.match(gateSrc, /params\.has\('spectate'\)/);
        assert.match(gateSrc, /SESSION_ENTERED_KEY/);
        for (const mode of ['classic', 'power', 'quicky', 'snakes', 'ctf']) {
            assert.match(gateSrc, new RegExp(`'${mode}'`), `ArenaLaunchConfig must support ${mode}`);
        }

        const pageSrc = read('apps/web/app/page.tsx');
        assert.match(pageSrc, /isDesktop && showLanding && appState === 'dashboard'/);
        assert.match(pageSrc, /<DesktopLandingPage/);
        assert.match(pageSrc, /onEnterArena=\{enterArena\}/);
        assert.match(pageSrc, /onReturnToLanding=\{returnToLanding\}/);
        assert.match(pageSrc, /<DesktopAppShell/);
        assert.match(pageSrc, /<DesktopPlayCenter/);

        // Rule 4 compliance: neither Landing nor Desktop Client auto-accepts ToS
        for (const rel of [
            ...LANDING_COMPONENTS,
            'apps/web/app/components/desktop/DesktopAppShell.tsx',
            'apps/web/app/components/desktop/DesktopPlayCenter.tsx',
            'apps/web/app/components/desktop/DesktopSignInModal.tsx',
        ]) {
            assert.doesNotMatch(read(rel), /\bacceptTos\s*\(/, `${rel} must never auto-accept ToS`);
        }
    });

    it('Editorial Landing Page: enforces semantic tokens, zero emojis, Ludo3077Emblem, and 5-mode blueprint stage', () => {
        const navSrc = read('apps/web/app/components/landing/LandingNavbar.tsx');
        assert.match(navSrc, /<Ludo3077Emblem/);
        assert.match(navSrc, /Launch Client/);

        const heroSrc = read('apps/web/app/components/landing/LandingHero.tsx');
        assert.match(heroSrc, /Play in Browser/);
        assert.match(heroSrc, /Practice vs AI/);
        assert.match(heroSrc, /<DesktopArenaShowcase/);

        const modesSrc = read('apps/web/app/components/landing/LandingCombatModes.tsx');
        assert.match(modesSrc, /role="tablist"/);
        assert.match(modesSrc, /<ModeBlueprintSvg/);

        const landingCss = read('apps/web/app/styles/landing.css');
        assert.match(landingCss, /--radius-xl:\s*10px/);
        assert.match(landingCss, /:not\(\.motion-force-full\)/);
    });

    it('Desktop Client v3 & Dynamic Character Stage: enforces Plans A/B/C, retired Left Wing, and zero clutter', () => {
        assert.equal(existsSync(join(root, 'apps/web/app/components/desktop/CommandDeckHeader.tsx')), false);
        assert.equal(existsSync(join(root, 'apps/web/app/components/desktop/DesktopLobbyHub.tsx')), false);
        assert.equal(existsSync(join(root, 'apps/web/app/components/desktop/CommandDeckLeftWing.tsx')), false);

        const actualDesktopFiles = readdirSync(join(root, 'apps/web/app/components/desktop'))
            .filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'))
            .map((f) => `apps/web/app/components/desktop/${f}`)
            .sort();
        assert.deepEqual(actualDesktopFiles, [...DESKTOP_COMPONENTS].sort());

        const actualCharacterFiles = readdirSync(join(root, 'apps/web/app/components/desktop/character'))
            .filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'))
            .map((f) => `apps/web/app/components/desktop/character/${f}`)
            .sort();
        assert.deepEqual(actualCharacterFiles, [...CHARACTER_STAGE_FILES].sort());

        const actualShowcaseFiles = readdirSync(join(root, 'apps/web/app/components/desktop/showcase'))
            .filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'))
            .map((f) => `apps/web/app/components/desktop/showcase/${f}`)
            .sort();
        assert.deepEqual(actualShowcaseFiles, [...SHOWCASE_STAGE_FILES].sort());

        for (const rel of [
            ...DESKTOP_COMPONENTS,
            ...CHARACTER_STAGE_FILES,
            ...SHOWCASE_STAGE_FILES,
            ...LANDING_COMPONENTS,
            'apps/web/app/components/DesktopSignInPanel.tsx',
            'apps/web/hooks/MatchQueueContext.tsx',
            'apps/web/hooks/useRoomAnnounce.ts',
        ]) {
            const src = read(rel);
            assert.doesNotMatch(src, DARK_FIRST_RE, `${rel} must use semantic CSS tokens instead of DARK_FIRST utilities`);
            assert.doesNotMatch(src, /text-\[\d+px\]/, `${rel} must use standard type scale instead of arbitrary text-[Npx]`);
            assert.doesNotMatch(src, EMOJI_RE, `${rel} must use duotone vector icons instead of Unicode emojis`);
            assert.doesNotMatch(src, /@3077\/server/, `${rel} must never import @3077/server`);
            assert.doesNotMatch(src, /<HudCornerTicks/, `${rel} must stay free of HudCornerTicks bracket clutter`);
        }

        const signInModalSrc = read('apps/web/app/components/desktop/DesktopSignInModal.tsx');
        assert.match(signInModalSrc, /<DesktopSignInPanel/);
        assert.doesNotMatch(signInModalSrc, /<WalletConnectCard/);

        const signInPanelSrc = read('apps/web/app/components/DesktopSignInPanel.tsx');
        assert.match(signInPanelSrc, /desktop-signin-shell/);
        assert.match(signInPanelSrc, /Continue with In-Game Wallet/);
        assert.match(signInPanelSrc, /desktopEmbedded/);
        assert.match(signInPanelSrc, /Continue as Guest/);
        assert.match(signInPanelSrc, /useState\(false\)/);

        const visualsSrc = read('apps/web/app/components/desktop/character/characterVisuals.ts');
        assert.match(visualsSrc, /theme === 'light'/);
        assert.match(visualsSrc, /'plan-c-1v1-commander'/);
        assert.match(visualsSrc, /'plan-a-holo-hex'/);
        assert.match(visualsSrc, /'plan-b-totem'/);
        assert.match(visualsSrc, /resolveMatchCharacterVisuals/);

        const rigSrc = read('apps/web/app/components/desktop/character/CharacterActorRig.tsx');
        assert.match(rigSrc, /useReducedMotion/);
        assert.match(rigSrc, /prefersReducedMotion/);
        assert.match(rigSrc, /character-cutout-mirrored/);
        assert.match(rigSrc, /character-ai-crest/);

        const stageSrc = read('apps/web/app/components/desktop/character/DesktopCharacterStage.tsx');
        assert.match(stageSrc, /visibilitychange/);
        assert.match(stageSrc, /leftFlankWidth >= 196/);
        assert.match(stageSrc, /<DuelVsTetherSvg/);
        assert.match(stageSrc, /<BoardProjectileLayer/);

        const tokensCss = read('apps/web/app/styles/tokens.css');
        assert.match(tokensCss, /--ai-crest-bg:/);
        assert.match(tokensCss, /--seat-blue:/);

        const showcaseSrc = read('apps/web/app/components/desktop/DesktopArenaShowcase.tsx');
        assert.match(showcaseSrc, /<BoardGrid/);
        assert.match(showcaseSrc, /<HomeBlock/);
        assert.match(showcaseSrc, /<BoardTokens/);
        assert.match(showcaseSrc, /<SnakesBoard/);
        assert.match(showcaseSrc, /resolveBoardVariant/);
        assert.match(showcaseSrc, /3D Tilt/);
        assert.match(showcaseSrc, /Top-Down/);

        const playSrc = read('apps/web/app/components/desktop/DesktopPlayCenter.tsx');
        assert.match(playSrc, /<DesktopArenaShowcase/);
        assert.match(playSrc, /role="tablist"/);
        for (const tab of ['online', 'squad', 'practice']) {
            assert.match(playSrc, new RegExp(`'${tab}'`));
        }

        const cssSrc = read('apps/web/app/styles/desktop.css');
        assert.match(cssSrc, /--radius-xl:\s*10px/);
        assert.match(cssSrc, /--desktop-board-max:\s*680px/);
        assert.match(cssSrc, /\.character-idle-breathe/);
        assert.match(cssSrc, /animation-play-state:\s*paused/);
        assert.match(cssSrc, /grid-template-columns:\s*minmax\(0,\s*1fr\)\s*420px/);
        assert.match(cssSrc, /\.arena-3d-board-plane/);
        assert.match(cssSrc, /prefers-reduced-motion:\s*reduce/);
        assert.match(cssSrc, /:not\(\.motion-force-full\)/);
        assert.doesNotMatch(cssSrc, /will-change\s*:/);
    });

    it('Phase 3 & 4: wires widescreen panel workspaces, right drawers, docked SpectatorHUD, and preserves mobile branch', () => {
        const shellSrc = read('apps/web/app/components/GamePanelShell.tsx');
        assert.match(shellSrc, /export function DesktopPanelModeProvider/);
        assert.match(shellSrc, /resolvedDesktopMode === ['"]workspace['"]/);
        assert.match(shellSrc, /resolvedDesktopMode === ['"]drawer['"]/);

        const specSrc = read('apps/web/app/components/SpectatorHUD.tsx');
        assert.match(specSrc, /variant\?:\s*'overlay'\s*\|\s*'docked'/);
        assert.match(specSrc, /const isDocked = variant === 'docked'/);

        const boardSrc = read('apps/web/app/components/Board.tsx');
        assert.match(boardSrc, /stageFeed=\{\{/);
        assert.match(boardSrc, /<PlayerRow/);

        const pageSrc = read('apps/web/app/page.tsx');
        assert.match(pageSrc, /variant="docked"/);
        assert.match(pageSrc, /<HeaderNavPanel/);
        assert.match(pageSrc, /<GameLobby/);
        assert.match(pageSrc, /<FooterNavPanel/);
        assert.match(pageSrc, /<LandscapeGuard/);
    });

    it('Hub Workspaces Redesign: verifies Live Arena, Rankings, Clan Syndicate & Armory Market widescreen upgrades', () => {
        // Shared workspace header deduplication + offline accent bleed reset
        assert.match(read('apps/web/app/components/GamePanelShell.tsx'), /hideWorkspaceHeader\?:\s*boolean/);
        assert.match(read('apps/web/app/components/desktop/DesktopAppShell.tsx'), /setDeployModeTheme\('arena'\)/);

        // Live Arena: Featured match hero, 2-col room cards, real PilotAvatar, fixed comms composer
        assert.match(read('apps/web/app/components/ArenaPanel.tsx'), /hideWorkspaceHeader=\{isDesktop\}/);
        const dirSrc = read('apps/web/app/components/LiveArenaDirectory.tsx');
        assert.match(dirSrc, /desktopLayout="featured"/);
        assert.match(dirSrc, /grid-cols-1 lg:grid-cols-2/);
        const cardSrc = read('apps/web/app/components/arena/ArenaRoomCard.tsx');
        assert.match(cardSrc, /desktopLayout\?:\s*['"]card['"]\s*\|\s*['"]featured['"]/);
        assert.match(cardSrc, /<PilotAvatar/);
        const feedSrc = read('apps/web/app/components/activity/UnifiedBroadcastFeed.tsx');
        assert.match(feedSrc, /<PilotAvatar/);
        assert.match(feedSrc, /border-t border-line-soft shrink-0/);

        // Global Rankings: Season YYYY · QN fix, 6-col table, Season Tier Ladder
        const rankSrc = read('apps/web/app/components/RankingsPanel.tsx');
        assert.match(rankSrc, /hideWorkspaceHeader=\{isDesktop\}/);
        assert.match(rankSrc, /Season \$\{now\.getFullYear\(\)\} · Q\$\{quarter \+ 1\}/);
        assert.doesNotMatch(rankSrc, /S\{seasonId\}/);
        assert.match(rankSrc, /Season Tier Ladder/);
        assert.match(rankSrc, /scaleX\(/);

        // Clan Syndicate: Compact hero, single underline nav, desktopBento, sidebarCompact Hall
        const clanSrc = read('apps/web/app/components/ClanPanel.tsx');
        assert.match(clanSrc, /hideWorkspaceHeader=\{isDesktop\}/);
        assert.match(clanSrc, /desktopBento=\{useBento\}/);
        assert.match(clanSrc, /sidebarCompact/);
        assert.match(read('apps/web/app/components/clan/ClanDossierContent.tsx'), /desktopBento\?:\s*boolean/);
        assert.match(read('apps/web/app/components/clan/ClanHallTab.tsx'), /sidebarCompact\?:\s*boolean/);

        // Armory Market: 2-row header, octagonal board ThemeSwatch, LoadoutCompositePreview, Complete Set spacing fix
        const marketSrc = read('apps/web/app/components/MarketplacePanel.tsx');
        assert.match(marketSrc, /hideWorkspaceHeader=\{isDesktop\}/);
        assert.match(marketSrc, /<LoadoutCompositePreview/);
        const browseSrc = read('apps/web/app/components/marketplace/MarketplaceBrowseView.tsx');
        assert.match(browseSrc, /Complete Set · /);
        assert.match(browseSrc, /isDesktop\?:\s*boolean/);
        const previewSrc = read('apps/web/app/components/marketplace/ItemPreviews.tsx');
        assert.match(previewSrc, /BOARD_PALETTES/);
        assert.match(previewSrc, /export const LoadoutCompositePreview/);

        // Hygiene across redesigned hub components
        for (const rel of [
            'apps/web/app/components/LiveArenaDirectory.tsx',
            'apps/web/app/components/arena/ArenaRoomCard.tsx',
            'apps/web/app/components/RankingsPanel.tsx',
            'apps/web/app/components/ClanPanel.tsx',
            'apps/web/app/components/clan/ClanDossierContent.tsx',
            'apps/web/app/components/clan/ClanHallTab.tsx',
            'apps/web/app/components/clan/ClanDiscoverView.tsx',
            'apps/web/app/components/marketplace/MarketplaceBrowseView.tsx',
            'apps/web/app/components/marketplace/MarketplaceInspectView.tsx',
            'apps/web/app/components/marketplace/ItemPreviews.tsx',
            'apps/web/app/components/MissionPanel.tsx',
            'apps/web/app/components/MissionCard.tsx',
            'apps/web/app/components/OnboardingPanel.tsx',
            'apps/web/app/components/MessagesPanel.tsx',
            'apps/web/app/components/BurnFeed.tsx',
            'apps/web/app/components/BurnPanel.tsx',
            'apps/web/app/components/activity/UnifiedBroadcastFeed.tsx',
            'apps/web/app/components/PanelTabs.tsx',
            'apps/web/app/components/SpectatorHUD.tsx',
            'apps/web/app/components/SettingsPanel.tsx',
            'apps/web/app/components/UserProfilePanel.tsx',
        ]) {
            const src = read(rel);
            assert.doesNotMatch(src, DARK_FIRST_RE, `${rel} must not use DARK_FIRST utilities`);
            assert.doesNotMatch(src, /text-\[\d+px\]/, `${rel} must not use arbitrary text-[Npx]`);
            assert.doesNotMatch(src, EMOJI_RE, `${rel} must not contain Unicode emojis`);
            assert.doesNotMatch(src, /\bacceptTos\s*\(/, `${rel} must never auto-accept ToS`);
        }
    });

    it('Desktop UI Panels Audit Hardening: verifies Missions v7, drawer shell unification, compliance gates, and z-index hierarchy', () => {
        const missionSrc = read('apps/web/app/components/MissionPanel.tsx');
        assert.match(missionSrc, /hideWorkspaceHeader=\{isDesktop\}/);
        assert.match(missionSrc, /MissionResetTimer/);
        assert.match(missionSrc, /useIsDesktop/);

        const msgSrc = read('apps/web/app/components/MessagesPanel.tsx');
        assert.match(msgSrc, /<GamePanelShell/);

        const marketSrc = read('apps/web/app/components/MarketplacePanel.tsx');
        assert.match(marketSrc, /useComplianceConsent/);
        assert.match(marketSrc, /<ComplianceGateModal/);

        const launchSrc = read('apps/web/hooks/useLobbyLaunch.ts');
        assert.match(launchSrc, /handleCreateAndHostTeamUp/);

        const profileModalSrc = read('apps/web/app/components/PublicProfileModal.tsx');
        assert.match(profileModalSrc, /useCurrentUser/);
        assert.match(profileModalSrc, /z-\[1090\]/);
        assert.match(profileModalSrc, /z-\[1100\]/);

        const overviewSrc = read('apps/web/app/components/desktop/DesktopOverviewWorkspace.tsx');
        assert.match(overviewSrc, /desktop-editorial-surface/);
        assert.match(read('apps/web/app/styles/landing.css'), /\.desktop-editorial-surface h1/);
    });

    it('Desktop Play Tab Upgrade: verifies Living Training Board, launch-only 3D-to-Top-Down, Radiant Power Tiles, Live Squad Board, Online Radar, and Clean Match Avatar Bubbles', () => {
        // Phase 1: 3D Orbit default -> launch-only Top-Down + Living Training Board + Interactive Tile Inspector
        const showcaseSrc = read('apps/web/app/components/desktop/DesktopArenaShowcase.tsx');
        assert.match(showcaseSrc, /useState<ShowcaseViewMode>\(\(\)\s*=>[\s\S]*?'3d'/);
        assert.match(showcaseSrc, /interactionSignal\?:\s*number/);
        assert.match(showcaseSrc, /setViewMode\('top'\)/);
        assert.match(showcaseSrc, /TRAINING_TIPS_BY_MODE/);
        assert.match(showcaseSrc, /executeTrainingStep/);
        assert.match(showcaseSrc, /<ShowcaseTrainingBanner/);
        assert.match(showcaseSrc, /<Showcase3DInspectorLayer/);
        assert.match(showcaseSrc, /<BoardRadarOverlay/);
        assert.match(showcaseSrc, /<BoardCornerSeatsOverlay/);
        assert.match(showcaseSrc, /<LiveTableCommsBar/);
        assert.match(showcaseSrc, /<TableSettingOverlay/);
        assert.match(showcaseSrc, /<BoardProjectileLayer/);
        assert.match(showcaseSrc, /arena-3d-slab-extrusion/);

        const seatsSrc = read('apps/web/app/components/desktop/showcase/BoardCornerSeatsOverlay.tsx');
        assert.match(seatsSrc, /arena-seat-speech-bubble/);

        const commsSrc = read('apps/web/app/components/desktop/showcase/LiveTableCommsBar.tsx');
        assert.match(commsSrc, /desktop-table-comms-pill/);

        // Radiant Power Tile Landmark (BoardGrid + board.css)
        const gridSrc = read('apps/web/app/components/BoardGrid.tsx');
        assert.match(gridSrc, /board-cell-power/);
        assert.match(gridSrc, /mystery-power-pulse/);
        const boardCss = read('apps/web/app/styles/board.css');
        assert.match(boardCss, /\.board-cell-power/);
        assert.match(boardCss, /\.mystery-power-pulse/);

        // Clean Desktop Match Board (no duplicate board chat/emote relay) + Full-Text Avatar Callout & Hero Emotes
        const boardSrc = read('apps/web/app/components/Board.tsx');
        assert.match(boardSrc, /chatBubbles=\{isDesktopDeck \? \[\] : chatBubbles\}/);
        assert.match(boardSrc, /emoteFloats=\{isDesktopDeck \? \[\] : emoteFloats\}/);
        for (const rigRel of [
            'apps/web/app/components/desktop/character/CharacterHoloPodium.tsx',
            'apps/web/app/components/desktop/character/CharacterFlankTotem.tsx',
            'apps/web/app/components/desktop/character/DuelCommanderRig.tsx',
        ]) {
            assert.match(read(rigRel), /<CharacterSocialCallout/, `${rigRel} must render CharacterSocialCallout`);
        }

        // Phase 2: Live Squad Board + Host Room Console + Free-Entry-Only Turn Timer & Bot Fill
        const squadSrc = read('apps/web/app/components/desktop/DesktopSquadStage.tsx');
        assert.match(squadSrc, /FREE_TURN_TIMERS/);
        assert.match(squadSrc, /updateFreeRoomSettings/);
        assert.match(squadSrc, /fillEmptySeatsWithBots/);
        assert.match(squadSrc, /updateLobbyPrivacy/);
        assert.match(squadSrc, /onLaunchAction\?:\s*\(\)\s*=>\s*void/);
        assert.match(squadSrc, /Broadcast Arena|Public & Broadcast/);

        const optionsApiSrc = read('apps/web/app/api/lobby/options/route.ts');
        assert.match(optionsApiSrc, /FREE_MODE_ONLY/);
        assert.match(optionsApiSrc, /turnTimerSecs/);

        const fillBotsApiSrc = read('apps/web/app/api/lobby/fill-bots/route.ts');
        assert.match(fillBotsApiSrc, /BOT_FILL_FREE_ONLY/);
        assert.match(fillBotsApiSrc, /seat_kind:\s*'bot'/);

        const matchRoomSrc = read('apps/web/src/room/MatchRoomCore.ts');
        assert.match(matchRoomSrc, /this\.state\.turnTimerSecs/);
        assert.match(matchRoomSrc, /isFreeEntry/);

        // Phase 3: Online Radar + Live Matched Seating + 5-second Table Lock-In beat + Launch-Only Top-Down
        const queueSrc = read('apps/web/hooks/MatchQueueContext.tsx');
        assert.match(queueSrc, /TABLE_LOCK_IN_SECS\s*=\s*5/);
        assert.match(queueSrc, /enterMatchedTableNow/);
        assert.match(queueSrc, /matchedPlayers/);

        const playSrc = read('apps/web/app/components/desktop/DesktopPlayCenter.tsx');
        assert.match(playSrc, /useRoomAnnounce/);
        assert.match(playSrc, /<InvitePopupSheet/);
        assert.doesNotMatch(playSrc, /<SquadCommsSheet/);
        assert.doesNotMatch(playSrc, /onClickCapture=/);
        assert.match(playSrc, /settingNotice=\{settingNotice\}/);
        assert.match(playSrc, /interactionSignal=\{boardInteractionSeq\}/);
        assert.match(playSrc, /onLaunchAction=\{triggerBoardInteraction\}/);
        assert.match(playSrc, /Enter Now/);
    });

    it('Desktop Panels Phase 1 & 2: verifies Account Popover Menu, Widescreen Modal Shell, Split-Pane Settings, and Full-Stage Profile Workspace', () => {
        const shellSrc = read('apps/web/app/components/GamePanelShell.tsx');
        assert.match(shellSrc, /resolvedDesktopMode === ['"]modal['"]/);
        assert.match(shellSrc, /desktop-modal-backdrop/);
        assert.match(shellSrc, /desktop-modal-sheet/);

        const topBarSrc = read('apps/web/app/components/desktop/DesktopTopBar.tsx');
        assert.match(topBarSrc, /<DesktopAccountMenu/);
        assert.match(topBarSrc, /aria-haspopup="menu"/);
        assert.match(topBarSrc, /profile:\s*'Pilot Dossier'/);
        assert.doesNotMatch(topBarSrc, /onClick=\{\(\) => onToggleDrawer\('profile'\)\}/);

        const accountMenuSrc = read('apps/web/app/components/desktop/DesktopAccountMenu.tsx');
        assert.match(accountMenuSrc, /desktop-account-popover/);
        assert.match(accountMenuSrc, /My Profile &amp; Stats/);
        assert.match(accountMenuSrc, /Match History/);
        assert.match(accountMenuSrc, /Wallet &amp; Match Vault/);
        assert.match(accountMenuSrc, /Settings &amp; Security/);
        assert.match(accountMenuSrc, /Sign Out/);

        const settingsSrc = read('apps/web/app/components/SettingsPanel.tsx');
        assert.match(settingsSrc, /useIsDesktop/);
        assert.match(settingsSrc, /desktop-settings-split/);
        assert.match(settingsSrc, /desktop-settings-rail/);

        const profileSrc = read('apps/web/app/components/UserProfilePanel.tsx');
        assert.match(profileSrc, /useIsDesktop/);
        assert.match(profileSrc, /hideWorkspaceHeader=\{isDesktop\}/);
        assert.match(profileSrc, /desktop-profile-hero/);
        assert.match(profileSrc, /initialTab\?:\s*ProfileTab/);

        const pageSrc = read('apps/web/app/page.tsx');
        assert.match(pageSrc, /DesktopPanelModeProvider mode="modal"/);
        assert.match(pageSrc, /desktopWorkspace === 'profile'/);
        assert.match(pageSrc, /onOpenProfileWorkspace=\{handleOpenDesktopProfile\}/);

        const cssSrc = read('apps/web/app/styles/desktop.css');
        assert.match(cssSrc, /\.desktop-modal-sheet/);
        assert.match(cssSrc, /\.desktop-account-popover/);
        assert.match(cssSrc, /\.desktop-settings-split/);
        assert.match(cssSrc, /\.desktop-profile-hero/);
    });

    it('Desktop Panels Phase 3 & 4: verifies Split-Pane Wallet Vault Modal, Dedicated Desktop Friends Modal, 2-Pane Messages Drawer, and Widescreen Dossier Modals', () => {
        const shellSrc = read('apps/web/app/components/GamePanelShell.tsx');
        assert.match(shellSrc, /drawerWidthPx\?:\s*number/);

        const walletSrc = read('apps/web/app/components/WalletPanel.tsx');
        assert.match(walletSrc, /desktopMode="modal"/);
        assert.match(walletSrc, /desktop-wallet-split/);
        assert.match(walletSrc, /desktop-wallet-rail/);
        assert.match(walletSrc, /<BurnFeed/);

        const friendsSrc = read('apps/web/app/components/FriendsPanel.tsx');
        assert.match(friendsSrc, /useIsDesktop/);
        assert.doesNotMatch(friendsSrc, /desktopMode="modal"/);
        assert.doesNotMatch(friendsSrc, /maxWidthPx=\{920\}/);
        assert.match(friendsSrc, /desktop-friends-split/);
        assert.match(friendsSrc, /desktop-friends-rail/);
        assert.match(friendsSrc, /Discover Pilots/);
        assert.match(friendsSrc, /grid-cols-2/);

        const messagesSrc = read('apps/web/app/components/MessagesPanel.tsx');
        assert.match(messagesSrc, /useIsDesktop/);
        assert.match(messagesSrc, /desktopMode="drawer"/);
        assert.match(messagesSrc, /drawerWidthPx=\{isDualPaneOpen \? 780 : 380\}/);
        assert.match(messagesSrc, /desktop-dm-split/);
        assert.match(messagesSrc, /desktop-dm-left/);
        assert.match(messagesSrc, /desktop-dm-right/);
        assert.match(messagesSrc, /useState<'messages' \| 'notifications'>\('messages'\)/);
        assert.ok(
            messagesSrc.indexOf("value: 'messages'") < messagesSrc.indexOf("value: 'notifications'"),
            'Messages tab must appear 1st before Notifications',
        );

        const pubProfileSrc = read('apps/web/app/components/PublicProfileModal.tsx');
        assert.match(pubProfileSrc, /useIsDesktop/);
        assert.match(pubProfileSrc, /max-w-\[820px\]/);

        const clanProfileSrc = read('apps/web/app/components/ClanProfileModal.tsx');
        assert.match(clanProfileSrc, /useIsDesktop/);
        assert.match(clanProfileSrc, /desktopBento=\{isDesktop\}/);
        assert.match(clanProfileSrc, /max-w-4xl/);

        const pageSrc = read('apps/web/app/page.tsx');
        assert.match(pageSrc, /key="desktop-friends"/);
        assert.match(pageSrc, /key="desktop-messages"/);
        assert.match(pageSrc, /desktopWorkspace === 'friends'/);
        assert.match(pageSrc, /desktopWorkspace === 'settings'/);
        assert.doesNotMatch(pageSrc, /DesktopSocialHub/);

        const cssSrc = read('apps/web/app/styles/desktop.css');
        assert.match(cssSrc, /\.desktop-wallet-split/);
        assert.match(cssSrc, /\.desktop-dm-split/);
        assert.match(cssSrc, /\.desktop-friends-split/);
    });

    it('Desktop UX Review Hardening: verifies Home icon above Play, active-queue confirm, rail A11y, RejoinMatchModal z-1150, overlay rail, and Hybrid B+A+D Play Card', () => {
        // NB 1 + P1: HomeBaseIcon above Play + explicit accessible names + active queue/squad confirmation
        const iconsSrc = read('apps/web/app/components/icons.tsx');
        assert.match(iconsSrc, /export const HomeBaseIcon/);

        const railSrc = read('apps/web/app/components/desktop/DesktopNavRail.tsx');
        assert.match(railSrc, /<HomeBaseIcon/);
        assert.match(railSrc, /aria-label="Home — Return to Landing Page"/);
        assert.match(railSrc, /aria-label="Overview and Rules"/);
        assert.match(railSrc, /aria-label="Friends and Squads"/);
        assert.match(railSrc, /aria-label="Settings"/);
        assert.match(railSrc, /aria-current=\{isOverviewActive \? 'page' : undefined\}/);
        assert.match(railSrc, /home-leave-queue-dialog/);
        assert.match(railSrc, /Cancel & Go Home/);
        assert.ok(
            railSrc.indexOf('<HomeBaseIcon') < railSrc.indexOf('PRIMARY_ITEMS.map'),
            'Home icon must render directly above Play in DesktopNavRail',
        );

        // P0: RejoinMatchModal portal + z-[1150] + dialog semantics + zero DARK_FIRST utilities
        const rejoinSrc = read('apps/web/app/components/RejoinMatchModal.tsx');
        assert.match(rejoinSrc, /createPortal/);
        assert.match(rejoinSrc, /z-\[1150\]/);
        assert.match(rejoinSrc, /role="dialog"/);
        assert.match(rejoinSrc, /aria-modal="true"/);
        assert.doesNotMatch(rejoinSrc, DARK_FIRST_RE, 'RejoinMatchModal must use semantic tokens');

        // P0 + P1: page.tsx auto-closes drawers on match entry & routes Home in-match via QuitMatchDialog
        const pageSrc = read('apps/web/app/page.tsx');
        assert.match(pageSrc, /handleDesktopReturnToLanding/);
        assert.match(pageSrc, /setPendingQuitWorkspace\('landing'\)/);
        assert.match(pageSrc, /if \(appState === 'game' \|\| appState === 'spectating'\)/);

        // NB 2 + P2 + P3 + Option 1: Stacked Play Card (stable height, Free..1M detent ruler + 3M/5M/10M expander, Live Net Payout Ticket after 5% house + 2% burn, Practice-only AI Tier)
        const playSrc = read('apps/web/app/components/desktop/DesktopPlayCenter.tsx');
        assert.match(playSrc, /desktop-play-tier-setup/);
        assert.match(playSrc, /desktop-play-tier-economy/);
        assert.match(playSrc, /desktop-play-tier-footer/);
        assert.match(playSrc, /desktop-contract-row/);
        assert.match(playSrc, /desktop-stake-ruler/);
        assert.match(playSrc, /standardStakeTiers\.map/);
        assert.match(playSrc, /desktop-high-stakes-tray/);
        assert.match(playSrc, /desktop-payout-ticket/);
        assert.match(playSrc, /MATCH_HOUSE_FEE_BPS = 500/);
        assert.match(playSrc, /MATCH_BURN_FEE_BPS = 200/);
        assert.match(playSrc, /export function computeNetMatchPayout/);
        assert.match(playSrc, /House \(5%\)/);
        assert.match(playSrc, /Burn \(2%\)/);
        assert.match(playSrc, /YOU WIN/);
        assert.match(playSrc, /AI Tier/);
        assert.match(playSrc, /isPracticeTab \? \(/);

        // P2: compact overlay rail + consistent fixed dock height + 7-stop ruler + Option 1 payout ticket CSS
        const cssSrc = read('apps/web/app/styles/desktop.css');
        assert.match(cssSrc, /\.desktop-rail-overlay-backdrop/);
        assert.match(cssSrc, /\.desktop-play-tier-setup/);
        assert.match(cssSrc, /\.desktop-play-tier-economy/);
        assert.match(cssSrc, /\.desktop-play-tier-footer/);
        assert.match(cssSrc, /height:\s*min\(560px,\s*100%\)/);
        assert.match(cssSrc, /\.desktop-stake-ruler-stops/);
        assert.match(cssSrc, /grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)/);
        assert.match(cssSrc, /\.desktop-high-stakes-tray/);
        assert.match(cssSrc, /\.desktop-payout-ticket/);
        assert.doesNotMatch(cssSrc, /will-change\s*:/);
    });

    it('Hybrid NFT Marketplace (Concept A): verifies All default tab, 5/6-col Cards + List Orderbook views, Left Facet Sidebar, KPI Strip, and collapsible pinned 3D Inspector', () => {
        const panelSrc = read('apps/web/app/components/MarketplacePanel.tsx');
        assert.match(panelSrc, /useState<MarketCategoryFilter>\('all'\)/);
        assert.match(panelSrc, /useState<MarketViewMode>\('cards'\)/);
        assert.match(panelSrc, /const \[inspectorOpen, setInspectorOpen\] = useState\(true\)/);
        assert.match(panelSrc, /desktop-market-inspector/);
        assert.match(panelSrc, /Collapse inspector panel/);
        assert.match(panelSrc, /computeMarketTelemetry/);

        const browseSrc = read('apps/web/app/components/marketplace/MarketplaceBrowseView.tsx');
        assert.match(browseSrc, /desktop-market-sidebar/);
        assert.match(browseSrc, /desktop-market-kpi-strip/);
        assert.match(browseSrc, /desktop-market-grid/);
        assert.match(browseSrc, /desktop-market-table/);
        assert.match(browseSrc, /aria-label="Cards view"/);
        assert.match(browseSrc, /aria-label="List view"/);
        assert.match(browseSrc, /Token Standard/);
        assert.doesNotMatch(browseSrc, DARK_FIRST_RE, 'MarketplaceBrowseView must use semantic tokens');
        assert.doesNotMatch(browseSrc, /text-\[\d+px\]/, 'MarketplaceBrowseView must not use text-[Npx]');

        const inspectSrc = read('apps/web/app/components/marketplace/MarketplaceInspectView.tsx');
        assert.match(inspectSrc, /3D Try-On/);
        assert.match(inspectSrc, /normalizeTokenStandard/);
        assert.doesNotMatch(inspectSrc, DARK_FIRST_RE, 'MarketplaceInspectView must use semantic tokens');
        assert.doesNotMatch(inspectSrc, /text-\[\d+px\]/, 'MarketplaceInspectView must not use text-[Npx]');

        const cssSrc = read('apps/web/app/styles/desktop.css');
        assert.match(cssSrc, /\.desktop-market-sidebar/);
        assert.match(cssSrc, /\.desktop-market-inspector/);
        assert.match(cssSrc, /\.desktop-market-kpi-strip/);
        assert.match(cssSrc, /\.desktop-market-grid/);
        assert.match(cssSrc, /repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
        assert.match(cssSrc, /repeat\(6,\s*minmax\(0,\s*1fr\)\)/);
        assert.match(cssSrc, /\.desktop-market-table/);
    });

    it('Desktop UX Batch 2: verifies instant Overview & jargon-free copy, full-wide Settings/Friends, compact-to-dual DM, icon-only PowerArmory inspect + full-tile safe power icon, and 3077->Daybreak->Retro theme order', () => {
        // 1. Overview static import (instant open) + zero internal/security jargon in player-facing copy
        const pageSrc = read('apps/web/app/page.tsx');
        assert.match(pageSrc, /import DesktopOverviewWorkspace from '\.\/components\/desktop\/DesktopOverviewWorkspace'/);
        for (const rel of [
            'apps/web/app/components/desktop/DesktopOverviewWorkspace.tsx',
            'apps/web/app/components/landing/LandingSecurityMatrix.tsx',
            'apps/web/app/components/landing/LandingRulesSandbox.tsx',
            'apps/web/app/components/landing/LandingHero.tsx',
            'apps/web/app/components/landing/LandingTelemetryStrip.tsx',
        ]) {
            const src = read(rel);
            assert.doesNotMatch(src, /Durable Object/i, `${rel} must not expose Durable Object`);
            assert.doesNotMatch(src, /txSimulator/i, `${rel} must not expose txSimulator`);
            assert.doesNotMatch(src, /@3077\/web3\/txSimulator/, `${rel} must not expose internal web3 path`);
            assert.doesNotMatch(src, /<code[^>]*>@3077\/engine\/core<\/code>/, `${rel} must not expose @3077/engine/core in UI copy`);
            assert.doesNotMatch(src, />@3077\/engine\/core</, `${rel} must not render @3077/engine/core in UI copy`);
        }

        // 2. Full-wide Settings & Friends workspaces in dashboard
        assert.match(pageSrc, /desktopWorkspace === 'friends'/);
        assert.match(pageSrc, /desktopWorkspace === 'settings'/);
        const settingsSrc = read('apps/web/app/components/SettingsPanel.tsx');
        assert.doesNotMatch(settingsSrc, /max-w-\[580px\]/);

        // 3. Icon-only PowerArmory with hover tooltip + click-to-inspect dossier + full-tile safe power icon
        const armorySrc = read('apps/web/app/components/desktop/PowerArmory.tsx');
        assert.match(armorySrc, /power-armory-tooltip/);
        assert.match(armorySrc, /resolvePowerOrbTapAction/);
        assert.match(armorySrc, /<PowerTrackSimulator/);
        assert.doesNotMatch(armorySrc, /shortLabel/);
        const gridSrc = read('apps/web/app/components/BoardGrid.tsx');
        assert.match(gridSrc, /isSafe && !occupiedCells\.has\(`\$\{row\}-\$\{col\}`\) && !mysteryPower/);
        const boardCss = read('apps/web/app/styles/board.css');
        assert.match(boardCss, /\.mystery-upright\s*\{[\s\S]*?position:\s*absolute;/);

        // 4. Canonical theme order: 3077 -> Daybreak ('light') -> Retro ('retro')
        for (const rel of [
            'apps/web/app/components/SettingsPanel.tsx',
            'apps/web/app/components/FirstRunSetupPanel.tsx',
        ]) {
            const src = read(rel);
            const i3077 = src.indexOf("value: '3077'");
            const iLight = src.indexOf("value: 'light'");
            const iRetro = src.indexOf("value: 'retro'");
            assert.ok(i3077 >= 0 && iLight > i3077 && iRetro > iLight, `${rel} theme order must be 3077 -> Daybreak -> Retro`);
        }
        const nudgeSrc = read('apps/web/app/components/ThemeNudge.tsx');
        assert.ok(
            nudgeSrc.indexOf('pick("3077")') < nudgeSrc.indexOf('pick("light")') &&
                nudgeSrc.indexOf('pick("light")') < nudgeSrc.indexOf('pick("retro")'),
            'ThemeNudge order must be 3077 -> Daybreak -> Retro',
        );
        for (const rel of [
            'apps/web/app/components/desktop/DesktopTopBar.tsx',
            'apps/web/app/components/landing/LandingNavbar.tsx',
        ]) {
            const src = read(rel);
            assert.match(src, /preferences\.theme === '3077'\s*\?\s*'light'\s*:\s*preferences\.theme === 'light'\s*\?\s*'retro'\s*:\s*'3077'/);
        }
    });

    it('Pipeline 2 Milestone 1: single-seat desktop 3D runtime contracts, non-drifting slot anchor, Rocketbox pilot metadata, and zero motion violations', () => {
        const avatarsSrc = read('packages/protocol/src/avatars.ts');
        assert.match(avatarsSrc, /export interface Avatar3DModelDef/);
        assert.match(avatarsSrc, /export function resolveAvatar3DModelUrl/);
        assert.match(avatarsSrc, /Rocketbox Male_Adult_01/);
        assert.match(avatarsSrc, /Rocketbox Female_Adult_01/);
        assert.match(avatarsSrc, /r2:avatars\/3d\/pilot-aegis\/v1\/bust\.glb/);
        assert.match(avatarsSrc, /r2:avatars\/3d\/pilot-aria\/v1\/bust\.glb/);

        const prefsUtils = read('apps/web/lib/preferencesUtils.ts');
        assert.match(prefsUtils, /'ludo-avatars-3d'/);
        const prefsHook = read('apps/web/hooks/usePreferences.ts');
        assert.match(prefsHook, /export type Avatars3dMode = 'auto' \| 'high' \| 'off'/);
        assert.match(prefsHook, /avatars3d:\s*'auto'/);
        const settingsSrc = read('apps/web/app/components/SettingsPanel.tsx');
        assert.match(settingsSrc, /3D Avatars \(Desktop\)/);
        assert.match(settingsSrc, /ludo-avatars-3d/);

        // Milestone 2 4-seat shared renderer & lazy desktop-only mount
        const stageSrc = read('apps/web/app/components/desktop/character/DesktopCharacterStage.tsx');
        assert.match(stageSrc, /<Avatar3DStageProvider/);
        assert.match(stageSrc, /maxActiveSeats=\{4\}/);
        assert.match(stageSrc, /preferences\.avatars3d !== 'off' && !reduced/);

        // Local seat prioritization passed cleanly through all 3 desktop stage rigs
        for (const rel of [
            'apps/web/app/components/desktop/character/CharacterHoloPodium.tsx',
            'apps/web/app/components/desktop/character/CharacterFlankTotem.tsx',
            'apps/web/app/components/desktop/character/DuelCommanderRig.tsx',
        ]) {
            assert.match(read(rel), /isLocal=\{isMe\}/, `${rel} must pass isLocal={isMe} into CharacterActorRig`);
        }

        // Shared renderer correctness invariants (autoClear=false, scissor test, clearDepth, context loss)
        const engineSrc = read('apps/web/app/components/desktop/character/three/Avatar3DStageEngine.ts');
        assert.match(engineSrc, /renderer\.autoClear = false/);
        assert.match(engineSrc, /setScissorTest\(false\)/);
        assert.match(engineSrc, /setScissorTest\(true\)/);
        assert.match(engineSrc, /clearDepth\(\)/);
        assert.match(engineSrc, /webglcontextlost/);
        assert.match(engineSrc, /webglcontextrestored/);
        assert.match(engineSrc, /setSize\(this\.stageWidth, this\.stageHeight, false\)/);

        // Non-transformed slot anchor MUST be a sibling outside actorRef & character-idle-breathe
        const rigSrc = read('apps/web/app/components/desktop/character/CharacterActorRig.tsx');
        const slotIdx = rigSrc.indexOf('data-avatar-3d-slot={color}');
        const actorIdx = rigSrc.indexOf('ref={actorRef}');
        assert.ok(slotIdx > 0 && actorIdx > slotIdx, 'data-avatar-3d-slot must live outside actorRef to avoid GSAP/CSS transform drift');
        assert.match(rigSrc, /if \(!is3DLive\)/);

        // Self-hosted decoders only + defense-in-depth client GLB validation
        const loaderSrc = read('apps/web/app/components/desktop/character/three/Avatar3DAssetLoader.ts');
        assert.match(loaderSrc, /validateGlbBuffer/);
        assert.match(loaderSrc, /setDecoderPath\('\/3d\/draco\/'\)/);
        assert.match(loaderSrc, /setTranscoderPath\('\/3d\/basis\/'\)/);

        // Milestone 3 rollout single source of truth
        assert.match(avatarsSrc, /export const PILOT_3D_READY_IDS/);

        // Milestone 4 Marketplace Avatars tab + lazy 3D Orbit Inspector + profile equip API
        const mktTypes = read('apps/web/app/components/marketplace/marketplaceTypes.tsx');
        assert.match(mktTypes, /'avatars'/);
        assert.match(mktTypes, /avatar-pilot-aegis/);
        assert.match(mktTypes, /avatar-pilot-aria/);
        const mktInspect = read('apps/web/app/components/marketplace/MarketplaceInspectView.tsx');
        assert.match(mktInspect, /LazyAvatar3DInspectorCanvas/);
        assert.match(mktInspect, /3D Orbit Rig/);
        assert.doesNotMatch(mktInspect, DARK_FIRST_RE, 'MarketplaceInspectView must stay semantic-token only');
        const profileApi = read('apps/web/app/api/profile/route.ts');
        assert.match(profileApi, /resolveAvatarDef/);
        const invClient = read('packages/client/src/inventory.ts');
        assert.match(invClient, /'avatar-pilot-aegis'/);
        assert.match(invClient, /'avatar-pilot-aria'/);

        // Milestone 5 Webcam mirroring privacy hard gate (explicit click only, zero CDN fetches)
        const camSrc = read('apps/web/app/components/desktop/character/three/useWebcamFaceTracker.ts');
        assert.match(camSrc, /\/3d\/mediapipe\/wasm/);
        assert.match(camSrc, /\/3d\/mediapipe\/face_landmarker\.task/);
        assert.doesNotMatch(camSrc, /jsdelivr|gstatic|unpkg/i, 'MediaPipe assets must be self-hosted (CSP connect-src self)');
        const firstEffectIdx = camSrc.indexOf('useEffect(');
        const gumIdx = camSrc.indexOf('getUserMedia');
        assert.ok(gumIdx > 0 && (firstEffectIdx < 0 || gumIdx < firstEffectIdx), 'getUserMedia must live strictly inside start() user gesture, never in useEffect');

        // Compositor-only CSS & reduced-motion guards (zero will-change)
        const cssSrc = read('apps/web/app/styles/desktop.css');
        assert.match(cssSrc, /\.character-3d-canvas[\s\S]*?z-index:\s*15;/);
        assert.doesNotMatch(cssSrc, /\.character-flank\s*\{[^}]*z-index:/);
        assert.match(engineSrc, /HemisphereLight/);
        assert.match(engineSrc, /environmentIntensity/);
        assert.match(loaderSrc, /texturedMaterials/);
        const nextCfgSrc = read('apps/web/next.config.ts');
        assert.match(nextCfgSrc, /connect-src\s+'self'\s+blob:/, 'CSP connect-src must allow blob: for GLTFLoader embedded GLB texture decoding');
        assert.match(cssSrc, /\.character-3d-slot/);
        assert.match(cssSrc, /\.character-cutout-fade/);
        assert.match(cssSrc, /\.character-cam-pill/);
        assert.match(cssSrc, /\[data-live-3d='true'\] \.character-idle-breathe/);
        assert.doesNotMatch(cssSrc, /will-change:/);
    });
});
