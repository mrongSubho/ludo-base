# Pipeline 2 — Milestone 0 Proof Checklist (MetaHuman GLB, Licensing & Tooling)

> **Gate Policy:** Do **not** build Milestone 1/2 runtime features around MetaHuman assumptions until every item in Sections 1–4 below passes and is recorded here.

---

## 1. Epic MetaHuman Licensing & Distribution Sign-Off

Review the current **Unreal Engine EULA (UE 5.6+ / MetaHuman provisions)** against Ludo Base's exact business model:

- [ ] **Revenue tier confirmed:** Confirm annual gross revenue tier (`<$1M` free vs `>=$1M` `$1,850/seat/year` Unreal Engine seat license; confirm no 5% royalty applies to non-engine products).
- [ ] **Streamed in-game usage approved:** Confirm serving compiled `.glb` busts from Cloudflare R2 strictly for rendering inside Ludo Base's Three.js stage is permitted.
- [ ] **Web3 / Marketplace NFT transferability checked:** Explicitly confirm whether selling MetaHuman-derived assets as tradable ERC-721 / ERC-1155 NFTs (or allowing users to download standalone `.glb` files) is permitted or prohibited.
  - **Recorded Fallback:** If NFT resale is restricted, keep MetaHuman strictly for built-in non-NFT pilots (`PILOT_DEFS`) and author tradable avatar NFTs from custom **Blender (+ Faceit)** or licensed original sculpts using the same 52-ARKit `.glb` contract.
- [ ] **No AI training compliance:** Confirm exported MetaHuman assets are never fed into AI model training or fine-tuning datasets.

**Sign-off Owner / Date:** `_______________________`

---

## 2. Proven RigLogic / DNA → 52 ARKit Morph-Target Export

Epic's MetaHuman Creator Export Tool exports **geometry, RigLogic DNA, materials, and textures** to DCC workflows—UE5's built-in glTF Exporter does **not** automatically convert RigLogic DNA joint rigs into 52 glTF morph targets.

Record the **actual verified steps** used to generate the first proof asset (`pilot-aegis-poc.glb`):

- [ ] MetaHuman bust created (head + neck + upper collar; cropped below `spine_03`).
- [ ] Mesh locked to **LOD2 or LOD3** (`<= 15,000` triangles total including teeth/eyes/lashes).
- [ ] Hair switched from Strand Groom to **Hair Cards** (alpha-cutout mesh cards).
- [ ] Exported to DCC (`Blender` / `Maya`) and **52 ARKit facial poses explicitly baked as glTF Morph Targets / Shape Keys** (record exact tool, plugin, and version below).
- [ ] Unused facial RigLogic bones stripped (keep only `head`, `neck_01`, optional `FACIAL_L_Eye`/`FACIAL_R_Eye` or morph-driven eye look).
- [ ] Exported as binary `.glb` (`+Y Up`, meters scale, eye center at `(0, 0, 0)` facing `+Z`, embedded textures only).

**DCC Tool & Version Used:** `_______________________`
**Morph-Bake Method / Plugin:** `_______________________`
**Exact Export Settings / Notes:** `_______________________`

---

## 3. Automated Validation & Decoder Sync Verification

### First Proof Candidates (Rocketbox MIT)

The first real-model candidate probe used:

- `Male_Adult_01.mid.glb` (`1.169500 MB`, `7,440` triangles, `3` draw calls)
- `Female_Adult_01.mid.glb` (`1.284072 MB`, `8,732` triangles, `3` draw calls)

Both models passed the shared `validateGlbBuffer` structural validator and the
`optimize-avatar-glb` ARKit audit with `52/52` canonical morph names recognized.
They use `EXT_meshopt_compression`, `EXT_texture_webp`, and
`KHR_mesh_quantization`; M0 tooling now allowlists those source formats.
Their WebP textures are not KTX2, so the future VRAM gate remains a warning
until KTX2 conversion is measured.

Run once after `pnpm install` (installs pinned `@gltf-transform/*@4.1.0` and `meshoptimizer@0.22.0`):

```bash
# 1. Sync self-hosted Three.js WASM decoders (CSP connect-src 'self' safe) + SHA-256 manifest
pnpm run sync:3d-decoders
pnpm run verify:3d-decoders

# 2. Validate & optimize the proof GLB
pnpm run optimize:avatar-glb -- ./raw/pilot-aegis-poc.glb \
  --pilot pilot-aegis --version 1 --compress --out ./dist/pilot-aegis-v1.glb

# 3. Run protocol & GLB security tests
npx tsx --test scripts/r2-media.test.ts
```

- [ ] `verify:3d-decoders` passed cleanly.
- [ ] `optimize:avatar-glb` passed with `0` errors (no external URIs, allowed extensions only, `<= 2.0 MB`).
- [ ] Core ARKit coverage verified (`20/20` core shapes present; record total `__/52`).
- [ ] `r2-media.test.ts` passed.

---

## 4. Real Hardware Three.js Inspection & Memory Benchmark

Inspect `./dist/pilot-aegis-v1.glb` in a standalone Three.js test viewer (`three@0.187.0`, `MeshoptDecoder`, `KTX2Loader` from `apps/web/public/3d/`) on the target laptop iGPU:

| Metric | Gate Limit | Measured Value | Pass? |
| :--- | :---: | :---: | :---: |
| Compressed `.glb` size | `<= 2.0 MB` | `_______ MB` | [ ] |
| Triangle count | `<= 15,000` | `_______ tris` | [ ] |
| Draw calls (1 seat) | `<= 4` | `_______ calls` | [ ] |
| Decoded geom + morph RAM | `<= 12.0 MB` | `_______ MB` | [ ] |
| Estimated texture VRAM (KTX2) | `<= 12.0 MB` | `_______ MB` | [ ] |
| 1-seat render time (EMA) | `<= 2.5 ms/frame` | `_______ ms` | [ ] |
| Visual check: blink / smile / jawOpen / browDown | No tearing or detached lashes | Notes: `_______` | [ ] |
| Visual check: hair-card alpha & eye catchlights | No sorting glitches | Notes: `_______` | [ ] |

**Target Hardware / Browser Tested:** `_______________________`
**Milestone 0 Gate Cleared (Unlocks Milestone 1):** `[ ] YES  [ ] NO`
