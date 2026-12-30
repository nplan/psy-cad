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

/** Stacked sheets dissolve before the camera reaches them, so a sheet never splits around the view. */
export const stackFrame = frame => {
  const fogEnd = frame.fogEnd * 1.5
  return {...frame, fogEnd, fogStart: fogEnd * 0.42, nearFade0: 1.15, nearFade1: 2.05}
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

/**
 * Centred stack for the reading worlds: one panel faces the camera and fills the view,
 * the next ones wait further down the flight path, slightly shifted, rolled and turned
 * so their edges peek out like sheets in a drafting stack. Placement depends on flight
 * distance only.
 */
const STACK_X = [0, 0.10, -0.08, 0.05, -0.11, 0.07]
const STACK_Y = [0.02, -0.06, 0.07, -0.03, 0.05, -0.07]
const STACK_ROLL = [0.0, 0.045, -0.035, 0.025, -0.05, 0.03]
const STACK_YAW = [0.0, -0.05, 0.04, -0.03, 0.055, -0.035]
export const STACK_GAP = 2.7

export function stackSlots(flyZ, fogEnd, gap) {
  const out = []
  for (let k = Math.ceil((flyZ + fogEnd) / gap); k * gap > flyZ - 1.4; k--) {
    const dist = k * gap - flyZ
    const i = mod(k, STACK_X.length)
    const yaw = STACK_YAW[i], roll = STACK_ROLL[i]
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cr = Math.cos(roll), sr = Math.sin(roll)
    out.push({k, dist, side: 0, model: new Float32Array([
      cy * cr, sr, -sy * cr, 0,
      -cy * sr, cr, sy * sr, 0,
      sy, 0, cy, 0,
      STACK_X[i], STACK_Y[i], -dist, 1,
    ])})
  }
  return out
}
