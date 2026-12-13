/**
 * Structural gate (Wave 6.3 + Monorepo Phase 2): ensure `@3077/engine`
 * (`packages/engine/src/engine/core.ts`) is the single engine source of truth —
 * `apps/web/src/room/engine.ts` must not exist and `apps/web/src/room/*`
 * must import `@3077/engine` directly.
 * Run: node scripts/check-edge-engine.mjs
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const retiredCopies = [
  join(root, 'src/room/engine.ts'),
  join(root, 'apps/web/src/room/engine.ts'),
];

for (const retiredCopy of retiredCopies) {
  if (existsSync(retiredCopy)) {
    console.error(`❌ Retired duplicate ${retiredCopy} still exists — import @3077/engine/core directly.`);
    process.exit(1);
  }
}

const roomDir = join(root, 'apps/web/src/room');
let foundDirectImport = false;
for (const entry of readdirSync(roomDir)) {
  if (!entry.endsWith('.ts')) continue;
  const content = readFileSync(join(roomDir, entry), 'utf8');
  if (/from\s+['"]\.\/engine['"]/.test(content)) {
    console.error(`❌ apps/web/src/room/${entry} still imports './engine' instead of '@3077/engine/core'.`);
    process.exit(1);
  }
  if (/from\s+['"]@3077\/engine(\/core|\/engine\/core)?['"]/.test(content)) {
    foundDirectImport = true;
  }
}

if (!foundDirectImport) {
  console.error('❌ No apps/web/src/room/*.ts file imports @3077/engine.');
  process.exit(1);
}

console.log('✓ Single engine source of truth verified: apps/web/src/room/* imports @3077/engine directly');
