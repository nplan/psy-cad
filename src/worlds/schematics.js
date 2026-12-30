// =====================================================================================
//  SCHEMATICS — PCB schematic and electrical sheets for the Drawing world, in the same
//  stroke format, border and title block as drafting.js. Pure geometry, no GL.
//
//  The circuits are original and illustrative: they follow normal drafting practice
//  (reference designators, net labels, buses, wire numbers) but are not FENRIR's electronics
//  and are not meant to be built.
//
//  Units are sheet millimetres. The free area is x 16..281, y 54..196, plus the strip left
//  of the title block, x 16..170, y 16..50.
// =====================================================================================
import {Sheet, border} from './drafting.js'

const turn = (x, y, r) => (r === 0 ? [x, y] : r === 1 ? [-y, x] : r === 2 ? [-x, -y] : [y, -x])

class Schem extends Sheet {
  // ---- primitives ----
  sym(x, y, r, ...polys) {
    for (const p of polys) {
      const out = []
      for (let i = 0; i < p.length; i += 2) { const [a, b] = turn(p[i], p[i + 1], r); out.push(x + a, y + b) }
      this.line(1, 'outline', out)
    }
  }
  ring(x, y, r, n = 26, pen = 'outline') { this.circle(1, pen, x, y, r, n) }
  wire(...p) { this.line(2, 'wire', p) }
  bus(...p) { this.line(2, 'bus', p) }
  dot(x, y) { this.circle(2, 'node', x, y, 0.45, 8) }
  t(s, x, y, cap = 2.1, align = 0, role = 6, a = 0.92) { this.text(3, s, x, y, cap, align, role, a) }
  /** Reference and value beside a two-pin part. */
  tag(x, y, r, ref, val, d = 3.4) {
    if (r % 2) { this.t(ref, x + d, y + 0.5, 2.1, 0, 3); if (val) this.t(val, x + d, y - 2.8, 1.9, 0, 6, 0.8) }
    else { this.t(ref, x, y + d - 0.6, 2.1, 2, 3); if (val) this.t(val, x, y - d - 1.6, 1.9, 2, 6, 0.8) }
  }

  // ---- two-pin parts: pins at ±5 along the part's axis (r = 0 flat, 1 upright) ----
  res(x, y, r, ref, val) { this.sym(x, y, r, [-5, 0, -3, 0], [-3, 0, -2.5, 1.2, -1.5, -1.2, -0.5, 1.2, 0.5, -1.2, 1.5, 1.2, 2.5, -1.2, 3, 0], [3, 0, 5, 0]); this.tag(x, y, r, ref, val) }
  cap(x, y, r, ref, val) { this.sym(x, y, r, [-5, 0, -0.6, 0], [-0.6, -2, -0.6, 2], [0.6, -2, 0.6, 2], [0.6, 0, 5, 0]); this.tag(x, y, r, ref, val) }
  ind(x, y, r, ref, val) {
    const p = [-5, 0]
    for (let k = 0; k < 4; k++) for (let i = 0; i <= 8; i++) { const a = Math.PI * (1 - i / 8); p.push(-3 + k * 2 + 1 * (1 + Math.cos(a)) - 1 + 0, 1.5 * Math.sin(a)) }
    p.push(5, 0)
    this.sym(x, y, r, p); this.tag(x, y, r, ref, val)
  }
  diode(x, y, r, ref, val, kind = '') {
    this.sym(x, y, r, [-5, 0, -1.6, 0], [-1.6, 1.8, -1.6, -1.8, 1.6, 0, -1.6, 1.8], [1.6, 1.8, 1.6, -1.8], [1.6, 0, 5, 0])
    if (kind === 'zener') this.sym(x, y, r, [1.6, 1.8, 0.8, 1.8], [1.6, -1.8, 2.4, -1.8])
    if (kind === 'led') this.sym(x, y, r, [0, 2.4, 1.6, 4, 1.6, 3.2], [1.6, 4, 0.8, 4], [1.8, 2.2, 3.4, 3.8, 3.4, 3], [3.4, 3.8, 2.6, 3.8])
    this.tag(x, y, r, ref, val)
  }
  fuse(x, y, r, ref, val) { this.sym(x, y, r, [-5, 0, 5, 0], [-3, 1.2, 3, 1.2, 3, -1.2, -3, -1.2, -3, 1.2]); this.tag(x, y, r, ref, val) }
  xtal(x, y, r, ref, val) { this.sym(x, y, r, [-5, 0, -1.8, 0], [-1.8, -2, -1.8, 2], [-1, -2.2, 1, -2.2, 1, 2.2, -1, 2.2, -1, -2.2], [1.8, -2, 1.8, 2], [1.8, 0, 5, 0]); this.tag(x, y, r, ref, val, 4) }
  gnd(x, y) { this.sym(x, y, 0, [0, 0, 0, -1.6], [-2, -1.6, 2, -1.6], [-1.2, -2.4, 1.2, -2.4], [-0.4, -3.2, 0.4, -3.2]) }
  pwr(x, y, name) { this.sym(x, y, 0, [0, 0, 0, 1.8], [-1.8, 1.8, 1.8, 1.8]); this.t(name, x, y + 2.7, 2, 2, 4) }
  /** Net label flag. dir 1 points right (the wire comes from the left). */
  net(x, y, name, dir = 1) {
    const w = name.length * 1.85 + 2
    this.sym(x, y, 0, [0, 0, dir * 1.6, 1.6, dir * (w + 1.6), 1.6, dir * (w + 1.6), -1.6, dir * 1.6, -1.6, 0, 0])
    this.t(name, x + dir * (w / 2 + 1.6), y - 1, 1.9, 2, 1)
  }
  /** N-channel MOSFET: drain up, source down, gate on the left at x - 6. */
  fet(x, y, ref) {
    this.ring(x - 0.4, y, 3.6, 30, 'thin')
    this.sym(x, y, 0, [-6, -1.6, -2, -1.6, -2, 1.8], [-1.2, 1, -1.2, 2.2], [-1.2, -0.6, -1.2, 0.6], [-1.2, -2.2, -1.2, -1], [-1.2, 1.6, 1, 1.6, 1, 5], [-1.2, -1.6, 1, -1.6, 1, -5], [-1.2, 0, 1, 0, 1, -1.6], [-0.9, 0, 0, 0.6, 0, -0.6, -0.9, 0])
    this.t(ref, x + 3.8, y - 0.8, 2.1, 0, 3)
  }
  /** Op-amp: + at (x-7, y+2.5), - at (x-7, y-2.5), output at (x+7, y). */
  amp(x, y, ref) {
    this.sym(x, y, 0, [-5, 5, -5, -5, 5, 0, -5, 5], [-7, 2.5, -5, 2.5], [-7, -2.5, -5, -2.5], [5, 0, 7, 0], [-4.2, 2.5, -2.8, 2.5], [-3.5, 1.8, -3.5, 3.2], [-4.2, -2.5, -2.8, -2.5])
    this.t(ref, x - 0.2, y + 4.4, 2.1, 0, 3)
  }
  /** IC box with numbered pins. Returns {pin name: [x, y]} at the outer pin ends. */
  ic(x, y, w, h, ref, name, left, right) {
    this.rect(1, 'outline', x, y, x + w, y + h)
    this.t(ref, x, y + h + 1.3, 2.4, 0, 3); this.t(name, x + w, y + h + 1.3, 2.1, 1, 6)
    const at = {}
    let no = 1
    for (const [list, dir] of [[left, -1], [right, 1]]) list.forEach((p, i) => {
      const py = y + h - (i + 0.5) * h / list.length, px = dir < 0 ? x : x + w
      const n = dir < 0 ? no++ : left.length + list.length - i
      if (!p) return
      this.line(1, 'thin', [px, py, px + dir * 5, py])
      const cap = Math.min(2, h / list.length * 0.62)
      this.t(p, px - dir * 1.2, py - cap / 2, cap, dir < 0 ? 0 : 1, 6, 0.85)
      this.t(String(n), px + dir * 2.6, py + 0.5, Math.min(1.5, cap), 2, 0, 0.8)
      at[p] = [px + dir * 5, py]
    })
    return at
  }
  /** Connector: pin column with numbers. dir 1 = wires leave to the right. */
  conn(x, y, pins, ref, name, dir = 1, pitch = 4.4) {
    const h = pins.length * pitch, w = 8, at = []
    this.rect(1, 'outline', x, y - h, x + w, y)
    this.t(ref, x + w / 2, y + 1.3, 2.3, 2, 3)
    if (name) this.t(name, x + w / 2, y - h - 3.2, 1.9, 2, 6, 0.8)
    pins.forEach((p, i) => {
      const py = y - (i + 0.5) * pitch, px = dir > 0 ? x + w : x
      this.ring(px - dir * 1.7, py, 0.8, 12)
      this.line(1, 'thin', [px - dir * 0.9, py, px + dir * 3, py])
      this.t(String(i + 1), px - dir * 5, py - 0.9, 1.7, 2, 0, 0.85)
      if (p) this.t(p, px + dir * 3.6, py + 0.6, 1.7, dir > 0 ? 0 : 1, 1, 0.85)
      at.push([px + dir * 3, py])
    })
    return at
  }
  /** Bus entry: 45° tap from the wire to the bus at bx, with a net name on the wire. */
  tap(bx, x, y, name) {
    const d = x > bx ? 1 : -1
    this.line(2, 'wire', [x, y, bx + d * 2.2, y, bx, y - 2.2])
    if (name) this.t(name, (x + bx) / 2 + d * 1, y + 0.6, 1.7, 2, 1, 0.85)
  }
  frame(x0, y0, x1, y1, title) {
    // Dashed functional block, a common way to group a schematic.
    for (const [ax, ay, bx, by] of [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]]) {
      const L = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / L, uy = (by - ay) / L
      for (let d = 0; d < L; d += 5) { const e = Math.min(L, d + 3); this.line(0, 'grid', [ax + ux * d, ay + uy * d, ax + ux * e, ay + uy * e]) }
    }
    if (title) this.t(title, x0 + 1.5, y1 - 3.4, 2.4, 0, 0)
  }
  table(x, y, cols, rows, rowH = 4.2, cap = 1.9) {
    const W = cols.reduce((a, c) => a + c, 0), H = rows.length * rowH
    for (let i = 0; i <= rows.length; i++) this.line(3, i < 2 || i === rows.length ? 'thin' : 'grid', [x, y - i * rowH, x + W, y - i * rowH])
    let cx = x
    for (let c = 0; c <= cols.length; c++) { this.line(3, 'grid', [cx, y, cx, y - H]); cx += cols[c] || 0 }
    rows.forEach((r, i) => { let tx = x; r.forEach((s, c) => { this.t(s, tx + 1, y - (i + 1) * rowH + (rowH - cap) / 2, cap, 0, i ? 6 : 3, i ? 0.85 : 1); tx += cols[c] }) })
  }
}

