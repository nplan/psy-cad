// =====================================================================================
//  FLY3D — Shared WebGL2 3D fly-through math, decompression, and instanced shaders
//  (thick near-clipped 3D lines, SDF pads/quads, SDF glyphs, rolling SDF digits)
// =====================================================================================
import {inflateSync, unzlibSync} from 'fflate'
import {chainPaths} from './worlds/curves.js'

/** Inflate a 'PSYZ' binary container produced by tools/bake-*.mjs */
export function unpackPsyz(arrayBuffer) {
  const u8 = new Uint8Array(arrayBuffer)
  if (u8.length < 12 || u8[0] !== 80 || u8[1] !== 83 || u8[2] !== 89 || u8[3] !== 90) {
    throw new Error('Invalid PSYZ binary header')
  }
  const dv = new DataView(arrayBuffer)
  const rawLen = dv.getUint32(4, true)
  const payload = u8.subarray(12)
  const inflate = payload[0] === 0x78 ? unzlibSync : inflateSync
  const out = inflate(payload, new Uint8Array(rawLen))
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength)
}

/** The same off the main thread where the browser can, so a world on screen does not stall. */
async function unpackPsyzAsync(arrayBuffer) {
  const type = new Uint8Array(arrayBuffer)[12] === 0x78 ? 'deflate' : 'deflate-raw'
  try {
    return await new Response(new Blob([new Uint8Array(arrayBuffer, 12)]).stream().pipeThrough(new DecompressionStream(type))).arrayBuffer()
  } catch { return unpackPsyz(arrayBuffer) }
}

/** Lazy-fetch and unpack a binary world asset from ./data/ (or ./public/data/ on repo-root servers) */
const assetCache = new Map()
const isPsyz = buf => {
  const u8 = new Uint8Array(buf)
  return u8.length >= 12 && u8[0] === 80 && u8[1] === 83 && u8[2] === 89 && u8[3] === 90
}
let dataPrefix = null
export async function fetchPsyz(url) {
  if (assetCache.has(url)) return assetCache.get(url)
  // Published layout (Cloudflare Pages): data/ sits next to index.html. Plain repo-root
  // static servers: the files live in public/data/. Accept 'data/x', './data/x', '/data/x'.
  // The prefix that worked first is tried first next time, so only one probe can 404.
  const rel = url.replace(/^\.?\/+/, '')
  const candidates = !rel.startsWith('data/') ? [url]
    : dataPrefix === 'public/' ? ['public/' + rel, rel] : [rel, 'public/' + rel]
  const p = (async () => {
    let lastErr = null
    for (const u of candidates) {
      try {
        const resp = await fetch(u)
        if (!resp.ok) { lastErr = new Error(`HTTP ${resp.status} loading ${u}`); continue }
        const buf = await resp.arrayBuffer()
        if (!isPsyz(buf)) { lastErr = new Error(`Non-PSYZ response from ${u}`); continue }
        if (u.startsWith('data/')) dataPrefix = ''
        else if (u.startsWith('public/data/')) dataPrefix = 'public/'
        return await unpackPsyzAsync(buf)
      } catch (e) {
        lastErr = e
      }
    }
    throw lastErr || new Error(`Failed to load ${url}`)
  })()
  assetCache.set(url, p)
  try {
    return await p
  } catch (e) {
    assetCache.delete(url)
    throw e
  }
}

// ---- Phase helpers ----
const TAU_JS = Math.PI * 2
/** Wrap a hue/phase angle into [0, 2π) in JS doubles before it reaches a float32 uniform. */
export const wrapPhase = x => x - Math.floor(x / TAU_JS) * TAU_JS

// ---- Column-major 4x4 matrix math for WebGL2 ----
// Every function writes into `out`. Per-frame callers pass a matrix they keep.
export function mat4Set(o, a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14, a15) {
  o[0] = a0; o[1] = a1; o[2] = a2; o[3] = a3; o[4] = a4; o[5] = a5; o[6] = a6; o[7] = a7
  o[8] = a8; o[9] = a9; o[10] = a10; o[11] = a11; o[12] = a12; o[13] = a13; o[14] = a14; o[15] = a15
  return o
}

export function mat4Perspective(fovRad, aspect, near, far, out = new Float32Array(16)) {
  const f = 1.0 / Math.tan(fovRad * 0.5)
  const nf = 1.0 / (near - far)
  return mat4Set(out,
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  )
}

export function mat4LookAt(eye, target, up, out = new Float32Array(16)) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2]
  let zl = Math.hypot(zx, zy, zz) || 1
  zx /= zl; zy /= zl; zz /= zl

  let xx = up[1] * zz - up[2] * zy
  let xy = up[2] * zx - up[0] * zz
  let xz = up[0] * zy - up[1] * zx
  let xl = Math.hypot(xx, xy, xz) || 1
  xx /= xl; xy /= xl; xz /= xl

  const yx = zy * xz - zz * xy
  const yy = zz * xx - zx * xz
  const yz = zx * xy - zy * xx

  return mat4Set(out,
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  )
}

/** Build a 2D-plane-in-3D model matrix: flipX/Y, rotateZ, translate (tx, ty, tz), scale (sx, sy, sz) */
export function mat4Plane(tx, ty, tz, rotZ = 0, sx = 1, sy = 1, sz = 1, out = new Float32Array(16)) {
  const c = Math.cos(rotZ), s = Math.sin(rotZ)
  return mat4Set(out,
    c * sx, s * sx, 0, 0,
    -s * sy, c * sy, 0, 0,
    0, 0, sz, 0,
    tx, ty, tz, 1,
  )
}

// =====================================================================================
//  SHARED 3D SHADERS (all beat-locked, capped luminance, smooth near & far depth fade)
// =====================================================================================

