# Psy-CAD

A purely-for-fun weekend project with a psychedelic, synthpop vibe: drop a CAD drawing onto the page, turn up some music, and watch it dance — built for engineers in a flow state.

Gerber / PCB is the original format. The same view also loads a KiCad schematic, a GDSII chip layout, a DXF mechanical drawing or floor plan, a GeoJSON contour map, and a CSV table drawn as a technical plate. See `samples/SAMPLES.md`.

Live at [psy-cad.pages.dev](https://psy-cad.pages.dev).

Double-click `index.html`. Works offline from `file://` (everything, including four real boards, is embedded; ~3 MB).
Needs WebGL2 (any recent Chrome / Edge / Firefox / Safari 15+). Chrome or Edge is needed for tab-audio capture.

## What it does
Real RS-274X Gerbers + Excellon drill files are parsed and plotted in the browser (tracespace parser/plotter, bundled),
then every layer is rasterised into its own mask channel (top / bottom / inner copper split into tracks, pads and pour
contours, silkscreen, drills, outline). Connected copper on each layer is traced into nets with a geodesic distance
field, so signal pulses run along real tracks and whole nets light up on beats. Large copper pours are hollowed into
glowing rims so the routing stays readable. Everything is recoloured with a neon palette and run through bloom,
a light colour fringe, and a short feedback trail that stays registered to the drawing.

### Modes (keys 1–5)
Every mode keeps the real Gerber geometry. Motion is only a rigid move of a layer or the camera: translate, rotate, uniform scale, pan and zoom. Colour, glow, opacity and trace highlights do the rest. There is no bend, ripple, kaleidoscope or tunnel warp.

1. **Cruise** – flat top view, a slow drift over the densest routing. Zoom breathes gently once music is playing. Layers take a small rigid parallax.
2. **Stack** – exploded view: each copper and silk layer is its own rigid plane, orbiting slowly.
3. **Peel** – the whole board, orthographic. One layer at a time brightens and slides straight off (a peel / reveal), then the next. Drills and the outline stay put.
4. **Trace** – the whole board, held so the drawing stays readable. Pulses run along the real nets and light up on beats.
5. **Sweep** – a slow camera pass across the board with a soft highlight band on the copper under it.

Auto-cycle is off until you turn it on (`A`, or the dev panel).

### Controls
The bar is the audio source (mic, tab, file), Gerbers, the mode, and fullscreen. Drop a `.zip`, loose Gerbers, or a folder anywhere on the page.

`F` fullscreen · `H` hide UI · `1–5` modes · `O` load Gerbers · `U` audio file · `M` mic · `T` tab · `Space` play/pause file · `I` stop audio.
`N` / `Shift+B` next / previous board · `A` auto-cycle modes · `C` board auto-cycle · `G` a rare colour flash.
The bar fades after 2.6 s without mouse movement.

### Dev panel
The tuning panel (palette, intensity, trails, bloom, layers, texture size, board cycle, layer assignment, copy-config) is unchanged, and it is not on the bar.

- Press `P` (Esc closes it).
- Or open `?dev=1` (also `?panel=1`).

Settings still save to `localStorage` key `pcbviz.v2`.

### Load your own drawing
Drag and drop a `.zip`, loose Gerbers, a `.kicad_sch`, `.gds`, `.dxf`, `.geojson` or `.csv`, or a whole folder onto the page – or press **Gerbers** / `O`. Gerber sets still use the original plotter. Other formats go through `src/cad/` and are drawn with the same layer masks. `?cadtest=1` cycles the bundled samples (`?cadtest=schematic` loads one).
Layer types are detected in this order: Gerber X2 `TF.FileFunction` attributes, Excellon headers, then KiCad / Altium /
Eagle filenames (`-F_Cu.gbr`, `.GTL/.GBL/.G1../.GTO/.GTS/.GKO/.GM1/.DRL/.TXT`, `.cmp/.sol/.plc/.stc`…).
Open the settings panel (`P`) → *Layer assignment* to override any file's type; the board re-renders immediately.
Loaded boards join the board list (board auto-cycle pauses; `C` resumes).

### Config
Precedence: defaults < the JSON block `<script id="pcbviz-config">` at the top of `index.html` < settings saved by the panel (localStorage) < URL params.
Keys: `palette` (neon, synthwave, ice, infrared, acid, gerber), `mode`, `modes` (auto-cycle list), `modeDuration`, `transition`,
`autoCycle`, `boardCycle`, `boardDuration`, `board`, `intensity`, `trails`, `bloom`, `glitch`, `pulseSpeed`, `separation`, `flicker`, `grain`,
`layers` {top,bottom,inner,silk,drill,outline,pours,pads}, `textureRes` (2048/3072/4096), `ambientBpm`, `tempoPrior`, `showHints`.
URL params: `?palette=ice&mode=4&board=cynthion&dur=20&bdur=300&intensity=1.2&trails=.8&bloom=1.3&glitch=0&sep=2&pulse=1.5&layers=top,bottom,drill,outline&res=4096&auto=0&boards=0&ui=0&dev=1&reset=1`.
`auto=1` / `boards=1` turn the cycles on. `dev=1` opens the dev panel.
The panel's *Copy config JSON* gives a block you can paste into `#pcbviz-config`.

### Audio
Mic / line-in, tab or system audio (screen-share picker → tick "share audio"), or an audio file.

Analysis is not tied to the frame rate. An AudioWorklet on the audio thread posts a packet every 128 samples (~2.7 ms at 48 kHz), stamped with the audio-context clock:

- Bass / mid / high come from a filter bank. The envelope attacks in about 5 ms and releases over about 120 ms, so transients are not smoothed late.
- Onsets are spectral flux: the positive change in those band log-energies, plus a 256-point Hann FFT (hop 256, ~5 ms) whose positive magnitude change is added in. A median threshold over the recent flux adapts to the track. If the worklet cannot start, the same onset path runs from an `AnalyserNode` (`fftSize` 1024, `smoothingTimeConstant` 0) on a 10 ms timer.
- Tempo is an autocorrelation of about 7 s of that flux (62–185 BPM, soft preference around `tempoPrior`, default 120). Once it locks, beat phase is predicted from the onset times, so a flash can land on the beat instead of waiting for that hit's detection.
- **File playback** is compensated with `baseLatency + outputLatency`. The frame reads the analysis from that far in the past, which is when the speakers are playing the sample the graph already saw. A few milliseconds of frame lead puts the flash on the screen for that moment. **Mic and tab are not delayed**: those streams are captures of sound that already happened, and holding them back would only add lag.
- Silence, a paused file, or a near-silent input eases the picture down. There is no standby beat. What remains is a faint grain shimmer and a very slow camera drift (`ambientBpm` only scales that drift). Music eases back in over roughly half a second.

## Files
- `index.html` – the whole app, self-contained.
- `src/` – sources: `gerber.js` (loader: unzip, identify, parse, plot, rasterise, net tracing), `scene.js` + `shaders.js` (WebGL2 scene/effects), `audio.js` (analysis, onset + tempo), `config.js`, `main.js` (state, modes, UI), `template.html`, `build.mjs`.
- `gerbers/` – the bundled boards with their sources and licences (`gerbers/README.md`).
- `tools/` – headless test / capture scripts (`shots.js`, `video.js`, `test-load.js`, `test-audio.js`). Run `npm i` inside `tools/` (that folder is gitignored).
- `contact-sheet.jpg` – a stills overview of the modes. Preview videos and raw `shots/` are not in the repo (they're large; regenerate with the tools scripts).

There is no top-level licence for Psy-CAD itself yet. Each bundled board keeps its own licence and attribution in `gerbers/`.

Rebuild after editing `src/`: `cd tools && npm i && cd .. && node src/build.mjs`.
