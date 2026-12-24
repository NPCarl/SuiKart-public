# Coral City Circuit — Asset credits

## Attribution required

- **Soft Coral Set** — **Kanna-Nakajima**.
  Original: https://sketchfab.com/3d-models/soft-coral-set-256355f15fcb4095af17b75ae572bff0
  **CC BY** (attribution). Five optimized, individually extracted coral variants are used in Coral City Circuit. Original artwork by Kanna-Nakajima; I prepared them for SuiKart with resized embedded textures, isolated geometry, normalized pivots and runtime-friendly GLB packaging.
  Do not remove this credit from shipped game and documentation.

## Public domain / CC0

- **Pocillopora damicornis caespitosa** — **The Smithsonian Institution**.
  Original: https://sketchfab.com/3d-models/pocillopora-damicornis-caespitosa-662c5b9144334e678b871f1960c03392
  **CC0/Public Domain** per listing. The uploaded original is a 100,000 triangle scene; It has not been copied into the runtime until a justified LOD is reviewed.
- **Coral Fort Wall 03**, **Coral Ground 02**, **Lambis Shell**, **Rock Moss Set 01** — **Poly Haven**, CC0.
  - https://polyhaven.com/a/coral_fort_wall_03
  - https://polyhaven.com/a/coral_ground_02
  - https://polyhaven.com/a/lambis_shell
  - https://polyhaven.com/a/rock_moss_set_01
  Material textures were resized from the supplied 4K Blender archive maps to 1K WebP (albedo, roughness, normal). 4K displacement maps stay in the original ZIP archives and are deliberately excluded from mobile downloads. The Poly Haven ZIPs are Blender scene formats, not directly runtime-ready GLB models; the Lambis shell and rock geometry will be converted separately.

## Provenance and usage controls

- Attribution is **not optional** for the Kanna-Nakajima coral set.
- All model assets are currently review-only and never affect Oval Jump Test physics or geometry.
- This preview is not evidence of finished course art, LOD, lighting, collision, accessibility or calibrated lap timing.
- Keep original authorship metadata intact when further optimizing assets.

## Original hero props (original IP)

- **city-gate, coral-tower, giant-clam, jellyfish, market-stall, mermaid-statue, pearl-lantern, sea-urchin** — original SuiKart props.
  Source GLBs (~60 MB, 1–4 MB JPEG/PNG maps each) live in `art-source/coral-city/` and are never bundled. Runtime copies in `public/coral-city/props/<name>.glb` are produced by `scripts/optimize-coral-props.mjs` (gltf-transform: textures resized to 1024², or 512² for urchin/jellyfish/lantern, re-encoded WebP q82; ~6.2 MB total).