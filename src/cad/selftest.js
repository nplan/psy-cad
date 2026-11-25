import fs from 'fs'
import path from 'path'
import {bulgeArc, bspline, ellipse} from './geom.js'
import {dxfToDrawing} from './dxf.js'
import {gdsToDrawing} from './gdsii.js'
import {kicadSchToDrawing, wireEndpoints} from './kicad-sch.js'
import {geojsonToDrawing} from './geojson.js'
import {csvToDrawing} from './csv.js'
import {filesToDrawing} from './gerber.js'
import {detect} from './registry.js'

const root = process.env.CAD_ROOT || '/agent/repos/psy-cad'
const fail = []
function check(name, cond, extra = '') {
  if (!cond) { fail.push(name + (extra ? ' — ' + extra : '')); console.log('FAIL', name, extra) }
  else console.log('ok  ', name, extra)
}
function polys(d) { return d.layers.reduce((n, l) => n + l.polylines.length, 0) }
function pts(d) { return d.layers.reduce((n, l) => n + l.polylines.reduce((m, p) => m + p.length / 2, 0), 0) }

// bulge: +1 from (0,0) to (2,0) is the CCW semicircle through (1,-1)
{
  const a = bulgeArc(0, 0, 2, 0, 1)
  const mid = a[Math.floor(a.length / 4) * 2] != null ? [a[(a.length / 2) & ~1], a[((a.length / 2) & ~1) + 1]] : [0, 0]
  const i = (a.length / 2) & ~1
  check('bulge +1 y<0', a[i + 1] < -0.5, 'y=' + a[i + 1].toFixed(3))
  const b = bulgeArc(0, 0, 2, 0, -1)
  const j = (b.length / 2) & ~1
  check('bulge -1 y>0', b[j + 1] > 0.5, 'y=' + b[j + 1].toFixed(3))
  const q = bulgeArc(1, 0, 0, 1, Math.tan(Math.PI / 8))
  let best = 99
  for (let k = 0; k < q.length; k += 2) best = Math.min(best, Math.hypot(q[k] - 0.707, q[k + 1] - 0.707))
  check('bulge quarter', best < 0.15, 'err=' + best.toFixed(3))
}
{
  const ctrl = [[0, 0], [0, 1], [1, 1], [1, 0]]
  const knots = [0, 0, 0, 0, 1, 1, 1, 1]
  const p = bspline(ctrl, 3, knots)
  check('spline ends', Math.hypot(p[0], p[1]) < 0.05 && Math.hypot(p[p.length - 2] - 1, p[p.length - 1]) < 0.05)
  const e = ellipse(0, 0, 2, 0, 0.5, 0, Math.PI / 2)
  check('ellipse t=pi/2', Math.hypot(e[e.length - 2], e[e.length - 1] - 1) < 0.05, e.slice(-2).join(','))
}

const dxfSynth = `0
SECTION
2
HEADER
0
ENDSEC
0
SECTION
2
BLOCKS
0
BLOCK
2
WIDGET
10
0
20
0
0
CIRCLE
8
0
10
5
20
5
40
2
0
ENDBLK
0
ENDSEC
0
SECTION
2
ENTITIES
0
LINE
8
A-WALL
10
0
20
0
11
10
21
0
0
LWPOLYLINE
8
A-DOOR
90
3
70
1
10
0
20
0
10
4
20
0
42
1
10
0
20
4
0
ARC
8
CURVES
10
0
20
0
40
3
50
0
51
90
0
ELLIPSE
8
CURVES
10
10
20
0
11
3
21
0
40
0.5
41
0
42
6.283185
0
SPLINE
8
CURVES
70
8
71
3
72
8
73
4
10
0
20
0
10
0
20
2
10
2
20
2
10
2
20
0
40
0
40
0
40
0
40
0
40
1
40
1
40
1
40
1
0
INSERT
8
PARTS
2
WIDGET
10
20
20
10
50
0
0
TEXT
8
A-TEXT
10
1
20
12
40
2.5
1
HELLO
0
POLYLINE
8
A-WALL
70
1
0
VERTEX
8
A-WALL
10
0
20
0
0
VERTEX
8
A-WALL
10
1
20
0
0
VERTEX
8
A-WALL
10
1
20
1
0
SEQEND
0
ENDSEC
0
EOF
`
{
  const d = dxfToDrawing(dxfSynth, 'synth.dxf')
  const kinds = d.layers.map(l => l.kind + ':' + l.name).join(' ')
  check('dxf synth layers', d.layers.length >= 3, kinds + ' polys=' + polys(d))
  check('dxf synth circle via insert', pts(d) > 20, 'pts=' + pts(d))
}

