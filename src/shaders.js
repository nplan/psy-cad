// =====================================================================================
//  SHADERS — fullscreen post chain: feedback trails, bloom, final grade. (The 3D world
//  programs live in fly3d.js.)
//  The CAD is never bent: only rigid translate / rotate / uniform scale / planar 3D
//  camera, colour, glow, opacity and line highlights.
// =====================================================================================
export const VS = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`

const COMMON = `#version 300 es
precision highp float;
#define PI 3.14159265
#define TAU 6.2831853
out vec4 o;
uniform vec2 uRes;
float h11(float x){ return fract(sin(x*127.1)*43758.5453); }
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
// Source textures may be larger than the part in use (see scene.js). r.xy scales a 0..1
// position onto that part, r.zw is its last texel centre. At full scale both do nothing.
vec4 tap(sampler2D t, vec2 p, vec4 r){ return texture(t, min(p, r.zw)); }
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }
`

export const FS_TRAIL = COMMON + `
uniform sampler2D uCur, uPrev; uniform vec4 uCurR, uPrevR;
uniform float uDecay, uTrailShift, uIntensity, uBoardFade, uSoftCap;
// Trail tint: fading echoes drift toward one colour picked on the indigo-to-pink arc
// (CPU side), keeping their brightness. Replaces the old .brg channel rotation that
// walked trails through red/green/cyan.
uniform vec3 uTrailTint;
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 cur = tap(uCur, uv * uCurR.xy, uCurR).rgb;
  // Stays linear HDR: the only tone map is in FS_COMP, so dense lines keep their
  // contrast instead of being compressed twice toward grey. uSoftCap is only set
  // when the GPU has no float render targets (RGBA8 would clip at 1.0).
  if (uSoftCap > 0.5) {
    float lum = dot(cur, vec3(0.2126, 0.7152, 0.0722));
    if (lum > 1e-4) cur *= (lum / (1.0 + lum * 0.78)) / lum;
  }
  // Background stays pure black: no ambient centre glow.
  cur *= uIntensity * uBoardFade;
  vec3 prev = tap(uPrev, uv * uPrevR.xy, uPrevR).rgb * uDecay;
  const vec3 LW = vec3(0.2126, 0.7152, 0.0722);
  vec3 tinted = uTrailTint * (dot(prev, LW) / max(dot(uTrailTint, LW), 1e-3));
  prev = mix(prev, tinted, uTrailShift);
  o = vec4(max(cur, prev), 1.0);
}`

export const FS_BRIGHT = COMMON + `
uniform sampler2D uSrc; uniform vec4 uSrcR; uniform vec2 uTexel; uniform float uThr;
void main(){ vec2 uv = gl_FragCoord.xy/uRes * uSrcR.xy;
  vec3 c = .25*(tap(uSrc, uv+uTexel*vec2(-1,-1), uSrcR).rgb + tap(uSrc, uv+uTexel*vec2(1,-1), uSrcR).rgb + tap(uSrc, uv+uTexel*vec2(-1,1), uSrcR).rgb + tap(uSrc, uv+uTexel*vec2(1,1), uSrcR).rgb);
  // The feedback buffer is linear HDR now; gently compress (hue-preserving) so piled-up
  // lines feed the bloom about as much as before instead of washing the frame out.
  c /= 1. + max(max(c.r, c.g), c.b) * .6;
  o = vec4(max(c-uThr, 0.), 1.); }`

export const FS_BLUR = COMMON + `
uniform sampler2D uSrc; uniform vec4 uSrcR; uniform vec2 uDir;
void main(){ vec2 uv = gl_FragCoord.xy/uRes * uSrcR.xy;
  vec3 c = tap(uSrc, uv, uSrcR).rgb*.2270270;
  c += (tap(uSrc, uv+uDir*1.3846154, uSrcR).rgb + tap(uSrc, uv-uDir*1.3846154, uSrcR).rgb)*.3162162;
  c += (tap(uSrc, uv+uDir*3.2307692, uSrcR).rgb + tap(uSrc, uv-uDir*3.2307692, uSrcR).rgb)*.0702703;
  o = vec4(c, 1.); }`

// Fog (src/bling.js), drawn at 1/8 size. The far end of the flight path is where the depth is,
// so the haze sits around that point and thins out to nothing before the edges. The noise is
// sampled by direction and depth, so the clouds come closer with the flight.
export const FS_FOG = COMMON + `
uniform vec2 uCentre; uniform float uAspect, uFogZ, uFogAmt; uniform vec3 uFogA, uFogB;
float h31(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7)))*43758.5453); }
float noise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  i.z = mod(i.z, 64.); float z1 = mod(i.z + 1., 64.);
  vec4 a = vec4(h31(i), h31(i+vec3(1,0,0)), h31(i+vec3(0,1,0)), h31(i+vec3(1,1,0)));
  i.z = z1;
  vec4 b = vec4(h31(i), h31(i+vec3(1,0,0)), h31(i+vec3(0,1,0)), h31(i+vec3(1,1,0)));
  vec4 m = mix(a, b, f.z);
  return mix(mix(m.x, m.y, f.x), mix(m.z, m.w, f.x), f.y);
}
void main(){
  vec2 q = (gl_FragCoord.xy / uRes - uCentre) * vec2(uAspect, 1.);
  float r = length(q);
  vec3 p = vec3(q / (r + .22) * 1.7 + 20., log(r + .12) * 1.6 - uFogZ);
  float n = noise(p) * .65 + noise(vec3(p.xy * 2.1, p.z * 2.)) * .35;
  float depth = exp(-r * 1.7) * smoothstep(1.15, .25, r);
  o = vec4(mix(uFogA, uFogB, n) * (depth * smoothstep(.22, .85, n) * uFogAmt), 1.);
}`

export const FS_COMP = COMMON + `
uniform sampler2D uFb, uB1, uB2, uB3; uniform vec4 uFbR, uB1R, uB2R, uB3R;
// Club haze: a very wide blur of the lit lines themselves. 0 (Mood) is off. It has no
// ambient term, so space with no light near it stays pure black.
uniform float uHaze;
// Bling: fog picture and its on/off, softened copy of the frame and how much of it to use.
uniform sampler2D uFogTex, uSoft; uniform vec4 uFogTexR, uSoftR;
uniform float uFogOn, uBlur;
uniform float uChroma, uExposure, uSaturation, uTime, uGlitch, uHalo, uBloom, uGrain, uVignette;
// Colour fringe ends, both on the joyful arc (indigo side / pink side). The fringe is
// luminance-only and tinted with these, so it never adds red, green or cyan edges.
uniform vec3 uFringeA, uFringeB;

