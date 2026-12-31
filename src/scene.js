// =====================================================================================
//  SCENE — WebGL2 plumbing: 3D HDR pass, feedback ping-pong, bloom, composite.
//
//  The canvas and every render target are allocated once, for full resolution. A lower
//  render scale only draws into the lower-left part ("region") of the same targets, and the
//  final pass stretches it over the canvas. Changing the scale therefore allocates nothing
//  and drops no frame. Each target remembers the region it was last drawn with, so trails
//  carry over a change at the right place.
// =====================================================================================
import {VS, FS_TRAIL, FS_BRIGHT, FS_BLUR, FS_FOG, FS_COMP} from './shaders.js'

const WHITE = [1, 1, 1]
const HAZE_RADII = [1, 2.2]
// Target name -> size as a right shift of the full size.
const TARGETS = {fb0: 0, fb1: 0, scene3d: 0, b1a: 2, b1b: 2, b2a: 3, b2b: 3, b3a: 4, b3b: 4, soft: 2, softB: 2, fog: 3}
const shrink = (n, shift) => shift ? Math.max(2, n >> shift) : n

export class Scene {
  constructor(canvas, {capture = false} = {}) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', {
      antialias: false, alpha: false, depth: false, stencil: false,
      preserveDrawingBuffer: capture, powerPreference: 'high-performance',
    })
    if (!gl) throw new Error('WebGL2 is not available')
    this.gl = gl
    const half = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')
    this.FMT = half ? {i: gl.RGBA16F, t: gl.HALF_FLOAT} : {i: gl.RGBA8, t: gl.UNSIGNED_BYTE}
    this.hdr = !!half
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE)
    this.P = {
      trail: this.prog(FS_TRAIL),
      bright: this.prog(FS_BRIGHT),
      blur: this.prog(FS_BLUR),
      fog: this.prog(FS_FOG),
      comp: this.prog(FS_COMP),
    }
    // Own dedicated VAO for fullscreen passes so 3D world VAOs never stomp attribute state
    this.quadVao = gl.createVertexArray()
    gl.bindVertexArray(this.quadVao)
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)

    this.T = {}; this.cur = 0
    this.W = 0; this.H = 0            // canvas and target size
    this.RW = 0; this.RH = 0          // size actually rendered (W, H times the render scale)
    this.scale = 1
  }

  sh(type, src) {
    const gl = this.gl, s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
    return s
  }

  prog(fs) {
    const gl = this.gl, p = gl.createProgram()
    gl.attachShader(p, this.sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, this.sh(gl.FRAGMENT_SHADER, fs))
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p))
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name) }
    return {p, u}
  }

  tex(w, h, data, fmt, mip = false) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t)
    const f = fmt || this.FMT
    if (data && !(data instanceof Uint8Array)) gl.texImage2D(gl.TEXTURE_2D, 0, f.i, gl.RGBA, f.t, data)
    else gl.texImage2D(gl.TEXTURE_2D, 0, f.i, w, h, 0, gl.RGBA, f.t, data || null)
    if (mip) gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  }

  target(w, h) {
    const gl = this.gl, t = this.tex(w, h), f = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
    // rw, rh: region in use. sx, sy, mx, my: what a shader needs to sample just that region.
    return {t, f, w, h, rw: w, rh: h, sx: 1, sy: 1, mx: 1, my: 1}
  }

  clearFeedback() {
    const gl = this.gl
    for (const k of ['fb0', 'fb1', 'scene3d']) {
      if (!this.T[k]) continue
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.T[k].f)
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT)
    }
  }

  /** Full-resolution size. Reallocates everything, so only for a real change of window size. */
  resize(w, h) {
    if (w === this.W && h === this.H) return
    const gl = this.gl
    this.W = w; this.H = h; this.canvas.width = w; this.canvas.height = h
    for (const k in this.T) { gl.deleteTexture(this.T[k].t); gl.deleteFramebuffer(this.T[k].f) }
    for (const k in TARGETS) this.T[k] = this.target(shrink(w, TARGETS[k]), shrink(h, TARGETS[k]))
    this.setScale(this.scale)
    this.clearFeedback()
  }

  /** Render scale, 0..1. Costs nothing: the next frame just uses a smaller part of the targets. */
  setScale(q) {
    this.scale = q
    this.RW = Math.max(2, Math.round(this.W * q))
    this.RH = Math.max(2, Math.round(this.H * q))
  }

  /** Take the current render size as the region of a target about to be drawn. */
  fit(k) {
    const t = this.T[k], rw = shrink(this.RW, TARGETS[k]), rh = shrink(this.RH, TARGETS[k])
    if (t.rw === rw && t.rh === rh) return t
    t.rw = rw; t.rh = rh
    t.sx = rw / t.w; t.sy = rh / t.h
    // Half a texel inside, so filtering never picks up what is left outside the region.
    t.mx = rw === t.w ? 1 : (rw - 0.5) / t.w
    t.my = rh === t.h ? 1 : (rh - 0.5) / t.h
    return t
  }

  /** Bind a fullscreen pass. tgt null = the canvas. Set the uniforms, then call fill(). */
  begin(pr, tgt) {
    const gl = this.gl
    gl.disable(gl.BLEND)
    gl.bindVertexArray(this.quadVao)
    gl.useProgram(pr.p); gl.bindFramebuffer(gl.FRAMEBUFFER, tgt ? tgt.f : null)
    const w = tgt ? tgt.rw : this.W, h = tgt ? tgt.rh : this.H
    gl.viewport(0, 0, w, h); gl.uniform2f(pr.u.uRes, w, h)
    return pr.u
  }

  fill() { this.gl.drawArrays(this.gl.TRIANGLES, 0, 3) }

  /** Bind a target as a source texture together with its region. */
  source(loc, regionLoc, unit, src) {
    const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, src.t)
    if (loc) gl.uniform1i(loc, unit)
    if (regionLoc) gl.uniform4f(regionLoc, src.sx, src.sy, src.mx, src.my)
  }

  bright(dst, src, spread, thr) {
    const u = this.begin(this.P.bright, dst), gl = this.gl
    this.source(u.uSrc, u.uSrcR, 0, src)
    gl.uniform2f(u.uTexel, spread / src.w, spread / src.h); gl.uniform1f(u.uThr, thr)
    this.fill()
  }

  /** Separable blur of a, with b as the scratch target. */
  blur(a, b, r) {
    const gl = this.gl
    let u = this.begin(this.P.blur, b)
    this.source(u.uSrc, u.uSrcR, 0, a); gl.uniform2f(u.uDir, r / a.w, 0); this.fill()
    u = this.begin(this.P.blur, a)
    this.source(u.uSrc, u.uSrcR, 0, b); gl.uniform2f(u.uDir, 0, r / a.h); this.fill()
  }

  /** Bling passes: a softened copy of the frame and the fog picture. bling: see render3D. */
  blingPost(dst, bling) {
    const gl = this.gl, soft = this.fit('soft'), fog = this.fit('fog')
    if (bling.blurOn) {
      // Threshold 0 keeps everything, but FS_BRIGHT compresses, so copy with the blur itself.
      const u = this.begin(this.P.blur, soft)
      this.source(u.uSrc, u.uSrcR, 0, dst); gl.uniform2f(u.uDir, 1 / dst.w, 1 / dst.h); this.fill()
      this.blur(soft, this.fit('softB'), 1.15)
      this.blur(soft, this.T.softB, 1.7)
    }
    if (bling.fogOn) {
      const u = this.begin(this.P.fog, fog), a = bling.fogA, b = bling.fogB
      gl.uniform2f(u.uCentre, bling.centre[0], bling.centre[1])
      gl.uniform1f(u.uAspect, this.W / this.H); gl.uniform1f(u.uFogZ, bling.fogZ); gl.uniform1f(u.uFogAmt, bling.fog)
      gl.uniform3f(u.uFogA, a[0], a[1], a[2]); gl.uniform3f(u.uFogB, b[0], b[1], b[2])
      this.fill()
    }
  }

  finishPost(dst, post, haze, bling) {
    const gl = this.gl
    this.blingPost(dst, bling)
    const thr = post.uBloomThr != null ? post.uBloomThr : 0.12
    const b1a = this.fit('b1a'), b1b = this.fit('b1b'), b2a = this.fit('b2a'), b2b = this.fit('b2b')
    this.bright(b1a, dst, 1, thr)
    this.blur(b1a, b1b, 1)
    this.bright(b2a, b1a, 0.5, 0)
    this.blur(b2a, b2b, 2)
    // Club haze only: two rounds of a wide blur at 1/16 size.
    const b3a = this.fit('b3a')
    if (haze) {
      const b3b = this.fit('b3b')
      this.bright(b3a, b2a, 0.5, 0)
      for (let i = 0; i < HAZE_RADII.length; i++) this.blur(b3a, b3b, HAZE_RADII[i])
    }
    const u = this.begin(this.P.comp, null)
    this.source(u.uFb, u.uFbR, 0, dst); this.source(u.uB1, u.uB1R, 1, b1a)
    this.source(u.uB2, u.uB2R, 2, b2a); this.source(u.uB3, u.uB3R, 3, b3a)
    this.source(u.uSoft, u.uSoftR, 4, this.T.soft); this.source(u.uFogTex, u.uFogTexR, 5, this.T.fog)
    gl.uniform1f(u.uBlur, bling.blurOn ? bling.blur : 0); gl.uniform1f(u.uFogOn, bling.fogOn ? 1 : 0)
    for (const k in post) {
      const loc = u[k], v = post[k]
      if (!loc || v == null) continue
      if (typeof v === 'number') gl.uniform1f(loc, v)
      else gl.uniform3f(loc, v[0], v[1], v[2])
    }
    this.fill()
  }

  /**
   * Render a v3 3D fly-through world into HDR buffer -> feedback trails -> bloom -> grade.
   * haze: run the wide haze blur. Fixed per style, so the work never follows the music.
   * bling: {blurOn, blur, fogOn, fog, fogA, fogB, fogZ, centre}. The two switches follow the
   * knobs, never the music, for the same reason.
   */
  render3D(drawWorldFn, trailU, post, haze, bling) {
    const gl = this.gl, T = this.T
    if (!T.scene3d) return
    // 1. Render 3D additive geometry into HDR scene3d target
    const world = this.fit('scene3d')
    gl.bindFramebuffer(gl.FRAMEBUFFER, world.f)
    gl.viewport(0, 0, world.rw, world.rh)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    drawWorldFn(world.rw, world.rh)
    gl.bindVertexArray(null)
    gl.disable(gl.BLEND)

    // 2. Combine with previous ping-pong frame for smooth neon trails
    const src = this.cur ? T.fb1 : T.fb0, dst = this.fit(this.cur ? 'fb0' : 'fb1')
    const u = this.begin(this.P.trail, dst)
    this.source(u.uCur, u.uCurR, 0, world)
    this.source(u.uPrev, u.uPrevR, 1, src)
    gl.uniform1f(u.uDecay, trailU.uDecay)
    gl.uniform1f(u.uTrailShift, trailU.uTrailShift)
    const tt = trailU.uTrailTint || WHITE
    gl.uniform3f(u.uTrailTint, tt[0], tt[1], tt[2])
    gl.uniform1f(u.uIntensity, trailU.uIntensity)
    gl.uniform1f(u.uBoardFade, trailU.uBoardFade)
    // HDR targets keep linear light; only an RGBA8 fallback needs the old soft cap.
    gl.uniform1f(u.uSoftCap, this.hdr ? 0 : 1)
    this.fill()
    this.cur ^= 1

    // 3. Shared bloom + chroma + tonemap + grain + vignette
    this.finishPost(dst, post, haze, bling)
  }
}

/** GPU time of every 8th frame (EXT_disjoint_timer_query_webgl2). Does nothing where the browser has no timers. */
export class GpuTimer {
  constructor(gl) {
    this.gl = gl
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    this.free = this.ext ? [0, 1, 2, 3].map(() => gl.createQuery()) : []
    this.busy = []
    this.open = null
    this.tick = 0
  }

  begin() {
    if (!this.ext || ++this.tick % 8 || !this.free.length) return
    this.open = this.free.pop()
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.open)
  }

  end() {
    if (!this.open) return
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT)
    this.busy.push(this.open)
    this.open = null
  }

  /** A finished measurement in ms, or 0. Never waits for the GPU. */
  poll() {
    const gl = this.gl, q = this.busy[0]
    if (!q || !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return 0
    this.free.push(this.busy.shift())
    if (gl.getParameter(this.ext.GPU_DISJOINT_EXT)) return 0
    return gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6
  }
}