function loadText(rel) { return fs.readFileSync(path.join(root, rel), 'utf8') }
function loadBin(rel) { return fs.readFileSync(path.join(root, rel)) }

{
  const d = dxfToDrawing(loadText('samples/mechanical/handwheel-assembly.dxf'), 'handwheel.dxf')
  check('handwheel', polys(d) > 200, `layers=${d.layers.length} polys=${polys(d)} pts=${pts(d)|0}`)
  const c = dxfToDrawing(loadText('samples/floorplan/cinema-multiplex.dxf'), 'cinema.dxf')
  check('cinema', polys(c) > 400, `layers=${c.layers.length} polys=${polys(c)} pts=${pts(c)|0}`)
  const h = dxfToDrawing(loadText('samples/floorplan/modern-house.dxf'), 'house.dxf')
  check('house', polys(h) > 200, `layers=${h.layers.length} polys=${polys(h)}`)
}
{
  for (const f of ['samples/chip/tt_um_tetrahedral_oscillator.gds', 'samples/chip/tt_um_armohamed_r2rvc.gds']) {
    const d = gdsToDrawing(loadBin(f), path.basename(f))
    const span = d.bounds.maxX - d.bounds.minX
    check(path.basename(f), polys(d) > 1000 && span > 10 && span < 5000, `polys=${polys(d)} layers=${d.layers.length} spanUm=${span.toFixed(1)}`)
  }
}
{
  const text = loadText('samples/schematic/cynthion-power-supplies.kicad_sch')
  const d = kicadSchToDrawing(text, 'power.kicad_sch')
  const wires = wireEndpoints(text)
  const pins = d.meta.pinPoints
  let hit = 0
  for (const p of pins) {
    let near = false
    for (const w of wires) if (Math.hypot(p[0] - w[0], p[1] - w[1]) < 0.2) { near = true; break }
    if (near) hit++
  }
  const rate = pins.length ? hit / pins.length : 0
  check('schematic geometry', polys(d) > 200, `polys=${polys(d)} layers=${d.layers.length}`)
  check('schematic pins meet wires', rate > 0.45, `hit=${hit}/${pins.length} (${(rate * 100).toFixed(0)}%)`)
  const u = kicadSchToDrawing(loadText('samples/schematic/cynthion-usb-phy.kicad_sch'), 'usb.kicad_sch')
  check('usb phy', polys(u) > 50, `polys=${polys(u)}`)
}
{
  const d = geojsonToDrawing(loadText('samples/topo/mount-rainier-contours.geojson'), 'rainier.geojson')
  check('contours', polys(d) > 40 && d.layers.length >= 3, `layers=${d.layers.length} polys=${polys(d)} pts=${pts(d)|0}`)
}
{
  const d = csvToDrawing(loadText('samples/csv/spectrum-waterfall.csv'), 'spectrum.csv')
  check('csv', polys(d) > 15 && d.layers.some(l => l.kind === 'contour'), `layers=${d.layers.length} polys=${polys(d)}`)
}
{
  const dir = path.join(root, 'gerbers/cynthion')
  const files = fs.readdirSync(dir).filter(f => !/^LICENSE/i.test(f)).map(f => ({name: f, text: fs.readFileSync(path.join(dir, f), 'utf8')}))
  // filesToDrawing expects identify() which wants {name,text}. It calls identify itself.
  const d = filesToDrawing(files, 'cynthion')
  check('gerber cynthion', polys(d) > 500 && d.layers.some(l => l.kind === 'top-copper'), `layers=${d.layers.length} polys=${polys(d)}`)
}
{
  check('detect sch', detect('a.kicad_sch') === 'kicad-sch')
  check('detect gds', detect('a.gds', new Uint8Array([0, 6, 0, 2, 0, 3])) === 'gds')
  check('detect dxf', detect('x.dxf') === 'dxf')
  check('detect geo', detect('m.geojson') === 'geojson')
  check('detect csv', detect('t.csv') === 'csv')
  check('detect gerber', detect('b-F_Cu.gtl') === 'gerber')
}

if (fail.length) {
  console.error('\n' + fail.length + ' failed')
  process.exit(1)
}
console.log('\nall checks passed')
