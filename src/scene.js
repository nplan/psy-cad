// =====================================================================================
//  SCENE — WebGL2 plumbing: layer textures, feedback ping-pong, bloom chain, composite.
// =====================================================================================
import {VS, FS_SCENE, FS_BRIGHT, FS_BLUR, FS_COMP} from './shaders.js'

export class Scene {
  constructor(canvas, {capture = false} = {}) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', {antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'high-performance'})
    if (!gl) throw new Error('WebGL2 is not available')
    this.gl = gl
    const half = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')
    this.FMT = half ? {i: gl.RGBA16F, t: gl.HALF_FLOAT} : {i: gl.RGBA8, t: gl.UNSIGNED_BYTE}
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE)
    this.P = {scene: this.prog(FS_SCENE), bright: this.prog(FS_BRIGHT), blur: this.prog(FS_BLUR), comp: this.prog(FS_COMP)}
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    this.T = {}; this.L = null; this.RW = 0; this.RH = 0; this.cur = 0
    const z = new Uint8Array(4)
    this.blank = this.tex(1, 1, z, {i: gl.RGBA8, t: gl.UNSIGNED_BYTE})
  }
  sh(type, src) { const gl = this.gl, s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s }
  prog(fs) { const gl = this.gl, p = gl.createProgram()
    gl.attachShader(p, this.sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, this.sh(gl.FRAGMENT_SHADER, fs))
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p))
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name) }
    return {p, u} }
  tex(w, h, data, fmt, mip = false, nearest = false) { const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t)
    const f = fmt || this.FMT
    if (data && !(data instanceof Uint8Array)) gl.texImage2D(gl.TEXTURE_2D, 0, f.i, gl.RGBA, f.t, data)
    else gl.texImage2D(gl.TEXTURE_2D, 0, f.i, w, h, 0, gl.RGBA, f.t, data || null)
    if (mip) gl.generateMipmap(gl.TEXTURE_2D)
    const filter = nearest ? gl.NEAREST : gl.LINEAR
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip && !nearest ? gl.LINEAR_MIPMAP_LINEAR : filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t }
  target(w, h) { const gl = this.gl, t = this.tex(w, h), f = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
    return {t, f, w, h} }

  /** Upload a prepared board (from gerber.prepareBoard) as GPU textures. */
  setBoard(bd) {
    const gl = this.gl, u8 = {i: gl.RGBA8, t: gl.UNSIGNED_BYTE}
    if (this.L) for (const t of this.L.tex) gl.deleteTexture(t)
    const tex = bd.canvases.map(c => this.tex(c.width, c.height, c, u8, true))
    tex.push(this.tex(bd.fields.fw, bd.fields.fh, bd.fields.F, u8, true))
    tex.push(this.tex(bd.fields.fw, bd.fields.fh, bd.fields.N, u8, false, true))
    this.L = {tex, aspect: bd.aspect, fieldTexel: [1 / bd.fields.fw, 1 / bd.fields.fh]}
  }

  resize(w, h) {
    if (w === this.RW && h === this.RH) return
    const gl = this.gl
    this.RW = w; this.RH = h; this.canvas.width = w; this.canvas.height = h
    for (const k in this.T) { gl.deleteTexture(this.T[k].t); gl.deleteFramebuffer(this.T[k].f) }
    this.T.fb0 = this.target(w, h); this.T.fb1 = this.target(w, h)
    const w4 = Math.max(2, w >> 2), h4 = Math.max(2, h >> 2), w8 = Math.max(2, w >> 3), h8 = Math.max(2, h >> 3)
    this.T.b1a = this.target(w4, h4); this.T.b1b = this.target(w4, h4); this.T.b2a = this.target(w8, h8); this.T.b2b = this.target(w8, h8)
    for (const k of ['fb0', 'fb1']) { gl.bindFramebuffer(gl.FRAMEBUFFER, this.T[k].f); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT) }
  }
  pass(pr, tgt, setup) { const gl = this.gl; gl.useProgram(pr.p); gl.bindFramebuffer(gl.FRAMEBUFFER, tgt ? tgt.f : null)
    const w = tgt ? tgt.w : this.RW, h = tgt ? tgt.h : this.RH
    gl.viewport(0, 0, w, h); gl.uniform2f(pr.u.uRes, w, h); setup(pr.u); gl.drawArrays(gl.TRIANGLES, 0, 3) }
  bind(u, unit, t) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); if (u) gl.uniform1i(u, unit) }

  /** U: map of scene uniforms (floats, vec arrays, ints listed in INTS). */
  render(U, post) {
    const gl = this.gl, T = this.T, L = this.L
    if (!L) return
    const src = this.cur ? T.fb1 : T.fb0, dst = this.cur ? T.fb0 : T.fb1
    this.pass(this.P.scene, dst, u => {
      for (const k in U) {
        const loc = u[k]; if (!loc) continue
        const v = U[k]
        if (k === 'uModeA' || k === 'uModeB' || k === 'uConcept') gl.uniform1i(loc, v)
        else if (typeof v === 'number') gl.uniform1f(loc, v)
        else if (v.length === 2) gl.uniform2fv(loc, v)
        else if (v.length === 3) gl.uniform3fv(loc, v)
        else if (v.length === 4) gl.uniform4fv(loc, v)
      }
      gl.uniform1f(u.uAspect, L.aspect); if (u.uFieldTexel) gl.uniform2fv(u.uFieldTexel, L.fieldTexel)
      ;['uC0', 'uC1', 'uC2', 'uC3', 'uC4', 'uF', 'uN'].forEach((n, i) => this.bind(u[n], i, L.tex[i]))
      this.bind(u.uPrev, 7, src.t)
    })
    this.cur ^= 1
    this.pass(this.P.bright, T.b1a, u => { this.bind(u.uSrc, 0, dst.t); gl.uniform2f(u.uTexel, 1 / dst.w, 1 / dst.h); gl.uniform1f(u.uThr, .58) })
    this.pass(this.P.blur, T.b1b, u => { this.bind(u.uSrc, 0, T.b1a.t); gl.uniform2f(u.uDir, 1 / T.b1a.w, 0) })
    this.pass(this.P.blur, T.b1a, u => { this.bind(u.uSrc, 0, T.b1b.t); gl.uniform2f(u.uDir, 0, 1 / T.b1a.h) })
    this.pass(this.P.bright, T.b2a, u => { this.bind(u.uSrc, 0, T.b1a.t); gl.uniform2f(u.uTexel, .5 / T.b1a.w, .5 / T.b1a.h); gl.uniform1f(u.uThr, 0) })
    this.pass(this.P.blur, T.b2b, u => { this.bind(u.uSrc, 0, T.b2a.t); gl.uniform2f(u.uDir, 2 / T.b2a.w, 0) })
    this.pass(this.P.blur, T.b2a, u => { this.bind(u.uSrc, 0, T.b2b.t); gl.uniform2f(u.uDir, 0, 2 / T.b2a.h) })
    this.pass(this.P.comp, null, u => {
      this.bind(u.uFb, 0, dst.t); this.bind(u.uB1, 1, T.b1a.t); this.bind(u.uB2, 2, T.b2a.t)
      for (const k in post) if (u[k]) gl.uniform1f(u[k], post[k])
    })
  }
}