const LINE_HELPERS = `
#define TAU 6.28318530718
uniform float uPulseCap;
// Geometry is camera-relative (camera at z = 0). Patterns that should stay glued to
// the world (hue bands, travelling beat wave) add the camera's world z back.
uniform float uZOrigin;
// Per-band line weight (low, mid, high), smoothed and normalized on the CPU: about
// ±20% around 1, exactly 1 in silence. Brightness only, never geometry.
uniform vec3 uBands;
// Per-draw brightness multiplier (1 by default). Lets a world dim one layer set, e.g.
// the PCB via tunnels, without touching its geometry or the shared colours.
uniform float uAlphaMul;
float h11(float x){ return fract(sin(x * 127.1 + 311.7) * 43758.5453123); }
// Progressive drawing (Drawing plotter pen, Code typing): x = pen position, y = length of
// the freshly drawn glow behind the pen. y = 0 is off, so every other world is unaffected.
uniform vec2 uPen;
// Vertical scroll inside a clip window (Code panes): x = offset, y..z = visible sheet-space
// range, w = edge fade height. w = 0 is off.
uniform vec4 uScroll;
// Depth window of a world (src/stage.js), so two worlds can share the flight path: it fades in from
// uWin.x to uWin.y ahead of the camera and out from uWin.z to uWin.w. Wide open for a world on its own.
uniform vec4 uWin;
uniform float uGain;      // brightness of this world next to the other one on screen, 1 on its own
float winShow(float d) { return smoothstep(uWin.x, uWin.y, d) * (1.0 - smoothstep(uWin.z, uWin.w, d)); }
float penShow(float s) { return uPen.y > 0.0 ? clamp((uPen.x - s) / (uPen.y * 0.18), 0.0, 1.0) : 1.0; }
float penGlow(float s) { return uPen.y > 0.0 ? exp(-max(0.0, uPen.x - s) / uPen.y) : 0.0; }
float scrollFade(float y) {
  return uScroll.w > 0.0 ? smoothstep(uScroll.y, uScroll.y + uScroll.w, y) * (1.0 - smoothstep(uScroll.z - uScroll.w, uScroll.z, y)) : 1.0;
}
// Bling (src/bling.js). All amounts are 0 when it is off, and then nothing below changes a pixel.
// Signals: four pulses. uSigHead = distance travelled, uSigAmp = brightness, uSigShare = share of
// the nets / edges / rows that carry this pulse, uSigSalt = which ones.
uniform vec4 uSigHead, uSigAmp, uSigShare, uSigSalt;
uniform vec2 uSigK;       // per draw: path units to world units, brightness
uniform vec3 uSigCol;     // light colour of signals and glitter
uniform vec2 uGlit;       // glitter brightness, twinkle clock
uniform vec4 uFogTint;    // colour that far lines drift to, amount
#define SIG_GAP 2.4
vec4 sigActive(float seed) {
  vec4 h = fract(sin((seed * 61.7 + uSigSalt * 3.13) * 12.9898) * 43758.5453);
  return uSigAmp * uSigK.y * step(h, uSigShare);
}
float sigOffset(float seed) { return h11(seed * 31.7 + 3.1) * SIG_GAP; }
// Comet at distance d behind the head: sharp front, soft tail. Heads repeat every SIG_GAP.
vec4 sigShape(float path, float tail) {
  vec4 d = mod(uSigHead - path, SIG_GAP);
  return exp(-d / tail) + smoothstep(SIG_GAP - 0.02, SIG_GAP, d);
}
// One short flash now and then, at its own time for every seed. share = part that is lit at once.
float twinkle(vec3 p, float share) {
  float s = fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
  float c = uGlit.y + s * 37.0, f = fract(c);
  float on = step(1.0 - share, h11(s * 91.7 + mod(floor(c), 512.0) * 0.731));
  return on * uGlit.x * smoothstep(0.0, 0.10, f) * (1.0 - f) * (1.0 - f) * 1.3;
}
float bandGain(float role) {
  if (role < 0.5) return uBands.y;              // primary lines: mids
  if (role < 1.5) return uBands.x;              // bottom copper / large circles: lows
  if (role < 2.5) return uBands.z;              // inner layers / splines: highs
  if (role < 3.5) return uBands.y;              // accents
  if (role < 4.5) return uBands.z;              // vias / small detail: highs
  return (uBands.x + uBands.y + uBands.z) / 3.0; // frames and grids
}

// Palette role selector (0..7) mapped cleanly to the 6 original Psy-CAD palettes
vec3 roleColor(float role, float huePhase, vec3 cA, vec3 cB, vec3 cC, vec3 cD, vec3 cE, vec3 cF) {
  float h = 0.5 + 0.5 * sin(huePhase);
  if (role < 0.5) return mix(cA, cB, h);         // 0: primary top copper / beam core
  if (role < 1.5) return mix(cC, cD, 1.0 - h);   // 1: bottom copper / toroid magnet
  if (role < 2.5) return mix(cE, cF, h);         // 2: inner copper / muon spectrometer
  if (role < 3.5) return cB;                      // 3: accent / pad
  if (role < 4.5) return cF;                      // 4: via / forward
  if (role < 5.5) return mix(cD, cE, 0.5);        // 5: silk / grid / frame
  return mix(mix(cA, cB, h), vec3(1.0), 0.55);    // 6: pale tint (drawing outlines, plain code)
}

// Calm, beat-locked, strictly capped pulse response (no washed-out strobing)
float beatAccent(float seed, float worldZ, float beatPhase, float beatTotal, float beatN, float drive, float kick, float waveAmt) {
  float gate = smoothstep(0.06, 0.45, drive);
  // Traveling smooth beat-synced wave along the flight axis
  float wave = 0.5 + 0.5 * cos(worldZ * 1.15 - beatTotal * TAU * 0.5 + seed * 1.4);
  float waveBoost = pow(wave, 3.0) * (0.16 + 0.44 * gate) * waveAmt;
  // Selective net/sector beat flash (changes cleanly once per beat, decays smoothly)
  float pick = step(0.86, h11(floor(seed * 997.0) * 0.017 + floor(beatN) * 1.37));
  float flash = pick * exp(-beatPhase * 4.2) * gate * (0.55 + 0.35 * kick) * waveAmt;
  // Soft cap so combined boost never washes out the scene
  return min(uPulseCap, waveBoost + flash);
}
`

