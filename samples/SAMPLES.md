# Datasets

Lazy-loaded from `public/data/` (served as `/data/*.bin`). Nothing below is embedded in `index.html`.

The MIT License of the Psy-CAD software does not cover the CAD models. The licences below apply to them; see also `NOTICE`.

| id | World | File | Source | Licence |
|---|---|---|---|---|
| `wren-v` | PCB | `public/data/wren-v.bin` (412 KB) | CERN WREN-V (`demos/vme-wren/vme-wren.kicad_pcb`, ~70 MB, 12 copper layers, 160×233 mm) from [KiCad/kicad-source-mirror](https://github.com/KiCad/kicad-source-mirror/tree/master/demos/vme-wren) commit `5ca7abf2c1fcfa148d6fb39571fe8205cdaa890c`. Baked with `node tools/bake-wren.mjs`: per-layer tracks, keyhole-slit-stripped pour contours, pads, vias, silk. | CERN-OHL-W-2.0+ |
| `mech-fenrir` | Mechanical | `public/data/mech-fenrir.bin` (1.5 MB) | **REXUS FENRIR Sounding Rocket Experiment Module (V31)** by Project FENRIR (REXUS student sounding rocket experiment, Luleå University of Technology). Source: [gitlab.com/project-fenrir/fenrir-cad](https://gitlab.com/project-fenrir/fenrir-cad) commit `0c145cea14b428c4f3cb81db2239f0de823e5c34`, file `mechanical/REXUS FENRIR Experiment Assembly V31.step`. Baked with `tools/bake-mech.py --axis z` (OpenCascade): `MCH4`, 220,000 segments from 64,110 whole topological edges (circles, arcs, splines and lines), 1,108 per-part instances with centroids, the assembly tree (56 assemblies), cylinder axis on Z. | CERN-OHL-P-2.0 (CERN Open Hardware Licence Version 2 - Permissive) |
| `tables` | Spreadsheets | none | Procedural sheets, charts with synthetic data, and an SDF glyph atlas built in the page. | CC0-1.0 |
| `mech-drawing` | Drawing | `public/data/mech-fenrir.bin` | Part drawings projected from FENRIR (see above). The PCB schematics and electrical diagrams are illustrative originals made for this app. | CERN-OHL-P-2.0 (part drawings); circuits are own work |

The earlier Voron 2.4r2 (`mech-voron`) and NeoRacer (`mech-neoracer`) assemblies were removed in favour of FENRIR. Saved settings and `?world=` links that name them open `mech-fenrir`.

The CERN ROOT detector geometries are not shipped. Their licence was not stated on the geometry files.

Classic 2D Gerber, schematic, GDSII, DXF, GeoJSON, and CSV samples are no longer in the app.
