# Psy-CAD

A browser music visualizer for real CAD engineering data. One world at a time, it flies forward at a steady speed through a stacked CERN PCB, the inside of a wireframe sounding-rocket module, layers of live spreadsheets and charts, layers of engineering drawings and schematics, or layers of code editors. When the music stops, the flight slows to a crawl.

Live at [psy-cad.pages.dev](https://psy-cad.pages.dev). The v3 preview for this branch is [cursor-psy-cad-v3-96a7.psy-cad.pages.dev](https://cursor-psy-cad-v3-96a7.psy-cad.pages.dev).

Open `index.html` over HTTP so the lazy-loaded `data/*.bin` assets can load. Needs WebGL2. Chrome or Edge is needed for tab and system audio capture.

## Worlds

The app opens on the CERN WREN-V PCB. The other worlds are in the CAD type pill, and each world's binary is fetched the first time you select it.

1. **PCB** — CERN WREN-V, a 12-layer KiCad board (CERN-OHL-W-2.0). Tracks, pour outlines, pads, silk, and via columns. Through-via columns run continuously from one board repeat into the next. `public/data/wren-v.bin` is about 412 KB.
2. **Mechanical (FENRIR Rocket)** — an interior fly-through of the **REXUS FENRIR Sounding Rocket Experiment Module (V31)** by Project FENRIR (REXUS student sounding rocket experiment, Luleå University of Technology), CERN-OHL-P-2.0. Source: [gitlab.com/project-fenrir/fenrir-cad](https://gitlab.com/project-fenrir/fenrir-cad) commit `0c145cea14b428c4f3cb81db2239f0de823e5c34`, `mechanical/REXUS FENRIR Experiment Assembly V31.step`. The exact B-rep edges (circles, arcs, splines and lines, not triangle soup) are baked offline with OpenCascade to `public/data/mech-fenrir.bin` (1.5 MB, 220,000 segments, 1,108 part instances).
   - Copies of the module are stacked nose to tail and centred on the flight axis, so the camera flies straight through the fuselage. The outer rings frame the view as a tunnel, and deeper fog shows the next stages coming.
   - Interior parts part radially as the camera approaches and close again behind it. Each part knows its own minimum radius about the axis. Parts beside the axis slide outward along their centroid direction by exactly what they lack. Parts that span the axis, such as bulkhead plates and the central stack, open like an iris. The outer shell stays in place. Anything still crossing the corridor right at the lens fades instead of clipping.
   - Neighbouring modules sit at gently alternating angles and all roll very slowly, driven by time only. Music never moves the geometry or the camera. Beat glints light whole parts.
   - The shell and rings are drawn a little brighter than the interior, which keeps the tunnel crisp.
   - Arcs and circles are smooth: at load, `src/worlds/curves.js` fits the baked points with circular arcs and adds steps where the camera comes close. Distant modules use a lighter copy.
   - Knobs: module spacing, corridor width, edge density, explode (parting strength; 0.55 exactly clears the corridor), roll.
   - `?world=mech-fenrir` (or `mech`, `fenrir`, `rocket`) opens it directly.
3. **Spreadsheets** — layers of live spreadsheets and chart sheets at many depths.
   - Live sheets: column B and `CALC` recalculate with rolling GPU digits, `FX = B + CALC` per row, the totals row is the real sum of each column, and `TREND` holds live sparklines.
   - Chart sheets (`src/worlds/charts.js`) draw themselves as they come closer: columns, trend lines, scatter with regression, gauges, pivot table, candlesticks, cost bridge with a share ring, a formula dependency diagram, and a surface plot and a column matrix that stand out of the page in 3D. All data is synthetic.
   - Knobs: layer spacing, sheet density, recalc speed. `?world=spreadsheets` (the old `?world=tables` still works).
4. **Drawing** — layers of 21 engineering sheets that a pen plotter draws as you approach: 12 part drawings, 5 PCB schematics and 4 electrical diagrams.
   - The part views, sections and sizes come from the real FENRIR edges in `mech-fenrir.bin` (`src/worlds/drafting.js`). Millimetres assume the 356 mm REXUS fuselage diameter. The assembly section leaves out the shell, and a part without a clean cut gets no section. Part titles are descriptive names. Tolerances and GD&T values are illustrative, so do not manufacture from these sheets.
   - The circuits (`src/worlds/schematics.js`) are a power tree, flight computer, sensor front end, memory bus and motor drive, plus a single-line diagram, wire harness, ladder logic and panel wiring. They are original and illustrative, not FENRIR's electronics, and not meant to be built.
   - Knobs: layer spacing, sheet density, plotter pace. `?world=mech-drawing` (or `drawing`, `blueprint`, `cad-drawing`).
5. **Code** — layers of editor panes that type and scroll by themselves: Psy-CAD's own JS and GLSL, plus C firmware for a rocket flight computer, a git diff, and build and test output written for this world (`src/worlds/code-content.js`).
   - Knobs: layer spacing, typing speed. `?world=code` (or `editor`, `ide`).

Spreadsheets, Drawing and Code share `src/worlds/layers.js`: one to four sheets per layer, of different sizes, facing the camera or standing along the path as walls and floors. A thin veil behind each sheet dims what lies further back, and wires run through all layers like the PCB's vias. The camera flies between and through them.

Flight speed, sway, roll, spacing, and field of view do not follow the beat or the loudness. The one link to the sound is the idle crawl (`src/flight.js`): after 2 s of silence the flight eases down to *Idle speed* (default 10% of the flight speed), and it eases back when music returns. Glow, colour, and brightness do. In the default Mood style, pulses stay beat-locked under the pulse cap.

## Audio input

Pick a source in the dock's sound menu, or in the dev panel (`P`) under *Music reactivity → Audio input*. The last source and input device are remembered in this browser and marked *suggested*; capture always waits for your click. `?audio=tab`, `system` or `mic` sets the suggestion (`device` is an old name for `mic`).

- **Mic / input**: a microphone, line-in or any other audio input. Chrome's own prompt chooses the device. That device is used again next time, or the default one if it is not connected. If Chrome no longer asks, *Change device* in the dev panel switches to the next connected input.
- **Tab audio**: one browser tab. Pick the tab and turn on *Also share tab audio*. Chrome shows a sharing banner that a page cannot hide.
- **System audio**: everything the Mac plays, with no banner. Pick *Entire Screen* and turn on *Also share system audio*, then press `F` for fullscreen. Needs Chrome 141+ and macOS 14.2+; Safari cannot do it. The picture of your screen is not used.

## Music and mood

The audio worklet handles onsets and tempo. Once per frame a 4096-point analyser (about 85 ms at 48 kHz) feeds `src/features.js`:

- **Loudness**: an A-weighted level, normalised against the last 5 s, drives a continuous brightness envelope (attack 30 ms, release 280 ms). *Music brightness* scales it smoothly. In silence it is exactly neutral.
- **Bands**: 8 log bands, grouped into low, mid and high, weight the line roles a little (*Band react*).
- **Mood**: valence and arousal set a position across the joyful **indigo-to-pink arc, 258°–342° in OKLCH**. Valence comes mostly from major vs minor, arousal from level, onset density, flux and tempo. Calm or minor music sits at deep electric indigo, and bright, energetic major music at hot pink. The key (Krumhansl–Kessler on a chroma with harmonic suppression, about 12 s of memory, and hysteresis) adds a small per-key offset. Critically damped springs move the palette across the arc in about 3–4 s, with no overshoot and no flicker. The six role colours, the trail tint and the fringe stay close to the mood hue, so the whole picture shifts colour. Everything stays on the arc unless *Mood range* is raised. With no music the palette rests at a violet hue (302°) and drifts slowly.

The *Mood* theme (the default) uses the engine. The other themes are fixed palettes, and their trails and fringe use the palette's own colours.

To test the feature maths without a browser, run `node tools/test-features.mjs` (a few minutes), `node tools/test-club.mjs` for the Club style alone, or `node tools/test-flight.mjs` for the idle crawl and curve smoothing (a few seconds each). It uses an original synth loop from `tools/test-synth.mjs`. `node tools/test-sources.mjs` checks the audio input picker in headless Chrome with faked capture streams.

### Club style

*Style → Reactivity* in the dev panel (or `?reactivityStyle=club`, short form `?musicStyle=club`) replaces the soft Mood response with a small virtual lighting desk, `src/club.js`:

- The whole scene flips between a dark and a bright state on every kick, with a wide haze around the lit lines. The first pair is navy and cyan.
- Tempo and beat come from their own tracker, `src/pulse.js`, which holds the BPM through breakdowns. *coast* next to the BPM in the dev panel means the tempo is being remembered through a quiet stretch.
- It detects intro, groove, breakdown, build, blackout and drop from the music and lights each one differently. The palette pair changes on every drop and every 16 bars.
- *Club wash depth* sets how far the light flips. *Drop strobe* (default 0.20, 0 = Off) only fires on drops.
- With `prefers-reduced-motion` there is no strobe, and the washes become slow and shallow.

With a fixed theme, the theme's own colours are the bright state. The background research and the mapping are in [docs/music-reactivity.md](docs/music-reactivity.md).

> **Photosensitivity:** Club flashes the whole scene up to 3 times per second, and the drop strobe is faster. Mood is the default for that reason.

## Controls

- Dock: Sound (Off, Mic / input, Tab audio, System audio), CAD type (PCB, Mechanical, Spreadsheets, Drawing, Code), Theme, Fullscreen.
- Keyboard: `F` fullscreen · `H` hide UI · `P` dev panel · `M` mic / input · `T` tab audio · `I` sound off · `1` to `5` select a world · `N` / `B` next model · `Esc` closes the panel.

## Dev panel

Press `P` or open `?dev=1`.

The top of the panel shows the source, BPM, frame rate, and a live mood readout: key, valence and arousal, the arc hue, the six current colours, and the loudness and band meters.

With `?dev=1` (not with `P` alone) the panel also has a **Capture** card for beat-tracking reports. *Record input* records the live input, and stopping saves it as a WAV. *Export beat JSON* saves the tracker's state for the same span: time, BPM shown, coast, section, wash, lock and kick times. Both files are made in the browser and nothing is uploaded.

`?dev=1` also shows a **frame-time HUD** at the top left (`H` hides it with the rest of the UI):

- `FPS`: the last 5 s, and the estimated display refresh. `FRAME`: median, 95th percentile and worst interval over the same 5 s.
- `LONG`: frames slower than 1.5 refresh intervals in the last 60 s, and the rate per minute.
- `GPU` / `CPU`: what one frame costs. If both are well below the refresh interval while `LONG` climbs, the drops come from outside the page.
- `SCALE`: render scale, render size, and how often the scale has changed.
- The strip has one bar per frame, newest on the right. Long frames are pink.

The knobs:

- **Vis type**: PCB (with layer toggles), Mechanical, Spreadsheets, Drawing, and Code. The active world is expanded. *Via tunnels* sets via brightness on a perceptual curve: 0 is Off and the default is 0.40.
- **Music reactivity**
  - *Audio input*: source, stop, change device.
  - *Style*: Mood or Club, Club wash depth, drop strobe.
  - *Response*: audio gain, music brightness, music glow, band react, beat halo, pulse cap, onset sensitivity, tempo prior.
  - *Mood*: mood colours (how far music moves the palette), mood range (84° = the indigo-to-pink arc, up to the full 360° wheel), mood speed, idle drift, colour phase.
- **General**
  - *Flight*: speed, idle speed (0 = stop, 100% = no slowdown), idle ease (seconds), field of view, fog, sway, roll.
  - *Look*: line width, glow, exposure, saturation, bloom, trails, trail tint, colour fringe, grain, vignette.

Saved settings and presets are migrated when they load (config v11):

- The retired Bass, Mid and High react knobs become *Band react* (their average).
- A changed *Intensity* is folded into exposure.
- The old Neon default becomes Mood.
- The old *Via tunnels* default (1.0, width only) becomes the new 0.40 brightness default. Other values are scaled by 0.4.
- Tables is now called Spreadsheets. Saved settings, presets and links with the old name still work.
- The old Tables cursor-speed knob is gone, along with the cursor.
- The retired Voron and NeoRacer models (`mech-voron`, `mech-neoracer`, also in `?world=` and `?sample=`) open the FENRIR world. The old lane width, turntable and explode values reset once, because those knobs now mean corridor width, roll and parting strength.
- Keys with no new home are dropped.

Presets from v2 JSON still load.

## Visual inspection

`tools/inspect.mjs` shows what the visualization does over time, with and without music. It opens the built `index.html` in headless Chrome, steps it at a fixed 60 Hz, feeds audio samples through the real beat, feature and mood code, and writes an annotated contact sheet plus `metrics.json`. On the same machine, the same command gives the same picture every time.

```bash
node src/build.mjs   # the tool runs the built page, so build first

# One world, one sound
node tools/inspect.mjs --world drawing --audio synthetic:bpm=120,key=D,mode=major,energy=0.7

# Groove, breakdown, build, blackout and drop, scaled to the length of the run
node tools/inspect.mjs --audio synthetic:bpm=128,key=A,mode=minor,energy=0.9,structure=club --seconds 24 --fps 1

# The same arrangement in the Club style; 16 s at 128 BPM shows every section
node tools/inspect.mjs --param reactivityStyle=club --audio synthetic:bpm=128,key=A,mode=minor,energy=0.85,structure=club --seconds 16 --fps 1

# Music, silence, music: shows the idle crawl
node tools/inspect.mjs --audio synthetic:bpm=124,key=A,mode=minor,energy=0.8,structure=pause --seconds 27 --fps 0.4

# Fine detail at full resolution
node tools/inspect.mjs --world mechanical --size 1920x1080 --crop 800x520+1110+0

# Two sounds on the same flight, side by side
node tools/inspect.mjs --compare synthetic:bpm=92,key=A,mode=minor,energy=0.2 synthetic:bpm=128,key=C,mode=major,energy=0.9

# Your own track, with tuning overrides
node tools/inspect.mjs --world code --audio ~/Music/track.mp3 --param moodRange=2 --param flyVias=0.4
```

Other options: `--seconds` (6), `--fps` (2), `--size` (1280x720), `--out` (`shots/inspect-<timestamp>`). `--param` takes any knob key from `src/config.js`, and `viaGlow` also works for `flyVias`. `--reduced-motion` emulates `prefers-reduced-motion: reduce`. `--help` lists everything.

- **Contact sheet** (`contact-sheet.png`, or `compare.png`): each tile shows the time, detected key, mood hue, beat, kick, halo and mean luma. In Club style it shows the detected section, palette pair, wash, strobe and kick tempo instead. The section next to the time is what the synth is really playing, so the two can be compared.
- **`metrics.json`**: the same values per frame, plus a hue histogram, valence, arousal, loudness, camera position and any errors. Club runs add `club` (section, pair, wash, strobe, gain, haze, bpm); the page exposes the same data as `window.__psyCadInspect.read()`. All hues are OKLCH degrees. `fps` is offline render throughput, not the live frame rate, and is the only field that varies between runs.
- **Camera check**: every run replays the flight and fails if speed changes in any way the idle crawl cannot explain, such as a push on a beat. **Compare mode** also writes per-frame deltas and `flightMusicIndependent`, which is true only if sway, look direction, bank and field of view match exactly at every 60 Hz step, and forward distance differs only through the crawl.
- **Exit code**: 1 for WebGL errors, uncaught page errors or a camera that reacts to music; 2 for bad options.

Key detection needs several seconds of music, so use `--seconds 12` or more to judge key and mode. The tool needs Google Chrome (or Playwright's Chromium) and `npm ci` in `tools/`. Its page hook, `src/inspect.js`, is created only with `?capture=1`.

## Frame rate

The render scale (`src/quality.js`) goes down only when frames are late *and* the measured GPU time fills the refresh interval for several seconds. It returns after a long calm stretch, and never changes more often than every 8 s. Changing it allocates nothing: the targets keep their full size and only a part of them is drawn. Browsers without GPU timer queries need much longer evidence.

```bash
node tools/test-quality.mjs                  # the scaler's decisions, no browser
node tools/bench-frames.mjs                  # real-time frame pacing, quiet / loud sections
node tools/bench-frames.mjs --worlds wren-v,mech-fenrir,mech-drawing --styles club,mood
```

The benchmark opens a real Chrome window and also measures an empty page before and after each run. If that is slow too, the browser or the system limits the frame rate and the run should be repeated. Options are listed at the top of the file. To look at a scale change, use `tools/inspect.mjs --render-scale 1,0.6`.

## Build

```bash
cd tools && npm ci && cd ..
node src/build.mjs
```

Cloudflare Pages publishes `public/`. The build copies `index.html` into `public/`, and the lazy binaries already live in `public/data/`.

Regenerate binaries:

```bash
node tools/bake-wren.mjs /path/to/vme-wren.kicad_pcb public/data/wren-v.bin
/path/to/python tools/bake-mech.py "/path/to/REXUS FENRIR Experiment Assembly V31.step" public/data/mech-fenrir.bin \
  --axis z --linear 0.05 --angular 0.20 --arc-step 0.40 --max-segs 220000
```

`tools/package.json` still lists the old `@tracespace/*` and `jsroot` packages from v2. Nothing uses them any more. They stay only so the lockfile and `npm ci` keep working.

`tools/bake-mech.py` needs OpenCascade via [CadQuery](https://github.com/CadQuery/cadquery) (`OCP`). It writes `MCH4`: whole edges sorted by importance, a part id per segment (one per assembly instance), and an edge-start flag. Small screw-hole circles are capped to a share of the budget. `--axis x|y|z` rotates the assembly so that axis becomes Z, the flight axis. FENRIR uses `--axis z`. `--linear` (mm) and `--angular` (rad) set how closely curves are followed, `--arc-step` caps the angle per segment on arcs, and `--max-segs` limits the file. The shipped file was baked with older, coarser settings; these defaults have not been run on the STEP file yet. `python3 tools/test-bake.py` checks the sampling and packing without OpenCascade. The baker also works with OCP 8.0. The shipped `mech-fenrir.bin` is `MCH4`. The runtime still reads older `MCH3` files and rebuilds parts and edges for them when it loads them. Provenance and licences are in `samples/SAMPLES.md`.
