// =====================================================================================
//  MECH EXPLODE — how the parts of a module get out of the camera's way.
//
//  Only whole units move, and a unit is never cut, stretched or bent:
//    - a unit is a subassembly from the STEP file when the baked file carries the assembly tree
//      (tools/bake-mech.py). Only containers are opened up: the module, and assemblies around the
//      flight axis that are collections of others (FENRIR's FFU and RMU). Without a tree every
//      part is its own unit;
//    - fasteners and other small loose parts belong to the unit they sit on and travel with it;
//    - every unit slides straight outward in one of four directions (+x, +y, -x, -y about the
//      flight axis), square to the flat sides of FENRIR's frame, so panels leave along their
//      own normal;
//    - units that wrap far around the axis (shell, rail frame, container box) would drag their
//      far wall through the corridor, so they stay where they are, in one piece, like the frame
//      of the module. What crosses the lens there fades (fly3d.js);
//    - units further out travel further, so neighbours move apart and inner units never run into
//      outer ones.
//  The motion is the flight itself: moduleOpen() turns the distance to a module into one opening
//  for all of its units, in proportion to the way flown. It starts where the module comes out of
//  the fog, reaches 1 (corridor clear) as the camera flies in, and goes on at the same rate until
//  the module is behind. No unit waits and none has to catch up.
//
//  Pure maths, tested by tools/test-explode.mjs. mech-world.js works out the opening once per module
//  and hands it to the shader in uPart, which only adds slideLength() (partShift in fly3d.js).
// =====================================================================================
export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]
const STAY = [0, 0]

export const EXPLODE = {
  small: 0.13,          // units with a shorter box diagonal join a larger neighbour...
  touch: 0.03,          // ...if one is this close
  back: 0.3,            // a unit reaching further than this across the axis wraps around it (radii)
  opens: 3,             // a subassembly that wraps is only opened up when it holds this many others
  spread: 0.45,         // extra travel at the shell, as a share of the module radius
  clear: 1.06,          // corridor margin
  ease: 0.3,            // the opening gets up to speed over this share of the way, still deep in the fog
}

/** Side (index into DIRS) that holds a point: the diagonals x = ±y are the borders. */
export const sideOf = (x, y) => Math.abs(x) >= Math.abs(y) ? (x >= 0 ? 0 : 2) : (y >= 0 ? 1 : 3)

/**
 * How far open a module is with its centre `ahead` of the camera: 0 while its near end is further
 * away than `view` (the end of the fog), 1 when the camera reaches that end, and on from there.
 * All three in the same unit. Every copy of the module has its own distance, so nothing ever wraps.
 */
export function moduleOpen(ahead, length, view) {
  const p = Math.max(0, (view + length / 2 - ahead) / view), e = EXPLODE.ease
  return (p < e ? p * p / (2 * e) : p - e / 2) / (1 - e / 2)
}
/** Travel of a slide at opening 1 for a corridor of radius R. `strength` 1 clears it exactly. */
export const slideLength = (R, extra, strength = 1) => (R * EXPLODE.clear + extra) * strength

const newBox = () => ({lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], len: 0, m: [0, 0]})
function grow(a, b) {
  for (let k = 0; k < 3; k++) { a.lo[k] = Math.min(a.lo[k], b.lo[k]); a.hi[k] = Math.max(a.hi[k], b.hi[k]) }
  a.len += b.len
  for (let k = 0; k < 2; k++) a.m[k] += b.m[k]
}
const diagonal = b => Math.hypot(...b.hi.map((v, a) => v - b.lo[a]))
// Inner face of a box along a direction. Negative: it reaches across the axis.
const face = (b, d) => d[0] > 0 ? b.lo[0] : d[0] < 0 ? -b.hi[0] : d[1] > 0 ? b.lo[1] : -b.hi[1]

/**
 * Unit of every part: the outermost subassembly that is not opened up, or the part itself.
 * Only containers are opened: the top of the tree, and assemblies around the axis that are
 * collections of other assemblies. Everything else stays together, even when it wraps.
 */
