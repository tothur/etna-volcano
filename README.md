# Mount Etna — 3D & WebXR Tabletop Volcano

Interactive WebGL 2 + Meta Quest 3 WebXR mixed-reality tabletop model of **Mount Etna (Sicily, Italy)** built on real **Copernicus GLO-30** elevation data and **Sentinel-2 cloudless** satellite imagery, featuring a deterministic 14-hour modern summit paroxysm sequence.

**Live site**: https://tothur.github.io/etna-volcano/

## Highlights
- **Real Modern Etna Terrain & Imagery**: `43.3 × 43.3 km` Copernicus GLO-30 DEM (`0 m` Ionian Sea to `3,325 m` summit) + `4096 × 4096` EOX Sentinel-2 Cloudless 2020 mosaic, showing Voragine (`3,403 m`), Bocca Nuova, NE Crater, SE Crater (`3,357 m`), the `7 × 5 km` **Valle del Bove** amphitheater, and the eastern Ionian coastline.
- **8-Phase Modern Paroxysm Sequence** (modeled on INGV 2021 SE Crater / 2024 Voragine paroxysms):
  *Passive Degassing* → *Strombolian Unrest* → *Vent Intensification* → *Lava Fountain Climax (600–850 m)* → *Valle del Bove Lava Overflow* → *9–11 km Tephra Plume & Lava Advance* → *Paroxysm Waning* → *Cooling & Ash Fallout*.
- **Quest 3 Tabletop MR**: Desk-locked 34 km tabletop cut with smoked-obsidian visionOS controls, sculpted curved corner resizers, precision compass turntable dial, **25-joint tracked hand occlusion**, and optimized stereo volumetric smoke.

## Run locally & test
```bash
python3 -m http.server 8080
node --test tests/eruption-model.test.mjs tests/quest-tabletop.test.mjs tests/terrain-lod.test.mjs
```