// 1. Instanced thick 3D line segments (PCB tracks, pours, vias, silk; Spreadsheets grid)
// LIGHTS: with signals and glints. Without it the shader does no bling work at all.
export const VS_LINE3D = `#version 300 es
#define LIGHTS 1
precision highp float;
layout(location = 0) in vec2 aCorner;  // x in [0,1] along seg, y in [-1,1] across width
layout(location = 1) in vec3 aP0;
layout(location = 2) in vec3 aP1;
layout(location = 3) in vec2 aSize;    // x = world width, y = base brightness
layout(location = 4) in vec2 aMeta;    // x = color role (0..5), y = net/element seed (0..1)
layout(location = 5) in vec3 aSlide;   // per-part slide (Mechanical): direction x, y (0, 0 = stays) and extra travel (model units)
layout(location = 7) in vec2 aDraw;    // pen range [start, end] of this segment (used only when uPen is on)
layout(location = 8) in vec2 aPath;    // distance along the connected path [start, end], model units

uniform mat4 uModel;
uniform float uSoftJoin;   // 1 = finely stepped curves (roles 1 and up) meet without the join overlap
// Radial slides (Mechanical interior fly-through, src/worlds/mech-explode.js). All in model
// units; uPartR = 0 is off.
uniform float uPart;       // slide strength times how far this module is open (0 = closed, 1 = corridor cleared)
uniform float uPartZ;      // camera position along the model z axis
uniform float uPartR;      // corridor radius to clear around the axis
uniform float uPartClear;  // travel that clears the corridor, margin included
uniform float uPartFade;   // depth range of the lens fade
uniform mat4 uView;
uniform mat4 uProj;
uniform vec2 uRes;
uniform float uLineWidth;
uniform float uGlow;
uniform float uFogStart;
uniform float uFogEnd;
uniform float uNearFade0;
uniform float uNearFade1;
uniform float uHue;
uniform float uBeatPhase;
uniform float uBeatTotal;
uniform float uBeatN;
uniform float uDrive;
uniform float uKick;
uniform float uBeatWave;
uniform vec3 uC0, uC1, uC2, uC3, uC4, uC5;

out vec3 vColor;
// Hundreds of thousands of segments go through here, and every float handed to the fragment
// shader counts: a seventh one costs the Mechanical world 30% GPU time. So a line has either a
// signal or a glint, with one shape for both, and the brightness travels inside vCross.
out float vCross;          // position across the line, plus 16 per brightness step of the light
out float vAlpha;
#if LIGHTS
out float vPath;           // distance behind the head of the light, 1 = one SIG_GAP
#endif

${LINE_HELPERS}

// Rigid outward slide of a part: slideLength() in mech-explode.js, times moduleOpen(), which the CPU
// puts into uPart. One value for the whole module, so all of it moves together.
vec2 partShift() { return aSlide.xy * (uPartClear + aSlide.z) * uPart; }

// Closest approach of a segment to the model z axis, ignoring z.
float axisDist(vec2 a, vec2 b) {
  vec2 d = b - a;
  float t = clamp(-dot(a, d) / max(1e-8, dot(d, d)), 0.0, 1.0);
  return length(a + d * t);
}

void main() {
  vec3 p0 = aP0;
  vec3 p1 = aP1;
  vec2 path = aPath;
  float tip = 0.0;
  if (uPen.y > 0.0) {
    if (uPen.x <= aDraw.x) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vAlpha = 0.0; return; }
    float drawn = clamp((uPen.x - aDraw.x) / max(1e-7, aDraw.y - aDraw.x), 0.0, 1.0);
    p1 = mix(p0, p1, drawn);
    path.y = mix(path.x, path.y, drawn);
    tip = penGlow(aDraw.y);
  }
  float corridor = 1.0;
  if (uPartR > 0.0) {
    vec2 slide = partShift();
    p0.xy += slide;
    p1.xy += slide;
    // Safety net: anything still crossing the corridor right around the camera fades out
    // instead of slicing through the lens (long chords, or a low Explode setting).
    float z0 = min(p0.z, p1.z), z1 = max(p0.z, p1.z);
    float dz = max(0.0, max(z0 - uPartZ, uPartZ - z1));
    float nearCam = 1.0 - smoothstep(uPartFade * 0.2, uPartFade * 0.75, dz);
    float clear = smoothstep(uPartR * 0.45, uPartR * 0.9, axisDist(p0.xy, p1.xy));
    corridor = mix(1.0, clear, nearCam);
  }
  vec4 wp0 = uModel * vec4(p0, 1.0);
  vec4 wp1 = uModel * vec4(p1, 1.0);
  vec3 v0 = (uView * wp0).xyz;
  vec3 v1 = (uView * wp1).xyz;

  // Clip segment against near plane (forward depth d = -v.z)
  const float NEAR_CLIP = 0.06;
  float d0 = -v0.z;
  float d1 = -v1.z;
  if (d0 < NEAR_CLIP && d1 < NEAR_CLIP) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }
  if (d0 < NEAR_CLIP) {
    float t = (NEAR_CLIP - d0) / max(1e-5, d1 - d0);
    v0 = mix(v0, v1, t);
    wp0 = mix(wp0, wp1, t);
    path.x = mix(path.x, path.y, t);
    d0 = NEAR_CLIP;
  } else if (d1 < NEAR_CLIP) {
    float t = (NEAR_CLIP - d1) / max(1e-5, d0 - d1);
    v1 = mix(v1, v0, t);
    wp1 = mix(wp1, wp0, t);
    path.y = mix(path.y, path.x, t);
    d1 = NEAR_CLIP;
  }

  // Two worlds on screen: cut the segment to this one's depth window. Long vias would otherwise
  // reach far into the other world.
  if (uWin.x > 0.0 || uWin.w < 1000.0) {
    if (max(d0, d1) <= uWin.x || min(d0, d1) >= uWin.w) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vAlpha = 0.0; return; }
    if (abs(d1 - d0) > 0.3) {
      vec2 cut = clamp((vec2(uWin.x, uWin.w) - d0) / (d1 - d0), 0.0, 1.0);
      float t0 = min(cut.x, cut.y), t1 = max(cut.x, cut.y), da = d0, db = d1;
      vec3 a = v0, b = v1; vec4 wa = wp0, wb = wp1; vec2 pa = path;
      v0 = mix(a, b, t0); v1 = mix(a, b, t1); wp0 = mix(wa, wb, t0); wp1 = mix(wa, wb, t1);
      path = mix(pa.xx, pa.yy, vec2(t0, t1)); d0 = mix(da, db, t0); d1 = mix(da, db, t1);
    }
  }

  vec4 c0 = uProj * vec4(v0, 1.0);
  vec4 c1 = uProj * vec4(v1, 1.0);
  vec2 ndc0 = c0.xy / c0.w;
  vec2 ndc1 = c1.xy / c1.w;

  vec2 s0 = ndc0 * uRes * 0.5;
  vec2 s1 = ndc1 * uRes * 0.5;
  vec2 diff = s1 - s0;
  float segPx = length(diff);
  vec2 dir = segPx > 1e-4 ? diff / segPx : vec2(1.0, 0.0);
  vec2 perp = vec2(-dir.y, dir.x);

  float depth = mix(d0, d1, aCorner.x);
  vec3 wpos = mix(wp0.xyz, wp1.xyz, aCorner.x);

  // Perspective-scaled razor-sharp pixel width with tight halo (high contrast + fast fill rate)
  float projPx = (aSize.x * uProj[1][1] * uRes.y * 0.5) / max(0.18, depth);
  float corePx = clamp(max(0.65, projPx) * uLineWidth, 0.55, 4.5);
  float haloPx = corePx * (1.1 + uGlow * 0.55) + 0.65;

  // Slightly extend endpoints by 0.4px for clean joins
  // (not for plotted strokes: overlapping ends would bead along finely tessellated curves)
  vec2 endExt = uPen.y > 0.0 ? vec2(0.0) : dir * (aCorner.x * 2.0 - 1.0) * min(min(corePx * 0.35, 1.0), aMeta.x > 0.5 ? 1.0 - uSoftJoin : 1.0);
  vec2 screenPos = mix(s0, s1, aCorner.x) + perp * (aCorner.y * haloPx) + endExt;

  vec4 clip = mix(c0, c1, aCorner.x);
  gl_Position = vec4((screenPos / (uRes * 0.5)) * clip.w, clip.z, clip.w);

  // Smooth exponential depth fog + soft near-lens dissolve
  float fogT = clamp((depth - uFogStart) / max(0.2, uFogEnd - uFogStart), 0.0, 1.0);
  float fog = (1.0 - fogT) * (1.0 - fogT) * exp(-fogT * 1.85);
  float nearFade = smoothstep(uNearFade0, uNearFade1, depth);

  float wz = wpos.z + uZOrigin;
  float hueP = uHue + wpos.x * 0.7 + wpos.y * 0.9 + wz * 0.28 + aMeta.y * 1.3;
  vec3 baseCol = roleColor(aMeta.x, hueP, uC0, uC1, uC2, uC3, uC4, uC5);
  float accent = beatAccent(aMeta.y, wz, uBeatPhase, uBeatTotal, uBeatN, uDrive, uKick, uBeatWave);

  vColor = mix(baseCol, vec3(1.0), tip * 0.45) * (0.78 + accent * 0.85 + tip * 1.1) * bandGain(aMeta.x);
  vColor = mix(vColor, uFogTint.rgb, uFogTint.a * fogT);
  vCross = aCorner.y * (haloPx / max(0.5, corePx));
#if LIGHTS
  float at = mix(path.x, path.y, aCorner.x);
  // Every net belongs to one of the four pulses, so pulses never overlap on it.
  // (Cheap hashes and no indexing: this runs millions of times per frame.)
  float slot = fract(aMeta.y * 53.17 + 0.37) * 4.0;
  vec4 mine = vec4(slot < 1.0, slot >= 1.0 && slot < 2.0, slot >= 2.0 && slot < 3.0, slot >= 3.0);
  float pick = fract(aMeta.y * 611.7 + dot(uSigSalt, mine) * 0.6180339);
  float lit = pick < min(0.8, dot(uSigShare, mine) * 3.0) ? dot(uSigAmp, mine) * uSigK.y : 0.0;
  if (lit > 0.0) vPath = (dot(uSigHead, mine) - at * uSigK.x) / SIG_GAP - fract(aMeta.y * 317.3);
  else {
    // A glint on the joint is the same light, 8 times shorter. The shape repeats, so only edges
    // shorter than one repeat can have one.
    vPath = abs(at - aPath.x) * uSigK.x * 8.0 / SIG_GAP;
    lit = uGlit.x > 0.0 && (aPath.y - aPath.x) * uSigK.x * 8.0 < SIG_GAP * 0.95 ? twinkle(aP0, 0.05) * uSigK.y : 0.0;
  }
  vCross += 16.0 * floor(min(lit, 8.0) * 64.0 + 0.5);
#endif
  vAlpha = aSize.y * fog * nearFade * clamp(corePx / 1.15, 0.35, 1.0) * uAlphaMul * corridor * uGain * winShow(depth);
}
`

