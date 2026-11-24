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
field, so signal pulses run along real tracks and whole nets light up on beats. Large copper pours are hollowed into
glowing rims so the routing stays readable. Everything is recoloured with a neon palette and run through a
feedback / bloom / chroma / glitch pipeline.

### Modes (keys 1–5, auto-cycle with A)
1. **Cruise** – flat top view drifting over the board, seeking out the densest routing; zoom breathes from close-up to the whole board; layers parallax apart with the music.
2. **Stack** – exploded 3-D view: every copper/silk layer is its own floating plane, orbiting.
3. **Kaleido** – kaleidoscopic folds of the board.
4. **Tunnel** – conformal log-polar tunnel built from the tiled board, infinite depth.
5. **Overdrive** – tunnel + kaleido + Kali fractal + layer separation, with glitch bursts.

### Controls
`F` fullscreen · `H` hide UI · `1–5` modes · `A` auto-cycle modes · `N` / `Shift+B` next / previous board · `C` board auto-cycle ·
`P` settings panel · `O` load Gerbers · `U` audio file · `M` mic / line-in · `T` tab audio · `I` ambient · `G` glitch burst · `Space` play/pause file.
The UI fades after 2.6 s without mouse movement.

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
URL params: `?palette=ice&mode=4&board=cynthion&dur=20&bdur=300&intensity=1.2&trails=.8&bloom=1.3&glitch=0&sep=2&pulse=1.5&layers=top,bottom,drill,outline&res=4096&auto=0&boards=0&ui=0&reset=1`.
The panel's *Copy config JSON* gives a block you can paste into `#pcbviz-config`.

### Audio
General-purpose: mic / line-in, tab or system audio (screen-share picker → tick "share audio"), or any audio file.
- Bands (bass / mid / high) from an FFT with slow auto-gain, so quiet and loud sources both drive it.
- Onsets: an AudioWorklet computes band log-energy differences every 512 samples on the audio thread (sample-accurate even if rendering stalls), with an adaptive threshold. Falls back to FFT spectral flux if worklets are unavailable.
- Tempo: autocorrelation of ~7 s of onset envelope (62–185 BPM, soft preference around 120, octave-checking comb), with hysteresis so it doesn't jump; beat phase from a comb alignment and a phase-locked beat clock. Nets flash and pulses re-roll on each beat; onsets drive kicks, bloom and glitch.
- Nothing playing (or input silent) → a generic ambient breathing pulse (84 BPM by default, `ambientBpm`), labelled AMBIENT.

## Files
- `index.html` – the whole app, self-contained.
- `src/` – sources: `gerber.js` (loader: unzip, identify, parse, plot, rasterise, net tracing), `scene.js` + `shaders.js` (WebGL2 scene/effects), `audio.js` (analysis, onset + tempo), `config.js`, `main.js` (state, modes, UI), `template.html`, `build.mjs`.
- `gerbers/` – the bundled boards with their sources and licences (`gerbers/README.md`).
- `tools/` – headless test / capture scripts (`shots.js`, `video.js`, `test-load.js`, `test-audio.js`). Run `npm i` inside `tools/` (that folder is gitignored).
- `contact-sheet.jpg` – a stills overview of the modes. Preview videos and raw `shots/` are not in the repo (they're large; regenerate with the tools scripts).

There is no top-level licence for Psy-CAD itself yet. Each bundled board keeps its own licence and attribution in `gerbers/`.

Rebuild after editing `src/`: `cd tools && npm i && cd .. && node src/build.mjs`.
