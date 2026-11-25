# Bundled drawing samples

Each file below is loaded by `src/cad/` and drawn with the same polyline interface. `?cadtest=1` cycles them; `?cadtest=<id>` opens one. Licences were checked against the upstream repo or the publisher’s page before the file was copied.

| id | Type | File | Source | Licence |
|---|---|---|---|---|
| `pcb` | PCB Gerber | the Cynthion set already in `gerbers/cynthion/` | [greatscottgadgets/cynthion-hardware](https://github.com/greatscottgadgets/cynthion-hardware) commit `babfb2332e1cb94ea850381e27483d200ad8a1c9` | CERN-OHL-P-2.0 (see `gerbers/cynthion/LICENSE`) |
| `pcb-glasgow` | PCB Gerber | `gerbers/glasgow-revC3/` | [GlasgowEmbedded/glasgow](https://github.com/GlasgowEmbedded/glasgow) | 0BSD / Apache-2.0 |
| `schematic` | KiCad schematic | `schematic/cynthion-power-supplies.kicad_sch` | same Cynthion commit, sheet `power_supplies.kicad_sch` | CERN-OHL-P-2.0, text in `schematic/LICENSE-CERN-OHL-P-2.0.txt` |
| `schematic-usb` | KiCad schematic | `schematic/cynthion-usb-phy.kicad_sch` | same commit, sheet `usb_phy.kicad_sch` | CERN-OHL-P-2.0 |
| `chip` | GDSII | `chip/tt_um_armohamed_r2rvc.gds` | [Ahmed-Reda-SILO/tt_um_armohamed_r2rvc](https://github.com/Ahmed-Reda-SILO/tt_um_armohamed_r2rvc) commit `ef8a165aff6f0c04a5e42e658ed0e3a4c1aa95e2` | Apache-2.0 (`chip/LICENSE-Apache-2.0.txt`). Sky130 cells in the layout are Apache-2.0 from the SkyWater PDK. |
| `chip-osc` | GDSII | `chip/tt_um_tetrahedral_oscillator.gds` | [ROMERUU-dev/ttsky-tetrahedral-oscillator](https://github.com/ROMERUU-dev/ttsky-tetrahedral-oscillator) commit `26d83dd7b1bcc7d21eaa5582777007bbb857b3d9` | Apache-2.0, same licence file |
| `mechanical` | DXF | `mechanical/handwheel-assembly.dxf` | [Innerscene handwheel assembly](https://www.innerscene.com/tools/library/drawings/handwheel-with-revolving-handle-assembly-drawing-a3-160-mm-s-86ddff96), downloaded 2026-11-25. The page states the drawing is an original Innerscene model released CC0 and links the CC0 deed. | CC0-1.0 |
| `floorplan` | DXF | `floorplan/cinema-multiplex.dxf` | [Innerscene multiplex cinema plan](https://www.innerscene.com/tools/library/drawings/cinema-plan-1-200-multiplex-4-screens-2f55de28), same CC0 dedication | CC0-1.0 |
| `floorplan-house` | DXF | `floorplan/modern-house.dxf` | [Innerscene modern house plans](https://www.innerscene.com/tools/library/drawings/modern-house-14-x-10-m-ground-and-first-floor-plans-1-100-3a2ca76f), same CC0 dedication | CC0-1.0 |
| `topo` | GeoJSON contours | `topo/mount-rainier-contours.geojson` | Elevation grid exported 2026-11-25 from the USGS 3DEP Elevation ImageServer (public-domain U.S. Government work) for bbox `-121.805,46.785,-121.675,46.905` at 700×640. 60 m contours were generated here with marching squares and a light Douglas–Peucker simplify, and released CC0. | CC0-1.0 (source data public domain) |
| `csv` | CSV | `csv/spectrum-waterfall.csv` | Original 180×48 synthetic spectrum table written for this project so the table renderer has ridges to contour. Not an external dataset. | CC0-1.0 |

Total added sample bytes are about 3 MB uncompressed. The PCB samples are not copied again; `?cadtest=pcb` reuses the Gerber zip already embedded for that board, then runs it through the polyline loader.

## Known gaps

- Binary DXF is rejected. Hatches, leaders, dimensions and paper-space viewports are skipped; dimension graphics appear only when they live in an INSERT block.
- GDS text, nodes and boxes-as-text are not drawn. Hierarchy is flattened from the top cell with a polygon budget, so a full reticle can be cropped.
- KiCad sheets in other files are not pulled in. Pin numbers and hidden fields are omitted. A stroke font stands in for text.
- Gerber solder-mask and paste are left out of the polyline view. Dropped Gerber sets still use the original plotter, which does draw them.
- GeoJSON polygons are drawn as rings, not fills. CSV treats a nearly monotonic column as an axis and leaves it out of the contour field.
