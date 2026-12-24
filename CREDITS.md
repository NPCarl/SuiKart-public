# SuiKart credits

[Back to SuiKart](README.md)

## Communities

I built these tracks as a tribute to some of my favorite communities on Sui. Lofi inspired Sno-Fi Summit, Snorkel Explorers inspired Coral City Circuit, Pumplienz inspired Area Fifty-Fun and TapDrop inspired Downpour Drift.

Community artwork, names and logos belong to their respective creators. SuiKart is an independent project.

## Gameplay and trailer

The screenshots in the README come from my [CLAY III gameplay trailer](https://youtu.be/D3rNbGjWd9w). Reg’s commentary is part of the game.

## Music and commentary

- **Menu music** — I made the selection-screen theme for SuiKart. The track and kart menus use `music-menu.mp3`.
- **Race music** — Each circuit has its own generated theme. The [music source list](scripts/music-sources.json) records the CreativeClaw-hosted takes and edits for Sno-Fi Summit, Coral City Circuit, Area Fifty-Fun and Downpour Drift. The [audio catalog](src/audio/catalog.ts) sets the loop points and playback rates.
- **Reg Ledger** — I generated Reg’s voice clips locally on my laptop. The [commentary director](shared/commentary/) chooses recorded lines as the race unfolds. The voice in the trailer comes from gameplay.

## Sound effects

The [sound effects manifest](scripts/sfx-sources.json) lists 72 generated effects and their CreativeClaw-hosted source takes. The game also uses [synthesized fallback sounds](src/audio/dsp.ts).

### Horn recordings

The project records list these BigSoundBank recordings as CC0. Filenames are relative to `public/audio/sfx/`.

| File | Original recording | BigSoundBank ID |
| --- | --- | --- |
| `horn-ahooga.mp3` | [Oogah horn #2](https://bigsoundbank.com/oogah-horn-2-s2541.html) | 2541 |
| `horn-party.mp3` | [Party horn #2](https://bigsoundbank.com/party-horn-2-s1554.html) | 1554 |
| `horn-rooster.mp3` | [Cock song #1](https://bigsoundbank.com/) | 0440 |
| `horn-moo.mp3` | [Cow moos #3](https://bigsoundbank.com/) | 2383 |
| `horn-goat.mp3` | [Bleating goat #1](https://bigsoundbank.com/) | 0279 |

The CC0 designation above applies only to the five horn recordings. The manifests document the sources of the other sounds without granting reuse rights.

## Track art

### Coral City Circuit

Five coral models are adapted from [Soft Coral Set](https://sketchfab.com/3d-models/soft-coral-set-256355f15fcb4095af17b75ae572bff0) by Kanna-Nakajima (CC BY). I separated the geometry, normalized the pivots and resized the textures. [More Coral City sources](docs/coral-city/ASSET_CREDITS.md).

### Sno-Fi Summit and Downpour Drift

[Sno-Fi Summit art and materials](docs/alpine/ASSET_CREDITS.md) · [Downpour Drift art and materials](docs/downpour/ASSET_CREDITS.md)

### Area Fifty-Fun

The [texture import script](scripts/fetch-fiftyfun-textures.mjs) converts nine [Poly Haven](https://polyhaven.com/license) CC0 materials into 1024 × 1024 WebP maps for color, normals and roughness.

| Material key | Source |
| --- | --- |
| sand | [aerial sand](https://polyhaven.com/a/aerial_sand) |
| rock | [red sandstone wall](https://polyhaven.com/a/red_sandstone_wall) |
| stucco | [white stucco](https://polyhaven.com/a/white_stucco) |
| tin | [worn corrugated iron](https://polyhaven.com/a/worn_corrugated_iron) |
| precast | [concrete wall 008](https://polyhaven.com/a/concrete_wall_008) |
| plate | [metal plate](https://polyhaven.com/a/metal_plate) |
| asphalt | [asphalt 02](https://polyhaven.com/a/asphalt_02) |
| hangarFloor | [hangar concrete floor](https://polyhaven.com/a/hangar_concrete_floor) |
| shutter | [painted metal shutter](https://polyhaven.com/a/painted_metal_shutter) |

## Fonts and flags

Montserrat and Exo 2 are distributed under the SIL Open Font License 1.1. [Font credits and license files](src/ui/fonts/CREDITS.md).

Flag images by [Twemoji](https://github.com/twitter/twemoji), Twitter, Inc. and other contributors ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). Packaged as a flag font by [TalkJS](https://github.com/talkjs/country-flag-emoji-polyfill).
