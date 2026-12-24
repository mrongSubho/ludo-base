# Comfy Pilot 3D Concepts

These five GLBs are **procedural concept assets**, generated from the first
Comfy Cloud portrait set. They are for early Blender/Three.js pipeline testing
only.

They are not canonical avatars and must not be added to `PILOT_DEFS.model3d`
without an approved likeness review and production-quality retopology.

The generated script:

```sh
pnpm build:comfy-pilot-busts
pnpm preview:comfy-pilot-busts
```

Required before canonical use:

- Custom head/face sculpt matched to the 2D portrait
- Pilot-specific hair and outfit geometry
- 52 verified facial morph poses
- Head/neck/eye bones
- Final PBR textures and hair cards
- Triangle, draw-call, VRAM, and browser gates
