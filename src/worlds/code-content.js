// =====================================================================================
//  CODE CONTENT — the files, diffs and terminal output shown by the Code world.
//  The JS and GLSL panes are excerpts of Psy-CAD's own source (some lines re-wrapped to fit).
//  The flight computer firmware, its diff, build log and fault trace are written for this
//  world. ASCII only, at most COLS characters per line.
//    kind 'type': typed character by character · 'term' / 'diff': appears line by line
// =====================================================================================
export const COLS = 57
const R = String.raw

export const DOCS = [
  {name: 'flight_loop.c', lang: 'c', kind: 'type', info: 'C11  STM32H7  400 Hz', text: R`#include "imu.h"
#include "pid.h"
#include "recovery.h"

#define LOOP_HZ     400u
#define DT          (1.0f / LOOP_HZ)
#define LIFTOFF_G   3.0f
#define TVC_MAX_RAD 0.122f   /* 7 deg gimbal stop */

typedef enum {
    PAD, BOOST, COAST, APOGEE, DROGUE, MAIN, LANDED
} phase_t;

static volatile bool tick;
static phase_t phase = PAD;
static pid_ctl_t pitch, yaw;

/* 400 Hz control tick, highest priority after the IMU */
void TIM2_IRQHandler(void)
{
    TIM2->SR = ~TIM_SR_UIF;
    tick = true;
}

static void control_step(const state_t *s)
{
    float up = pid_step(&pitch, 0.0f, s->pitch, DT);
    float uy = pid_step(&yaw, 0.0f, s->yaw, DT);

    tvc_write(clampf(up, -TVC_MAX_RAD, TVC_MAX_RAD),
              clampf(uy, -TVC_MAX_RAD, TVC_MAX_RAD));
}

int main(void)
{
    state_t s = {0};

    board_init();
    imu_init(IMU_RANGE_16G, IMU_ODR_1600);
    pid_init(&pitch, 0.82f, 0.10f, 0.21f);
    pid_init(&yaw, 0.82f, 0.10f, 0.21f);

    for (;;) {
        if (!tick) { __WFI(); continue; }
        tick = false;

        imu_sample_t m;
        if (!imu_read(&m)) { fault(E_IMU); continue; }
        ahrs_update(&s, &m, DT);

        switch (phase) {
        case PAD:
            if (s.accel_g > LIFTOFF_G) phase = BOOST;
            break;
        case BOOST:
            control_step(&s);
            if (s.accel_g < 0.0f) phase = COAST;
            break;
        case COAST:
            if (s.vel_z <= 0.0f) phase = APOGEE;
            break;
        case APOGEE:
            fire_drogue();
            phase = DROGUE;
            break;
        default:
            recovery_step(&s, &phase);
        }
        iwdg_kick();
    }
}`},
  {name: 'line3d.vert', lang: 'glsl', kind: 'type', info: 'GLSL ES 3.00', text: R`// Radial shift that moves a part out of the corridor.
// Parts beside the axis move rigidly; parts that span
// the axis open like an iris.
vec2 partShift(vec3 p, float prox) {
  float need = max(0.0, uPartR * 1.08 - aPart.x);
  if (need <= 0.0 || prox <= 0.0) return vec2(0.0);
  float cr = length(aExplode.xy);
  vec2 cdir = cr > 1e-4 ? aExplode.xy / cr
                      : vec2(cos(aPart.z), sin(aPart.z));
  float r = length(p.xy);
  vec2 vdir = r > 1e-4 ? p.xy / r : cdir;
  vec2 rigid = cdir * need;
  vec2 iris = vdir * uPartR * 1.08
            * max(0.0, 1.0 - r / max(1e-3, uPartShell));
  return mix(rigid, iris, aPart.y) * prox * uPart;
}

// Closest approach of a segment to the model z axis.
float axisDist(vec2 a, vec2 b) {
  vec2 d = b - a;
  float t = clamp(-dot(a, d) / max(1e-8, dot(d, d)),
                  0.0, 1.0);
  return length(a + d * t);
}

void main() {
  vec3 ex = aExplode * uExplode;
  vec3 p0 = aP0 + ex;
  vec3 p1 = aP1 + ex;

  vec4 wp0 = uModel * vec4(p0, 1.0);
  vec4 wp1 = uModel * vec4(p1, 1.0);
  vec3 v0 = (uView * wp0).xyz;
  vec3 v1 = (uView * wp1).xyz;

  // Clip segment against near plane (d = -v.z)
  const float NEAR_CLIP = 0.06;
  float d0 = -v0.z;
  float d1 = -v1.z;
  if (d0 < NEAR_CLIP && d1 < NEAR_CLIP) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }

  // Perspective-scaled razor-sharp pixel width
  float projPx = (aSize.x * uProj[1][1] * uRes.y * 0.5)
               / max(0.18, depth);
  float corePx = clamp(max(0.65, projPx) * uLineWidth,
                       0.55, 4.5);
  float haloPx = corePx * (1.1 + uGlow * 0.55) + 0.65;
}`},
  {name: 'node src/build.mjs', lang: 'term', kind: 'term', info: 'zsh  psy-cad', text: R`$ node src/build.mjs
index.html 0.21 MB; bundle 181 kB
  lazy data: mech-fenrir.bin=930.2kB, wren-v.bin=412.1kB

$ node tools/test-features.mjs
ok   A-weight at 1 kHz is 0 dB
ok   A-weight ducks 100 Hz by ~19 dB
ok   K-weight: 1 kHz sine near -3 LUFS, 30 Hz ducked
ok   centroid tracks brightness
ok   A-weighted level follows gain (+20 dB)
ok   major section reads A major
ok   minor section reads A minor
ok   valence lower in the minor section
ok   8 band levels are normalized
ok   calm A minor: key detected
ok   energetic C major: key detected
ok   bright D major: key detected
ok   dark F# minor: key detected
ok   styles use most of the arc (spread >= 55 deg)
ok   hue moves smoothly (< 1 deg per 60 Hz frame)
ok   mood targets stay in the arc at every extreme
ok   target map reaches both ends of the arc
ok   gamut clipping keeps the arc end hues
ok   attack rises within 80 ms
ok   spring settles without overshoot

all passed

$ cmake --build build --target fcu -j8
[  8%] Building C object fcu/imu.c.obj
[ 16%] Building C object fcu/ahrs.c.obj
[ 25%] Building C object fcu/pid.c.obj
[ 33%] Building C object fcu/recovery.c.obj
recovery.c:88:15: warning: unused variable 't_main'
[ 58%] Building C object fcu/telemetry.c.obj
[ 75%] Building C object fcu/flight_loop.c.obj
[ 91%] Linking C executable fcu.elf
   text    data     bss     dec     hex filename
  48216     612    9340   58168    e338 fcu.elf
[100%] Built target fcu`},
  {name: 'glyph-atlas.js', lang: 'js', kind: 'type', info: 'JavaScript  ES2022', text: R`// Exact linear-time 1D squared distance transform
// (Felzenszwalb and Huttenlocher)
function edt1d(f, n, v, z, out) {
  let k = 0
  v[0] = 0
  z[0] = -1e20
  z[1] = 1e20
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k]))
          / (2 * q - 2 * v[k])
    while (s <= z[k]) {
      k--
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k]))
        / (2 * q - 2 * v[k])
    }
    k++
    v[k] = q
    z[k] = s
    z[k + 1] = 1e20
  }
  k = 0
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++
    const d = q - v[k]
    out[q] = d * d + f[v[k]]
  }
}

function edt2d(grid, w, h) {
  const maxDim = Math.max(w, h)
  const f = new Float32Array(maxDim)
  const d = new Float32Array(maxDim)
  const v = new Int32Array(maxDim)
  const z = new Float32Array(maxDim + 1)

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x]
    edt1d(f, h, v, z, d)
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y]
  }
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) f[x] = grid[row + x]
    edt1d(f, w, v, z, d)
    for (let x = 0; x < w; x++) {
      grid[row + x] = Math.sqrt(d[x])
    }
  }
}`},
  {name: 'pid.c.diff', lang: 'diff', kind: 'diff', info: 'git diff  +19 -9', text: R`diff --git a/fcu/pid.c b/fcu/pid.c
index 4f1c2ab..9be07d3 100644
--- a/fcu/pid.c
+++ b/fcu/pid.c
@@ -12,18 +12,26 @@ void pid_init(pid_ctl_t *c, ...)
 float pid_step(pid_ctl_t *c, float sp, float pv,
                float dt)
 {
     const float err = sp - pv;
-    c->integ += err * dt;
-    const float d = (err - c->prev_err) / dt;
-    c->prev_err = err;
+
+    /* Derivative on measurement: no setpoint kick */
+    const float raw = (c->prev_pv - pv) / dt;
+    c->d += c->alpha * (raw - c->d);
+    c->prev_pv = pv;
+
+    float u = c->kp * err + c->kd * c->d + c->integ;
+    const float out = clampf(u, c->lo, c->hi);

-    return c->kp * err + c->ki * c->integ + c->kd * d;
+    /* Anti-windup: integrate only while unsaturated */
+    if (u == out || (u > out) != (err > 0.0f))
+        c->integ += c->ki * err * dt;
+
+    return out;
 }
@@ -41,8 +49,11 @@ void pid_reset(pid_ctl_t *c)
 {
     c->integ = 0.0f;
-    c->prev_err = 0.0f;
+    c->prev_pv = 0.0f;
+    c->d = 0.0f;
 }
diff --git a/fcu/imu.c b/fcu/imu.c
index 77aa310..c20d9e4 100644
--- a/fcu/imu.c
+++ b/fcu/imu.c
@@ -58,9 +58,11 @@ bool imu_read(imu_sample_t *m)
     uint8_t raw[12];
-    spi_read(IMU_CS, REG_ACCEL, raw, 12);
-    HAL_Delay(1);
+    if (!spi_dma_read(IMU_CS, REG_ACCEL, raw, 12))
+        return false;
+    m->t_us = micros();
     m->ax = be16(&raw[0]) * ACCEL_LSB;
     m->ay = be16(&raw[2]) * ACCEL_LSB;
     m->az = be16(&raw[4]) * ACCEL_LSB;`},
  {name: 'imu.c', lang: 'c', kind: 'type', info: 'C11  SPI DMA  1600 Hz', text: R`#include "imu.h"

#define REG_WHO_AM_I  0x75u
#define WHO_AM_I_OK   0x47u
#define ACCEL_LSB     (16.0f / 32768.0f)       /* g */
#define GYRO_LSB      (2000.0f / 32768.0f)     /* dps */
#define DEG2RAD       0.01745329252f

static inline int16_t be16(const uint8_t *p)
{
    return (int16_t)((p[0] << 8) | p[1]);
}

/* Mahony filter: gravity corrects the slow gyro drift */
void ahrs_update(state_t *s, const imu_sample_t *m,
                 float dt)
{
    float gx = m->gx * DEG2RAD - s->bias.x;
    float gy = m->gy * DEG2RAD - s->bias.y;
    float gz = m->gz * DEG2RAD - s->bias.z;

    const float g = sqrtf(m->ax * m->ax + m->ay * m->ay
                        + m->az * m->az);

    /* Trust the accelerometer only near 1 g */
    if (fabsf(g - 1.0f) < 0.15f) {
        const vec3_t v = quat_gravity(&s->q);
        const float ex = (m->ay * v.z - m->az * v.y) / g;
        const float ey = (m->az * v.x - m->ax * v.z) / g;
        const float ez = (m->ax * v.y - m->ay * v.x) / g;

        s->bias.x -= KI * ex * dt;
        s->bias.y -= KI * ey * dt;
        s->bias.z -= KI * ez * dt;
        gx += KP * ex;
        gy += KP * ey;
        gz += KP * ez;
    }

    quat_integrate(&s->q, gx, gy, gz, 0.5f * dt);
    quat_normalize(&s->q);
    s->pitch = quat_pitch(&s->q);
    s->yaw = quat_yaw(&s->q);
    s->accel_g = m->az;
}`},
  {name: 'composite.frag', lang: 'glsl', kind: 'type', info: 'GLSL ES 3.00', text: R`uniform sampler2D uFb, uB1, uB2;
uniform float uChroma, uExposure, uSaturation, uBloom;
uniform vec3 uFringeA, uFringeB;

// Single tone map. Mostly hue-preserving, so saturated
// neon stays saturated where lines pile up.
vec3 toneMap(vec3 x) {
  float m = max(max(x.r, x.g), x.b);
  vec3 hue = x * ((1. - exp(-m)) / max(m, 1e-5));
  vec3 per = 1. - exp(-x);
  return mix(hue, per, .22);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes, c = uv - .5;
  float r2 = dot(c, c);
  float ch = uChroma * (.0022 + .012 * r2);
  vec2 off = normalize(c + 1e-5) * ch;
  const vec3 LW = vec3(.2126, .7152, .0722);

  vec3 col = texture(uFb, uv).rgb;
  float lc = dot(col, LW);
  float la = dot(texture(uFb, uv + off).rgb, LW);
  float lb = dot(texture(uFb, uv - off).rgb, LW);
  col += (max(la - lc, 0.) * uFringeA
        + max(lb - lc, 0.) * uFringeB) * .85;

  // Bloom comes from geometry, so black stays black
  vec3 bl = texture(uB1, uv).rgb
          + texture(uB2, uv).rgb * 1.05;
  col += bl * (1. + .22 * uHalo) * uBloom;
  col = toneMap(col * uExposure);

  // Hue-preserving saturation: no channel goes negative
  float lum = dot(col, LW);
  vec3 dv = col - lum;
  float mn = min(min(dv.r, dv.g), dv.b);
  float sat = mn < 0.
    ? min(uSaturation, lum / max(-mn, 1e-5))
    : uSaturation;
  o = vec4(clamp(lum + dv * sat, 0., 1.), 1.);
}`},
  {name: 'ctest --output-on-failure', lang: 'term', kind: 'term', info: 'zsh  fcu', text: R`$ ctest --test-dir build --output-on-failure
      Start  1: pid_step_response
 1/9  Test  #1: pid_step_response ......... Passed 0.02 s
      Start  2: pid_antiwindup
 2/9  Test  #2: pid_antiwindup ............ Passed 0.02 s
      Start  3: ahrs_static
 3/9  Test  #3: ahrs_static ............... Passed 0.11 s
      Start  4: ahrs_boost_reject
 4/9  Test  #4: ahrs_boost_reject ......... Passed 0.14 s
      Start  5: apogee_detect
 5/9  Test  #5: apogee_detect ............. FAILED 0.09 s

test_apogee.c:61: error: assertion failed
  expected phase == APOGEE at t = 21.40 s
  actual   phase == COAST

#0  0x08004c1e in assert_fail (expr=...) at unity.c:214
#1  0x08001f92 in test_apogee () at test_apogee.c:61
#2  0x08002a10 in run_case (tc=...) at runner.c:38
#3  0x08002b44 in main () at runner.c:72

      Start  6: drogue_interlock
 6/9  Test  #6: drogue_interlock .......... Passed 0.03 s
89% tests passed, 1 tests failed out of 9

$ git commit -am "Filter baro before apogee vote"
[recovery 9be07d3] Filter baro before apogee vote
 2 files changed, 27 insertions(+), 11 deletions(-)

$ ctest --test-dir build
 5/9  Test  #5: apogee_detect ............. Passed 0.09 s
 6/9  Test  #6: drogue_interlock .......... Passed 0.03 s
 7/9  Test  #7: main_deploy_altitude ...... Passed 0.04 s
 8/9  Test  #8: telemetry_crc ............. Passed 0.01 s
 9/9  Test  #9: watchdog_recovery ......... Passed 0.21 s

100% tests passed, 0 tests failed out of 9`},
  {name: 'fly3d.js', lang: 'js', kind: 'type', info: 'JavaScript  ES2022', text: R`export function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0]
  let zy = eye[1] - target[1]
  let zz = eye[2] - target[2]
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

  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ])
}

/** Inflate a 'PSYZ' container made by tools/bake-* */
export function unpackPsyz(arrayBuffer) {
  const u8 = new Uint8Array(arrayBuffer)
  if (u8.length < 12 || u8[0] !== 80 || u8[1] !== 83) {
    throw new Error('Invalid PSYZ binary header')
  }
  const dv = new DataView(arrayBuffer)
  const rawLen = dv.getUint32(4, true)
  const payload = u8.subarray(12)
  const zlib = payload[0] === 0x78
  const inflate = zlib ? unzlibSync : inflateSync
  const out = inflate(payload, new Uint8Array(rawLen))
  return out.buffer.slice(out.byteOffset,
    out.byteOffset + out.byteLength)
}`},
]

