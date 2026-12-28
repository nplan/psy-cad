# Psy-CAD

A browser music visualizer for real CAD engineering data. One world at a time, it flies forward at a constant speed through a stacked CERN PCB, a wireframe mechanical assembly, or dense numeric spreadsheets.

Live at [psy-cad.pages.dev](https://psy-cad.pages.dev). The v3 preview for this branch is [cursor-psy-cad-v3-96a7.psy-cad.pages.dev](https://cursor-psy-cad-v3-96a7.psy-cad.pages.dev).

Open `index.html` over HTTP so the lazy-loaded `data/*.bin` assets can load. Needs WebGL2. Chrome or Edge is needed for tab-audio capture.

## Worlds

The app opens on the CERN WREN-V PCB. The other worlds are in the CAD type pill, and each world's binary is fetched the first time you select it.

1. **PCB** — CERN WREN-V, a 12-layer KiCad board (CERN-OHL-W-2.0). Tracks, pour outlines, pads, silk, and via columns. Through-via columns run continuously from one board repeat into the next. `public/data/wren-v.bin` is about 412 KB.
2. **Mechanical** — exact B-rep edges from an open STEP assembly, tessellated offline with OpenCascade (circles, arcs, and lines, not triangle soup). Two models:
   - Voron 2.4r2 full assembly (GPL-3.0), `public/data/mech-voron.bin`
   - NeoRacer full vehicle (CERN-OHL-S-2.0), `public/data/mech-neoracer.bin`
   Copies alternate left and right of the flight lane, so the camera glides past them. Each copy turns slowly on a turntable and cycles between assembled and exploded, part by part. Beat glints light whole parts. The loader rebuilds parts and continuous edges from the baked segments, then keeps the most important whole edges first, so a shorter prefix gives a clean far LOD. Knobs: copy spacing, lane width, edge density, explode, turntable.
3. **Tables** — procedural spreadsheet sheets with a runtime SDF glyph atlas. Sheets face the camera, four on screen at once. Column B and `CALC` recalculate with rolling GPU digits, `FX = B + CALC` per row, the totals row is the real sum of each column (live columns roll as they change), and `TREND` holds live sparklines. A cursor moves between the live cells and a progress strip shows the recalc.

Flight speed, sway, roll, spacing, and field of view do not follow the music. Glow, colour, and brightness do, and pulses stay beat-locked under the pulse cap.

## Controls

- Dock: Sound (Off / Mic / Tab), CAD type (PCB, Mechanical, Tables), Theme, Fullscreen.
- Keyboard: `F` fullscreen · `H` hide UI · `P` dev panel · `M` mic · `T` tab audio · `I` sound off · `1` `2` `3` select a world · `N` / `B` next model · `Esc` closes the panel.

## Dev panel

Press `P` or open `?dev=1`.

- **Vis type** — the knobs for PCB, Mechanical, and Tables. The active world is expanded.
- **Music reactivity** — gain, brightness, glow, pulse cap, onset threshold, band reacts, beat punch, colour fringe, tempo prior.
- **General** — speed, field of view, fog, line width, sway, roll, exposure, bloom, trails.

Presets still load from v2 JSON. Retired keys are mapped when they have a home (`flySpacing`, `flyDensity`, `flyBeatWave`, old CAD type ids) and ignored otherwise.

## Build

```bash
cd tools && npm ci && cd ..
node src/build.mjs
```

Cloudflare Pages publishes `public/`. The build copies `index.html` into `public/`, and the lazy binaries already live in `public/data/`.

Regenerate binaries:

```bash
node tools/bake-wren.mjs /path/to/vme-wren.kicad_pcb public/data/wren-v.bin
/path/to/python tools/bake-mech.py /path/to/assembly.step public/data/mech-name.bin
```

`tools/bake-mech.py` needs OpenCascade via [CadQuery](https://github.com/CadQuery/cadquery) (`OCP`). It writes `MCH4`: whole edges sorted by importance, a part id per segment (one per assembly instance), and an edge-start flag. Small screw-hole circles are capped to a share of the budget. The runtime still reads the older `MCH3` files; the shipped `mech-*.bin` are `MCH3`, and the app rebuilds parts and edges for them when it loads them. Provenance and licences are in `samples/SAMPLES.md`.
