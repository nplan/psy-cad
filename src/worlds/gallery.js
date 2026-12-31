// =====================================================================================
//  GALLERY — helper to place small markers on a panel. The layout of the paper and code
//  worlds is in layers.js.
// =====================================================================================

const placed = new Float32Array(16)
/** model · T(x, y, z) · S(sx, sy): place a unit marker on a panel. Without `out` the result is valid until the next call. */
export function placeOn(m, x, y, z, sx, sy, out = placed) {
  for (let i = 0; i < 4; i++) {
    out[i] = m[i] * sx
    out[4 + i] = m[4 + i] * sy
    out[8 + i] = m[8 + i]
    out[12 + i] = m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i]
  }
  return out
}