// ---- Syntax colouring ---------------------------------------------------------------
// Tokens carry [text, line role of the shared shader, alpha].
export const TOK = {
  plain: [6, 0.88], punct: [0, 0.8], keyword: [3, 1], type: [4, 1], func: [4, 0.95],
  string: [1, 1], number: [1, 1], comment: [5, 0.55],
  add: [1, 1], del: [4, 0.85], hunk: [3, 0.95], ok: [1, 1], error: [4, 1], warn: [3, 1], dim: [5, 0.7],
}
const KEYWORDS = {
  js: 'const let var function return for while if else new throw export import from of in class async await true false null undefined',
  c: 'static const volatile void int float bool return if else for while switch case default break continue typedef enum struct inline true false',
  glsl: 'uniform const in out return if else for void discard highp precision struct',
}
const TYPES = {
  js: 'Math Float32Array Int32Array Uint8Array DataView Error Map Set',
  c: 'uint8_t int16_t uint32_t phase_t state_t imu_sample_t pid_ctl_t vec3_t PAD BOOST COAST APOGEE DROGUE MAIN LANDED',
  glsl: 'vec2 vec3 vec4 mat2 mat4 float int bool sampler2D',
}
const SETS = Object.fromEntries(Object.keys(KEYWORDS).map(l => [l, {k: new Set(KEYWORDS[l].split(' ')), t: new Set(TYPES[l].split(' '))}]))
const LEX = /(\/\/.*|\/\*.*?(?:\*\/|$))|("[^"]*"|'[^']*')|(#\w+)|(\b0x[0-9a-fA-F]+u?|\b\d+\.?\d*(?:e[+-]?\d+)?[fu]?|\.\d+)|([A-Za-z_]\w*)|(\s+)|(.)/g