export const FS_LINE3D = `#version 300 es
#define LIGHTS 1
precision highp float;
in vec3 vColor;
in float vCross;
in float vAlpha;
#if LIGHTS
in float vPath;
#endif
uniform float uGlow;
uniform vec3 uSigCol;
out vec4 o;

void main() {
#if LIGHTS
  float lit = floor((vCross + 8.0) / 16.0);
  float d = abs(vCross - lit * 16.0);
#else
  float d = abs(vCross);
#endif
  // Crisp bright laser core + controlled neon glow skirt
  float core = smoothstep(1.05, 0.22, d);
  float halo = exp(-d * d * 1.45) * (0.16 + 0.22 * uGlow);
  float a = (core * 0.85 + halo) * vAlpha;
  if (a < 0.004) discard;
  vec3 col = vColor * (0.68 + 0.48 * core);
#if LIGHTS
  // Signals and glints: a sharp front and a tail that fades over a quarter of the gap.
  float b = fract(vPath), t = max(0.0, 1.0 - b * 4.0);
  col += uSigCol * (3.6 / 64.0 * lit * max(t * t * t, b * 120.0 - 119.0));
#endif
  o = vec4(col * a, a);
}
`

// 2. Instanced 3D Oriented Quads (PCB Pads, Via Annular Rings, Spreadsheet Cell Highlights)
export const VS_QUAD3D = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aUnit;    // [-1, 1] x [-1, 1]
layout(location = 1) in vec3 iPos;     // center x, y, z
layout(location = 2) in vec3 iSizeAng; // hx, hy, angleRad
layout(location = 3) in vec4 iMeta;    // x=shape (0=rect,1=circle,2=ring,3=softCell,4=sparkline,5=occluder), y=role, z=seed, w=alpha
layout(location = 4) in float iDraw;   // pen position that reveals this quad (used only when uPen is on)

uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uGlow;
uniform float uFogStart;
uniform float uFogEnd;
uniform float uNearFade0;
uniform float uNearFade1;
uniform float uHue;
uniform float uBeatPhase;
uniform float uBeatTotal;
uniform float uBeatN;
uniform float uDrive;
uniform float uKick;
uniform float uBeatWave;
uniform vec3 uC0, uC1, uC2, uC3, uC4, uC5;

out vec2 vUV;
out float vShape;
out vec3 vColor;
out float vAlpha;
out float vGlow;
out float vSeed;

${LINE_HELPERS}

void main() {
  vSeed = iMeta.z;
  float c = cos(iSizeAng.z), s = sin(iSizeAng.z);
  vec2 loc = aUnit * iSizeAng.xy * 1.15;
  vec2 rot = vec2(loc.x * c - loc.y * s, loc.x * s + loc.y * c);
  vec4 wp = uModel * vec4(iPos.xy + rot + vec2(0.0, uScroll.x), iPos.z, 1.0);
  vec3 vp = (uView * wp).xyz;
  float depth = -vp.z;
  if (depth < 0.05) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }
  gl_Position = uProj * vec4(vp, 1.0);

  float fogT = clamp((depth - uFogStart) / max(0.2, uFogEnd - uFogStart), 0.0, 1.0);
  float fog = (1.0 - fogT * fogT) * exp(-fogT * 1.45);
  float nearFade = smoothstep(uNearFade0, uNearFade1, depth);

  float wz = wp.z + uZOrigin;
  float hueP = uHue + wp.x * 0.7 + wp.y * 0.9 + wz * 0.25 + iMeta.z * 1.2;
  vec3 baseCol = roleColor(iMeta.y, hueP, uC0, uC1, uC2, uC3, uC4, uC5);
  float accent = beatAccent(iMeta.z, wz, uBeatPhase, uBeatTotal, uBeatN, uDrive, uKick, uBeatWave);

  vUV = aUnit * 1.15;
  vShape = iMeta.x;
  vColor = baseCol * (0.78 + accent * 0.9) * bandGain(iMeta.y);
  // Occluders dim what is behind a sheet: they ignore the fog but still dissolve at the lens.
  if (iMeta.x > 4.5) fog = 1.0; else fog *= uGain;
  vAlpha = iMeta.w * fog * nearFade * uAlphaMul * penShow(iDraw) * scrollFade(iPos.y + uScroll.x) * winShow(depth);
  vColor = mix(vColor, uFogTint.rgb, uFogTint.a * fogT);
  // Glitter on pads, vias and nodes; never on the large soft cells or the veils.
  if (uGlit.x > 0.0 && iMeta.x < 2.5) vColor += uSigCol * (9.0 * uSigK.y * twinkle(iPos, 0.13));
  vGlow = uGlow;
}
`

export const FS_QUAD3D = `#version 300 es
precision highp float;
in vec2 vUV;
in float vShape;
in vec3 vColor;
in float vAlpha;
in float vGlow;
in float vSeed;
uniform float uAnim;   // Spreadsheets sparkline phase, wrapped by the caller at 4π
out vec4 o;

// Sparkline curve in [-1, 1]; frequencies 0.5/1/1.5 in t keep a 4π wrap seamless.
float spark(float x, float t, float s) {
  return 0.46 * sin(x * 1.9 + t * 0.5 + s * 41.0)
       + 0.26 * sin(x * 4.3 - t * 1.0 + s * 17.0)
       + 0.14 * sin(x * 8.9 + t * 1.5 + s * 7.0);
}