// ---- PCB schematics -------------------------------------------------------------------
function powerTree(S) {
  const buck = (x, y, n, vin, vout, l, fb) => {
    S.net(x, y, vin, -1)
    S.wire(x, y, x + 20, y)
    S.dot(x + 6, y); S.cap(x + 6, y - 8, 1, `C${n}1`, '10u'); S.wire(x + 6, y, x + 6, y - 3); S.gnd(x + 6, y - 13)
    const p = S.ic(x + 25, y - 19, 26, 23, `U${n}`, 'BUCK 5A', ['VIN', 'EN', 'SS', 'GND'], ['BST', 'SW', 'PG', 'FB'])
    S.wire(x + 20, y, ...p.VIN); S.wire(...p.EN, x + 17, p.EN[1], x + 17, y); S.dot(x + 17, y)
    S.gnd(p.GND[0], p.GND[1])
    const sw = p.SW[1]
    S.wire(...p.BST, x + 60, p.BST[1], x + 60, sw); S.wire(...p.SW, x + 65, sw); S.dot(x + 60, sw)
    S.ind(x + 70, sw, 0, `L${n}`, l)
    S.diode(x + 62.5, sw - 8, 1, '', ''); S.wire(x + 62.5, sw, x + 62.5, sw - 3); S.gnd(x + 62.5, sw - 13); S.dot(x + 62.5, sw)
    S.wire(x + 75, sw, x + 108, sw)
    S.dot(x + 82, sw); S.cap(x + 82, sw - 8, 1, `C${n}2`, '47u'); S.wire(x + 82, sw, x + 82, sw - 3); S.gnd(x + 82, sw - 13)
    S.res(x + 98, sw - 5, 1, `R${n}1`, fb); S.res(x + 98, sw - 17, 1, `R${n}2`, '10k'); S.wire(x + 98, sw - 10, x + 98, sw - 12); S.gnd(x + 98, sw - 22); S.dot(x + 98, sw)
    S.dot(x + 98, sw - 11); S.wire(x + 98, sw - 11, x + 95.5, sw - 11, x + 95.5, sw - 20, x + 57, sw - 20, x + 57, p.FB[1], ...p.FB)
    S.net(x + 108, sw, vout)
  }
  buck(33, 184, 1, '+28V', '+12V', '22u', '140k'); buck(166, 184, 2, '+28V', '+5V0', '10u', '52k3')
  buck(33, 139, 3, '+5V0', '+3V3', '4u7', '31k6'); buck(166, 139, 4, '+5V0', '+1V8', '2u2', '12k4')
  buck(33, 94, 5, '+5V0', '+1V2', '1u0', '4k99')
  // Status lamps
  ;['+12V', '+5V0', '+3V3', '+1V8', '+1V2'].forEach((v, i) => {
    const x = 172 + i * 23
    S.pwr(x, 95, v); S.res(x, 90, 1, `R${60 + i}`, '1k'); S.wire(x, 85, x, 82); S.diode(x, 77, 3, `D${20 + i}`, '', 'led'); S.gnd(x, 72)
  })
  S.frame(160, 60, 284, 106, 'POWER GOOD')
  // Input filter
  const j = S.conn(18, 44, ['28V', 'RTN', 'SHLD'], 'J1', '')
  S.wire(...j[0], 40, j[0][1]); S.fuse(45, j[0][1], 0, 'F1', '7A'); S.wire(50, j[0][1], 60, j[0][1]); S.ind(65, j[0][1], 0, 'L9', '3u3'); S.wire(70, j[0][1], 112, j[0][1])
  S.diode(76, j[0][1] - 8, 1, 'D9', 'TVS', 'zener'); S.wire(76, j[0][1], 76, j[0][1] - 3); S.gnd(76, j[0][1] - 13); S.dot(76, j[0][1])
  S.cap(92, j[0][1] - 8, 1, 'C91', '220u'); S.wire(92, j[0][1], 92, j[0][1] - 3); S.gnd(92, j[0][1] - 13); S.dot(92, j[0][1]); S.net(112, j[0][1], '+28V')
  S.wire(...j[1], 34, j[1][1], 34, j[1][1] - 6); S.gnd(34, j[1][1] - 6)
  S.t('EMI FILTER AND INPUT PROTECTION', 104, 20, 2.1, 0, 0)
}