/** Colour one line. Returns {tokens: [[text, role, alpha], ...], band: role | null}. */
export function colourLine(line, lang) {
  const tok = (s, k) => [s, ...TOK[k]]
  if (lang === 'diff') {
    if (/^(diff|index|---|\+\+\+)/.test(line)) return {tokens: [tok(line, 'dim')], band: null}
    const m = /^(@@.*@@)(.*)$/.exec(line)
    if (m) return {tokens: [tok(m[1], 'hunk'), tok(m[2], 'dim')], band: null}
    if (line[0] === '+') return {tokens: [tok(line, 'add')], band: TOK.add[0]}
    if (line[0] === '-') return {tokens: [tok(line, 'del')], band: TOK.del[0]}
    return colourLine(line, 'c')
  }
  if (lang === 'term') {
    if (line[0] === '$') return {tokens: [tok('$', 'keyword'), tok(line.slice(1), 'plain')], band: null}
    if (/error|FAILED|, [1-9]\d* tests failed/.test(line)) return {tokens: [tok(line, 'error')], band: TOK.error[0]}
    if (/warning/.test(line)) return {tokens: [tok(line, 'warn')], band: TOK.warn[0]}
    if (/^(all passed|100%|\[100%\])/.test(line)) return {tokens: [tok(line, 'ok')], band: TOK.ok[0]}
    const m = /^(ok|\[ *\d+%\]|#\d)(.*)$/.exec(line) || /^(.* )(Passed)( .*)$/.exec(line)
    if (m && m[3]) return {tokens: [tok(m[1], 'dim'), tok(m[2], 'ok'), tok(m[3], 'dim')], band: null}
    if (m) return {tokens: [tok(m[1], line[0] === '#' ? 'warn' : 'ok'), tok(m[2], 'plain')], band: null}
    return {tokens: [tok(line, 'dim')], band: null}
  }
  const {k, t} = SETS[lang], tokens = []
  LEX.lastIndex = 0
  for (let m; (m = LEX.exec(line));) {
    const [s, com, str, pre, num, id, ws] = m
    const kind = com ? 'comment' : str ? 'string' : pre ? 'keyword' : num ? 'number'
      : id ? (k.has(id) ? 'keyword' : t.has(id) ? 'type' : line[LEX.lastIndex] === '(' ? 'func' : 'plain') : ws ? 'plain' : 'punct'
    tokens.push(tok(s, kind))
  }
  return {tokens, band: null}
}
