# Psy-CAD

A browser music visualizer for real CAD engineering data with a futuristic, psychedelic neon look: fly infinitely through a 12-layer CERN PCB stack, real CERN LHC detector wireframe geometry, or glowing SDF numeric spreadsheets — or drop your own 2D CAD file onto the page — turn on microphone or tab audio, and watch it react on the beat.

Live at [psy-cad.pages.dev](https://psy-cad.pages.dev).

Open `index.html` over HTTP (e.g. Cloudflare Pages or any local static server so the lazy-loaded `data/*.bin` world assets can stream in on demand). Needs WebGL2 (recent Chrome, Edge, Firefox, or Safari 15+). Chrome or Edge is needed for tab-audio capture.

## What's in Psy-CAD v3

- **Infinite 3D Fly-Through Worlds** — chosen one world at a time in the **CAD type** liquid-glass pill, lazy-loading each world's pre-baked binary asset on demand:
  1. **PCB (`pcb3d`) — CERN WREN-V 12-Layer Stack**: Real KiCad 9 demo board `vme-wren` (160×233 mm, 12 copper layers, ~32.5k tracks/arcs, 13.6k decimated keyhole-free pour contours, 7.4k pads, 4.9k vias/THT barrels, 8.6k silkscreen segments, CERN-OHL-W-2.0+), pre-baked offline from the ~70 MB `.kicad_pcb` into a **412 KB** deflated binary (`data/wren-v.bin`). All 12 copper layers stack along the flight axis with depth gaps and glowing 3D via tunnels connecting layers, repeating seamlessly with mirroring, stack reversal, rotation, offset, and hue shifts.
  2. **CERN Detector (`cern`) — LHC ATLAS & CMS Wireframes**: Real CERN detector geometries from ROOT (`atlas.root` and `cms.root`), pre-baked offline via `jsroot` into compact instanced edge wireframes (`data/cern-atlas.bin` **101 KB**, `data/cern-cms.bin` **75 KB**) covering all major subsystems (beam pipe, inner detector, calorimeters, 8-fold toroid magnet, muon spectrometer). Flies endlessly down the beam axis through ATLAS, CMS, or an alternating ATLAS ↔ CMS chain with azimuthal twist and variation.
  3. **Tables (`tables`) — Infinite Numeric Spreadsheets**: Procedurally generated dense spreadsheets (0 KB network asset) with real numeric digits, headers, totals, and formula columns rendered via a runtime 1024×384 signed-distance-field (SDF) glyph atlas, gliding sheet after sheet into depth fog.
- **Classic 2D CAD types kept below a divider** — all 7 v2 CAD types (Gerber PCB, KiCad schematic, GDSII chip, DXF mechanical & floor plan, GeoJSON topo, CSV data) plus drag-and-drop / file import remain accessible below the three v3 worlds in the CAD pill.
- **Calm, beat-locked music reactivity** — AudioWorklet 128-sample hop analysis with 3-band filter bank, spectral flux onset detection, and tempo-locked beat phase. Motion phases integrate incrementally with smoothed drive (no fast-forward jump on music start/stop), and glow pulses are strictly beat-locked and luminance-capped.
- **6 original neon palettes** — `Neon`, `Synthwave`, `Ice`, `Infrared`, `Acid`, and `Gerber`.
- **Liquid-glass dock UI & credit line** — floating **Sound**, **CAD type**, **Theme** pills plus **Fullscreen**, and an unobtrusive bottom-left credit line naming the active dataset and licence.
- **Dev tuning panel (`P` or `?dev=1`)** — adds the **Fly-Through (3D)** knob group (`flySpeed`, `flySpacing`, `flyDensity`, `flyLineWidth`, `flyGlow`, `flyFog`, `flySway`, `flyRoll`, `flyFov`, `flyBeatWave`, `flyVias`) while keeping v2 preset JSON export/import and `localStorage` presets fully backward compatible.

## Controls

- **Dock (bottom center)**: Sound (`Off` / `Mic` / `Tab`), CAD type (3 infinite 3D worlds + 7 classic 2D types + `Import file…`), Theme (6 palettes), Fullscreen. Auto-hides after 2.6 s idle; returns on mouse move.
- **Drag & drop**: Drop a Gerber `.zip`, loose Gerbers, a folder, `.kicad_sch`, `.gds`, `.dxf`, `.geojson`, or `.csv` anywhere on the page.
- **Keyboard**: `F` fullscreen · `H` hide UI · `P` dev tuning panel (`Esc` closes) · `O` import drawing · `M` mic · `T` tab audio · `I` sound off · `N` / `Shift+B` next / previous sample (e.g. ATLAS ↔ CMS ↔ Chained) · `G` glitch flash.

## Dev Panel, Presets & Config

Press `P` or open with `?dev=1`.

- Double-click any slider to reset it to default, or click `↺` on a group header to reset that group.
- Save, load, rename, and delete named presets in `localStorage` (`psycad.v3.presets`, automatically migrating existing `psycad.v2.presets`).
- Click **Copy JSON** or **Download** to share tuning settings, or paste/load v2 or v3 JSON via **Import / Paste**.
- To bake a preset in as the permanent default, paste the copied JSON into `<script type="application/json" id="pcbviz-config">` in `src/template.html` (or `index.html`).
- Precedence: defaults < `#pcbviz-config` < saved `localStorage` settings < URL params (`?palette=ice&cad=cern&flySpeed=0.9&flyFog=1.1&dev=1&reset=1`).

## Build & Offline Asset Baking

```bash
cd tools && npm ci && cd ..
node src/build.mjs
```

To regenerate the pre-baked lazy binary assets in `public/data/` (served at `/data/*.bin` on Cloudflare Pages):

```bash
# 1. CERN WREN-V 12-layer PCB (~70 MB .kicad_pcb -> 412 KB public/data/wren-v.bin)
node tools/bake-wren.mjs /path/to/vme-wren.kicad_pcb public/data/wren-v.bin

# 2. CERN ROOT detector geometries (atlas.root / cms.root -> 101 KB / 75 KB)
node tools/bake-cern.mjs /path/to/atlas.root public/data/cern-atlas.bin atlas
node tools/bake-cern.mjs /path/to/cms.root public/data/cern-cms.bin cms
```

See `samples/SAMPLES.md` and `gerbers/README.md` for full dataset provenance, credits, and licence notes.
