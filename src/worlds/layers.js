// =====================================================================================
//  LAYERS — the PCB idea applied to paper: sheets at many depths that the camera flies
//  between and through. Shared by the Drawing, Spreadsheets and Code worlds.
//
//  A layer waits at every k · gap along the flight path and holds one to four sheets of
//  different sizes, some facing the camera, some standing along the flight path as walls or
//  a floor. A thin veil behind each sheet dims what lies further back, like tinted glass, so
//  the stack stays readable without hiding its depth. Wires run through all layers, like the
//  PCB's vias, and tie them together. Placement depends on flight distance only.
// =====================================================================================
const mod = (a, n) => ((a % n) + n) % n
const hash = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) }

// One entry per sheet: centre x, y · width · veil strength · turn: 0 faces the camera,
// 'wall' stands on the right along the flight path, 'floor' lies below it.
// Order inside a layer is importance: a lower density drops the last ones first.
const LAYOUT = [
  [[0.42, -0.10, 4.3, 0.7, 0]],
  [[-1.95, 0.78, 2.5, 0.72, 0], [1.9, -0.9, 2.2, 0.72, 0]],
  [[2.15, 0.05, 3.9, 0.35, 'wall'], [-1.15, -0.95, 1.7, 0.72, 0]],
  [[1.45, 0.72, 3.0, 0.72, 0], [-1.65, -0.92, 2.1, 0.72, 0]],
  [[-1.7, 0.95, 6.8, 0.3, 0]],
  [[-1.75, -1.05, 1.8, 0.72, 0], [1.8, 1.08, 1.8, 0.72, 0], [1.7, -1.0, 1.6, 0.72, 0], [-1.7, 1.12, 1.6, 0.72, 0]],
  [[0.1, -1.45, 4.0, 0.35, 'floor'], [-1.25, 0.62, 2.7, 0.72, 0]],
  [[1.55, -0.62, 2.8, 0.72, 0], [-1.7, 1.1, 2.0, 0.72, 0], [-2.3, -0.75, 1.7, 0.72, 0]],
]
export const LAYER_COUNT = LAYOUT.length
export const LAYER_GAP = 0.78      // flight distance between layers at Layer spacing = 1
const JITTER = 0.24                // depth offset inside a layer, as a share of the gap
const TILT = 0.10                  // largest turn of a facing sheet (rad)

/** Column-major T(x, y, z) · Ry · Rx · Rz · S. */
function place(x, y, z, ry, rx, rz, s) {
  const cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx), cz = Math.cos(rz), sz = Math.sin(rz)
  return new Float32Array([
    (cy * cz + sy * sx * sz) * s, cx * sz * s, (-sy * cz + cy * sx * sz) * s, 0,
    (-cy * sz + sy * sx * cz) * s, cx * cz * s, (sy * sz + cy * sx * cz) * s, 0,
    sy * cx, -sx, cy * cx, 0,
    x, y, z, 1,
  ])
}

/**
 * Layers in view, far to near: [{k, dist, sheets: [{id, dist, scale, veil, facing, model}]}].
 * `unit` is the width of an unscaled sheet. `id` counts sheets along the whole flight.
 */
export function flightLayers(flyZ, fogEnd, gap, density, unit) {
  const out = []
  for (let k = Math.ceil((flyZ + fogEnd) / gap); k * gap > flyZ - 2.4; k--) {
    const dist = k * gap - flyZ, layout = LAYOUT[mod(k, LAYER_COUNT)]
    // Every pass through the eight layouts is mirrored differently.
    const pass = Math.floor(k / LAYER_COUNT), mx = hash(pass * 3.1 + 7) < 0.5 ? -1 : 1, my = hash(pass * 5.7 + 2) < 0.5 ? -1 : 1
    const show = Math.max(1, Math.round(layout.length * density)), sheets = []
    for (let i = 0; i < show; i++) {
      const [x, y, w, veil, turn] = layout[i], h = n => hash(k * 4.37 + i * 1.93 + n * 0.71)
      const d = dist + (h(1) - 0.5) * 2 * JITTER * gap
      const near = turn ? -w / 2 : 0
      if (d < near || d > fogEnd) continue
      let ry = (h(2) - 0.5) * 2 * TILT, rx = (h(3) - 0.5) * TILT, rz = (h(4) - 0.5) * TILT, px = x * mx, py = y * my
      if (turn === 'wall') { ry = -mx * (1.40 + 0.1 * h(2)); rx = 0; rz *= 0.4 }
      if (turn === 'floor') { ry = 0; rx = -1.42 * my; rz *= 0.5 }
      sheets.push({id: k * 4 + i, dist: d, scale: w / unit, veil, facing: !turn, model: place(px, py, -d, ry, rx, rz, w / unit)})
    }
    sheets.sort((a, b) => b.dist - a.dist)
    out.push({k, dist, sheets})
  }
  return out
}

