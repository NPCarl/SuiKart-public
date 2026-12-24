# Sno-Fi Summit: asset credits

## Surface textures

All six texture sets are from [ambientCG](https://ambientcg.com), released under [Creative Commons CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (public domain: free for commercial use, no attribution required). They are credited here anyway so the source of every file is on record.

| Set in the game (`public/alpine/textures/`) | ambientCG asset | Used for |
|---|---|---|
| `snow` | [Snow004](https://ambientcg.com/view?id=Snow004) | open ground, snowbanks, drifts |
| `snowPacked` | [Snow010A](https://ambientcg.com/view?id=Snow010A) | every groomed road surface |
| `ice` | [Ice004](https://ambientcg.com/view?id=Ice004) | glacier walls, the Ice Cave and Ice Tunnel, the lake floor, the skating pond |
| `rock` | [Rock030](https://ambientcg.com/view?id=Rock030) | the Gorge cliffs, the Corkscrew pinnacle, causeways, stonework, the far peaks |
| `planks` | [Planks021](https://ambientcg.com/view?id=Planks021) | pale timber: rails, decks, the Ski Jump |
| `planksDark` | [Planks012](https://ambientcg.com/view?id=Planks012) | dark timber: trestles, posts, sheds |

Each set is the 1K-JPG download, converted to WebP (albedo and normal at 1024 px, roughness at 512 px). The `rock` and `ice` colour maps are graded (brightened, and the rock drained to grey) so they sit in the track's cold palette. The whole step is repeatable:

```
node scripts/build-alpine-textures.mjs <folder holding the unzipped ambientCG sets>
```

## 3D models

The 21 models in `public/alpine/props/` (the Lo-Fi Yeti with its walk, idle and roar clips, the start gate, summit station, chalets, pines, bobsled, giant snowball, fort turret, huts, market stall and snow groomer) are original SuiKart models, prepared by `scripts/optimize-alpine-props.mjs`.