function findUnits(parts, tree, radius) {
  const side = b => sideOf(b.m[0] / b.len, b.m[1] / b.len)
  const wraps = b => -face(b, DIRS[side(b)]) > EXPLODE.back * radius
  const boxes = new Map()   // assembly node -> box of everything below it
  const children = new Map()
  const climb = (i, fn) => { for (let a = tree.of[i], n = 0; a >= 0 && n < 64; a = tree.parent[a], n++) fn(a) }
  if (tree) {
    parts.forEach((p, i) => p && climb(i, a => { if (!boxes.has(a)) boxes.set(a, newBox()); grow(boxes.get(a), p) }))
    for (const a of tree.parent) children.set(a, (children.get(a) || 0) + 1)
  }
  const opened = a => tree.parent[a] < 0 || ((children.get(a) || 0) >= EXPLODE.opens && wraps(boxes.get(a)))
  const units = new Map()
  const of = parts.map((p, i) => {
    if (!p) return null
    let key = 'part' + i, box = p
    if (tree) climb(i, a => { if (!opened(a)) { key = a; box = boxes.get(a) } })
    if (!units.has(key)) units.set(key, {...box, side: side(box), fixed: wraps(box), size: diagonal(box), host: null})
    return units.get(key)
  })
  return {of, units: [...units.values()]}
}

/**
 * Decide each part's slide.
 * P: 6 floats per segment, pid: part of each segment, radius of the module.
 * tree: {of: assembly node of each part (-1 = none), parent: parent of each node (-1 = top)} or null.
 * Returns one {unit, fixed, dir, extra} per part (null when it has no segments).
 * Parts of one unit share the same values, so they move as one piece.
 */
export function planExplode({n, P, pid, nParts, radius, tree = null}) {
  const parts = Array.from({length: nParts}, () => null)
  for (let i = 0; i < n; i++) {
    const p = parts[pid[i]] || (parts[pid[i]] = newBox())
    const o = i * 6, l = Math.hypot(P[o + 3] - P[o], P[o + 4] - P[o + 1], P[o + 5] - P[o + 2]) + 1e-9
    for (let k = 0; k < 6; k++) { const a = k % 3; p.lo[a] = Math.min(p.lo[a], P[o + k]); p.hi[a] = Math.max(p.hi[a], P[o + k]) }
    p.len += l
    for (let a = 0; a < 2; a++) p.m[a] += l * (P[o + a] + P[o + 3 + a]) / 2
  }
  const {of, units} = findUnits(parts, tree, radius)
  const maxBack = EXPLODE.back * radius
  const hosts = units.filter(u => u.size >= EXPLODE.small)
  for (const u of units) if (u.size < EXPLODE.small) {
    let best = EXPLODE.touch, size = Infinity
    for (const h of hosts) {
      const gap = Math.hypot(...[0, 1, 2].map(a => Math.max(0, h.lo[a] - u.hi[a], u.lo[a] - h.hi[a])))
      // The closest one, and among units that enclose it the smallest.
      if (gap < best - 1e-6 || (gap <= best + 1e-6 && h.size < size)) {
        if (!h.fixed && -face(u, DIRS[h.side]) > maxBack) continue
        best = gap; size = h.size; u.host = h
      }
    }
  }
  const lead = u => u.host || u
  // Ordered by the inner face: of two units that lie one behind the other on a side, the outer
  // one always travels at least as far, so they cannot run into each other.
  for (const u of units) u.layer = Math.max(0, Math.min(1, face(u, DIRS[u.side]) / radius))
  // One allowance for everyone keeps that order: what the unit that reaches furthest across the
  // axis still lacks after its own share of the spread.
  let allow = 0
  for (const u of units) if (!lead(u).fixed) allow = Math.max(allow, -face(u, DIRS[lead(u).side]) - EXPLODE.spread * radius * lead(u).layer)
  const ids = new Map(units.map((u, i) => [u, i]))
  return of.map(u => {
    if (!u) return null
    const h = lead(u)
    return {
      unit: ids.get(h), fixed: h.fixed, dir: h.fixed ? STAY : DIRS[h.side],
      extra: h.fixed ? 0 : allow + EXPLODE.spread * radius * h.layer,
    }
  })
}
