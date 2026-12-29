// =====================================================================================
//  GALLERY — flat panels hung left and right of the flight lane, each turned a little
//  toward it. Shared by the Drawing and Code worlds.
//
//  Panels are painted far to near: an occluder first darkens whatever is behind the panel,
//  then its own light is added. Text therefore stays readable where panels overlap.
//  Placement depends on flight distance only.
// =====================================================================================

export const LANE = 0.32          // clear half-width of the flight lane (world units)
const YAW = 0.26                  // turn toward the lane (rad)
const RISE = [0.2, -0.16, -0.22, 0.18, 0.02, 0.04]
const TILT = [0.012, -0.018, 0.02, -0.01, 0.016, -0.014]
export const GAP = 1.3            // flight distance between panels at Spacing = 1
const mod = (a, n) => ((a % n) + n) % n

/**
 * Visible panels, far to near: [{k, dist, side, model}]. Panel k hangs at flight distance
 * k · gap, on the right for even k. `halfW` is the panel's half width.
 */
export function gallerySlots(flyZ, fogEnd, gap, halfW) {
  const out = []
  // A panel is still beside the camera while its near edge passes, hence the look-behind.
  for (let k = Math.ceil((flyZ + fogEnd) / gap); k * gap > flyZ - halfW; k--) {
    const dist = k * gap - flyZ
    const side = mod(k, 2) ? -1 : 1
    const yaw = -side * YAW, roll = TILT[mod(k, TILT.length)]
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cr = Math.cos(roll), sr = Math.sin(roll)
    const x = side * (LANE + halfW * cy), y = RISE[mod(k, RISE.length)]
    // Column-major T · Ry(yaw) · Rz(roll)
    out.push({k, dist, side, model: new Float32Array([
      cy * cr, sr, -sy * cr, 0,
      -cy * sr, cr, sy * sr, 0,
      sy, 0, cy, 0,
      x, y, -dist, 1,
    ])})
  }
  return out
}

/** model · T(x, y, z) · S(sx, sy): place a unit marker on a panel. */
export function placeOn(m, x, y, z, sx, sy, out = new Float32Array(16)) {
  for (let i = 0; i < 4; i++) {
    out[i] = m[i] * sx
    out[4 + i] = m[4 + i] * sy
    out[8 + i] = m[8 + i]
    out[12 + i] = m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i]
  }
  return out
}

/** Reading worlds see further than the shared fog, and panels dissolve a bit later at the lens. */
export const galleryFrame = frame => {
  const fogEnd = frame.fogEnd * 1.4
  return {...frame, fogEnd, fogStart: fogEnd * 0.34, nearFade0: 0.16, nearFade1: 0.6}
}

/** Darken everything already drawn behind a panel. `quad` is a unit quad VAO of shape 5. */
export function occlude(gl, prog, quad, model) {
  gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA)
  gl.uniform1f(prog.u.uAlphaMul, 1)
  gl.uniformMatrix4fv(prog.u.uModel, false, model)
  gl.bindVertexArray(quad.vao)
  gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, quad.count)
  gl.blendFunc(gl.ONE, gl.ONE)
}