void main() {
  float a = 0.0;
  if (vShape < 0.5) {
    // Rounded SMD pad (hollow glowing rim + soft core)
    vec2 q = abs(vUV) - vec2(0.82);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.14;
    float fill = smoothstep(0.08, -0.06, d) * 0.55;
    float rim = exp(-d * d * 28.0) * (0.65 + 0.35 * vGlow);
    a = fill + rim;
  } else if (vShape < 1.5) {
    // Circular pad
    float r = length(vUV);
    float fill = smoothstep(1.02, 0.78, r) * 0.6;
    float rim = exp(-pow(r - 0.82, 2.0) * 32.0) * (0.7 + 0.3 * vGlow);
    a = fill + rim;
  } else if (vShape < 2.5) {
    // Annular via ring (bright copper ring with dark drill center)
    float r = length(vUV);
    float ring = smoothstep(1.04, 0.86, r) * smoothstep(0.32, 0.50, r);
    float halo = exp(-pow(r - 0.72, 2.0) * 18.0) * 0.45 * (0.5 + vGlow);
    a = ring * 0.92 + halo;
  } else if (vShape < 3.5) {
    // Soft translucent spreadsheet cell / header highlight
    vec2 e = smoothstep(1.0, 0.86, abs(vUV));
    a = e.x * e.y;
  } else if (vShape > 4.5) {
    vec2 e = step(abs(vUV), vec2(1.0));
    a = e.x * e.y;
  } else {
    // Live sparkline: a scrolling trend line, brighter toward the newest (right) end
    float x = vUV.x;
    float inX = step(abs(x), 1.0);
    float f = spark(x, uAnim, vSeed);
    float slope = (spark(x + 0.01, uAnim, vSeed) - f) / 0.01;
    float d = abs(vUV.y - f) / sqrt(1.0 + slope * slope * 0.25);
    float aa = max(0.04, fwidth(vUV.y) * 1.2);
    float line = 1.0 - smoothstep(0.0, aa * 2.2, d);
    float area = step(vUV.y, f) * smoothstep(-1.15, f, vUV.y) * 0.14;
    float head = 0.45 + 0.55 * smoothstep(-1.0, 1.0, x);
    a = (line * (0.9 + 0.3 * vGlow) + area) * head * inX;
  }
  a *= vAlpha;
  if (a < 0.003) discard;
  o = vec4(vColor * a, a);
}
`

// 4. Instanced 3D SDF Glyphs (Spreadsheets world: razor-sharp digits, headers, formulas)
export const VS_GLYPH3D = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aUnit;     // [0, 1] x [0, 1]
layout(location = 1) in vec4 iRect;     // x, y, w, h in sheet space
layout(location = 2) in vec4 iGlyph;    // u0, v0, du, dv in SDF atlas
layout(location = 3) in vec4 iMeta;     // x=role, y=rowSeed, z=colSeed, w=alpha
layout(location = 4) in float iDraw;    // pen position that reveals this glyph (used only when uPen is on)

uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uGlow;
uniform float uFogStart;
uniform float uFogEnd;
uniform float uNearFade0;
uniform float uNearFade1;
uniform float uHue;
uniform float uBeatPhase;
uniform float uBeatTotal;
uniform float uBeatN;
uniform float uDrive;
uniform float uKick;
uniform float uBeatWave;
uniform vec3 uC0, uC1, uC2, uC3, uC4, uC5;

out vec2 vTex;
out vec3 vColor;
out float vAlpha;
out float vGlow;

${LINE_HELPERS}

void main() {
  vec2 pos = iRect.xy + aUnit * iRect.zw + vec2(0.0, uScroll.x);
  float show = penShow(iDraw) * scrollFade(iRect.y + iRect.w * 0.5 + uScroll.x);
  float tip = penGlow(iDraw);
  vec4 wp = uModel * vec4(pos, 0.0, 1.0);
  vec3 vp = (uView * wp).xyz;
  float depth = -vp.z;
  if (depth < 0.05 || show < 0.003) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }
  gl_Position = uProj * vec4(vp, 1.0);

  float fogT = clamp((depth - uFogStart) / max(0.3, uFogEnd - uFogStart), 0.0, 1.0);
  float fog = (1.0 - fogT * fogT) * exp(-fogT * 1.4);
  float nearFade = smoothstep(uNearFade0, uNearFade1, depth);

  float wz = wp.z + uZOrigin;
  float hueP = uHue + wp.x * 0.45 + wp.y * 0.55 + wz * 0.22 + iMeta.z * 1.5;
  vec3 baseCol = roleColor(iMeta.x, hueP, uC0, uC1, uC2, uC3, uC4, uC5);

  // Beat-locked active row / column sweep across spreadsheet cells
  float rowAct = step(0.84, h11(floor(iMeta.y * 64.0) * 0.13 + floor(uBeatN) * 1.17));
  float colAct = step(0.86, h11(floor(iMeta.z * 32.0) * 0.19 + floor(uBeatN * 0.5) * 1.73));
  float gate = smoothstep(0.06, 0.45, uDrive);
  float beatPulse = max(rowAct, colAct * 0.7) * exp(-uBeatPhase * 3.8) * gate * (0.65 + 0.35 * uKick) * uBeatWave;
  float wave = pow(0.5 + 0.5 * cos(wz * 0.85 - uBeatTotal * TAU * 0.5), 3.0) * 0.35 * uBeatWave;
  float boost = min(uPulseCap, beatPulse + wave);

  vTex = iGlyph.xy + vec2(aUnit.x, 1.0 - aUnit.y) * iGlyph.zw;
  vColor = mix(baseCol, vec3(1.0), tip * 0.4) * (0.88 + boost * 0.92 + tip * 0.8) * bandGain(iMeta.x);
  vAlpha = iMeta.w * fog * nearFade * uAlphaMul * show * uGain * winShow(depth);
  float row = fract(iMeta.y * 7.31 + floor(iRect.y * 40.0) * 0.6180339);
  vColor = mix(vColor, uFogTint.rgb, uFogTint.a * fogT);
  vColor += uSigCol * (0.9 * dot(sigActive(row), sigShape(iRect.x * uSigK.x + sigOffset(row), 0.16)));
  vGlow = uGlow;
}
`

export const FS_GLYPH3D = `#version 300 es
precision highp float;
uniform sampler2D uAtlas;
in vec2 vTex;
in vec3 vColor;
in float vAlpha;
in float vGlow;
out vec4 o;

void main() {
  float sd = texture(uAtlas, vTex).r;
  // Screen-space derivative anti-aliasing for razor-sharp SDF digits at any distance
  float w = max(0.03, fwidth(sd) * 0.9);
  float fill = smoothstep(0.5 - w, 0.5 + w, sd);
  float halo = smoothstep(0.22, 0.52, sd) * (0.22 + 0.26 * vGlow);
  float a = (fill * 0.95 + halo) * vAlpha;
  if (a < 0.004) discard;
  vec3 col = vColor * (0.78 + 0.45 * fill);
  o = vec4(col * a, a);
}
`

// 5. Rolling SDF digits (Spreadsheets world). Each instance is one digit slot of a live
//    cell. Values live in a small RGBA32F texture (one row per pooled sheet), so the
//    CPU uploads a few hundred floats per frame and the GPU rolls the digit strips.
//    Texel = (a, b, s, flags): flags = mode + 2·negative + 4·topPlace.
//      mode 0 (recalc): integer units a → b, every digit rolls the short way, staggered.
//      mode 1 (odometer): a = integer units, b = fraction; digits carry like a counter.
export const VS_DIGIT3D = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aUnit;     // [0, 1] x [0, 1]
layout(location = 1) in vec4 iRect;     // x, y, w, h in sheet space
layout(location = 2) in vec4 iSlot;     // x=value index, y=place, z=kind (0 digit, 1 sign), w=units place (digit) / show '+' (sign)
layout(location = 3) in vec4 iMeta;     // x=role, y=rowSeed, z=colSeed, w=alpha

