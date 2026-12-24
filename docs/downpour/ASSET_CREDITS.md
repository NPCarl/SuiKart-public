# Downpour Drift: asset credits

## Surface textures

All four texture sets are from [ambientCG](https://ambientcg.com), released under [Creative Commons CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (public domain: free for commercial use, no attribution required). They are credited here anyway so the source of every file is on record.

| Set in the game (`public/downpour/textures/`) | ambientCG asset | Used for |
|---|---|---|
| `asphalt` (albedo + normal) | [Asphalt031](https://ambientcg.com/view?id=Asphalt031) | every road surface, the High Road deck |
| `paving` (albedo) | [PavingStones128](https://ambientcg.com/view?id=PavingStones128) | the pavement round every block |
| `concrete` (albedo) | [Concrete044C](https://ambientcg.com/view?id=Concrete044C) | the city floor, stone podiums and piers, concrete towers, roofs and roof plant |
| `brick` (albedo + normal) | [Bricks097](https://ambientcg.com/view?id=Bricks097) | brick buildings and podiums, the service alley's walls |

Each set is the 1K-JPG download converted to WebP: six files, 0.46 MB in all (the road normal map at 1024 px, the rest at 512 px). The shaders use them as detail over the track's night palette, not as colour, so every albedo is graded to the same mid brightness and partly drained of its own hue. Only the road and the alley brick, which are seen wet and close, carry a normal map. The whole step is repeatable:

```
node scripts/build-downpour-textures.mjs <folder holding the unzipped ambientCG sets>
```

The manhole covers, drain grates, barrier panels, boost chevrons and the alley's murals are drawn in code (`src/tracks/downpour/materials.ts`): no image files.

## 3D models

The eight models in `public/downpour/props/` (the Drop gate, aqueduct ramp, cargo drone, freight container, hazard props and more) are original SuiKart models, prepared by `scripts/optimize-downpour-props.mjs`.