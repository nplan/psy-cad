# Datasets

Lazy-loaded from `public/data/` (served as `/data/*.bin`). Nothing below is embedded in `index.html`.

| id | World | File | Source | Licence |
|---|---|---|---|---|
| `wren-v` | PCB | `public/data/wren-v.bin` (412 KB) | CERN WREN-V (`demos/vme-wren/vme-wren.kicad_pcb`, ~70 MB, 12 copper layers, 160×233 mm) from [KiCad/kicad-source-mirror](https://github.com/KiCad/kicad-source-mirror/tree/master/demos/vme-wren) commit `5ca7abf2c1fcfa148d6fb39571fe8205cdaa890c`. Baked with `node tools/bake-wren.mjs`: per-layer tracks, keyhole-slit-stripped pour contours, pads, vias, silk. | CERN-OHL-W-2.0+ |
| `mech-voron` | Mechanical | `public/data/mech-voron.bin` | Voron 2.4r2 full assembly STEP from [VoronDesign/Voron-2](https://github.com/VoronDesign/Voron-2) branch `Voron2.4`, file `CAD/Voron_2.4r2_Assembly_STEP.zip`. Baked with `tools/bake-mech.py` (OpenCascade): topological edges, including circles and arcs, quantized to line segments. Capped at 130,000 segments. | GPL-3.0 |
| `mech-neoracer` | Mechanical | `public/data/mech-neoracer.bin` | NeoRacer full vehicle STEP from [Neobotics-Foundation-Inc/neoracer-hardware-files](https://github.com/Neobotics-Foundation-Inc/neoracer-hardware-files), file `full-vehicle/neoracer-full-vehicle.step`. Same baker. | CERN-OHL-S-2.0 |
| `tables` | Tables | none | Procedural sheets and an SDF glyph atlas built in the page. | CC0-1.0 |

The CERN ROOT detector geometries are not shipped. Their licence was not stated on the geometry files.

Classic 2D Gerber, schematic, GDSII, DXF, GeoJSON, and CSV samples are no longer in the app.