function flightComputer(S) {
  const L = [...Array.from({length: 16}, (_, i) => `D${i}`), '', 'OSC_IN', 'OSC_OUT', '', 'NRST', 'BOOT0', 'VDDA', 'VSS']
  const R = ['SPI1_SCK', 'SPI1_MISO', 'SPI1_MOSI', 'SPI1_CS', '', 'I2C1_SCL', 'I2C1_SDA', '', 'CAN_TX', 'CAN_RX', '', 'TX1', 'RX1', 'TX2', 'RX2', '', 'PWM1', 'PWM2', 'PWM3', 'PWM4', '', 'SWDIO', 'SWCLK', 'SWO']
  const p = S.ic(110, 62, 58, 124, 'U10', 'MCU 144-PIN', L, R)
  // Data bus with 45° taps, up to the memory sheet.
  S.bus(66, 194, 66, 103)
  for (let i = 0; i < 16; i++) S.tap(66, p[`D${i}`][0], p[`D${i}`][1], `D${i}`)
  S.t('D[0..15]', 64.5, 189, 2.3, 1, 0)
  const m = S.ic(20, 112, 30, 72, 'U11', 'SRAM 1MX16', ['A0', 'A1', 'A2', 'A3', 'WE', 'OE', 'CE', 'VSS'], Array.from({length: 16}, (_, i) => `D${i}`))
  for (let i = 0; i < 16; i++) S.tap(66, m[`D${i}`][0], m[`D${i}`][1])
  // Crystal
  const [ox, oy] = p.OSC_IN, [, oz] = p.OSC_OUT
  S.wire(ox, oy, 72, oy); S.wire(ox, oz, 86, oz)
  S.xtal(79, oy - 14, 0, 'Y1 24M', ''); S.wire(72, oy, 72, oy - 14, 74, oy - 14); S.wire(86, oz, 86, oy - 14, 84, oy - 14)
  for (const [x, r] of [[72, 'C41'], [86, 'C42']]) { S.dot(x, oy - 14); S.cap(x, oy - 21, 1, r, '12p'); S.wire(x, oy - 14, x, oy - 16); S.gnd(x, oy - 26) }
  S.wire(...p.NRST, 103, p.NRST[1]); S.net(103, p.NRST[1], 'NRST', -1)
  // Right-hand nets and connectors
  const groups = [['J3', 'IMU', ['SPI1_SCK', 'SPI1_MISO', 'SPI1_MOSI', 'SPI1_CS'], 186], ['J4', 'BARO', ['I2C1_SCL', 'I2C1_SDA'], 160.5], ['J5', 'CAN', ['CAN_TX', 'CAN_RX'], 145],
    ['J6', 'TELEM', ['TX1', 'RX1', 'TX2', 'RX2'], 129.5], ['J7', 'SERVOS', ['PWM1', 'PWM2', 'PWM3', 'PWM4'], 103.6], ['J8', 'DEBUG', ['SWDIO', 'SWCLK', 'SWO'], 77.7]]
  for (const [ref, name, nets, y] of groups) {
    const h = nets.length * 5.1667, x = 262
    S.rect(1, 'outline', x, y - h, x + 9, y); S.t(ref, x + 4.5, y + 1, 2.2, 2, 3); S.t(name, x + 10.5, y - h / 2 - 1, 1.8, 0, 6, 0.85)
    nets.forEach((n, i) => {
      const [px, py] = p[n], rx = 196 + (i % 2) * 16
      S.wire(px, py, rx - 5, py); S.res(rx, py, 0, '', ''); S.wire(rx + 5, py, x, py); S.ring(x + 1.6, py, 0.8, 12)
      S.t(n, 226, py + 0.6, 1.8, 0, 1); S.t(`R${70 + groups.findIndex(g => g[0] === ref) * 5 + i}`, rx, py + 1.6, 1.5, 2, 3, 0.8)
    })
  }
  // Decoupling row
  S.wire(22, 44, 164, 44); S.wire(22, 34, 164, 34); S.pwr(22, 44, '+3V3'); S.gnd(22, 34)
  for (let i = 0; i < 12; i++) { const x = 34 + i * 11.2; S.cap(x, 39, 1, `C${10 + i}`, i % 4 ? '100n' : '10u'); S.dot(x, 44); S.dot(x, 34) }
}

