# Psy-CAD

A purely-for-fun weekend project with a psychedelic, synthpop vibe: drop a CAD drawing onto the page, turn up some music, and watch it dance — built for engineers in a flow state.

Gerber / PCB is the first supported format. Mechanical drawings and floor plans are ideas for later, not in this build.

Live at [psy-cad.pages.dev](https://psy-cad.pages.dev).

Double-click `index.html`. Works offline from `file://` (everything, including four real boards, is embedded; ~3 MB).
Needs WebGL2 (any recent Chrome / Edge / Firefox / Safari 15+). Chrome or Edge is needed for tab-audio capture.

## What it does
Real RS-274X Gerbers + Excellon drill files are parsed and plotted in the browser (tracespace parser/plotter, bundled),
then every layer is rasterised into its own mask channel (top / bottom / inner copper split into tracks, pads and pour
contours, silkscreen, drills, outline). Connected copper on each layer is traced into nets with a geodesic distance
field, so a soft light can travel the real copper. The crop is coloured from the theme, with bloom and a short trail that stays registered to the drawing.

### Look
One zoomed-in crop of the real drawing fills the frame. Colour, a soft light travelling the real nets, bloom and a trail do the motion. The camera only pans (a rigid move). There is no warp and no strobe. With no music the crop still drifts, slowly. As soon as sound is present the drift follows the tempo prior, then snaps to the detected beat grid. Each beat swells the glow and the bloom; it does not flash the picture.

### Controls
A glass capsule sits at the bottom centre. It hides after a couple of seconds and comes back when the mouse moves. Hover it and it opens into three menus: Sound (Off, Mic, Tab), drawing type (only PCB board loads today; the others are registered hooks), and theme (Currents, Lonerism, Night Drive, Lavender Haze, Acid Mint, Sunday Paper).

Drop Gerbers anywhere. `F` fullscreen · `H` hide UI · `O` load Gerbers · `M` mic · `T` tab · `I` sound off · `N` next board · `P` dev panel.

### Dev panel
The tuning panel (theme, zoom, motion, trails, bloom, fringe, grain, layers, texture size, layer assignment) is not on the capsule.

- Press `P` (Esc closes it).
- Or open `?dev=1` (also `?panel=1`).

Settings still save to `localStorage` key `pcbviz.v3`.

### Load your own Gerbers
Drag and drop a `.zip`, several loose files, or a whole folder onto the page – or press **Gerbers** / `O`.
Layer types are detected in this order: Gerber X2 `TF.FileFunction` attributes, Excellon headers, then KiCad / Altium /
Eagle filenames (`-F_Cu.gbr`, `.GTL/.GBL/.G1../.GTO/.GTS/.GKO/.GM1/.DRL/.TXT`, `.cmp/.sol/.plc/.stc`…).
Open the settings panel (`P`) → *Layer assignment* to override any file's type; the board re-renders immediately.
Loaded boards join the board list (board auto-cycle pauses; `C` resumes).

### Config
Precedence: defaults < the JSON block `<script id="pcbviz-config">` at the top of `index.html` < settings saved by the panel (localStorage) < URL params.
Keys: `palette` (neon, synthwave, ice, infrared, acid, gerber), `mode`, `modes` (auto-cycle list), `modeDuration`, `transition`,
`autoCycle`, `boardCycle`, `boardDuration`, `board`, `intensity`, `trails`, `bloom`, `glitch`, `pulseSpeed`, `separation`, `flicker`, `grain`,
`layers` {top,bottom,inner,silk,drill,outline,pours,pads}, `textureRes` (2048/3072/4096), `ambientBpm`, `tempoPrior`, `showHints`.
URL params: `?theme=nightdrive&board=cynthion&zoom=0.22&bloom=0.8&ui=0&dev=1&reset=1`.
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
