#!/usr/bin/env node
/**
 * S5 Repo-Wide P2P / PeerJS / Legacy Pool Retirement Gate
 *
 * Enforces that online match formation, lobby orchestration, DMs, and wagering
 * never import or fall back to PeerJS, legacy P2P lobby/intent helpers, or
 * retired MatchPool ticket / EdgeClient modules.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const SCAN_DIRS = ['apps/web/app', 'apps/web/hooks', 'apps/web/lib', 'apps/web/src', 'packages'];
const EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);

const RETIRED_FILES = [
    'apps/web/hooks/usePeerChat.ts',
    'apps/web/hooks/useCompetitiveConnection.ts',
    'apps/web/hooks/useLobbyManager.ts',
    'apps/web/app/components/TeamUp/TeamUpWrapper.tsx',
    'apps/web/app/components/PaidPoolJoinButton.tsx',
    'apps/web/app/components/SettlePoolButton.tsx',
    'lib/peerFactory.ts',
    'lib/teamup/peerjs-gameplay.ts',
    'lib/teamup/fallback-connection.ts',
    'lib/teamup/edge-server-client.ts',
    'lib/teamup/edge-server-singleton.ts',
    'scripts/edge-client.test.ts',
];

const BANNED_PATTERNS = [
    { label: 'peerjs import/module', re: /\bfrom\s+['"]peerjs['"]|\bimport\(\s*['"]peerjs['"]\s*\)|esm\.sh\/peerjs/ },
    { label: 'legacy hostGame', re: /\bhostGame\b/ },
    { label: 'legacy joinGame', re: /\bjoinGame\b/ },
    { label: 'legacy initQuickLobby', re: /\binitQuickLobby\b/ },
    { label: 'legacy hostQuickLobby', re: /\bhostQuickLobby\b/ },
    { label: 'legacy broadcastLobbyAction', re: /\bbroadcastLobbyAction\b/ },
    { label: 'P2P authority mode', re: /matchAuthorityMode\s*===\s*['"]p2p['"]|\bMatchAuthorityMode\b[\s\S]{0,60}['"]p2p['"]/ },
    { label: 'usePeerChat', re: /\busePeerChat\b/ },
    { label: 'useCompetitiveConnection', re: /\buseCompetitiveConnection\b/ },
    { label: 'useLobbyManager', re: /\buseLobbyManager\b/ },
    { label: 'TeamUpWrapper', re: /\bTeamUpWrapper\b/ },
    { label: 'PaidPoolJoinButton', re: /\bPaidPoolJoinButton\b/ },
    { label: 'SettlePoolButton', re: /\bSettlePoolButton\b/ },
    { label: 'peerFactory', re: /\bpeerFactory\b/ },
    { label: 'peerjs-gameplay', re: /peerjs-gameplay/ },
    { label: 'fallback-connection', re: /fallback-connection/ },
    { label: 'edge-server-client', re: /edge-server-client/ },
    { label: 'edge-server-singleton', re: /edge-server-singleton/ },
];

function stripComments(src) {
    // Strip block and line comments for identifier checks while keeping URLs intact.
    return src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
}

function collectFiles(dir, out = []) {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
            collectFiles(full, out);
        } else {
            const dot = entry.lastIndexOf('.');
            if (dot >= 0 && EXTENSIONS.has(entry.slice(dot))) {
                out.push(full);
            }
        }
    }
    return out;
}

const failures = [];

for (const rel of RETIRED_FILES) {
    if (existsSync(join(ROOT, rel))) {
        failures.push(`Retired S5 file still exists: ${rel}`);
    }
}

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
for (const dep of ['peerjs', '@types/peerjs']) {
    if (pkg.dependencies?.[dep] || pkg.devDependencies?.[dep]) {
        failures.push(`package.json still lists retired dependency: ${dep}`);
    }
}

const lobbyTicketSrc = readFileSync(join(ROOT, 'apps/web/app/api/chips/lobby-ticket/route.ts'), 'utf8');
if (!/RETIRED_ENDPOINT/.test(lobbyTicketSrc) || !/status:\s*410/.test(lobbyTicketSrc)) {
    failures.push('app/api/chips/lobby-ticket/route.ts must return 410 RETIRED_ENDPOINT');
}

for (const dir of SCAN_DIRS) {
    for (const file of collectFiles(join(ROOT, dir))) {
        const raw = readFileSync(file, 'utf8');
        const rel = relative(ROOT, file);
        const stripped = stripComments(raw);
        for (const { label, re } of BANNED_PATTERNS) {
            const target = label === 'peerjs import/module' ? raw : stripped;
            if (re.test(target)) {
                failures.push(`${rel}: matched banned P2P/S5 pattern (${label})`);
            }
        }
    }
}

if (failures.length > 0) {
    console.error('❌ [check:no-p2p] S5 retirement violations found:');
    for (const f of failures) console.error('  -', f);
    process.exit(1);
}

console.log('✅ [check:no-p2p] Zero PeerJS imports, P2P lobby/authority paths, or retired S5 modules remain.');
