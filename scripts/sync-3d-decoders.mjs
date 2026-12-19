#!/usr/bin/env node
/**
 * Deterministic 3D Decoder Sync & Checksum Verifier (`scripts/sync-3d-decoders.mjs`)
 *
 * Copies Three.js decoder binaries (Meshopt, Draco, Basis KTX2) from the locally
 * installed `three` package into `apps/web/public/3d/` so CSP `connect-src 'self'`
 * is respected with zero external CDN fetches.
 *
 * Usage:
 *   node scripts/sync-3d-decoders.mjs               # Copy decoders + write SHA-256 manifest
 *   node scripts/sync-3d-decoders.mjs --verify-only # CI check: verify files exist & hashes match
 */

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const THREE_ROOT = resolveThreeRoot();
const OUT_ROOT = join(REPO_ROOT, 'apps', 'web', 'public', '3d');
const MANIFEST_PATH = join(OUT_ROOT, 'decoders.manifest.json');
const VERIFY_ONLY = process.argv.includes('--verify-only');

const DECODER_FILES = [
    { src: 'examples/jsm/libs/draco/gltf/draco_decoder.wasm', dest: 'draco/draco_decoder.wasm' },
    { src: 'examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js', dest: 'draco/draco_wasm_wrapper.js' },
    { src: 'examples/jsm/libs/draco/gltf/draco_decoder.js', dest: 'draco/draco_decoder.js' },
    { src: 'examples/jsm/libs/basis/basis_transcoder.wasm', dest: 'basis/basis_transcoder.wasm' },
    { src: 'examples/jsm/libs/basis/basis_transcoder.js', dest: 'basis/basis_transcoder.js' },
    { src: 'examples/jsm/libs/meshopt_decoder.module.js', dest: 'meshopt/meshopt_decoder.module.js' },
];

function resolveThreeRoot() {
    const candidates = [
        join(REPO_ROOT, 'node_modules', 'three'),
        join(REPO_ROOT, 'apps', 'web', 'node_modules', 'three'),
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

function readThreeVersion() {
    const pkgPath = join(THREE_ROOT, 'package.json');
    if (!existsSync(pkgPath)) return null;
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : null;
}

function main() {
    if (VERIFY_ONLY) {
        if (!existsSync(MANIFEST_PATH)) {
            console.error(`[sync-3d-decoders] Missing manifest: ${MANIFEST_PATH}`);
            console.error('Run `pnpm run sync:3d-decoders` to populate and generate it.');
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
            const actualHash = sha256File(fullPath);
            if (actualHash !== entry.sha256) {
                errors.push(`SHA-256 mismatch for ${entry.dest}: expected ${entry.sha256}, got ${actualHash}`);
            }
        }
        if (errors.length > 0) {
            console.error('[sync-3d-decoders] Verification FAILED:');
            for (const err of errors) console.error(`  - ${err}`);
            process.exit(1);
        }
        console.log(
            `[sync-3d-decoders] Verified ${manifest.files.length} decoder files (three@${manifest.threeVersion}).`,
        );
        return;
    }

    const threeVersion = readThreeVersion();
    if (!threeVersion) {
        console.error(`[sync-3d-decoders] Could not find installed "three" package at ${THREE_ROOT}.`);
        console.error('Run `pnpm install` first.');
        process.exit(1);
    }

    const missing = [];
    const copied = [];
    for (const item of DECODER_FILES) {
        const srcPath = join(THREE_ROOT, item.src);
        if (!existsSync(srcPath)) {
            missing.push(item.src);
            continue;
        }
        const destPath = join(OUT_ROOT, item.dest);
        mkdirSync(dirname(destPath), { recursive: true });
        copyFileSync(srcPath, destPath);
        copied.push({
            dest: item.dest,
            bytes: statSync(destPath).size,
            sha256: sha256File(destPath),
        });
    }

    if (missing.length > 0) {
        console.error('[sync-3d-decoders] Missing expected files in installed `three` package:');
        for (const m of missing) console.error(`  - ${m}`);
        console.error('Check `three` version compatibility and update DECODER_FILES if paths changed.');
        process.exit(1);
    }

    const manifest = {
        schema: 1,
        threeVersion,
        files: copied,
    };
    mkdirSync(OUT_ROOT, { recursive: true });
    writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    const totalKb = Math.round(copied.reduce((sum, f) => sum + f.bytes, 0) / 1024);
    console.log(
        `[sync-3d-decoders] Synced ${copied.length} files (${totalKb} KB) from three@${threeVersion} -> apps/web/public/3d/`,
    );
}

main();
