# Kart bodies

These are the unlockable kart bodies for single player. The game loads the optimized versions from `public/`; the files here are the sources.

To rebuild a kart from scratch:

```
node scripts/rig-new-kart.mjs iceshark art-source/karts/iceshark-body.glb
node scripts/clean-kart-hubs.mjs --only ice-shark-wheels.glb
node scripts/rebuild-kart-wheels.mjs --only ice-shark-wheels.glb
node scripts/rebuild-kart-wheels.mjs --race --only ice-shark-wheels.glb
node scripts/make-kart-lods.mjs 0.3 --only ice-shark-wheels.glb
node scripts/make-kart-lite.mjs --only ice-shark-wheels.glb
node scripts/compress-kart-extras.mjs
```

The names change a little along the way: `timemachine` becomes `time-machine-wheels.glb`, and `suicart` becomes `suicart-wheels.glb`. To rig the voxel body, run `node scripts/rig-new-kart.mjs suicart art-source/karts/suicart-voxel-body.glb`.