# Bundled Gerber sets

All files in these folders are the real fabrication outputs (RS-274X Gerber + Excellon drill).
They are embedded (zipped + base64) into `../index.html` so the visualizer runs offline from `file://`.

| Folder | Board | Copper layers | Source | Licence |
|---|---|---|---|---|
| `glasgow-revC3/` | Glasgow Interface Explorer, revC3 | 4 | Gerbers committed by the project: https://github.com/GlasgowEmbedded/glasgow/tree/main/hardware/boards/glasgow/revC3/output (commit aca0361b770297ab606442bf972c230fd2176711). Courtyard/Fab drawing layers were left out. | Repository is dual-licensed 0BSD / Apache-2.0 (`LICENSE-0BSD.txt`, `LICENSE-Apache-2.0.txt` copied here) |
| `cynthion/` | Great Scott Gadgets Cynthion (USB analysis / FPGA board, ECP5 BGA) | 6 | Gerbers + Excellon exported with `kicad-cli 9.0.2` (`pcb export gerbers --subtract-soldermask`, `pcb export drill --format excellon --excellon-separate-th`) from the official KiCad source https://github.com/greatscottgadgets/cynthion-hardware (commit babfb2332e1cb94ea850381e27483d200ad8a1c9) | CERN-OHL-P v2 (permissive), `LICENSE` copied here |
| `jetson-nano-baseboard/` | Antmicro Jetson Nano / Xavier NX baseboard | 8 | Gerbers + Excellon exported with `kicad-cli 9.0.2` (same options) from https://github.com/antmicro/jetson-nano-baseboard (commit d8d0b2d71ab4cc4bcdb204a09f78be40d4c8cda3) | Apache-2.0, `LICENSE` copied here |
| `arduino-uno/` | Arduino Uno (classic Eagle CAM output) | 2 | Official Arduino Uno Gerbers as redistributed in the tracespace test fixtures: https://github.com/tracespace/tracespace/tree/main/packages/fixtures/boards/arduino-uno (commit 64bd2ab74e6dde92aec54052893317d1b80b3ecc); originally from https://www.arduino.cc/en/Main/ArduinoBoardUno | CC BY-SA (see `LICENSE`; "Arduino" is a trademark of Arduino SA) |

Notes
- Generated sets (Cynthion, Jetson) are unmodified `kicad-cli` output from the projects' own `.kicad_pcb` files; no routing was altered.
- Attribution for the CC BY-SA board (Arduino) and the CERN-OHL-P / Apache-2.0 boards is kept in each folder's licence file and in the visualizer's board label.
