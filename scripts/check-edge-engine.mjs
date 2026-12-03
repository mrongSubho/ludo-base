/**
 * Structural gate (Wave 6.3): ensure `lib/engine/core.ts` is the single engine
 * source of truth — `src/room/engine.ts` must not exist and all `src/room/*`
 * files must import `lib/engine/core` directly.
 * Run: node scripts/check-edge-engine.mjs
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const retiredCopy = join(root, 'src/room/engine.ts');

if (existsSync(retiredCopy)) {
  console.error('❌ Retired duplicate src/room/engine.ts still exists — import lib/engine/core.ts directly.');
  process.exit(1);
}

const roomDir = join(root, 'src/room');
let foundDirectImport = false;
for (const entry of readdirSync(roomDir)) {
  if (!entry.endsWith('.ts')) continue;
  const content = readFileSync(join(roomDir, entry), 'utf8');
  if (/from\s+['"]\.\/engine['"]/.test(content)) {
    console.error(`❌ src/room/${entry} still imports './engine' instead of '../../lib/engine/core'.`);
    process.exit(1);
  }
  if (/from\s+['"]\.\.\/\.\.\/lib\/engine\/core['"]/.test(content)) {
    foundDirectImport = true;
  }
}

if (!foundDirectImport) {
  console.error('❌ No src/room/*.ts file imports ../../lib/engine/core.');
  process.exit(1);
}

console.log('✓ Single engine source of truth verified: src/room/* imports lib/engine/core.ts directly');