// Single tone map. Mostly hue-preserving (compress the brightest channel, scale the
// others with it) so saturated neon stays saturated where lines pile up, with a
// little per-channel roll-off mixed in so the hottest cores still glow toward white.
vec3 toneMap(vec3 x){
  float m = max(max(x.r, x.g), x.b);
  vec3 hue = x * ((1. - exp(-m)) / max(m, 1e-5));
  vec3 per = 1. - exp(-x);
  return mix(hue, per, .22);
}

void main(){
  vec2 uv = gl_FragCoord.xy / uRes, c = uv - .5;
  float r2 = dot(c, c);
  float ch = uChroma * (.0022 + .012 * r2);
  vec2 off = normalize(c + 1e-5) * ch;
  const vec3 LW = vec3(.2126, .7152, .0722);
  vec2 fuv = uv * uFbR.xy; off *= uFbR.xy;
  vec3 col = tap(uFb, fuv, uFbR).rgb;
  if (uChroma > .001) {
    float lc = dot(col, LW);
    float la = dot(tap(uFb, fuv + off, uFbR).rgb, LW);
    float lb = dot(tap(uFb, fuv - off, uFbR).rgb, LW);
    col += (max(la - lc, 0.) * uFringeA + max(lb - lc, 0.) * uFringeB) * .85;
  }
  if (uBlur > .0005) {
    // Soft focus: sharp in the middle, softer towards the edges, where things pass the lens.
    float edge = smoothstep(.17, .60, length(c * vec2(1.05, .95)));
    col = mix(col, tap(uSoft, uv * uSoftR.xy, uSoftR).rgb, min(.92, uBlur * edge));
  }
  vec3 bl = tap(uB1, uv * uB1R.xy, uB1R).rgb + tap(uB2, uv * uB2R.xy, uB2R).rgb * 1.05;
  // Beat halo: a soft, rate-limited bloom swell around lit lines only. Bloom comes
  // from geometry, so black stays black and the frame never flashes as a whole.
  col += bl * (1. + .22 * uHalo) * uBloom;
  if (uHaze > .001) {
    // Levels off over dense copper, where it would otherwise flood the frame and bury the lines.
    vec3 hz = tap(uB3, uv * uB3R.xy, uB3R).rgb * uHaze;
    col += hz / (1. + 1.6 * max(max(hz.r, hz.g), hz.b));
  }
  if (uFogOn > .5) {
    vec3 fog = tap(uFogTex, uv * uFogTexR.xy, uFogTexR).rgb;
    // Dither in proportion to the fog: no banding, and black stays black.
    col += fog * (.9 + .2 * h21(gl_FragCoord.xy));
  }
  if (uGlitch > .05) col *= 1. + uGlitch * .45;
  col = toneMap(col * uExposure);
  float lum = dot(col, LW);
  // Hue-preserving saturation: limit the boost so no channel goes negative (a clipped
  // channel would twist violet toward blue or pink toward red).
  vec3 dv = col - lum;
  float mn = min(min(dv.r, dv.g), dv.b);
  float sat = mn < 0. ? min(uSaturation, lum / max(-mn, 1e-5)) : uSaturation;
  col = lum + dv * sat;
  float vig = smoothstep(1.25, .26, length(c * vec2(1., 1.08)) * 1.12);
  col *= mix(1., vig, uVignette);
  // Fine grain on lit pixels only, so empty space stays pure black.
  float lit = smoothstep(.0, .08, lum);
  col += (h21(gl_FragCoord.xy + fract(uTime * 9.) * 91.) - .5) * .045 * uGrain * lit;
  o = vec4(clamp(col, 0., 1.), 1.);
}`