function sensorFrontEnd(S) {
  const adc = S.ic(214, 72, 34, 112, 'U20', 'ADC 24-BIT', ['AIN0', 'AIN1', 'AIN2', 'AIN3'], ['SCLK', 'DOUT', 'DIN', 'DRDY', 'START', 'REFP', 'REFN', 'AVDD'])
  for (const n of ['SCLK', 'DOUT', 'DIN', 'DRDY', 'START']) S.net(adc[n][0], adc[n][1], n)
  S.wire(...adc.AVDD, 260, adc.AVDD[1]); S.pwr(260, adc.AVDD[1], '+5VA')
  S.wire(...adc.REFP, 264, adc.REFP[1], 264, adc.REFP[1] - 2); S.cap(264, adc.REFP[1] - 7, 1, 'C50', '10u'); S.wire(264, adc.REFP[1] - 12, 253, adc.REFP[1] - 12, 253, adc.REFN[1])
  const name = ['STRAIN A', 'STRAIN B', 'PRESSURE', 'THERMO']
  for (let i = 0; i < 4; i++) {
    const y = 184 - i * 35, n = 21 + i, a = adc[`AIN${i}`]
    const j = S.conn(18, y + 1, ['EXC', 'SIG+', 'SIG-', 'GND'], `J${n}`, name[i])
    S.wire(...j[0], 33, j[0][1], 33, y + 3); S.pwr(33, y + 3, '+5VA')
    // Two filtered inputs into the instrumentation stage.
    const yp = y - 4, ym = y - 16
    S.wire(...j[1], 40, j[1][1], 40, yp, 43, yp); S.res(48, yp, 0, `R${n}1`, '1k'); S.wire(53, yp, 87, yp)
    S.wire(...j[2], 37, j[2][1], 37, ym, 43, ym); S.res(48, ym, 0, `R${n}2`, '1k'); S.wire(53, ym, 87, ym)
    S.wire(...j[3], 31, j[3][1], 31, j[3][1] - 3); S.gnd(31, j[3][1] - 3)
    S.cap(60, y - 10, 1, `C${n}1`, '100n'); S.wire(60, yp, 60, y - 5); S.wire(60, y - 15, 60, ym); S.dot(60, yp); S.dot(60, ym)
    S.res(74, y - 10, 1, `R${n}3`, '4M7'); S.wire(74, yp, 74, y - 5); S.wire(74, y - 15, 74, ym); S.dot(74, yp); S.dot(74, ym)
    S.wire(87, yp, 87, y - 7.5, 92, y - 7.5); S.wire(87, ym, 87, y - 12.5, 92, y - 12.5)
    S.amp(99, y - 10, `U${n}A`)
    S.wire(106, y - 10, 120, y - 10); S.dot(112, y - 10)
    S.res(104, y + 2, 0, `R${n}4 49k9`, ''); S.wire(112, y - 10, 112, y + 2, 109, y + 2); S.wire(99, y + 2, 90, y + 2, 90, y - 12.5); S.dot(90, y - 12.5)
    S.res(125, y - 10, 0, `R${n}5`, '10k'); S.wire(130, y - 10, 146, y - 10); S.dot(136, y - 10)
    S.cap(136, y - 17, 1, `C${n}2`, '2n2'); S.wire(136, y - 10, 136, y - 12); S.gnd(136, y - 22)
    S.wire(146, y - 10, 146, y - 7.5, 150, y - 7.5); S.amp(157, y - 10, `U${n}B`); S.wire(150, y - 12.5, 147, y - 12.5, 147, y - 18, 168, y - 18, 168, y - 10); S.wire(164, y - 10, 176, y - 10); S.dot(168, y - 10)
    S.res(181, y - 10, 0, `R${n}6`, '47R'); S.wire(186, y - 10, 196 + i * 3, y - 10, 196 + i * 3, a[1], a[0], a[1])
    S.frame(56, y - 25, 172, y + 8)
  }
  S.table(18, 47, [16, 24, 20, 20, 26, 30], [['CH', 'SENSOR', 'GAIN', 'FC', 'RANGE', 'RATE'], ['0', 'STRAIN A', '100', '7.2KHZ', '+/-2 MV/V', '4 KSPS'], ['1', 'STRAIN B', '100', '7.2KHZ', '+/-2 MV/V', '4 KSPS'], ['2', 'PRESSURE', '21', '1.5KHZ', '0-100 MV', '2 KSPS'], ['3', 'THERMO', '201', '40HZ', '-5..55 MV', '100 SPS']], 5.4, 2)
}

function memoryBus(S) {
  const A = n => Array.from({length: n}, (_, i) => `A${i}`), D = Array.from({length: 8}, (_, i) => `D${i}`)
  // Address bus on top, data bus below, chips hang between them.
  S.bus(18, 190, 270, 190); S.bus(18, 122, 270, 122)
  S.t('A[0..11]', 19, 192, 2.4, 0, 0); S.t('D[0..7]', 19, 124, 2.4, 0, 0)
  const chips = [['U30', 'FLASH 64M'], ['U31', 'SRAM 8M'], ['U32', 'FRAM 4M'], ['U33', 'FPGA CFG']]
  chips.forEach(([ref, name], c) => {
    const x = 34 + c * 64
    const p = S.ic(x, 132, 26, 50, ref, name, A(12), ['', '', ...D, 'CE', 'OE'])
    const bl = x - 9, br = x + 36
    S.bus(bl, 190, bl, 131); S.bus(br, 172, br, 122)
    for (let i = 0; i < 12; i++) S.tap(bl, p[`A${i}`][0], p[`A${i}`][1])
    for (const d of D) S.tap(br, p[d][0], p[d][1])
    S.wire(...p.CE, br + 6, p.CE[1]); S.wire(...p.OE, br + 6, p.OE[1]); S.t(`CS${c}`, br + 6.5, p.CE[1] - 0.8, 1.9, 0, 1); S.t('RD', br + 6.5, p.OE[1] - 0.8, 1.9, 0, 1)
  })
  // Latch and decoder below the data bus
  const l = S.ic(44, 62, 28, 50, 'U34', 'LATCH', D, Array.from({length: 8}, (_, i) => `Q${i}`))
  S.bus(28, 122, 28, 62); D.forEach(d => S.tap(28, l[d][0], l[d][1], ''))
  S.bus(92, 112, 92, 58, 128, 58); for (let i = 0; i < 8; i++) S.tap(92, l[`Q${i}`][0], l[`Q${i}`][1], `A${i + 4}`)
  S.t('A[4..11]', 100, 60, 2.2, 0, 0)
  const d = S.ic(146, 66, 28, 44, 'U35', 'DECODER', ['A12', 'A13', 'A14', 'G1', 'G2A', 'G2B'], ['CS0', 'CS1', 'CS2', 'CS3', 'CS4', 'CS5'])
  ;['A12', 'A13', 'A14'].forEach(n => { S.wire(...d[n], 134, d[n][1]); S.net(134, d[n][1], n, -1) })
  S.wire(...d.G1, 136, d.G1[1]); S.pwr(136, d.G1[1], '+3V3'); S.wire(...d.G2A, 138, d.G2A[1], 138, d.G2B[1]); S.wire(...d.G2B, 138, d.G2B[1]); S.gnd(138, d.G2B[1])
  ;['CS0', 'CS1', 'CS2', 'CS3', 'CS4', 'CS5'].forEach((n, i) => {
    S.wire(...d[n], 196 + 0, d[n][1]); S.res(201, d[n][1], 0, '', ''); S.wire(206, d[n][1], 226, d[n][1]); S.net(226, d[n][1], n)
    S.dot(212 + i * 2, d[n][1]); S.wire(212 + i * 2, d[n][1], 212 + i * 2, 114)
  })
  S.t('RN1 6X 33R', 201, 113, 2, 2, 3); S.wire(212, 114, 226, 114); S.pwr(226, 114, '+3V3')
  S.wire(22, 42, 164, 42); S.wire(22, 32, 164, 32); S.pwr(22, 42, '+3V3'); S.gnd(22, 32)
  for (let i = 0; i < 10; i++) { const x = 36 + i * 13; S.cap(x, 37, 1, `C${60 + i}`, '100n'); S.dot(x, 42); S.dot(x, 32) }
}

