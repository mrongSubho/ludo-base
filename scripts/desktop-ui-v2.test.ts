/**
 * Desktop UI v2.5 Architectural & Visual Contract Verification Suite.
 *
 * Verifies the 4 locked Desktop UI decisions plus the v2.5 AAA Esports Launcher invariants:
 *  1. Direct-to-Client Entry Flow (`useDesktopLandingGate` boots straight into the
 *     playable client on `/`, supports `?view=overview`, and covers all 5 modes).
 *  2. Unified Left Navigation Rail (`DesktopNavRail`) + Top Command Bar (`DesktopTopBar`)
 *     with persistent background queueing (`MatchQueueProvider` + `QueueStatusPill`).
 *  3. Esports Minimalist Obsidian Glass & Atmospheric Stage (`desktop.css` overrides
 *     legacy `--radius-xl: 20px`, renders live 3D `DesktopArenaShowcase` + `FormationSchematic`,
 *     and synchronizes responsive telemetry rails so zero dead columns appear at 1440px).
 *  4. Zero Unicode emojis, zero hardcoded `text-[Npx]`, zero `DARK_FIRST` dark-only
 *     utilities, zero `@3077/server` imports, and 100% preserved `< 1024px` mobile branch.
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
    'apps/web/app/components/desktop/CommandDeckLeftWing.tsx',
    'apps/web/app/components/desktop/CommandDeckConsole.tsx',
    'apps/web/app/components/desktop/CommandDeckRightWing.tsx',
] as const;

const DARK_FIRST_RE =
    /\btext-white\b|\bbg-white\/|\bborder-white\/|\bdivide-white\/|\bring-white\/|\btext-cyan-[0-9]|\btext-amber-[0-9]|\btext-green-[0-9]|\btext-red-[0-9]|\btext-emerald-[0-9]/;

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

describe('Desktop UI v2.5 — Esports Launcher, Live 3D Stage & Unified Cockpit', () => {
    it('Decision 1: boots straight into playable Desktop Client on / without forced sign-in or ToS auto-accept', () => {
        const gateSrc = read('apps/web/hooks/useDesktopLandingGate.ts');
        assert.match(gateSrc, /useState\(false\)/, 'showLanding must default to false on /');
        for (const mode of ['classic', 'power', 'quicky', 'snakes', 'ctf']) {
            assert.match(gateSrc, new RegExp(`'${mode}'`), `ArenaLaunchConfig must support ${mode}`);
        }

        const pageSrc = read('apps/web/app/page.tsx');
        assert.match(pageSrc, /isDesktop \? \(/, 'page.tsx must branch into DesktopAppShell on desktop viewports');
        assert.match(pageSrc, /<DesktopAppShell/);
        assert.match(pageSrc, /<DesktopPlayCenter/);
        assert.match(pageSrc, /<DesktopSignInModal/);
        assert.match(pageSrc, /onRequestConnect=\{\(\) => setDesktopSignInOpen\(true\)\}/);

        for (const rel of [
            'apps/web/app/components/desktop/DesktopAppShell.tsx',
            'apps/web/app/components/desktop/DesktopPlayCenter.tsx',
            'apps/web/app/components/desktop/DesktopSignInModal.tsx',
        ]) {
            assert.doesNotMatch(read(rel), /\bacceptTos\s*\(/, `${rel} must never auto-accept ToS`);
        }
    });

    it('Decision 2 & 4: mounts Left Navigation Rail + 56px Top Command Bar + persistent MatchQueueProvider', () => {
        const railSrc = read('apps/web/app/components/desktop/DesktopNavRail.tsx');
        for (const ws of ['play', 'arena', 'clan', 'leaderboard', 'mission', 'marketplace', 'overview']) {
            assert.match(railSrc, new RegExp(`'${ws}'`), `DesktopNavRail must include ${ws}`);
        }
        assert.match(railSrc, /inMatchOrSpectating \|\| collapsed/, 'Rail must auto-collapse during active match or spectating');

        const queueSrc = read('apps/web/hooks/MatchQueueContext.tsx');
        assert.match(queueSrc, /export function MatchQueueProvider/);
        assert.match(queueSrc, /useLobbyLaunch\(/);
        assert.match(queueSrc, /useMatchmaking\(/);
        assert.match(queueSrc, /pushQueueing\(\)/);
        assert.match(queueSrc, /play\('match_found'\)/);

        const pillSrc = read('apps/web/app/components/desktop/QueueStatusPill.tsx');
        assert.match(pillSrc, /useMatchQueue\(\)/);
        assert.match(pillSrc, /QUEUEING/);
        assert.match(pillSrc, /SQUAD #/);
        assert.match(pillSrc, /Queue Now/);

        const topBarSrc = read('apps/web/app/components/desktop/DesktopTopBar.tsx');
        assert.match(topBarSrc, /<QueueStatusPill/);
        assert.match(topBarSrc, /Connect Wallet/);
    });

    it('Decision 3: enforces obsidian-glass tokens, crisp radii, live 3D showcase, and zero dead-column voids', () => {
        assert.equal(existsSync(join(root, 'apps/web/app/components/desktop/CommandDeckHeader.tsx')), false);
        assert.equal(existsSync(join(root, 'apps/web/app/components/desktop/DesktopLobbyHub.tsx')), false);

        const actualDesktopFiles = readdirSync(join(root, 'apps/web/app/components/desktop'))
            .filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'))
            .map((f) => `apps/web/app/components/desktop/${f}`)
            .sort();
        assert.deepEqual(actualDesktopFiles, [...DESKTOP_COMPONENTS].sort());

        for (const rel of [
            ...DESKTOP_COMPONENTS,
            'apps/web/hooks/MatchQueueContext.tsx',
            'apps/web/app/components/landing/LandingCombatModes.tsx',
            'apps/web/app/components/landing/LandingRulesSandbox.tsx',
            'apps/web/app/components/landing/LandingSecurityMatrix.tsx',
        ]) {
            const src = read(rel);
            assert.doesNotMatch(src, DARK_FIRST_RE, `${rel} must use semantic CSS tokens instead of DARK_FIRST utilities`);
            assert.doesNotMatch(src, /text-\[\d+px\]/, `${rel} must use text-ludo-* scale instead of arbitrary text-[Npx]`);
            assert.doesNotMatch(src, EMOJI_RE, `${rel} must use duotone vector icons instead of Unicode emojis`);
            assert.doesNotMatch(src, /@3077\/server/, `${rel} must never import @3077/server`);
        }

        const playSrc = read('apps/web/app/components/desktop/DesktopPlayCenter.tsx');
        assert.match(playSrc, /<DesktopArenaShowcase/);
        assert.match(playSrc, /<FormationSchematic/);
        assert.doesNotMatch(playSrc, /hidden 2xl:flex/, 'Telemetry rail must use synchronized CSS classes instead of mismatched hidden 2xl:flex');

        const cssSrc = read('apps/web/app/styles/desktop.css');
        assert.match(cssSrc, /--radius-xl:\s*8px/, '3077 desktop shell must override legacy 20px --radius-xl');
        assert.match(cssSrc, /desktop-telemetry-rail-wide/);
        assert.match(cssSrc, /desktop-telemetry-stack-compact/);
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
