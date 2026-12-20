# Pipeline 2 — 18-Pilot Modular 3D Archetype Spec

## Goal

Build 18 recognizable 3D pilot bust exports without creating 18 unrelated rigs or 18 disconnected rendering implementations.

The runtime contract stays shared: a rigged bust, the 52 ARKit facial pose set, head/neck/eye control, and the existing Three.js loader, expression solver, and R2 fallback.

Each pilot remains an independent `.glb` exported with its own face build, hair, facial features, armor/collar silhouette, PBR textures, and emblem trim. No 2D portrait texture should be stretched across a mismatched generic face.

## Recommended Archetypes

Use **five production archetypes**, with hero pilots allowed to override the base sculpt.

| Archetype | Design target | Pilot assignment |
| --- | --- | --- |
| `youth-tech-female-v1` | Slim young silhouette, small nose bridge, compact face, active ponytail/side-hair options, headset or goggles compatibility | Mika, Spark |
| `slim-cyber-female-v1` | Long or angular facial proportions, narrow shoulders, close-fit cyber collar, optional ponytail/bob/side sweep | Aria-7, Lyra, Sora, Valkyrie |
| `athletic-adult-v1` | Broader jaw and shoulders, mature face proportions, medium armor collar, hair/visor/helmet modules | Blaze, Elena, Jett, Kairo, Nova, Stark |
| `heavy-veteran-v1` | Wide head and shoulder mass, strong brow/jaw, heavy armor neck, beard/gray-hair modules | Kestrel, Titan, Vance, Vex |
| `android-synth-v1` | Segmented head/neck shells, visor/face aperture, emissive trim, avoid human lip/skin cues where synthetic | Aegis, Bolt-9 |

Assignments are art-starting points, not pose or skin-lock requirements. A pilot can receive a bespoke head sculpt while retaining its archetype rig and export contract.

## Shared Build Contract

Build and validate the following once per archetype:

- Bust crop: top of head through upper chest/shoulders
- Up axis: `+Y`
- Facing direction: `+Z`
- Units: meters
- Eye center: `(0, 0, 0)`
- Humanoid head, neck, and optional left/right eye bones
- Apple ARKit 52 canonical morph-target names
- Core 20 expressions verified: blink, smile, brow, jaw, cheek, lip, and nose controls
- Same rest pose and shoulder-crop proportions
- Standardized node names for head, neck, eyes, hair, lashes, and armor modules
- Standardized material names for skin, face, hair, eye, cornea, visor, armor, collar, and emissive trim
- Embedded textures only
- Allowed compressed formats: `EXT_meshopt_compression`, `EXT_texture_webp`, `KHR_texture_basisu`, and `KHR_mesh_quantization`
- No external URI, script, camera, animation, or unknown glTF extensions

The existing expression solver and Three.js loader must consume each export unchanged. The mesh can differ, but the node and morph names cannot.

## Modular Per-Pilot Content

Each exported character is assembled from the shared archetype plus pilot-specific modules:

| Layer | Customization |
| --- | --- |
| Face | Shape, proportions, nose, jaw, ears, brows, lips, age, complexion |
| Hair | Hairstyle, strand cards, ponytail, braids, beard, hairline |
| Headwear | Headphones, visor, goggles, helmet, cyber faceplate |
| Eyes | Iris, sclera, cornea, catchlight, emissive or cyber treatment |
| Upper body | Collar, shoulder armor, armor break points, jacket or chest plating |
| Materials | Skin, eye, hair, metal, fabric, emissive color and roughness |
| Framing | `cameraDistance`, `cameraOffsetY`, eye-line bias |
| Faction FX | Optional emissive material names for seat rim and projectile tint |

Do not use the 2D pilot portrait as a face texture on a separately modeled generic head. The portrait is a visual reference; it is not an acceptable substitute for the face silhouette.

## Hero Rollout and Bespoke Overrides

### Phase 1 — first two hero pilots

1. **Aria-7:** use `slim-cyber-female-v1`, but build a bespoke face and recognizable bob/ponytail silhouette.
2. **Aegis:** use `android-synth-v1`, but build a bespoke titan/android head, armor, and faceplate.

The heroes may deviate materially from the archetype while keeping the exact rig, morph, material, and export contract.

### Phase 2 — remaining roster