function motorDrive(S) {
  S.bus(96, 188, 270, 188); S.bus(96, 72, 224, 72)
  S.t('+VBAT', 98, 190, 2.6, 0, 4); S.t('PGND', 98, 67.4, 2.6, 0, 4)
  const u = S.ic(28, 82, 34, 98, 'U40', 'GATE DRIVER', ['INHA', 'INLA', 'INHB', 'INLB', 'INHC', 'INLC', 'EN', 'NFAULT', 'VDRV', 'GND'], ['GHA', 'SHA', 'GLA', 'GHB', 'SHB', 'GLB', 'GHC', 'SHC', 'GLC'])
  ;['INHA', 'INLA', 'INHB', 'INLB', 'INHC', 'INLC', 'EN', 'NFAULT'].forEach(n => S.t(n[0] === 'I' ? 'PWM' : '3V3', 21.5, u[n][1] - 0.8, 1.7, 1, 1))
  S.gnd(...u.GND)
  ;['A', 'B', 'C'].forEach((ph, i) => {
    const x = 122 + i * 46, yh = 160, yl = 104, my = 132 + (1 - i) * 7
    S.fet(x, yh, `Q${i * 2 + 1}`); S.fet(x, yl, `Q${i * 2 + 2}`)
    S.wire(x + 1, yh + 5, x + 1, 188); S.dot(x + 1, 188); S.wire(x + 1, yh - 5, x + 1, yl + 5); S.wire(x + 1, yl - 5, x + 1, 92)
    S.res(x + 1, 87, 1, `RS${i + 1}`, '1M0'); S.wire(x + 1, 82, x + 1, 72); S.dot(x + 1, 72)
    S.res(x - 13, yh - 1.6, 0, `R${41 + i * 2}`, '4R7'); S.res(x - 13, yl - 1.6, 0, `R${42 + i * 2}`, '4R7'); S.wire(x - 8, yh - 1.6, x - 6, yh - 1.6); S.wire(x - 8, yl - 1.6, x - 6, yl - 1.6)
    const gh = u[`GH${ph}`], gl = u[`GL${ph}`], lane = 70 + i * 6
    if (i === 0) { S.wire(...gh, lane, gh[1], lane, yh - 1.6, x - 18, yh - 1.6); S.wire(...gl, lane + 3, gl[1], lane + 3, yl - 1.6, x - 18, yl - 1.6) }
    else { S.wire(...gh, lane, gh[1]); S.net(lane, gh[1], `GH${ph}`); S.wire(...gl, lane, gl[1]); S.net(lane, gl[1], `GL${ph}`); S.net(x - 18, yh - 1.6, `GH${ph}`, -1); S.net(x - 18, yl - 1.6, `GL${ph}`, -1) }
    S.dot(x + 1, my); S.wire(x + 1, my, 246, my); S.t(`PH ${ph}`, 232, my + 0.8, 2, 0, 1)
    S.cap(x + 18, 176, 1, `C${41 + i}`, '10u'); S.wire(x + 18, 181, x + 18, 188); S.gnd(x + 18, 171)
  })
  S.ring(256, 132, 11, 48); S.t('M', 256, 129.6, 6, 2, 3); S.t('BLDC 3PH', 256, 115.5, 2.2, 2)
  S.wire(246, 139, 248, 139.6); S.wire(246, 125, 248, 124.4)
  S.frame(100, 78, 222, 184, 'POWER STAGE')
  S.table(18, 47, [26, 30, 34, 40], [['ITEM', 'RATING', 'LIMIT', 'NOTE'], ['VBAT', '24 V', '32 V', 'REVERSE PROTECTED'], ['IPHASE', '12 A', '30 A PK', '1 MOHM SHUNT'], ['FPWM', '20 KHZ', '50 KHZ', 'CENTRE ALIGNED'], ['DEADTIME', '400 NS', '200 NS', 'HARDWARE']], 5.4, 2.1)
}

// ---- Electrical diagrams ----------------------------------------------------------------
const breaker = (S, x, y, ref, val) => {   // pins at y ± 6
  S.sym(x, y, 0, [0, 6, 0, 2.6], [0, -2.6, 0, -6], [0, -2.6, -2.6, 2.2], [-0.9, 3.5, 0.9, 1.7], [-0.9, 1.7, 0.9, 3.5])
  S.t(ref, x + 2.4, y + 0.6, 2.1, 0, 3); S.t(val, x + 2.4, y - 2.6, 1.9, 0, 6, 0.85)
}
const transformer = (S, x, y) => { S.ring(x, y + 2.6, 4, 36); S.ring(x, y - 2.6, 4, 36) }

