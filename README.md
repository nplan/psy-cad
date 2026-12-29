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
3. **Tables** — procedural spreadsheet sheets with a runtime SDF glyph atlas. Sheets face the camera, four on screen at once. Column B and `CALC` recalculate with rolling GPU digits, `FX = B + CALC` per row, the totals row is the real sum of each column (live columns roll as they change), and `TREND` holds live sparklines. A progress strip shows the recalc.

Flight speed, sway, roll, spacing, and field of view do not follow the music. Glow, colour, and brightness do, and pulses stay beat-locked under the pulse cap.

## Music and mood

The audio worklet handles onsets and tempo. Once per frame a 4096-point analyser (about 85 ms at 48 kHz) feeds `src/features.js`:

- **Loudness**: an A-weighted level, normalised against the last 5 s, drives a continuous brightness envelope (attack 30 ms, release 280 ms). *Music brightness* scales it smoothly. In silence it is exactly neutral.
- **Bands**: 8 log bands, grouped into low, mid and high, weight the line roles a little (*Band react*).
- **Mood**: valence and arousal set a position across the joyful **indigo-to-pink arc, 258°–342° in OKLCH**. Valence comes mostly from major vs minor, arousal from level, onset density, flux and tempo. Calm or minor music sits at deep electric indigo, and bright, energetic major music at hot pink. The key (Krumhansl–Kessler on a chroma with harmonic suppression, about 12 s of memory, and hysteresis) adds a small per-key offset. Critically damped springs move the palette across the arc in about 3–4 s, with no overshoot and no flicker. The six role colours, the trail tint and the fringe stay close to the mood hue, so the whole picture shifts colour. Everything stays on the arc unless *Mood range* is raised. With no music the palette rests at a violet hue (302°) and drifts slowly.

The *Mood* theme (the default) uses the engine. The other themes are fixed palettes, and their trails and fringe use the palette's own colours.

To test the feature maths without a browser, run `node tools/test-features.mjs`. It uses an original synth loop from `tools/test-synth.mjs`.

## Controls

- Dock: Sound (Off / Mic / Tab), CAD type (PCB, Mechanical, Tables), Theme, Fullscreen.
- Keyboard: `F` fullscreen · `H` hide UI · `P` dev panel · `M` mic · `T` tab audio · `I` sound off · `1` `2` `3` select a world · `N` / `B` next model · `Esc` closes the panel.

## Dev panel

Press `P` or open `?dev=1`.

The top of the panel shows the source, BPM, frame rate, and a live mood readout: key, valence and arousal, the arc hue, the six current colours, and the loudness and band meters.

- **Vis type**: PCB (with layer toggles), Mechanical, and Tables. The active world is expanded. *Via tunnels* sets via brightness on a perceptual curve: 0 is Off and the default is 0.40.
- **Music reactivity**
  - *Response*: audio gain, music brightness, music glow, band react, beat halo, pulse cap, onset sensitivity, tempo prior.
  - *Mood*: mood colours (how far music moves the palette), mood range (84° = the indigo-to-pink arc, up to the full 360° wheel), mood speed, idle drift, colour phase.
- **General**
  - *Flight*: speed, field of view, fog, sway, roll.
  - *Look*: line width, glow, exposure, saturation, bloom, trails, trail tint, colour fringe, grain, vignette.

Saved settings and presets are migrated when they load (config v7):

- The retired Bass, Mid and High react knobs become *Band react* (their average).
- A changed *Intensity* is folded into exposure.
- The old Neon default becomes Mood.
- The old *Via tunnels* default (1.0, width only) becomes the new 0.40 brightness default. Other values are scaled by 0.4.
- The Tables cursor-speed knob is gone, along with the cursor.
- Keys with no new home are dropped.

Presets from v2 JSON still load.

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

`tools/package.json` still lists the old `@tracespace/*` and `jsroot` packages from v2. Nothing uses them any more. They stay only so the lockfile and `npm ci` keep working.

`tools/bake-mech.py` needs OpenCascade via [CadQuery](https://github.com/CadQuery/cadquery) (`OCP`). It writes `MCH4`: whole edges sorted by importance, a part id per segment (one per assembly instance), and an edge-start flag. Small screw-hole circles are capped to a share of the budget. The runtime still reads the older `MCH3` files; the shipped `mech-*.bin` are `MCH3`, and the app rebuilds parts and edges for them when it loads them. Provenance and licences are in `samples/SAMPLES.md`.