uniform highp sampler2D uVals;
uniform int uSheetRow;
uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uGlow;
uniform float uFogStart;
uniform float uFogEnd;
uniform float uNearFade0;
uniform float uNearFade1;
uniform float uHue;
uniform float uBeatPhase;
uniform float uBeatTotal;
uniform float uBeatN;
uniform float uDrive;
uniform float uKick;
uniform float uBeatWave;
uniform vec3 uC0, uC1, uC2, uC3, uC4, uC5;

out vec2 vLocal;
out float vPos;
out vec2 vGlyph;
out vec3 vColor;
out float vAlpha;
out float vGlow;

${LINE_HELPERS}

void main() {
  vec4 tv = texelFetch(uVals, ivec2(int(iSlot.x + 0.5), uSheetRow), 0);
  int fl = int(tv.w + 0.5);
  int mode = fl & 1;
  bool neg = ((fl >> 1) & 1) == 1;
  int top = fl >> 2;
  int place = int(iSlot.y + 0.5);

  float show = 1.0;
  float pos = -1.0;
  float rolling = 0.0;
  vGlyph = vec2(0.0);
  if (iSlot.z < 0.5) {
    float p = 1.0;
    for (int i = 0; i < 8; i++) { if (i >= place) break; p *= 10.0; }
    bool lead = place > int(iSlot.w + 0.5);
    if (mode == 0) {
      float sj = clamp((tv.z - 0.06 * float(place)) / 0.6, 0.0, 1.0);
      sj = sj * sj * (3.0 - 2.0 * sj);
      float da = mod(floor((tv.x + 0.5) / p), 10.0);
      float db = mod(floor((tv.y + 0.5) / p), 10.0);
      float dd = db - da;
      if (dd > 5.0) dd -= 10.0;
      if (dd < -5.0) dd += 10.0;
      pos = mod(da + dd * sj + 10.0, 10.0);   // keep >= 0 (negative means "static glyph")
      rolling = abs(dd) > 0.5 ? 4.0 * sj * (1.0 - sj) : 0.0;
      if (lead) show = mix(step(p, tv.x + 0.5), step(p, tv.y + 0.5), sj);
    } else {
      float q = floor((tv.x + 0.5) / p);
      float carry = clamp((tv.x - q * p) + tv.y - (p - 1.0), 0.0, 1.0);
      pos = mod(q, 10.0) + carry;
      rolling = 4.0 * carry * (1.0 - carry);
      if (lead) show = clamp(tv.x + tv.y + 1.0 - p, 0.0, 1.0);
    }
  } else {
    // Sign sits just left of the highest digit; '+' only on signed columns.
    show = (place == top + 1 && (neg || iSlot.w > 0.5)) ? 1.0 : 0.0;
    vGlyph = vec2(neg ? 13.0 : 11.0, 0.0);
  }

  vec2 pos2 = iRect.xy + aUnit * iRect.zw;
  vec4 wp = uModel * vec4(pos2, 0.0, 1.0);
  vec3 vp = (uView * wp).xyz;
  float depth = -vp.z;
  if (depth < 0.05 || show < 0.003) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }
  gl_Position = uProj * vec4(vp, 1.0);

  float fogT = clamp((depth - uFogStart) / max(0.3, uFogEnd - uFogStart), 0.0, 1.0);
  float fog = (1.0 - fogT * fogT) * exp(-fogT * 1.4);
  float nearFade = smoothstep(uNearFade0, uNearFade1, depth);

  float wz = wp.z + uZOrigin;
  float hueP = uHue + wp.x * 0.45 + wp.y * 0.55 + wz * 0.22 + iMeta.z * 1.5;
  vec3 baseCol = roleColor(iMeta.x, hueP, uC0, uC1, uC2, uC3, uC4, uC5);
  float rowAct = step(0.84, h11(floor(iMeta.y * 64.0) * 0.13 + floor(uBeatN) * 1.17));
  float gate = smoothstep(0.06, 0.45, uDrive);
  float beatPulse = rowAct * exp(-uBeatPhase * 3.8) * gate * (0.65 + 0.35 * uKick) * uBeatWave;
  float boost = min(uPulseCap, beatPulse);

  vLocal = aUnit;
  vPos = pos;
  // Rolling digits glint: the cascade reads as a bright ripple through the column.
  vColor = baseCol * (0.9 + boost * 0.9 + rolling * 0.75) * bandGain(iMeta.x);
  vAlpha = iMeta.w * fog * nearFade * show * uGain * winShow(depth);
  vGlow = uGlow;
}
`

export const FS_DIGIT3D = `#version 300 es
precision highp float;
uniform sampler2D uAtlas;
in vec2 vLocal;
in float vPos;
in vec2 vGlyph;
in vec3 vColor;
in float vAlpha;
in float vGlow;
out vec4 o;

void main() {
  vec2 uv;
  float edge = 1.0;
  if (vPos < -0.5) {
    uv = (vGlyph + vec2(vLocal.x, 1.0 - vLocal.y)) / vec2(16.0, 6.0);
  } else {
    // Digit strip: digit n occupies [n, n+1]; a rising vPos scrolls the next digit up.
    float t = vPos + (1.0 - vLocal.y);
    float digit = mod(floor(t), 10.0);
    uv = vec2((digit + vLocal.x) / 16.0, (1.0 + fract(t)) / 6.0);
    edge = smoothstep(0.0, 0.14, vLocal.y) * (1.0 - smoothstep(0.86, 1.0, vLocal.y));
  }
  float sd = texture(uAtlas, uv).r;
  float w = clamp(fwidth(sd) * 0.9, 0.03, 0.2);
  float fill = smoothstep(0.5 - w, 0.5 + w, sd);
  float halo = smoothstep(0.22, 0.52, sd) * (0.22 + 0.26 * vGlow);
  float a = (fill * 0.95 + halo) * vAlpha * edge;
  if (a < 0.004) discard;
  vec3 col = vColor * (0.78 + 0.45 * fill);
  o = vec4(col * a, a);
}
`

// 6. Glitter in the air: small four-point stars at fixed places in the world. The field repeats
//    along the flight path, so a constant number of them is always in view.
export const SPARK_SPAN = 9
export const VS_SPARK = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aUnit;    // [-1, 1] x [-1, 1]
layout(location = 1) in vec4 iStar;    // x, y, place along the span (0..1), size
uniform mat4 uView, uProj;
uniform vec2 uRes;
uniform float uFly;                    // flight distance inside one span
uniform float uNearFade0, uNearFade1;
out vec2 vUV;
out float vLight;
${LINE_HELPERS}
void main() {
  float dist = mod(iStar.z * ${SPARK_SPAN}.0 - uFly, ${SPARK_SPAN}.0);
  vec4 vp = uView * vec4(iStar.xy, -dist, 1.0);
  float depth = -vp.z, light = depth < 0.1 ? 0.0 : twinkle(iStar.xyz, 0.30);
  if (light < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vLight = 0.0; return; }
  vec4 clip = uProj * vp;
  // Never smaller than a clean star, never larger than a sparkle.
  float px = clamp(iStar.w * uProj[1][1] * uRes.y * 0.5 / depth, uRes.y * 0.0050, uRes.y * 0.0190);
  gl_Position = vec4(clip.xy + aUnit * px / (uRes * 0.5) * clip.w, clip.z, clip.w);
  float far = 1.0 - smoothstep(${SPARK_SPAN}.0 * 0.45, ${SPARK_SPAN}.0 * 0.92, dist);
  vUV = aUnit;
  vLight = light * far * smoothstep(0.35, 1.1, depth);
}
`
export const FS_SPARK = `#version 300 es
precision highp float;
in vec2 vUV;
in float vLight;
uniform vec3 uSigCol;
out vec4 o;
void main() {
  vec2 q = abs(vUV);
  float r = length(q);
  float rays = exp(-q.x * 22.0) * exp(-q.y * 3.2) + exp(-q.y * 22.0) * exp(-q.x * 3.2);
  float a = (exp(-r * r * 26.0) * 1.6 + rays * 0.8) * smoothstep(1.0, 0.55, r) * vLight;
  o = vec4(uSigCol * a * 4.5, a);
}
`

