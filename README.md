# Psy-CAD

**The engineering afterparty.**

Music visualizer for engineers.

The camera flies forward at a steady speed through a stacked CERN PCB, the inside of a wireframe sounding-rocket module, layers of engineering drawings and schematics, layers of code editors, and layers of live spreadsheets and charts. All of them in one flight, or one world at a time. When the music stops, the flight slows to a crawl.

Live at [psy-cad.pages.dev](https://psy-cad.pages.dev). The v3 preview for this branch is [cursor-psy-cad-v3-96a7.psy-cad.pages.dev](https://cursor-psy-cad-v3-96a7.psy-cad.pages.dev).

Open `index.html` over HTTP so the lazy-loaded `data/*.bin` assets can load. Needs WebGL2. Chrome or Edge is needed for tab and system audio capture.

## Worlds

The app opens on **All**, one flight through every world. It starts as soon as the first world, the PCB, is loaded; the others load in the background. Single worlds are in the CAD type pill. A world you pick, or open with a link, is remembered for the next visit.

1. **All** (default) — PCB, Mechanical, Drawing, Code and Spreadsheets, and round again. The next world appears in the distance and the camera flies into it, for example from the board into the rocket. If the next world is still loading, the flight stays in the current one until it is ready.
   - Knob: world length. `?world=all` (or `mix`, `tour`, `combined`).
2. **PCB** — CERN WREN-V, a 12-layer KiCad board (CERN-OHL-W-2.0). Tracks, pour outlines, pads, silk, and via columns. Through-via columns run continuously from one board repeat into the next. `public/data/wren-v.bin` is about 412 KB.
3. **Mechanical (FENRIR Rocket)** — an interior fly-through of the **REXUS FENRIR Sounding Rocket Experiment Module (V31)** by Project FENRIR (REXUS student sounding rocket experiment, Luleå University of Technology), CERN-OHL-P-2.0. Source: [gitlab.com/project-fenrir/fenrir-cad](https://gitlab.com/project-fenrir/fenrir-cad) commit `0c145cea14b428c4f3cb81db2239f0de823e5c34`, `mechanical/REXUS FENRIR Experiment Assembly V31.step`. The exact B-rep edges (circles, arcs, splines and lines, not triangle soup) are baked offline with OpenCascade to `public/data/mech-fenrir.bin` (1.5 MB, 220,000 segments, 1,108 part instances).
   - Copies of the module are stacked nose to tail and centred on the flight axis, so the camera flies straight through the fuselage. The outer rings frame the view as a tunnel, and deeper fog shows the next stages coming.
   - The interior opens in one steady motion tied to the flight (`src/worlds/mech-explode.js`). A module starts to part as it comes into view, reaches the set explode when the camera gets to it, and keeps opening at the same rate while the camera passes through. All units move together the whole time, so nothing waits and then jumps. Only whole units move, straight out from the flight axis, and no part is ever cut. A unit is a whole subassembly from the STEP assembly tree in the baked file. Only the containers open up: the module itself, the FFU and the RMU. Without a tree every part is its own unit. Outer units go furthest. Small parts ride with the larger part they sit on. Subassemblies that wrap far around the axis (shell, container box, rail frame) stay in place in one piece.
   - Neighbouring modules sit at gently alternating angles and all roll very slowly, driven by time only. Music never moves the geometry or the camera. Beat glints light whole parts.
   - The shell and rings are drawn a little brighter than the interior, which keeps the tunnel crisp.
   - Arcs and circles are smooth: at load, `src/worlds/curves.js` fits the baked points with circular arcs and adds steps where the camera comes close. Distant modules use a lighter copy.
   - Knobs: module spacing, corridor width, edge density, explode (parting strength; default 0.2, 0.55 exactly clears the corridor), roll.
   - `?world=mech-fenrir` (or `mech`, `fenrir`, `rocket`) opens it directly.
4. **Drawing** — layers of 21 engineering sheets that a pen plotter draws as you approach: 12 part drawings, 5 PCB schematics and 4 electrical diagrams.
   - The part views, sections and sizes come from the real FENRIR edges in `mech-fenrir.bin` (`src/worlds/drafting.js`). Millimetres assume the 356 mm REXUS fuselage diameter. The assembly section leaves out the shell, and a part without a clean cut gets no section. Part titles are descriptive names. Tolerances and GD&T values are illustrative, so do not manufacture from these sheets.
   - The circuits (`src/worlds/schematics.js`) are a power tree, flight computer, sensor front end, memory bus and motor drive, plus a single-line diagram, wire harness, ladder logic and panel wiring. They are original and illustrative, not FENRIR's electronics, and not meant to be built.
   - Knobs: layer spacing, sheet density, plotter pace. `?world=mech-drawing` (or `drawing`, `blueprint`, `cad-drawing`).
5. **Code** — layers of editor panes that type and scroll by themselves: Psy-CAD's own JS and GLSL, plus C firmware for a rocket flight computer, a git diff, and build and test output written for this world (`src/worlds/code-content.js`).
   - Knobs: layer spacing, typing speed. `?world=code` (or `editor`, `ide`).
6. **Spreadsheets** — layers of live spreadsheets and chart sheets at many depths.
   - Live sheets: column B and `CALC` recalculate with rolling GPU digits, `FX = B + CALC` per row, the totals row is the real sum of each column, and `TREND` holds live sparklines.
   - Chart sheets (`src/worlds/charts.js`) draw themselves as they come closer: columns, trend lines, scatter with regression, gauges, pivot table, candlesticks, cost bridge with a share ring, a formula dependency diagram, and a surface plot and a column matrix that stand out of the page in 3D. All data is synthetic.
   - Knobs: layer spacing, sheet density, recalc speed. `?world=spreadsheets` (the old `?world=tables` still works).

**Chip**, a flight down through stacked silicon dies generated in the browser (`src/worlds/chip-layout.js`), is switched off until it has been improved. The code and its tests stay. `CHIP_ENABLED` in `src/config.js` brings it back everywhere: menu, keys, links, tour and credits. Until then, links and saves that name it open the default world.

### Changing worlds

Worlds never cut. Each one is visible only in its own stretch of the flight path (a depth window in the shaders of `src/fly3d.js`), and `src/stage.js` moves the border: in about 1.3 s from the distance to the camera when a world is picked, or standing still in the world on the All tour.

Spreadsheets, Drawing and Code share `src/worlds/layers.js`: one to four sheets per layer, of different sizes, facing the camera or standing along the path as walls and floors. A thin veil behind each sheet dims what lies further back, and wires run through all layers like the PCB's vias. The camera flies between and through them. Sheets fade out before they fill the view. *Fade distance* (default 2.0) sets how early, scaled by the size of each sheet.

Flight speed, sway, roll, spacing, and field of view do not follow the beat or the loudness. The one link to the sound is the idle crawl (`src/flight.js`): after 2 s of silence the flight eases down to *Idle speed* (default 10% of the flight speed), and it eases back when music returns. Glow, colour, and brightness do.

## Audio input

Until a first source runs, the dock stays on screen and its sound button glows, pulses and reads *Add music* (a steady glow with `prefers-reduced-motion`). A cancelled or failed picker leaves it on. Starting any source ends it, and so does choosing *Off*; from then on the dock hides by itself.

Pick a source in the dock's sound menu, or in the dev panel (`P`) under *Music reactivity → Audio input*. The last source and input device are remembered in this browser and marked *suggested*; capture always waits for your click. `?audio=tab`, `system` or `mic` sets the suggestion (`device` is an old name for `mic`).

- **Mic / input**: a microphone, line-in or any other audio input. Chrome's own prompt chooses the device. That device is used again next time, or the default one if it is not connected. If Chrome no longer asks, *Change device* in the dev panel switches to the next connected input.
- **Tab audio**: one browser tab. Pick the tab and turn on *Also share tab audio*. Chrome shows a sharing banner that a page cannot hide.
- **System audio**: everything the Mac plays, with no banner. Pick *Entire Screen* and turn on *Also share system audio*, then press `F` for fullscreen. Needs Chrome 141+ and macOS 14.2+; Safari cannot do it. The picture of your screen is not used.

### Input normalisation

Every source passes `src/normalize.js` before the analysis. It scales the measurements only, never the sound you hear.

- **Mic / input**: the noise of the room is learned and counts as silence, so the idle crawl still works. The gain (up to +40 dB) follows the loudest part of the song so far, which fades by only 0.05 dB/s, so breakdowns stay quiet. Weaker kicks count too, because small speakers and microphones lose the lowest octave.
- **Tab, system and file**: left as they are, unless the loudest part is below -20 dBFS. Then it is lifted, by up to 12 dB.

Sections and the peak envelope compare the song with itself and take the gain off again. `node tools/test-mic.mjs` plays one song clean and through a simulated speaker, room and microphone (`tools/mic-sim.mjs`), and checks beat lock, washes, envelope and silence. A phone speaker without any low end still finds the tempo, but the wash may sit on the off-beat.

## Music and mood

The audio worklet handles onsets and tempo. Once per frame a 4096-point analyser (about 85 ms at 48 kHz) feeds `src/features.js`:

- **Loudness**: an A-weighted level, normalised against the last 5 s, drives a continuous brightness envelope (attack 30 ms, release 280 ms). *Music brightness* scales it smoothly. In silence it is exactly neutral.
- **Bands**: 8 log bands, grouped into low, mid and high, weight the line roles a little (*Band react*).
- **Mood**: valence and arousal set a position across the joyful **indigo-to-pink arc, 258°–342° in OKLCH**. Valence comes mostly from major vs minor, arousal from level, onset density, flux and tempo. Calm or minor music sits at deep electric indigo, and bright, energetic major music at hot pink. The key (Krumhansl–Kessler on a chroma with harmonic suppression, about 12 s of memory, and hysteresis) adds a small per-key offset. Critically damped springs move the palette across the arc in about 3–4 s, with no overshoot and no flicker. The six role colours, the trail tint and the fringe stay close to the mood hue, so the whole picture shifts colour. Everything stays on the arc unless *Mood range* is raised. With no music the palette rests at a violet hue (302°) and drifts slowly.

Club, the only style, takes its colours from the chosen colour scheme and uses the mood engine only for the key readout and a small glow lift.

To test the feature maths without a browser, run `node tools/test-features.mjs` (a few minutes), `node tools/test-club.mjs` for the Club style alone, `node tools/test-bling.mjs` for the bling, `node tools/test-explode.mjs` for the Mechanical explode, or `node tools/test-flight.mjs` for the idle crawl and curve smoothing (a few seconds each). It uses an original synth loop from `tools/test-synth.mjs`. `node tools/test-sources.mjs` checks the audio input picker in headless Chrome with faked capture streams, and `node tools/test-dock.mjs` the dock: colour scheme and world menus, the invitation to add music, and the credits panel. `node tools/test-mic.mjs` compares clean and microphone-like input. `node tools/test-stage.mjs` checks the changes of world, the All tour and which world opens, and `node tools/test-chip.mjs` the generated dies of the Chip world. `node tools/explode-motion.mjs` prints how evenly the Mechanical explode moves.

### Colour schemes

Eight schemes in `src/schemes.js`: Neon (default), Synthwave, Ice, Infrared, Acid, Gerber, Goldfinger and Ultraviolet. Each has a bright state with at least two clearly different tones, and a dark state in a deep tone of its own. Pick one in the dock, or with `?palette=acid`.

*Cycle schemes*, at the bottom of the same menu and on by default, moves on to the next scheme on every drop and every 16 bars (*Colour schemes → Cycle every*, 4 to 64), with a short crossfade. The round button next to each scheme takes it in or out of the cycle. Picking a scheme by hand keeps it for a full round. In a link: `?schemeCycle=on&cycleBars=8&cycleSet=neon,ice,acid`, or `?palette=acid&schemeCycle=off` to stay in one scheme.

### Club style

A small virtual lighting desk, `src/club.js`. Old links and saves with `reactivityStyle=mood` open in Club.

**Intensity** is the main control, in the dock and at the top of the dev panel (`?clubIntensity=0` to `1`, default 0.5). It scales wash depth, strobe, haze, beat halo, music glow and line glow together. At 50% the *Advanced* knobs apply as set, 0 removes every beat flash and the strobe (light and colour still follow the sections of the song), and 100% doubles the effects up to their limits. In code it is one smoothed multiplier, `fxIntensity`, from 0 to 2 with 1 as neutral: `S.fxIntensity` in `src/main.js`, `ctx.fxIntensity` in a world's `render(ctx)`. New music effects should multiply by it.


- The whole scene flips between a dark and a bright state on every kick, with a wide haze around the lit lines.
- Tempo and beat come from their own tracker, `src/pulse.js`, which holds the BPM through breakdowns. *coast* next to the BPM in the dev panel means the tempo is being remembered through a quiet stretch.
- It detects intro, groove, breakdown, build, blackout and drop from the music and lights each one differently.
- *Club wash* (default 0.5) sets how far the light flips. *Drop strobe* (default 0.20, 0 = Off) only fires on drops. Above 0.5 it also doubles its rate, which Intensity alone never does.
- With nothing playing, the light rests at a steady level.
- With `prefers-reduced-motion` there is no strobe, and the washes become slow and shallow.

The background research and the mapping are in [docs/music-reactivity.md](docs/music-reactivity.md).

> **Photosensitivity:** Club flashes the whole scene up to 3 times per second, and the drop strobe is faster. This is the default. Intensity 0 turns off the beat flashes and the strobe, and `prefers-reduced-motion` removes the strobe and softens the washes.

### Bling

Light effects that grow with the song and reach full strength only at its peak (`src/bling.js`):

- **Signals**: pulses that run along traces, edges and text rows. Kicks launch them, and hats launch smaller ones.
- **Glitter**: short twinkles on pads, vias, joints and in the air, driven by the high band.
- **Light streaks**: lines of light passing the camera, only near the peak.
- **Fog**: coloured haze in the distance, thickest in breakdowns.
- **Blur**: soft focus towards the edges of the frame. Fog and blur are weaker in Drawing, Code and Spreadsheets, so text stays readable.

One *peak envelope* (0 to 1) drives them all. It compares the loudness of the last seconds with the loudest this song has been so far. Club style adds the detected section: low in an intro, rising through a build, and 1 only on a drop. A drop without a build has to last a few seconds first. A song without drops gets to 0.92 after about half a minute of loud groove. Silence takes everything to 0. `__viz.bling()` in the console shows the envelope and the level of each effect.

The knobs are `bling` (all effects), `blingSignals`, `blingGlitter`, `blingStreaks`, `blingFog` and `blingBlur`, also as URL parameters, e.g. `?bling=1.5&blingFog=0`. The *Intensity* slider scales them all, from 0 to 2×. With `bling=0` the picture and the GPU cost are those of the version without bling.

## Controls

- Dock: Sound (Off, Mic / input, Tab audio, System audio), CAD type (All, PCB, Mechanical, Drawing, Code, Spreadsheets), Colour scheme with *Cycle schemes*, Intensity (double-click for 50%), Fullscreen, and a small info button with the credits and licences.
- Keyboard: `F` fullscreen · `H` hide UI · `P` dev panel · `M` mic / input · `T` tab audio · `I` sound off · `1` to `6` select a world in menu order (1 is All) · `N` / `B` next model · `Esc` closes the panel.

## Dev panel

Press `P` or open `?dev=1`.

The top of the panel shows the source, BPM, frame rate, and a live readout: key, section, colour scheme, the six current colours, and the loudness and band meters. The *Intensity* slider is right below.

With `?dev=1` (not with `P` alone) the panel also has a **Capture** card for beat-tracking reports. *Record input* records the live input, and stopping saves it as a WAV. *Export beat JSON* saves the tracker's state for the same span: time, BPM shown, coast, section, wash, lock and kick times. Both files are made in the browser and nothing is uploaded.

`?dev=1` also shows a **frame-time HUD** at the top left (`H` hides it with the rest of the UI):

- `FPS`: the last 5 s, and the estimated display refresh. `FRAME`: median, 95th percentile and worst interval over the same 5 s.
- `LONG`: frames slower than 1.5 refresh intervals in the last 60 s, and the rate per minute.
- `GPU` / `CPU`: what one frame costs. If both are well below the refresh interval while `LONG` climbs, the drops come from outside the page.
- `SCALE`: render scale, render size, and how often the scale has changed.
- The strip has one bar per frame, newest on the right. Long frames are pink.

The knobs:

- **Vis type**: All, PCB (with layer toggles), Mechanical, Drawing, Code, and Spreadsheets. The active world is expanded. *Sheet worlds → Fade distance* applies to Spreadsheets, Drawing and Code. *Via tunnels* sets via brightness on a perceptual curve: 0 is Off and the default is 0.40.
- **Music reactivity**
  - *Audio input*: source, stop, change device.
  - *Advanced* (folded): the detail knobs under Intensity.
    - *Style*: Club wash, drop strobe.
    - *Response*: audio gain, music glow, band react, beat halo, pulse cap, onset sensitivity, tempo prior.
    - *Bling*: overall amount, signals, glitter, light streaks, fog, blur.
    - *Colour*: energy glow (how much livelier music raises the line glow), idle drift, colour phase.
- **General**
  - *Colour schemes*: cycle schemes (default On), bars per scheme.
  - *Flight*: speed, idle speed (0 = stop, 100% = no slowdown), idle ease (seconds), field of view, fog, sway, roll.
  - *Look*: line width, glow, exposure, saturation, bloom, trails, trail tint, colour fringe, grain, vignette.
  - *Performance*: FPS cap (60, 120 or Off; default 60). It belongs to this browser, not to presets.

Saved settings and presets are migrated when they load (config v16):

- The Mood style becomes Club, and an untouched Club wash of 1.0 (the old default) becomes 0.5.
- The retired Bass, Mid and High react knobs become *Band react* (their average).
- A changed *Intensity* from the early versions is folded into exposure. A v12 save from the Bling branch hands its `intensity` to the *Intensity* slider.
- The old Club palette (saved as `mood`) becomes Neon. An untouched Explode of 0.55 becomes 0.2.
- The old *Via tunnels* default (1.0, width only) becomes the new 0.40 brightness default. Other values are scaled by 0.4.
- Tables is now called Spreadsheets. Saved settings, presets and links with the old name still work.
- The old Tables cursor-speed knob is gone, along with the cursor.
- The retired Voron and NeoRacer models (`mech-voron`, `mech-neoracer`, also in `?world=` and `?sample=`) open the FENRIR world. The old lane width, turntable and explode values reset once, because those knobs now mean corridor width, roll and parting strength.
- A saved PCB world becomes All once: PCB was the old default and was saved without being picked. Other saved worlds stay.
- *Cycle schemes* turns on once: off was the old default and was saved without being picked. It stays off if schemes had been left out of the cycle, which shows that it was used. After that your own choice is kept.
- *Cycle modes* is gone. `modeCycle`, `modeBars` and `modeSet` are ignored in saves and links.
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

# The same arrangement at full Intensity; 16 s at 128 BPM shows every section
node tools/inspect.mjs --param clubIntensity=1 --audio synthetic:bpm=128,key=A,mode=minor,energy=0.85,structure=club --seconds 16 --fps 1

# Music, silence, music: shows the idle crawl
node tools/inspect.mjs --audio synthetic:bpm=124,key=A,mode=minor,energy=0.8,structure=pause --seconds 27 --fps 0.4

# Fine detail at full resolution
node tools/inspect.mjs --world mechanical --size 1920x1080 --crop 800x520+1110+0

# Two sounds on the same flight, side by side
node tools/inspect.mjs --compare synthetic:bpm=92,key=A,mode=minor,energy=0.2 synthetic:bpm=128,key=C,mode=major,energy=0.9

# Your own track, with tuning overrides
node tools/inspect.mjs --world code --audio ~/Music/track.mp3 --param sheetFade=3 --param flyVias=0.4

# The same track as a microphone would hear it (16-bit WAV in)
node tools/mic-sim.mjs track.wav shots/track-mic.wav
node tools/inspect.mjs --source mic --audio shots/track-mic.wav --seconds 20 --fps 1

# The All tour with short worlds, to see them change (the tool opens the PCB unless told otherwise)
node tools/inspect.mjs --world all --param tourLength=8 --seconds 24 --fps 1

# A Mechanical module opening, seen from outside the flight path
node tools/inspect.mjs --world mechanical --view 2.6,1.2,-0.6,0
```

To compare settings at one moment of a track, skip ahead with `--from` and give each setting a `--variant`. The first one is the reference, and the tool prints how many pixels each of the others changes:

```bash
node tools/inspect.mjs --audio ~/Music/track.mp3 --from 49 --seconds 2 --fps 1 \
  --variant off:blingFog=0,blingBlur=0 --variant fog:blingBlur=0 --variant blur:blingFog=0
```

Other options: `--seconds` (6), `--fps` (2), `--size` (1280x720), `--out` (`shots/inspect-<timestamp>`). `--param` takes any knob key from `src/config.js`, and `viaGlow` also works for `flyVias`. `--reduced-motion` emulates `prefers-reduced-motion: reduce`. `--series <file>` also writes wash, section, tempo, peak envelope and input gain at every 1/60 s step, to measure timing. `--help` lists everything.

- **Contact sheet** (`contact-sheet.png`, or `compare.png`): each tile shows the time, detected key, mood hue, beat, kick, halo and mean luma. In Club style it shows the detected section, colour scheme, wash, strobe and kick tempo instead. The section next to the time is what the synth is really playing, so the two can be compared.
- **`metrics.json`**: the same values per frame, plus a hue histogram, valence, arousal, loudness, camera position and any errors. `bling` has the peak envelope (`env`, shown as *peak* on the tiles) and the effect levels. Club runs add `club` (section, scheme, wash, strobe, gain, haze, bpm); the page exposes the same data as `window.__psyCadInspect.read()`. All hues are OKLCH degrees. `fps` is offline render throughput, not the live frame rate, and is the only field that varies between runs.
- **Camera check**: every run replays the flight and fails if speed changes in any way the idle crawl cannot explain, such as a push on a beat. **Compare mode** also writes per-frame deltas and `flightMusicIndependent`, which is true only if sway, look direction, bank and field of view match exactly at every 60 Hz step, and forward distance differs only through the crawl.
- **Exit code**: 1 for WebGL errors, uncaught page errors or a camera that reacts to music; 2 for bad options.

Key detection needs several seconds of music, so use `--seconds 12` or more to judge key and mode. The tool needs Google Chrome (or Playwright's Chromium) and `npm ci` in `tools/`. Its page hook, `src/inspect.js`, is created only with `?capture=1`.

## Frame rate

*FPS cap* (default 60) skips display ticks (`src/pace.js`). Each drawn frame advances by the real time since the last one, and the beat runs on the audio clock, so the cap does not shift the sync. On a 60 Hz display every tick is drawn. The scaler below aims for the same frame time: 16.7 ms at 60, 8.3 ms at 120, the display's own with the cap off.

The render scale (`src/quality.js`) goes down only when frames are late *and* the measured GPU time fills the refresh interval for several seconds. It returns after a long calm stretch, and never changes more often than every 8 s. Changing it allocates nothing: the targets keep their full size and only a part of them is drawn. Browsers without GPU timer queries need much longer evidence.

```bash
node tools/test-quality.mjs                  # the scaler's decisions, no browser
node tools/bench-frames.mjs --headless       # real-time frame pacing, quiet / loud sections
node tools/bench-frames.mjs --headless --worlds wren-v,mech-fenrir,mech-drawing --caps 60,120,off
# GPU cost of settings or builds, taking turns so that other load hits all of them alike
node tools/bench-frames.mjs --headless --worlds mech-fenrir --variant old@old.html --variant off:bling=0 --variant on
```

Without `--headless` the benchmark opens a visible Chrome window. It also measures an empty page before and after each run. If that is slow too, the browser or the system limits the frame rate and the run should be repeated. Options are listed at the top of the file. To look at a scale change, use `tools/inspect.mjs --render-scale 1,0.6`.

## Link preview and search

The head of `src/template.html` holds the title, description, Open Graph and X card tags, and JSON-LD. It is static HTML because X does not run scripts. The files it points to are committed in `public/`, which is the site root. `node tools/test-seo.mjs` checks the built page and that every file exists. That matters because Cloudflare answers a missing path with `index.html`, not a 404.

`node tools/make-icons.mjs` renders the PNG and ICO icons from `public/favicon.svg`. The preview image `public/og.png` is a frame of the app, `still-15.67.png` of this run:

```bash
node tools/inspect.mjs --stills --wordmark PSY-CAD --size 1200x630 --world wren-v --param palette=neon \
  --param clubIntensity=0.7 --param grain=0 --audio synthetic:bpm=128,key=A,mode=minor,energy=0.9,structure=club \
  --from 12 --seconds 4 --fps 3
```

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

`tools/bake-mech.py` needs OpenCascade via [CadQuery](https://github.com/CadQuery/cadquery) (`OCP`). It writes `MCH4`: whole edges sorted by importance, a part id per segment (one per assembly instance), and an edge-start flag. It also writes the assembly tree of the STEP file (an `ASM1` block at the end), which the explode uses to move subassemblies whole, and prints that tree. Files without it still load. Small screw-hole circles are capped to a share of the budget. `--axis x|y|z` rotates the assembly so that axis becomes Z, the flight axis. FENRIR uses `--axis z`. `--linear` (mm) and `--angular` (rad) set how closely curves are followed, `--arc-step` caps the angle per segment on arcs, and `--max-segs` limits the file. `python3 tools/test-bake.py` checks the sampling and packing without OpenCascade. The baker also works with OCP 8.0. The shipped `mech-fenrir.bin` is `MCH4`. The runtime still reads older `MCH3` files and rebuilds parts and edges for them when it loads them. Provenance and licences are in `samples/SAMPLES.md`.

## License

The Psy-CAD software is released under the [MIT License](LICENSE), Copyright (c) 2026 Nejc Planinšek.

The CAD models are **not** covered by the MIT License. They and the data files made from them keep their own licenses:

| Model | By | License | Data file |
|---|---|---|---|
| [REXUS FENRIR Sounding Rocket Experiment Module (V31)](https://gitlab.com/project-fenrir/fenrir-cad) | Project FENRIR | [CERN-OHL-P-2.0](https://spdx.org/licenses/CERN-OHL-P-2.0.html) | `public/data/mech-fenrir.bin`, also used for the part drawings |
| [CERN WREN-V circuit board](https://github.com/KiCad/kicad-source-mirror/tree/master/demos/vme-wren) | CERN | [CERN-OHL-W-2.0](https://spdx.org/licenses/CERN-OHL-W-2.0.html) or later | `public/data/wren-v.bin` |

`index.html` also bundles [fflate](https://github.com/101arrowz/fflate) (MIT). [NOTICE](NOTICE) lists the exact sources and what was changed.