function singleLine(S) {
  S.t('INCOMER 1', 82, 192, 2.6, 2, 0); S.t('INCOMER 2', 214, 192, 2.6, 2, 0)
  for (const [x, n] of [[82, 1], [214, 2]]) {
    S.sym(x, 188, 0, [-2, 3, 0, 0, 2, 3]); S.wire(x, 188, x, 183); breaker(S, x, 177, `Q0${n}`, '630A'); S.wire(x, 171, x, 168.6)
    transformer(S, x, 162); S.t(`T${n}`, x + 6, 163, 2.6, 0, 3); S.t('400 KVA', x + 6, 159.4, 2.1); S.t('10/0.4 KV DYN11', x + 6, 156, 1.9, 0, 6, 0.85)
    S.wire(x, 155.4, x, 150); S.ring(x, 150, 2, 20); S.wire(x, 150, x, 146); S.t(`CT${n} 600/5`, x + 4, 149, 1.9)
    S.wire(x - 2, 150, x - 14, 150); S.ring(x - 18, 150, 4, 30); S.t('A', x - 18, 148.8, 2.6, 2)
    breaker(S, x, 140, `Q${n}0`, '630A'); S.wire(x, 134, x, 128)
  }
  S.bus(20, 128, 152, 128); S.bus(168, 128, 278, 128); S.bus(20, 126.6, 152, 126.6); S.bus(168, 126.6, 278, 126.6)
  S.t('BUSBAR A  400V 50HZ 630A', 21, 130, 2.3, 0, 0); S.t('BUSBAR B', 262, 130, 2.3, 0, 0)
  S.sym(160, 127.3, 1, [0, 8, 0, 2.6], [0, -2.6, 0, -8], [0, -2.6, -2.6, 2.2]); S.t('Q99 TIE', 160, 132, 2.1, 2, 3)
  const load = [['PUMP', 'M', '22KW'], ['FAN', 'M', '15KW'], ['HVAC', 'M', '37KW'], ['LIGHTING', 'E', '9KW'], ['UPS', 'U', '40KVA'], ['DRIVE', 'M', '55KW'], ['CRANE', 'M', '18KW'], ['SOCKETS', 'E', '12KW'], ['SPARE', '', '']]
  load.forEach(([name, kind, kw], i) => {
    const x = 30 + i * 29 + (i > 4 ? 2 : 0), y = 126.6
    S.dot(x, y); S.wire(x, y, x, 119); breaker(S, x, 113, `Q${i + 1}`, ['63A', '40A', '100A', '32A', '80A', '125A', '50A', '40A', '32A'][i])
    if (!kind) { S.wire(x, 107, x, 100); S.sym(x, 100, 0, [-1.6, 0, 1.6, 0]); S.t(name, x, 95, 2.1, 2); return }
    S.wire(x, 107, x, 101)
    if (kind === 'M') { S.sym(x, 98, 0, [0, 3, 0, 1.6], [0, -1.6, -2.2, 1.4], [0, -1.6, 0, -4], [-0.0, 1.6, 0.9, 1.0, 0, 0.6]); S.t(`K${i + 1}`, x + 2.4, 97, 2, 0, 3); S.rect(1, 'outline', x - 2.6, 87, x + 2.6, 91); S.wire(x, 94, x, 91); S.t(`F${i + 1}`, x + 3.6, 88, 2, 0, 3); S.wire(x, 87, x, 80) } else S.wire(x, 101, x, 80)
    S.line(2, 'wire', [x - 1.4, 83, x + 1.4, 85]); S.t(`W${i + 1}`, x + 2.4, 83, 1.8, 0, 1)
    if (kind === 'M') { S.ring(x, 74.5, 5.5, 40); S.t('M', x, 73.4, 3.4, 2, 3); S.t('3~', x, 70.8, 1.6, 2) } else if (kind === 'U') { S.rect(1, 'outline', x - 5.5, 69, x + 5.5, 80); S.sym(x, 74.5, 0, [-5.5, -5.5, 5.5, 5.5]); S.t('~', x - 2.6, 76, 3, 2); S.t('=', x + 2.8, 70.6, 3, 2) } else { S.ring(x, 74.5, 5.5, 40); S.sym(x, 74.5, 0, [-3.9, -3.9, 3.9, 3.9], [-3.9, 3.9, 3.9, -3.9]) }
    S.t(name, x, 65, 2.1, 2); S.t(kw, x, 61.6, 2, 2, 6, 0.85)
  })
  S.table(18, 47, [16, 30, 30, 24, 28, 22], [['FEEDER', 'CABLE', 'TYPE', 'LENGTH', 'IZ / IB', 'DU'], ['W1', '4X16', 'N2XH', '42 M', '80 / 44 A', '1.1%'], ['W3', '4X35', 'N2XH', '61 M', '126 / 71 A', '1.3%'], ['W5', '5X25', 'N2XCH', '18 M', '101 / 58 A', '0.4%'], ['W6', '4X50', 'NYCWY', '75 M', '153 / 104 A', '1.8%']], 5.4, 2)
}

