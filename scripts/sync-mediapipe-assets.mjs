#!/usr/bin/env node
/**
 * Deterministic MediaPipe FaceLandmarker Asset Sync (`scripts/sync-mediapipe-assets.mjs`)
 *
 * Copies self-hosted MediaPipe WASM binaries from the locally installed
 * `@mediapipe/tasks-vision` package into `apps/web/public/3d/mediapipe/wasm/`
 * and writes/verifies a timestamp-free SHA-256 manifest so strict `connect-src 'self'`
 * CSP is respected with zero external CDN requests.
 *
 * Also checks whether the FaceLandmarker model (`face_landmarker.task`) is placed at
 * `apps/web/public/3d/mediapipe/face_landmarker.task`.
 *
 * Usage:
 *   node scripts/sync-mediapipe-assets.mjs               # Copy WASM + write SHA-256 manifest
 *   node scripts/sync-mediapipe-assets.mjs --verify-only # CI check: verify hashes match
 */

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const OUT_ROOT = join(REPO_ROOT, 'apps', 'web', 'public', '3d', 'mediapipe');
const WASM_OUT = join(OUT_ROOT, 'wasm');
const MODEL_PATH = join(OUT_ROOT, 'face_landmarker.task');
const MANIFEST_PATH = join(OUT_ROOT, 'mediapipe.manifest.json');
const VERIFY_ONLY = process.argv.includes('--verify-only');

function resolvePackageRoot() {
    const candidates = [
        join(REPO_ROOT, 'apps', 'web', 'node_modules', '@mediapipe', 'tasks-vision'),
        join(REPO_ROOT, 'node_modules', '@mediapipe', 'tasks-vision'),
    ];
    for (const dir of candidates) {
        if (existsSync(join(dir, 'package.json'))) return dir;
    }
    return candidates[0];
}

function sha256File(path) {
    const h = createHash('sha256');
    h.update(readFileSync(path));
    return h.digest('hex');
}

function main() {
    if (VERIFY_ONLY) {
        if (!existsSync(MANIFEST_PATH)) {
            console.error(`[sync-mediapipe] Missing manifest: ${MANIFEST_PATH}`);
            console.error('Run `pnpm run sync:mediapipe` after `pnpm install`.');
            process.exit(1);
        }
        const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
        const errors = [];
        for (const entry of manifest.files ?? []) {
            const fullPath = join(OUT_ROOT, entry.dest);
            if (!existsSync(fullPath)) {
                errors.push(`Missing file: ${entry.dest}`);
                continue;
            }
            const actual = sha256File(fullPath);
            if (actual !== entry.sha256) {
                errors.push(`SHA-256 mismatch for ${entry.dest}`);
            }
        }
        if (errors.length > 0) {
            console.error('[sync-mediapipe] Verification FAILED:');
            for (const e of errors) console.error(`  - ${e}`);
            process.exit(1);
        }
        console.log(`[sync-mediapipe] Verified ${manifest.files.length} WASM files (@mediapipe/tasks-vision@${manifest.version}).`);
        if (!existsSync(MODEL_PATH)) {
            console.warn(`[sync-mediapipe] NOTE: Optional model not yet placed at ${MODEL_PATH}`);
        }
        return;
    }

    const pkgRoot = resolvePackageRoot();
    const pkgJsonPath = join(pkgRoot, 'package.json');
    if (!existsSync(pkgJsonPath)) {
        console.error(`[sync-mediapipe] @mediapipe/tasks-vision not installed at ${pkgRoot}. Run \`pnpm install\` first.`);
        process.exit(1);
    }
    const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
    const wasmSrcDir = join(pkgRoot, 'wasm');
    if (!existsSync(wasmSrcDir)) {
        console.error(`[sync-mediapipe] Missing wasm/ directory at ${wasmSrcDir}.`);
        process.exit(1);
    }

    mkdirSync(WASM_OUT, { recursive: true });
    const copied = [];
    for (const file of readdirSync(wasmSrcDir).sort()) {
        if (!file.endsWith('.js') && !file.endsWith('.wasm')) continue;
        const src = join(wasmSrcDir, file);
        const dest = join(WASM_OUT, file);
        copyFileSync(src, dest);
        copied.push({
            dest: `wasm/${file}`,
            bytes: statSync(dest).size,
            sha256: sha256File(dest),
        });
    }

    if (existsSync(MODEL_PATH)) {
        copied.push({
            dest: 'face_landmarker.task',
            bytes: statSync(MODEL_PATH).size,
            sha256: sha256File(MODEL_PATH),
        });
    }

    const manifest = {
        schema: 1,
        version: pkg.version,
        files: copied,
    };
    writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    console.log(`[sync-mediapipe] Synced ${copied.length} files from @mediapipe/tasks-vision@${pkg.version} -> apps/web/public/3d/mediapipe/`);
    if (!existsSync(MODEL_PATH)) {
        console.warn('[sync-mediapipe] Place MediaPipe `face_landmarker.task` at apps/web/public/3d/mediapipe/face_landmarker.task to activate webcam mirroring.');
    }
}

main();
