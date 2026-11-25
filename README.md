# Psy-CAD

A browser music visualizer for CAD drawings with a futuristic, psychedelic neon look: pick a bundled drawing or drop your own CAD file onto the page, turn on microphone or tab audio, and watch it react on the beat.

Live at [psy-cad.pages.dev](https://psy-cad.pages.dev).

Double-click `index.html`. Works offline from `file://` (everything — code, four real PCB Gerber boards, and bundled CAD samples for all 7 drawing types — is embedded in a single ~4 MB file). Needs WebGL2 (recent Chrome, Edge, Firefox, or Safari 15+). Chrome or Edge is needed for tab-audio capture.

## What's in Psy-CAD v2

- **One unified, fully tunable visualization** — merges the best of Cruise, Stack, Peel, Trace, and Sweep into a single rigid-transform renderer where every aspect is a live knob: zoom (default zoomed in so the drawing fills the screen), camera drift & pan, 3D stack tilt & orbit, layer stacking & parallax offset, rigid layer peel & isolation, geodesic trace pulses, beat net flashes, pad sparkle, sweep highlight band, trails, bloom, glitch, flicker, colour fringe, per-band audio reactivity, beat response, and idle motion. Rigid transforms only — never warps or bends the geometry.
- **6 original neon palettes** — `Neon`, `Synthwave`, `Ice`, `Infrared`, `Acid`, and `Gerber`.
- **7 CAD drawing types** — powered by `src/cad/` with bundled samples (`samples/SAMPLES.md`) and drag-and-drop / file import:
  - **PCB board** (Gerber RS-274X + Excellon drill: Cynthion, Glasgow revC3, Jetson Baseboard, Arduino Uno)
  - **PCB schematic** (KiCad `.kicad_sch`)
  - **Chip layout** (GDSII `.gds`)
  - **Mechanical** (ASCII `.dxf`)
  - **Floor plan** (ASCII `.dxf`)
  - **Topo map** (GeoJSON contours `.geojson`)
  - **Data CSV** (`.csv` / `.tsv` contour + scope-trace plate)
- **Liquid-glass dock UI** — three floating liquid-glass pills at bottom center (**Sound**: Off / Mic / Tab, **CAD type**, **Theme**) plus a floating **Fullscreen** button. Auto-hides when idle and glides back on mouse move.
- **AudioWorklet audio-clock sync** — 128-sample hop analysis on the audio thread with 3-band filter bank, 256-point FFT spectral flux, adaptive median onset detection, and tempo-locked beat phase prediction.
- **Dev tuning panel (`P` or `?dev=1`)** — every knob grouped and labelled with live updates, live audio band meters, **named presets** (save, load, rename, delete in `localStorage`), and **JSON export/import** (copy to clipboard, download `.json`, paste or load `.json`).

## Controls

- **Dock (bottom center)**: Sound (`Off` / `Mic` / `Tab`), CAD type (7 bundled types + `Import file…`), Theme (6 palettes), Fullscreen. Auto-hides after 2.6 s idle; returns on mouse move.
- **Drag & drop**: Drop a Gerber `.zip`, loose Gerbers, a folder, `.kicad_sch`, `.gds`, `.dxf`, `.geojson`, or `.csv` anywhere on the page.
- **Keyboard**: `F` fullscreen · `H` hide UI · `P` dev tuning panel (`Esc` closes) · `O` import drawing · `M` mic · `T` tab audio · `I` sound off · `N` / `Shift+B` next / previous sample · `G` glitch flash.

## Dev Panel, Presets & Config

Press `P` or open with `?dev=1`.

- Double-click any slider to reset it to default, or click `↺` on a group header to reset that group.
- Save, load, rename, and delete named presets in `localStorage` (`psycad.v2.presets`).
- Click **Copy JSON** or **Download** to share tuning settings, or paste/load JSON via **Import / Paste**.
- To bake a preset in as the permanent default, paste the copied JSON into `<script type="application/json" id="pcbviz-config">` in `src/template.html` (or `index.html`).
- Precedence: defaults < `#pcbviz-config` < saved `localStorage` settings < URL params (`?palette=ice&cad=chip&zoom=2.0&stackTilt=0.5&dev=1&reset=1`).

## Build & Verify

```bash
cd tools && npm ci && cd ..
node src/build.mjs
```

See `samples/SAMPLES.md` and `gerbers/README.md` for bundled drawing credits and licences.