Convert the remaining 16 pilots in batches of 3–4:

- Batch A: Mika, Spark, Lyra
- Batch B: Elena, Nova, Sora
- Batch C: Blaze, Jett, Kairo, Stark
- Batch D: Kestrel, Titan, Vance, Vex
- Bolt-9 completes the synth archetype after Aegis
- Valkyrie completes the slim cyber family after Aria

The list is a rollout recommendation. A batch should be held until it passes visual consistency and all runtime gates.

## Export Naming

Use one independent versioned asset per pilot:

```text
r2:avatars/3d/<pilotId>/v<version>/bust.glb
```

Examples:

```text
r2:avatars/3d/pilot-aria/v2/bust.glb
r2:avatars/3d/pilot-aegis/v2/bust.glb
r2:avatars/3d/pilot-mika/v1/bust.glb
```

Keep the source/sculpt repository separate from the packaged export. Source files may be shared or duplicated; R2 receives only optimized GLB assets.

## Metadata Contract

The existing `Avatar3DModelDef` contract remains the runtime source of truth. Add these optional rollout fields only if they need to be visible to tooling:

```ts
export type Avatar3DArchetypeId =
    | 'youth-tech-female-v1'
    | 'slim-cyber-female-v1'
    | 'athletic-adult-v1'
    | 'heavy-veteran-v1'
    | 'android-synth-v1';

interface Avatar3DModelDef {
    // Existing fields...
    archetype?: Avatar3DArchetypeId;
    poseProfile?: 'bespoke' | 'archetype';
}
```

Archetype metadata must not affect loading or expression behavior. It exists for asset audits, batch tooling, and visual regression selection.

## R2 and Runtime Requirements

- R2 object key must match `buildAvatar3DModelKey(pilotId, version)`
- `model3d.version` must match the R2 key version
- GLB fetches remain same-origin through the R2 proxy
- CSP must permit blob and the configured local decoder paths
- Missing or invalid `model3d` assets must fall back to the existing 2D PNG
- No stand-in license or asset may remain active in a custom pilot manifest
- License metadata must name the final rights holder and source, not the stand-in proof model

## Quality Gates

Every export must pass the existing structural validator and these production limits:

| Metric | Gate |
| --- | --- |
| Compressed GLB size | `<= 2.0 MB` |
| Triangle count, bust plus hair/eyes | `<= 15,000` |
| Draw calls | `<= 4` |
| Decoded geometry and morph RAM | `<= 12 MB` |
| Estimated texture VRAM | `<= 12 MB` |
| Core ARKit poses | `20/20` |
| Canonical ARKit poses | `52/52` preferred; shipped exact set must match the validator contract |
| External URIs | `0` |
| Render time at target seat | `<= 2.5 ms/frame` |

## Visual Acceptance

Each pilot must pass checks in 3077, Daybreak, and Retro:

- Face silhouette matches the 2D portrait at a recognizable level
- Skin, hair, fabric, and metal read separately
- Eyes remain aligned and show catchlights
- Blink and smile do not detach lashes or eyelids
- Jaw open does not create lip or chin tearing
- Brow and cheek morphs do not distort armor or ears
- Hair cards sort cleanly and do not z-fight
- Head, neck, and shoulders frame without clipping
- Visor or helmet does not cover the eye-line unexpectedly
- Emissive trim remains legible without washing out the face
- Static fallback matches the character's 2D identity

## Recommended SOP

1. Sculpt or adapt the shared archetype head and bust.
2. Bake the canonical 52 morph targets.
3. Build pilot-specific head, hair, visor/helmet, and collar modules.
4. Use standardized PBR and emissive material names.
5. Optimize and compress one `.glb` per pilot.
6. Run `validateGlbBuffer`, ARKit audit, triangle/draw-call/VRAM checks, and visual pose checks.
7. Upload to R2 and add the versioned manifest entry.
8. Keep the 2D portrait enabled as the fallback until the GLB passes production gates.

## Decision

Use **modular archetypes** as the production strategy, not one universal sculpt.

Create 18 unique pilot exports from five reusable rigged templates, then use bespoke head sculpts for distinctive heroes or cases that cannot plausibly share an archetype. This preserves the shared animation/lighting/rendering stack while avoiding clone-like 3D results.
