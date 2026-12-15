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
    'apps/web/app/components/desktop/DesktopAppShell.tsx',
    'apps/web/app/components/desktop/DesktopTopBar.tsx',
    'apps/web/app/components/desktop/DesktopNavRail.tsx',
    'apps/web/app/components/desktop/QueueStatusPill.tsx',
    'apps/web/app/components/desktop/DesktopSignInModal.tsx',
    'apps/web/app/components/desktop/DesktopArenaShowcase.tsx',
    'apps/web/app/components/desktop/DesktopPlayCenter.tsx',
    'apps/web/app/components/desktop/DesktopSquadStage.tsx',
    'apps/web/app/components/desktop/DesktopOverviewWorkspace.tsx',
    'apps/web/app/components/desktop/CommandDeckShell.tsx',
    'apps/web/app/components/desktop/CommandDeckConsole.tsx',
    'apps/web/app/components/desktop/CommandDeckRightWing.tsx',
    'apps/web/app/components/desktop/PowerArmory.tsx',
] as const;

/** Files under desktop/character/ (the top-level exact-list check ignores subdirs). */
const CHARACTER_COMPONENTS = [
    'apps/web/app/components/desktop/character/characterVisuals.ts',
    'apps/web/app/components/desktop/character/seatTypes.ts',
    'apps/web/app/components/desktop/character/useCharacterReactionEngine.ts',
    'apps/web/app/components/desktop/character/CharacterActorRig.tsx',
    'apps/web/app/components/desktop/character/CharacterHexPodiumSvg.tsx',
    'apps/web/app/components/desktop/character/CharacterHoloPodium.tsx',
    'apps/web/app/components/desktop/character/CharacterFlankTotem.tsx',
    'apps/web/app/components/desktop/character/DuelCommanderRig.tsx',
    'apps/web/app/components/desktop/character/DuelVsTetherSvg.tsx',
    'apps/web/app/components/desktop/character/DesktopCharacterStage.tsx',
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

    it('Desktop Client v3: enforces high-breathing-room 2-zone Play Dock, persistent queue, and zero clutter', () => {
        assert.equal(existsSync(join(root, 'apps/web/app/components/desktop/CommandDeckHeader.tsx')), false);
        assert.equal(existsSync(join(root, 'apps/web/app/components/desktop/DesktopLobbyHub.tsx')), false);

        const actualDesktopFiles = readdirSync(join(root, 'apps/web/app/components/desktop'))
            .filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'))
            .map((f) => `apps/web/app/components/desktop/${f}`)
            .sort();
        assert.deepEqual(actualDesktopFiles, [...DESKTOP_COMPONENTS].sort());

        const actualCharacterFiles = readdirSync(
            join(root, 'apps/web/app/components/desktop/character'),
        )
            .map((f) => `apps/web/app/components/desktop/character/${f}`)
            .sort();
        assert.deepEqual(actualCharacterFiles, [...CHARACTER_COMPONENTS].sort());

        for (const rel of [
            ...DESKTOP_COMPONENTS,
            ...CHARACTER_COMPONENTS,
            ...LANDING_COMPONENTS,
            'apps/web/hooks/MatchQueueContext.tsx',
        ]) {
            const src = read(rel);
            assert.doesNotMatch(src, DARK_FIRST_RE, `${rel} must use semantic CSS tokens instead of DARK_FIRST utilities`);
            assert.doesNotMatch(src, /text-\[\d+px\]/, `${rel} must use standard type scale instead of arbitrary text-[Npx]`);
            assert.doesNotMatch(src, EMOJI_RE, `${rel} must use duotone vector icons instead of Unicode emojis`);
            assert.doesNotMatch(src, /@3077\/server/, `${rel} must never import @3077/server`);
            assert.doesNotMatch(src, /<HudCornerTicks/, `${rel} must stay free of HudCornerTicks bracket clutter`);
        }

        const showcaseSrc = read('apps/web/app/components/desktop/DesktopArenaShowcase.tsx');
        assert.match(showcaseSrc, /<BoardGrid/);
        assert.match(showcaseSrc, /<HomeBlock/);
        assert.match(showcaseSrc, /<BoardTokens/);
        assert.match(showcaseSrc, /<SnakesBoard/);
        assert.match(showcaseSrc, /resolveBoardVariant/);
        assert.match(showcaseSrc, /3D Tilt/);
        assert.match(showcaseSrc, /Top-Down/);

        // ── Dynamic Character Stage (Plan A/B/C) ──
        assert.equal(
            existsSync(join(root, 'apps/web/app/components/desktop/CommandDeckLeftWing.tsx')),
            false,
            'the duplicate Left Wing OPERATORS panel must be retired',
        );

        const visualsSrc = read('apps/web/app/components/desktop/character/characterVisuals.ts');
        assert.match(visualsSrc, /resolveCharacterVisualTheme/);
        assert.match(visualsSrc, /assignUniqueMatchPilots/);
        assert.match(visualsSrc, /--ludo-base-/);
        assert.doesNotMatch(
            visualsSrc,
            /Math\.random\(\)/,
            'AI pilot mapping must be deterministic (zero randomness)',
        );

        const stageSrc = read('apps/web/app/components/desktop/character/DesktopCharacterStage.tsx');
        assert.match(stageSrc, /data-character-anchor/);
        assert.match(stageSrc, /requestAnimationFrame/);
        assert.match(stageSrc, /--turn-progress/);
        assert.match(stageSrc, /assignUniqueMatchPilots/);

        const rigSrc = read('apps/web/app/components/desktop/character/CharacterActorRig.tsx');
        assert.match(rigSrc, /useReducedMotion/);
        assert.match(rigSrc, /scaleX\(-1\)/);
        assert.match(rigSrc, /character-brand-crest/);
        assert.doesNotMatch(rigSrc, /will-change/, 'rig must not declare will-change');

        const armorySrc = read('apps/web/app/components/desktop/PowerArmory.tsx');
        assert.match(armorySrc, /'strip' \| 'grid'/);

        const tokensSrc = read('apps/web/app/styles/tokens.css');
        assert.match(tokensSrc, /--ai-crest-bg/);
        assert.match(tokensSrc, /--ai-crest-border/);

        const playSrc = read('apps/web/app/components/desktop/DesktopPlayCenter.tsx');
        assert.match(playSrc, /<DesktopArenaShowcase/);
        assert.match(playSrc, /role="tablist"/);
        for (const tab of ['online', 'squad', 'practice']) {
            assert.match(playSrc, new RegExp(`'${tab}'`));
        }

        const cssSrc = read('apps/web/app/styles/desktop.css');
        assert.match(cssSrc, /--radius-xl:\s*10px/);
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

        const pageSrc = read('apps/web/app/page.tsx');
        assert.match(pageSrc, /variant="docked"/);
        assert.match(pageSrc, /<HeaderNavPanel/);
        assert.match(pageSrc, /<GameLobby/);
        assert.match(pageSrc, /<FooterNavPanel/);
        assert.match(pageSrc, /<LandscapeGuard/);
    });
});
