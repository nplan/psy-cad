# Psy-CAD

A purely-for-fun weekend project with a psychedelic, synthpop vibe: drop a CAD drawing onto the page, turn up some music, and watch it dance — built for engineers in a flow state.

Gerber / PCB is the first supported format. Mechanical drawings and floor plans are ideas for later, not in this build.

Live at [psy-cad.pages.dev](https://psy-cad.pages.dev).

Double-click `index.html`. Works offline from `file://` (everything, including four real boards, is embedded; ~3 MB).
Needs WebGL2 (any recent Chrome / Edge / Firefox / Safari 15+). Chrome or Edge is needed for tab-audio capture.

## What it does
Real RS-274X Gerbers + Excellon drill files are parsed and plotted in the browser (tracespace parser/plotter, bundled),
then every layer is rasterised into its own mask channel (top / bottom / inner copper split into tracks, pads and pour
contours, silkscreen, drills, outline). Connected copper is traced into nets with a geodesic distance field.

This branch is a visualization exploration. The picture is one calm crop of the routing: the board is zoomed in past its outline, so the drawing fills the frame and you never see the whole board sitting in a margin. Motion is only a rigid pan of that crop, or a rigid slide between layers. There is no warp, and there is no strobe, flash, or glitch. The end-user bar does not switch looks.

### Concepts (`?concept=1..5`, or the dev panel)
Each concept is a different way through the same rules. The dev panel can retune crop, motion, layer separation, intensity, bloom and grain. Keys `1–5` only work while that panel is open.

1. **Dusk** – warm copper and a dusty teal under-layer. The crop pans slowly, and the speed stays locked to the tempo. The bass warms the copper.
2. **Ember** – the crop stays put, on a dark green field. One real net is picked out, and a soft glow walks along it with the beat, then hands off to another net.
3. **Strata** – the crop stays put. Top, inner and bottom copper are three muted inks on rigidly offset layers. Their balance breathes over eight beats; bass leans on the lower layers, mids on the top.
4. **Lamp** – a slightly wider detail. A broad soft lamp circles the frame once every eight bars. Outside the lamp the routing stays visible, only cooler and dimmer. The bass widens the lamp a little.
5. **Sodium** – amber, almost one colour. The crop scrolls vertically at a tempo-locked speed, under a soft horizontal band that swells with the mids and the bass.

### Controls
The bar is the audio source (mic, tab, file), Gerbers, and fullscreen. Drop a `.zip`, loose Gerbers, or a folder anywhere on the page.

`F` fullscreen · `H` hide UI · `O` load Gerbers · `U` audio file · `M` mic · `T` tab · `Space` play/pause file · `I` stop audio.
`N` / `Shift+B` next / previous board · `C` board auto-cycle · `P` dev panel.
The bar fades after 2.6 s without mouse movement.

### Dev panel
The tuning panel (concept, crop, motion, separation, intensity, bloom, grain, layers, texture size, board cycle, layer assignment, copy-config) is not on the bar.

- Press `P` (Esc closes it).
- Or open `?dev=1` (also `?panel=1`).

Settings still save to `localStorage` key `pcbviz.v2`.

### Load your own Gerbers
Drag and drop a `.zip`, several loose files, or a whole folder onto the page – or press **Gerbers** / `O`.
Layer types are detected in this order: Gerber X2 `TF.FileFunction` attributes, Excellon headers, then KiCad / Altium /
Eagle filenames (`-F_Cu.gbr`, `.GTL/.GBL/.G1../.GTO/.GTS/.GKO/.GM1/.DRL/.TXT`, `.cmp/.sol/.plc/.stc`…).
Open the settings panel (`P`) → *Layer assignment* to override any file's type; the board re-renders immediately.
Loaded boards join the board list (board auto-cycle pauses; `C` resumes).

### Config
Precedence: defaults < the JSON block `<script id="pcbviz-config">` at the top of `index.html` < settings saved by the panel (localStorage) < URL params.
Keys include `concept` (1–5), `zoom`, `board`, `intensity`, `bloom`, `pulseSpeed` (motion), `separation`, `grain`,
`layers` {top,bottom,inner,silk,drill,outline,pours,pads}, `textureRes` (2048/3072/4096), `ambientBpm`, `tempoPrior`, `showHints`.
URL params: `?concept=2&board=cynthion&zoom=0.18&intensity=1&bloom=0.2&pulse=1&sep=1&layers=top,bottom,inner,silk,drill&res=3072&ui=0&dev=1&reset=1`.
`auto=1` / `boards=1` turn the cycles on. `dev=1` opens the dev panel.
The panel's *Copy config JSON* gives a block you can paste into `#pcbviz-config`.

### Audio
Mic / line-in, tab or system audio (screen-share picker → tick "share audio"), or an audio file.

Analysis is not tied to the frame rate. An AudioWorklet on the audio thread posts a packet every 128 samples (~2.7 ms at 48 kHz), stamped with the audio-context clock:

- Bass / mid / high come from a filter bank. The envelope attacks in about 5 ms and releases over about 120 ms, so transients are not smoothed late.
- Onsets are spectral flux: the positive change in those band log-energies, plus a 256-point Hann FFT (hop 256, ~5 ms) whose positive magnitude change is added in. A median threshold over the recent flux adapts to the track. If the worklet cannot start, the same onset path runs from an `AnalyserNode` (`fftSize` 1024, `smoothingTimeConstant` 0) on a 10 ms timer.
- Tempo is an autocorrelation of about 7 s of that flux (62–185 BPM, soft preference around `tempoPrior`, default 120). Once it locks, beat phase is predicted from the onset times, so anything following the beat can land on the hit instead of waiting for that hit's detection.
- **File playback** is compensated with `baseLatency + outputLatency`. The frame reads the analysis from that far in the past, which is when the speakers are playing the sample the graph already saw. A few milliseconds of frame lead puts the picture on the beat for that moment. **Mic and tab are not delayed**: those streams are captures of sound that already happened, and holding them back would only add lag.
- Silence, a paused file, or a near-silent input holds the crop still. There is no standby beat. Music eases back in over roughly half a second, and once a tempo locks, the pan, the glow, the breath, the lamp and the scroll follow that clock.

## Files
- `index.html` – the whole app, self-contained.
- `src/` – sources: `gerber.js` (loader: unzip, identify, parse, plot, rasterise, net tracing), `scene.js` + `shaders.js` (WebGL2 scene), `audio.js` (analysis, onset + tempo), `config.js`, `main.js` (crop, concepts, UI), `template.html`, `build.mjs`.
- `gerbers/` – the bundled boards with their sources and licences (`gerbers/README.md`).
- `tools/` – headless test / capture scripts, including `render-concepts.cjs` (synthesises a groove and records `?concept=1..5`). Run `npm i` inside `tools/` (that folder is gitignored).
- `contact-sheet.jpg` – an older stills sheet. Concept clips are regenerated with `tools/render-concepts.cjs` and are not committed.

There is no top-level licence for Psy-CAD itself yet. Each bundled board keeps its own licence and attribution in `gerbers/`.

Rebuild after editing `src/`: `cd tools && npm i && cd .. && node src/build.mjs`.