const hash = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) }
const NO_BLING = {
  head: new Float32Array(4), amp: new Float32Array(4), share: new Float32Array(4), salt: new Float32Array(4),
  color: [0, 0, 0], glitter: 0, clock: 0, fogColor: [0, 0, 0], fogTint: 0,
}

// =====================================================================================
//  Fly3DContext — compiles & manages the shared 3D programs (lines, quads, glyphs,
//  rolling digits) + unit quad VBOs
// =====================================================================================
const ONE3 = [1, 1, 1]
/** Depth window that hides nothing. */
export const OPEN_WINDOW = [-2, -1, 1e5, 2e5]
/** Can anything between these distances ahead of the camera show in this frame's depth window? */
export const inWindow = (frame, near, far = near) => !frame.win || (far > frame.win[0] && near < frame.win[3])
export class Fly3DContext {
  constructor(gl) {
    this.gl = gl
    this.progLine = this.compile(VS_LINE3D, FS_LINE3D)
    // Two line programs. The knobs choose (lineLights below), never the music.
    this.litLine = this.progLine
    this.plainLine = this.compile(VS_LINE3D.replace('LIGHTS 1', 'LIGHTS 0'), FS_LINE3D.replace('LIGHTS 1', 'LIGHTS 0'))
    this.progQuad = this.compile(VS_QUAD3D, FS_QUAD3D)
    this.progGlyph = this.compile(VS_GLYPH3D, FS_GLYPH3D)
    this.progDigit = this.compile(VS_DIGIT3D, FS_DIGIT3D)
    this.progSpark = this.compile(VS_SPARK, FS_SPARK)
    gl.vertexAttrib3f(5, 0, 0, 0) // generic aSlide for VAOs without slide data

    // Unit quad for line segments: x in [0,1], y in [-1,1]
    this.lineQuadVbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineQuadVbo)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      0, -1,  1, -1,  1,  1,
      0, -1,  1,  1,  0,  1,
    ]), gl.STATIC_DRAW)

    // Unit quad [-1,1]x[-1,1] for pads/rings/cells
    this.centerQuadVbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.centerQuadVbo)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1,  1, -1,  1,  1,
      -1, -1,  1,  1, -1,  1,
    ]), gl.STATIC_DRAW)

    // Unit quad [0,1]x[0,1] for glyphs
    this.unitQuadVbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.unitQuadVbo)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      0, 0,  1, 0,  1, 1,
      0, 0,  1, 1,  0, 1,
    ]), gl.STATIC_DRAW)
    this.buildAir()
  }

  /** Stars and light streaks around the flight path. Fixed places, so every run looks the same. */
  buildAir() {
    const gl = this.gl, STARS = 420, STREAKS = 54
    const stars = new Float32Array(STARS * 4), lines = new Float32Array(STREAKS * 20)
    for (let i = 0; i < STARS; i++) {
      const a = hash(i * 1.31) * Math.PI * 2, r = 0.35 + 2.3 * Math.sqrt(hash(i * 2.17 + 5))
      stars.set([Math.cos(a) * r * 1.25, Math.sin(a) * r * 0.8, hash(i * 3.71 + 9), 0.010 + 0.016 * hash(i * 0.77 + 2)], i * 4)
    }
    for (let i = 0; i < STREAKS; i++) {
      const a = hash(i * 1.91 + 40) * Math.PI * 2, r = 0.75 + 1.5 * hash(i * 2.63 + 11), z = hash(i * 4.1 + 3) * SPARK_SPAN, len = 0.5 + 1.1 * hash(i * 0.9 + 6)
      // The same streak one span further on, so the field has no seam.
      for (let c = 0; c < 2; c++) {
        lines.set([Math.cos(a) * r * 1.2, Math.sin(a) * r * 0.85, -(z + c * SPARK_SPAN), Math.cos(a) * r * 1.2, Math.sin(a) * r * 0.85, -(z + c * SPARK_SPAN + len),
          0.0075, 0.9, 3, hash(i * 7.7)], (i * 2 + c) * 10)
      }
    }
    this.streaks = this.createLineVAO(lines)
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.centerQuadVbo)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, stars, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1)
    gl.bindVertexArray(null)
    this.stars = {vao, count: STARS}
    this.airModel = mat4Plane(0, 0, 0)
  }

  /**
   * Draw the stars and streaks. Always the same amount of work; only the light changes.
   * streakTravel: how far the streaks have run towards the camera on top of the flight (time only).
   */
  drawAir(frame, flyZ, streaks, streakTravel) {
    const gl = this.gl, wrap = x => x - Math.floor(x / SPARK_SPAN) * SPARK_SPAN
    this.bindCommon(this.progSpark, frame)
    gl.uniform1f(this.progSpark.u.uFly, wrap(flyZ))
    gl.bindVertexArray(this.stars.vao)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.stars.count)
    const {u} = this.plainLine
    this.bindCommon(this.plainLine, frame)
    gl.uniform1f(u.uAlphaMul, streaks)
    gl.uniform3fv(u.uC1, frame.bling.color)   // light, like the signals: the wash must not darken them
    this.airModel[14] = wrap(flyZ + streakTravel)
    gl.uniformMatrix4fv(u.uModel, false, this.airModel)
    gl.bindVertexArray(this.streaks.vao)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.streaks.count)
  }

  /** Line program for this frame: with signals and glints, or the plain one that costs nothing extra. */
  lineLights(on) { this.progLine = on ? this.litLine : this.plainLine }

  /** Signals on the next draws: path units per world unit, and brightness (0 = none). */
  signals(prog, scale, amount) { this.gl.uniform2f(prog.u.uSigK, scale, amount) }

  compile(vsSrc, fsSrc) {
    const gl = this.gl
    const mk = (type, src) => {
      const s = gl.createShader(type)
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(s))
      }
      return s
    }
    const p = gl.createProgram()
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vsSrc))
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fsSrc))
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(p))
    }
    const u = {}
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)
    for (let i = 0; i < n; i++) {
      const a = gl.getActiveUniform(p, i)
      u[a.name] = gl.getUniformLocation(p, a.name)
    }
    return {p, u}
  }

  /** Set the shared per-frame uniforms on a 3D program */
  bindCommon(prog, frame) {
    const gl = this.gl, u = prog.u
    gl.useProgram(prog.p)
    if (u.uView) gl.uniformMatrix4fv(u.uView, false, frame.view)
    if (u.uProj) gl.uniformMatrix4fv(u.uProj, false, frame.proj)
    if (u.uRes) gl.uniform2f(u.uRes, frame.w, frame.h)
    if (u.uLineWidth) gl.uniform1f(u.uLineWidth, frame.lineWidth)
    if (u.uGlow) gl.uniform1f(u.uGlow, frame.glow)
    if (u.uFogStart) gl.uniform1f(u.uFogStart, frame.fogStart)
    if (u.uFogEnd) gl.uniform1f(u.uFogEnd, frame.fogEnd)
    if (u.uNearFade0) gl.uniform1f(u.uNearFade0, frame.nearFade0)
    if (u.uNearFade1) gl.uniform1f(u.uNearFade1, frame.nearFade1)
    if (u.uHue) gl.uniform1f(u.uHue, frame.hue)
    if (u.uBeatPhase) gl.uniform1f(u.uBeatPhase, frame.beatPhase)
    if (u.uBeatTotal) gl.uniform1f(u.uBeatTotal, frame.beatTotal)
    if (u.uBeatN) gl.uniform1f(u.uBeatN, frame.beatN)
    if (u.uDrive) gl.uniform1f(u.uDrive, frame.drive)
    if (u.uKick) gl.uniform1f(u.uKick, frame.kick)
    if (u.uBeatWave) gl.uniform1f(u.uBeatWave, frame.beatWave)
    if (u.uPulseCap) gl.uniform1f(u.uPulseCap, frame.pulseCap)
    if (u.uZOrigin) gl.uniform1f(u.uZOrigin, frame.zOrigin || 0)
    if (u.uPartR) gl.uniform1f(u.uPartR, 0)   // radial slides off unless a world enables it
    if (u.uAlphaMul) gl.uniform1f(u.uAlphaMul, 1)
    if (u.uWin) gl.uniform4fv(u.uWin, frame.win || OPEN_WINDOW)
    if (u.uGain) gl.uniform1f(u.uGain, frame.gain ?? 1)
    if (u.uSoftJoin) gl.uniform1f(u.uSoftJoin, 0)
    if (u.uPen) gl.uniform2f(u.uPen, 0, 0)         // progressive drawing off
    if (u.uScroll) gl.uniform4f(u.uScroll, 0, 0, 0, 0) // scroll window off
    const b = frame.bling || NO_BLING
    if (u.uSigHead) gl.uniform4fv(u.uSigHead, b.head)
    if (u.uSigAmp) gl.uniform4fv(u.uSigAmp, b.amp)
    if (u.uSigShare) gl.uniform4fv(u.uSigShare, b.share)
    if (u.uSigSalt) gl.uniform4fv(u.uSigSalt, b.salt)
    if (u.uSigK) gl.uniform2f(u.uSigK, 1, 1)
    if (u.uSigCol) gl.uniform3fv(u.uSigCol, b.color)
    if (u.uGlit) gl.uniform2f(u.uGlit, b.glitter, b.clock)
    if (u.uFogTint) gl.uniform4f(u.uFogTint, b.fogColor[0], b.fogColor[1], b.fogColor[2], b.fogTint)
    if (u.uBands) { const b = frame.bands || ONE3; gl.uniform3f(u.uBands, b[0], b[1], b[2]) }
    const c = frame.colors
    if (u.uC0) gl.uniform3fv(u.uC0, c[0])
    if (u.uC1) gl.uniform3fv(u.uC1, c[1])
    if (u.uC2) gl.uniform3fv(u.uC2, c[2])
    if (u.uC3) gl.uniform3fv(u.uC3, c[3])
    if (u.uC4) gl.uniform3fv(u.uC4, c[4])
    if (u.uC5) gl.uniform3fv(u.uC5, c[5])
  }

  /** Create a VAO for a static buffer of instanced 3D line segments (stride = 10 floats) */
  createLineVAO(floatData, slideData = null, drawData = null, pathData = chainPaths(floatData)) {
    const gl = this.gl
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineQuadVbo)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.vertexAttribDivisor(0, 0)

    const vbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, floatData, gl.STATIC_DRAW)
    const stride = 10 * 4
    // aP0 (loc 1): 3 floats @ 0
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 0); gl.vertexAttribDivisor(1, 1)
    // aP1 (loc 2): 3 floats @ 12
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 12); gl.vertexAttribDivisor(2, 1)
    // aSize (loc 3): 2 floats @ 24
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, 24); gl.vertexAttribDivisor(3, 1)
    // aMeta (loc 4): 2 floats @ 32
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 2, gl.FLOAT, false, stride, 32); gl.vertexAttribDivisor(4, 1)

    // aSlide (loc 5): optional second buffer, 3 floats per instance
    let slideVbo = null
    if (slideData) {
      slideVbo = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, slideVbo)
      gl.bufferData(gl.ARRAY_BUFFER, slideData, gl.STATIC_DRAW)
      gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 3, gl.FLOAT, false, 12, 0); gl.vertexAttribDivisor(5, 1)
    } else {
      gl.disableVertexAttribArray(5)
    }
    const drawVbo = this.drawAttrib(7, 2, drawData)
    this.drawAttrib(8, 2, pathData)

    gl.bindVertexArray(null)
    return {vao, vbo, slideVbo, drawVbo, count: (floatData.length / 10) | 0}
  }

  /** Optional per-instance pen positions (see uPen) on the bound VAO */
  drawAttrib(loc, size, data) {
    if (!data) return null
    const gl = this.gl
    const vbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(loc, 1)
    return vbo
  }

  /** Create a VAO for instanced 3D oriented quads (stride = 10 floats) */
  createQuadVAO(floatData, drawData = null) {
    const gl = this.gl
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.centerQuadVbo)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.vertexAttribDivisor(0, 0)

    const vbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, floatData, gl.STATIC_DRAW)
    const stride = 10 * 4
    // iPos (loc 1): 3 floats @ 0
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 0); gl.vertexAttribDivisor(1, 1)
    // iSizeAng (loc 2): 3 floats @ 12
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 12); gl.vertexAttribDivisor(2, 1)
    // iMeta (loc 3): 4 floats @ 24
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 24); gl.vertexAttribDivisor(3, 1)
    const drawVbo = this.drawAttrib(4, 1, drawData)

    gl.bindVertexArray(null)
    return {vao, vbo, drawVbo, count: (floatData.length / 10) | 0}
  }

  /** Create a VAO for instanced 3D SDF glyphs (stride = 12 floats) */
  createGlyphVAO(floatData, drawData = null) {
    const gl = this.gl
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.unitQuadVbo)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.vertexAttribDivisor(0, 0)

    const vbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, floatData, gl.STATIC_DRAW)
    const stride = 12 * 4
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 0); gl.vertexAttribDivisor(1, 1)
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 16); gl.vertexAttribDivisor(2, 1)
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 32); gl.vertexAttribDivisor(3, 1)
    const drawVbo = this.drawAttrib(4, 1, drawData)

    gl.bindVertexArray(null)
    return {vao, vbo, drawVbo, count: (floatData.length / 12) | 0}
  }

  destroyVAO(obj) {
    if (!obj) return
    const gl = this.gl
    if (obj.vao) gl.deleteVertexArray(obj.vao)
    if (obj.vbo) gl.deleteBuffer(obj.vbo)
  }
}