/** Paper dissolves only right at the lens, so the camera really passes through it. */
export const layerFrame = frame => {
  const fogEnd = frame.fogEnd * 1.2
  return {...frame, fogEnd, fogStart: fogEnd * 0.22, nearFade0: 0.10, nearFade1: 0.62}
}

/** Dim what is already drawn behind a sheet. `quad` is a unit quad VAO of shape 5. */
export function veilBehind(gl, prog, quad, model, amount) {
  gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA)
  gl.uniform1f(prog.u.uAlphaMul, amount)
  gl.uniformMatrix4fv(prog.u.uModel, false, model)
  gl.bindVertexArray(quad.vao)
  gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, quad.count)
  gl.blendFunc(gl.ONE, gl.ONE)
}

/**
 * Wires through the stack. Bundles run along the flight path and step sideways between
 * layers; after LAYER_COUNT layers they are back where they started, so repeats join up.
 * Returns one {lines, nodes} per layer, covering depth index i to i + 1.
 */
export function buildThroughWires(fly, seed, {bundles = 11, roles = [4, 1, 0]} = {}) {
  const lines = Array.from({length: LAYER_COUNT}, () => []), nodes = Array.from({length: LAYER_COUNT}, () => [])
  for (let b = 0; b < bundles; b++) {
    const h = n => hash(seed * 9.1 + b * 13.7 + n * 1.37)
    const ang = (b + 0.35 * h(0)) / bundles * Math.PI * 2, count = 2 + Math.floor(h(1) * 5), role = roles[b % roles.length]
    const pitch = 0.03 + 0.02 * h(2), home = [Math.cos(ang) * (1.0 + 1.1 * h(3)), Math.sin(ang) * (0.62 + 0.55 * h(4))]
    // Axis-aligned steps, like a routed harness. The last layer returns home.
    const at = [home]
    for (let i = 1; i < LAYER_COUNT; i++) {
      const p = [...at[i - 1]], pick = h(10 + i)
      if (pick < 0.32) p[0] += (h(30 + i) - 0.5) * 1.1
      else if (pick < 0.6) p[1] += (h(50 + i) - 0.5) * 0.8
      // Keep a clear lane around the camera.
      if (Math.hypot(p[0], p[1] * 1.3) < 0.55) { p[0] = at[i - 1][0]; p[1] = at[i - 1][1] }
      at.push(p)
    }
    at.push(home)
    for (let w = 0; w < count; w++) {
      const o = (w - (count - 1) / 2) * pitch, sd = hash(b * 3.3 + w * 0.61)
      for (let i = 0; i < LAYER_COUNT; i++) {
        const [x0, y0] = at[i], [x1, y1] = at[i + 1], bend = 0.5 + o * 0.8
        const add = (ax, ay, az, bx, by, bz) => lines[i].push(ax + o, ay + o, az, bx + o, by + o, bz, 0.0042, 0.34, role, sd)
        add(x0, y0, i, x0, y0, i + bend)
        if (x0 !== x1) add(x0, y0, i + bend, x1, y0, i + bend)
        if (y0 !== y1) add(x1, y0, i + bend, x1, y1, i + bend)
        add(x1, y1, i + bend, x1, y1, i + 1)
        nodes[i].push(x0 + o, y0 + o, i, 0.013, 0.013, 0, 2, role, sd, 0.6)
      }
    }
  }
  return lines.map((l, i) => ({lines: fly.createLineVAO(new Float32Array(l)), nodes: fly.createQuadVAO(new Float32Array(nodes[i]))}))
}

/** Draw the wires between layer k and the next one. The programs must already be bound. */
export function drawThroughWires(fly, wires, k, flyZ, gap, hue, alpha) {
  const {gl, progLine, progQuad} = fly, i = mod(k, LAYER_COUNT)
  // Depth is stored in layer units, so the model scales it by the gap.
  const m = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -gap, 0, 0, 0, flyZ - (k - i) * gap, 1])
  for (const [p, v] of [[progLine, wires[i].lines], [progQuad, wires[i].nodes]]) {
    gl.useProgram(p.p)
    gl.uniform2f(p.u.uPen, 0, 0)
    gl.uniform1f(p.u.uAlphaMul, alpha)
    gl.uniform1f(p.u.uHue, hue)
    gl.uniformMatrix4fv(p.u.uModel, false, m)
    gl.bindVertexArray(v.vao)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, v.count)
  }
}