function ladder(S) {
  const contact = (x, y, ref, nc) => { S.sym(x, y, 0, [-5, 0, -1.3, 0], [-1.3, 2.2, -1.3, -2.2], [1.3, 2.2, 1.3, -2.2], [1.3, 0, 5, 0]); if (nc) S.sym(x, y, 0, [-2.2, -2.2, 2.2, 2.2]); S.t(ref, x, y + 3.2, 2, 2, 3) }
  const coil = (x, y, ref) => { S.circle(1, 'outline', x, y, 2.8, 20, 2.2, 4.08); S.circle(1, 'outline', x, y, 2.8, 20, -0.94, 0.94); S.sym(x, y, 0, [-5, 0, -2.8, 0], [2.8, 0, 5, 0]); S.t(ref, x, y + 3.6, 2, 2, 3) }
  const box = (x, y, ref, k) => { S.rect(1, 'outline', x - 6, y - 5, x + 6, y + 3); S.t(ref, x, y - 0.4, 2, 2, 3); S.t(k, x, y - 3.8, 1.8, 2) }
  const text = ['MASTER CONTROL', 'PUMP 1 START', 'PUMP 1 RUN SEAL', 'VALVE OPEN DELAY', 'PRESSURE LOW', 'PUMP 2 INTERLOCK', 'FAN RUN', 'ALARM LATCH', 'HORN SILENCE', 'READY LAMP', 'HEATER ENABLE', 'HEATER OVERTEMP', 'DOOR INTERLOCK', 'CYCLE COUNT', 'FAULT RESET']
  for (let c = 0; c < 2; c++) {
    const x0 = 22 + c * 134, x1 = x0 + 118, rows = c ? 7 : 8
    S.bus(x0, 194, x0, 194 - rows * 17.4 + 4); S.bus(x1, 194, x1, 194 - rows * 17.4 + 4)
    S.t(c ? 'L1B' : 'L1', x0 + 1.5, 191.5, 2.4, 0, 4); S.t('N', x1 - 1.5, 191.5, 2.4, 1, 4)
    for (let i = 0; i < rows; i++) {
      const y = 185 - i * 17.4, n = c * 8 + i, z = (n * 7 + 3) % 5, three = z !== 1
      S.t(String(100 + n), x0 - 1.4, y - 1, 1.8, 1, 0); S.dot(x0, y); S.dot(x1, y)
      let x = x0
      const go = to => { S.wire(x, y, to, y); x = to }
      go(x0 + 9); contact(x + 5, y, n % 3 ? `I0.${n % 8}` : 'E-STOP', n % 3 === 0); x += 10
      go(x0 + 32); contact(x + 5, y, `M${n % 7}`, n % 4 === 1); x += 10
      if (three) { go(x0 + 54); contact(x + 5, y, `T${1 + n % 4}`, n % 2); x += 10 }
      go(x0 + 88)
      if (z === 3) { S.wire(x, y, x + 2, y); box(x + 8, y + 1, n % 2 ? `T${1 + n % 4}` : 'C1', n % 2 ? 'TON 5S' : 'CTU 20'); S.wire(x + 14, y, x1, y) } else { coil(x + 5, y, n % 2 ? `Q0.${n % 8}` : `M${n % 7}`); S.wire(x + 10, y, x1, y) }
      if (n % 3 !== 2) {   // seal-in branch around the first contact
        S.wire(x0 + 5, y, x0 + 5, y - 8, x0 + 9, y - 8); S.sym(x0 + 14, y - 8, 0, [-5, 0, -1.3, 0], [-1.3, 2, -1.3, -2], [1.3, 2, 1.3, -2], [1.3, 0, 5, 0]); S.t(`Q0.${n % 8}`, x0 + 21, y - 10.6, 1.8, 0, 3); S.wire(x0 + 19, y - 8, x0 + 26, y - 8, x0 + 26, y); S.dot(x0 + 5, y); S.dot(x0 + 26, y)
      }
      S.t(text[n % text.length], x0 + 44, y - 7.4, 2, 0, 0, 0.85)
    }
  }
  S.table(18, 47, [18, 44, 18, 44], [['ADDR', 'DESCRIPTION', 'ADDR', 'DESCRIPTION'], ['I0.1', 'START BUTTON S1', 'Q0.1', 'CONTACTOR K1'], ['I0.2', 'STOP BUTTON S2', 'Q0.3', 'CONTACTOR K2'], ['I0.4', 'PRESSURE SWITCH B1', 'Q0.5', 'SOLENOID Y1'], ['I0.5', 'LEVEL SWITCH B2', 'Q0.7', 'HORN H1']], 5.4, 2.1)
}

function harness(S) {
  // Smooth S-curve from a connector pin into the trunk.
  const ease = (x0, y0, x1, y1, n = 18) => { const p = []; for (let i = 0; i <= n; i++) { const t = i / n, s = t * t * (3 - 2 * t); p.push(x0 + (x1 - x0) * t, y0 + (y1 - y0) * s) } return p }
  const main = S.conn(18, 186, Array.from({length: 24}, () => ''), 'P1', '', 1, 5)
  S.t('FLIGHT COMPUTER', 18, 62.6, 1.9, 0, 6, 0.8)
  const col = ['RD', 'BK', 'WH', 'GN', 'BU', 'YE', 'OG', 'VT']
  main.forEach(([x, y], i) => S.t(`W${i + 1}-${col[i % 8]}`, x + 1, y + 0.6, 1.6, 0, 1, 0.9))
  const ends = [[232, 194, 6, 'P2', 'POWER UNIT'], [232, 160, 5, 'P3', 'IMU'], [232, 131, 7, 'P4', 'RADIO'], [232, 92, 6, 'P5', 'SERVO BAY']]
  const trunkX = [78, 178], trunk = i => 126 + (11.5 - i) * 1.15
  let k = 0
  for (const [x, y, n, ref, name] of ends) {
    const pins = S.conn(x, y, Array.from({length: n}, () => ''), ref, '', -1, 5)
    S.t(name, x + 11, y - n * 2.5 - 1, 2.1, 0, 6, 0.85)
    for (const [px, py] of pins) {
      const [mx, my] = main[k], ty = trunk(k)
      S.line(2, 'wire', [mx, my, mx + 9, my, ...ease(mx + 9, my, trunkX[0], ty), ...ease(trunkX[1], ty, px - 9, py), px, py])
      S.t(`W${k + 1}`, px - 1, py + 0.6, 1.6, 1, 1, 0.9)
      k++
    }
  }
  // Shield braid, ties and lengths
  for (let x = 84; x < 174; x += 5) S.line(1, 'thin', [x, 111, x + 5, 141, x + 10 > 174 ? 174 : x + 10, 111])
  for (const x of [82, 176]) S.rect(1, 'outline', x - 1.4, 109.5, x + 1.4, 142.5)
  S.circle(1, 'outline', 82, 126, 19, 40, 1.9, 4.38)
  S.t('SHIELD BRAID 360 DEG TERMINATED', 129, 145, 2.2, 2, 0)
  const dim = (x0, x1, y, s) => { S.line(3, 'dim', [x0, y, x1, y]); S.arrow(x0, y, -1, 0); S.arrow(x1, y, 1, 0); S.t(s, (x0 + x1) / 2, y + 1.2, 2.6, 2) }
  dim(82, 176, 102, '1250 +/-10'); dim(29, 82, 58, '180'); dim(176, 229, 58, '240')
  // Twisted pair detail
  for (const s of [1, -1]) { const p = []; for (let i = 0; i <= 80; i++) p.push(92 + i * 0.9, 84 + s * 3 * Math.sin(i * 0.39)); S.line(1, 'outline', p) }
  S.t('DETAIL A: TWISTED PAIR, 20 MM LAY', 128, 74, 2.2, 2, 3)
  S.table(18, 47, [18, 18, 26, 24, 28, 28], [['WIRE', 'AWG', 'FROM', 'TO', 'SIGNAL', 'NOTE'], ['W1', '18', 'P1-1', 'P2-1', '+28V', 'PAIR W2'], ['W2', '18', 'P1-2', 'P2-2', 'RTN', 'PAIR W1'], ['W7', '26', 'P1-7', 'P3-1', 'SCK', 'SHIELD'], ['W12', '26', 'P1-12', 'P4-1', 'TX+', 'TWIST A']], 5.4, 2)
}

function panelWiring(S) {
  // Terminal strip X1 along the middle; field devices below, control devices above.
  const n = 30, x0 = 24, p = 8.4, y = 118
  for (let i = 0; i < n; i++) {
    const x = x0 + i * p
    S.rect(1, 'outline', x, y - 7, x + p, y + 7); S.ring(x + p / 2, y + 4, 1.3, 14); S.ring(x + p / 2, y - 4, 1.3, 14); S.line(1, 'thin', [x + p / 2, y + 2.7, x + p / 2, y - 2.7])
    S.t(String(i + 1), x + 1.2, y - 0.8, 1.7, 0, 0)
  }
  S.t('X1', 18, y - 1.4, 3, 2, 3)
  const tx = i => x0 + (i + 0.5) * p
  // Relays and PSU
  const relays = ['K1', 'K2', 'K3', 'K4', 'K5', 'K6']
  relays.forEach((r, i) => {
    const x = 74 + i * 34
    S.rect(1, 'outline', x, 162, x + 24, 188); S.t(r, x + 1.5, 184, 2.6, 0, 3)
    S.rect(1, 'outline', x + 3, 168, x + 9, 176); S.sym(x + 6, 172, 0, [-3, -4, 3, 4]); S.wire(x + 6, 176, x + 6, 188); S.wire(x + 6, 168, x + 6, 162)
    S.sym(x + 17, 172, 0, [0, 8, 0, 2.6], [0, -2.6, 0, -10], [0, -2.6, -3, 2.4]); S.t('A1', x + 7, 185, 1.6); S.t('A2', x + 7, 163.4, 1.6); S.t('14', x + 18, 163.4, 1.6); S.t('11', x + 18, 178, 1.6)
    const a = 5 + i * 4, lane = 158 - i * 4.6
    S.wire(x + 6, 162, x + 6, lane, tx(a), lane, tx(a), y + 7); S.wire(x + 17, 162, x + 17, lane - 2.3, tx(a + 1), lane - 2.3, tx(a + 1), y + 7)
    S.t(`${11 + i}`, tx(a) + 0.8, y + 10, 1.7, 0, 1); S.t(`${21 + i}`, tx(a + 1) + 0.8, y + 10, 1.7, 0, 1)
  })
  S.wire(80, 194, 250, 194); for (let i = 0; i < 6; i++) { S.wire(80 + i * 34, 188, 80 + i * 34, 194); S.dot(80 + i * 34, 194) }
  const g = S.ic(26, 150, 30, 36, 'G1', 'PSU 24VDC', ['L', 'N', 'PE'], ['+', '-'])
  S.wire(...g['+'], 64, g['+'][1], 64, 194, 80, 194); S.wire(...g['-'], 66, g['-'][1], 66, 134, tx(2), 134, tx(2), y + 7)
  ;['L', 'N', 'PE'].forEach((k, i) => S.t(k, 19, g[k][1] - 0.8, 2, 1, 1))
  // Field side
  const dev = [['B1', 'LEVEL', 0], ['B2', 'PRESSURE', 1], ['S1', 'E-STOP', 2], ['M1', 'PUMP', 3], ['M2', 'FAN', 3], ['Y1', 'VALVE', 4], ['H1', 'LAMP', 5], ['B3', 'TEMP', 1]]
  dev.forEach(([ref, name, kind], i) => {
    const x = 38 + i * 32, a = 1 + i * 4 - (i > 6 ? 1 : 0), cy = 70, lane = 102 - (i % 4) * 4
    ;[-3, 3].forEach((o, j) => { S.wire(tx(a + j), y - 7, tx(a + j), lane - j * 2, x + o, lane - j * 2, x + o, cy + 8); S.t(String(31 + i * 2 + j), tx(a + j) + 0.8, y - 11, 1.7, 0, 1) })
    if (kind === 3) { S.ring(x, cy + 1, 7.6, 44); S.t('M', x, cy - 0.8, 4, 2, 3) } else if (kind === 5) { S.ring(x, cy + 1, 7.6, 44); S.sym(x, cy + 1, 0, [-5.4, -5.4, 5.4, 5.4], [-5.4, 5.4, 5.4, -5.4]) } else { S.rect(1, 'outline', x - 7, cy - 6, x + 7, cy + 8); if (kind === 2) S.sym(x, cy, 0, [-3, 8, -3, 2], [3, 8, 3, 2], [-3, 2, 4, 3.4], [0, 3, 0, -2], [-3, -2, 3, -2]); else if (kind === 4) S.sym(x, cy, 0, [-4, 4, 4, -4, 4, 4, -4, -4, -4, 4]); else S.sym(x, cy + 1, 0, [-4, 0, -2, 0, -1, 3, 1, -3, 2, 0, 4, 0]) }
    S.t(ref, x, cy - 10, 2.5, 2, 3); S.t(name, x, cy - 13.4, 2, 2)
  })
  S.table(18, 47, [20, 26, 24, 34, 34], [['CABLE', 'TYPE', 'CORES', 'FROM', 'TO'], ['W10', 'LIYCY', '2X0.5', 'X1:2-3', 'B1 LEVEL'], ['W11', 'LIYCY', '2X0.5', 'X1:6-7', 'B2 PRESSURE'], ['W13', 'OLFLEX', '4G1.5', 'X1:14-15', 'M1 PUMP'], ['W15', 'OLFLEX', '3G1.0', 'X1:22-23', 'Y1 VALVE']], 5.4, 2.1)
}

export const CIRCUITS = [
  {title: 'POWER TREE', kind: 'SCHEMATIC', dwg: 'SCH-100', build: powerTree},
  {title: 'SINGLE-LINE DIAGRAM', kind: 'ELECTRICAL', dwg: 'ELE-200', build: singleLine},
  {title: 'FLIGHT COMPUTER', kind: 'SCHEMATIC', dwg: 'SCH-101', build: flightComputer},
  {title: 'WIRE HARNESS W1', kind: 'ELECTRICAL', dwg: 'ELE-201', build: harness},
  {title: 'SENSOR FRONT END', kind: 'SCHEMATIC', dwg: 'SCH-102', build: sensorFrontEnd},
  {title: 'LADDER LOGIC', kind: 'ELECTRICAL', dwg: 'ELE-202', build: ladder},
  {title: 'MEMORY BUS', kind: 'SCHEMATIC', dwg: 'SCH-103', build: memoryBus},
  {title: 'PANEL WIRING', kind: 'ELECTRICAL', dwg: 'ELE-203', build: panelWiring},
  {title: 'MOTOR DRIVE', kind: 'SCHEMATIC', dwg: 'SCH-104', build: motorDrive},
]

export function buildCircuit(spec, no, count) {
  const S = new Schem()
  border(S, {...spec, source: ['PROJECT', 'ILLUSTRATIVE'], rev: 'C'}, no, count, 'NTS')
  spec.build(S)
  return {strokes: S.strokes, texts: S.texts, title: spec.title, dwg: spec.dwg, info: {kind: spec.kind}}
}
