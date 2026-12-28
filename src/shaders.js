// =====================================================================================
//  SHADERS — unified rigid-transform CAD visualizer, feedback, bloom, final grade.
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
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }
`

export const FS_SCENE = COMMON + `
uniform float uTime, uBeat, uBeatN, uBass, uMid, uHigh, uKick, uEnergy, uGlitch;
uniform float uFillLod, uHollow, uDecay, uTrailShift, uHue, uAspect, uIntensity, uBoardFade;
uniform float uDrive, uIdleMotion, uInners;
uniform float uViewScale, uCamYaw, uCamTilt, uCamDist;
uniform float uLayerSep, uPeelAmt, uPeelActive, uPeelDim;
uniform float uPulseStrength, uPulseSpeed, uPulseWidth, uNetFlash, uSparkle;
uniform float uSweepStrength, uSweepPos, uSweepWidth;
uniform float uFlicker;
uniform vec2 uFocus, uPar, uSweepDir;
uniform vec4 uShow0, uShow1;      // top, bottom, inner, silk | drill, outline, pours, pads
uniform vec3 uCTopA, uCTopB, uCBotA, uCBotB, uCInA, uCInB, uCPad, uCVia, uCSilk, uCEdge;
uniform sampler2D uC0, uC1, uC2, uC3, uC4, uF, uN, uPrev;

float insideB(vec2 b){
  vec2 e = min(b, vec2(uAspect, 1.) - b);
  return smoothstep(-.002, .004, min(e.x, e.y));
}
vec4 T(sampler2D s, vec2 b){ return texture(s, vec2(b.x / uAspect, 1. - b.y)); }
vec4 hollow(sampler2D s, vec2 b){
  if (uHollow < .01) return vec4(1.);
  vec4 v = textureLod(s, vec2(b.x / uAspect, 1. - b.y), uFillLod);
  return 1. - uHollow * .88 * smoothstep(.62, .95, v);
}

float hueAt(vec2 b){ return .5 + .5 * sin(uHue + b.x * 2.3 + b.y * 3.1); }
float driveGate(){ return smoothstep(.08, .48, uDrive); }

float netFlash(float id, float salt){
  if (uNetFlash < .005) return 0.;
  float prob = clamp((.03 + .07 * uKick) * uNetFlash, 0., .55);
  float pick = step(h11(floor(id * 997.) * .0137 + floor(uBeatN) * 1.37 + salt), prob);
  return pick * exp(-uBeat * 3.6) * driveGate() * min(1.25, .55 + .45 * uNetFlash);
}

float pulseAt(float ph, float id){
  if (uPulseStrength < .005) return 0.;
  // Beat-locked smooth wave along traces, capped to prevent washed-out strobing
  float spd = (0.75 + 0.85 * h11(id * 91.3)) * uPulseSpeed;
  float actProb = clamp(mix(.08 * uIdleMotion, .52, uDrive) + uPulseStrength * .10, 0., .82);
  float act = step(h11(floor(id * 997.) * .031 + floor(uBeatN * .5) * 1.37), actProb);
  float sharp = mix(22., 4.5, clamp(uPulseWidth, 0., 1.));
  float wave = pow(max(0., cos(ph - (uBeatN + uBeat) * TAU * 0.25 * spd - uTime * 0.22)), sharp);
  return min(1.15, wave * act * uPulseStrength * 0.78);
}

float flick(float salt){
  if (uFlicker < .005) return 1.;
  // Beat-locked subtle dip rather than high-frequency strobe
  float gate = step(.94 - .04 * uGlitch, h11(floor(uBeatN) + salt));
  return 1. - min(.45, uFlicker * gate * .28 * exp(-uBeat * 5.0) * driveGate());
}

float sweepBoost(vec2 b){
  if (uSweepStrength < .005) return 1.;
  float d = abs(dot(b - vec2(uAspect * .5, .5), uSweepDir) - uSweepPos);
  float w = max(.025, uSweepWidth * .38);
  float band = exp(-(d * d) / (w * w));
  return 1. + band * uSweepStrength * (.48 + .55 * uDrive + .35 * uMid);
}

vec3 topLayer(vec2 b){
  vec4 F = T(uF, b);
  float ph = atan(F.x * 2. - 1., F.y * 2. - 1.);
  vec4 C = T(uC0, b) * hollow(uC0, b), N = T(uN, b), P = T(uC4, b);
  float id = N.r, fl = netFlash(id, 0.), pk = pulseAt(ph, id);
  vec3 cT = mix(uCTopA, uCTopB, hueAt(b));
  float base = .40 + .16 * uKick + .10 * uBass;
  float boost = min(1.45, 1.35 * pk + 1.15 * fl);
  vec3 col = C.r * uShow0.x * cT * (base + boost);
  float spGate = clamp(.993 - .04 * uHigh * uDrive * max(.35, uSparkle), .82, .996);
  float sp = step(spGate, h21(floor(b * vec2(160.)) + floor(uBeatN))) * exp(-uBeat * 3.5);
  col += C.g * uShow1.w * uCPad * (.30 + min(1.1, .90 * fl + .85 * sp * uHigh * uSparkle + .18 * uKick));
  col += C.b * uShow1.z * cT * (.35 + min(.8, .55 * fl));
  col += P.g * uShow1.z * cT * .05;
  return col * insideB(b) * flick(1.) * sweepBoost(b);
}

vec3 botLayer(vec2 b){
  vec4 F = T(uF, b);
  float ph = atan(F.z * 2. - 1., F.w * 2. - 1.);
  vec4 C = T(uC1, b) * hollow(uC1, b), N = T(uN, b);
  float id = N.g, fl = netFlash(id, 7.), pk = pulseAt(ph + 1.3, id + .37);
  vec3 cB = mix(uCBotA, uCBotB, 1. - hueAt(b));
  float boost = min(1.35, 1.25 * pk + 1.05 * fl);
  vec3 col = C.r * cB * (.36 + .14 * uKick + .09 * uBass + boost);
  col += C.g * uShow1.w * cB * (.24 + min(.8, .65 * fl));
  col += C.b * uShow1.z * cB * (.32 + min(.7, .5 * fl));
  return col * uShow0.y * insideB(b) * flick(2.) * sweepBoost(b);
}

vec3 innerLayer(vec2 b, int k){
  if (float(k) + .5 > uInners) return vec3(0.);
  vec4 C = T(uC2, b) * hollow(uC2, b), N = T(uN, b);
  float m = k == 0 ? C.r : k == 1 ? C.g : C.b;
  float saw = fract(N.a - uTime * .22 * uPulseSpeed + float(k) * .31);
  float pw = mix(.92, .62, clamp(uPulseWidth, 0., 1.));
  float actProb = clamp(.10 * uIdleMotion + .55 * uDrive + uPulseStrength * .12, 0., .95);
  float pk = smoothstep(pw, 1., saw) * step(h11(floor(N.b * 997.) * .07 + floor(uBeatN * .25) + float(k)), actProb) * uPulseStrength;
  float fl = netFlash(N.b + float(k) * .13, 3. + float(k));
  vec3 c = mix(uCInA, uCInB, float(k) * .5);
  float via = T(uC3, b).b;
  return m * (1. - .82 * via) * c * (.32 + .10 * uBass + 1.45 * pk + .95 * fl) * uShow0.z * insideB(b) * flick(3. + float(k)) * sweepBoost(b);
}

vec3 silkLayer(vec2 b, int side){
  vec4 C = T(uC3, b);
  float m = side == 0 ? C.r : C.g;
  float w = side == 0 ? 1.0 : 0.65;
  return m * w * uCSilk * (.24 + .20 * uKick * uDrive) * uShow0.w * insideB(b) * flick(5.) * sweepBoost(b);
}

vec3 drillLayer(vec2 b){
  vec4 C = T(uC3, b) * hollow(uC3, b);
  float spGate = clamp(.92 - .26 * uHigh * uDrive * max(.4, uSparkle), .5, .96);
  float sp = step(spGate, h21(floor(b * vec2(120.)) + floor(uBeatN)));
  return C.b * uCVia * (.44 + 1.3 * sp * uHigh * uSparkle + .48 * uKick) * uShow1.x * insideB(b);
}

vec3 edgeLayer(vec2 b){
  return T(uC4, b).r * uCEdge * (.66 + .32 * uKick) * uShow1.y * insideB(b) * sweepBoost(b);
}

bool hitPlane(vec3 ro, vec3 rd, float z, out vec2 b, out float fog){
  if (abs(rd.z) < 1e-4) return false;
  float tt = (z - ro.z) / rd.z;
  if (tt <= 0.) return false;
  b = (ro + rd * tt).xy;
  float tiltW = smoothstep(.04, .45, uCamTilt);
  fog = mix(1., exp(-max(0., tt - uCamDist * .72) * .22), tiltW);
  return true;
}

void peelFor(int gid, out vec2 shift, out float dim){
  float sel = 1. - smoothstep(0., .49, abs(float(gid) - uPeelActive));
  shift = vec2(0., sel * uPeelAmt * .22 * uViewScale);
  dim = mix(1. - uPeelDim * .72, 1., sel);
}

vec3 renderUnified(vec2 q){
  // Rigid pinhole camera that smoothly tilts from flat top-down (uCamTilt=0) to 3D stack
  vec3 rt = vec3(cos(uCamYaw), sin(uCamYaw), 0.);
  vec3 fwdXY = vec3(-sin(uCamYaw), cos(uCamYaw), 0.);
  float cp = cos(uCamTilt), sp = sin(uCamTilt);
  vec3 ta = vec3(uFocus, 0.);
  vec3 ro = ta + uCamDist * (cp * vec3(0., 0., 1.) - sp * fwdXY);
  vec3 fw = normalize(ta - ro);
  vec3 up = cross(rt, fw);
  const float FL = 2.4;
  vec3 rd = normalize(fw * FL + q.x * rt + q.y * up);

  float tiltW = smoothstep(.02, .85, uCamTilt);
  float zStep = uLayerSep * (.038 + .15 * tiltW) * uViewScale;
  float stackAtt = tiltW * .42;

  vec3 col = vec3(0.);
  float trans = 1.;
  vec2 b, pShift;
  float fog, dim;

  // Front-to-back rigid planes: top silk -> top copper -> inner 0..2 -> bottom copper -> bottom silk
  if (hitPlane(ro, rd, 0.22 * zStep, b, fog)) {
    peelFor(0, pShift, dim);
    vec2 bp = b - uPar * 0.28 - pShift;
    vec3 l = silkLayer(bp, 0) * dim * fog;
    col += l * trans;
    trans *= 1. - clamp(dot(l, vec3(.38)) * stackAtt, 0., .45);
  }
  if (hitPlane(ro, rd, 0.0, b, fog)) {
    peelFor(0, pShift, dim);
    vec3 l = (topLayer(b - pShift) * dim + drillLayer(b) + edgeLayer(b)) * fog;
    col += l * trans;
    trans *= 1. - clamp(dot(l, vec3(.42)) * stackAtt, 0., .58);
  }
  if (uInners >= 1. && hitPlane(ro, rd, -0.35 * zStep, b, fog)) {
    peelFor(1, pShift, dim);
    vec3 l = innerLayer(b + uPar * 0.35 - pShift, 0) * .92 * dim * fog;
    col += l * trans;
    trans *= 1. - clamp(dot(l, vec3(.4)) * stackAtt, 0., .52);
  }
  if (uInners >= 2. && hitPlane(ro, rd, -0.55 * zStep, b, fog)) {
    peelFor(2, pShift, dim);
    vec3 l = innerLayer(b + uPar * 0.55 - pShift, 1) * .92 * dim * fog;
    col += l * trans;
    trans *= 1. - clamp(dot(l, vec3(.4)) * stackAtt, 0., .52);
  }
  if (uInners >= 3. && hitPlane(ro, rd, -0.75 * zStep, b, fog)) {
    peelFor(3, pShift, dim);
    vec3 l = innerLayer(b + uPar * 0.75 - pShift, 2) * .92 * dim * fog;
    col += l * trans;
    trans *= 1. - clamp(dot(l, vec3(.4)) * stackAtt, 0., .52);
  }
  if (hitPlane(ro, rd, -1.0 * zStep, b, fog)) {
    peelFor(4, pShift, dim);
    vec3 l = botLayer(b + uPar * 1.0 - pShift) * .86 * dim * fog;
    col += l * trans;
    trans *= 1. - clamp(dot(l, vec3(.4)) * stackAtt, 0., .52);
  }
  if (hitPlane(ro, rd, -1.18 * zStep, b, fog)) {
    peelFor(4, pShift, dim);
    vec3 l = silkLayer(b + uPar * 1.15 - pShift, 1) * dim * fog;
    col += l * trans;
  }
  return col;
}

void main(){
  vec2 fc = gl_FragCoord.xy;
  vec2 q = (fc - .5 * uRes) / uRes.y;
  vec3 col = renderUnified(q);
  // Subtle ambient life when silent; music eases this out
  col *= 1. + (1. - uDrive) * .045 * uIdleMotion * sin(uTime * 1.1 + q.y * 3.);
  col *= uIntensity * uBoardFade;
  vec2 uv = fc / uRes;
  vec3 prev = texture(uPrev, uv).rgb * uDecay;
  prev = mix(prev, prev.brg, uTrailShift);
  o = vec4(max(col, prev), 1.);
}`

export const FS_TRAIL = COMMON + `
uniform sampler2D uCur, uPrev;
uniform float uDecay, uTrailShift, uIntensity, uBoardFade, uSoftCap;
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 cur = texture(uCur, uv).rgb;
  // Stays linear HDR: the only tone map is in FS_COMP, so dense lines keep their
  // contrast instead of being compressed twice toward grey. uSoftCap is only set
  // when the GPU has no float render targets (RGBA8 would clip at 1.0).
  if (uSoftCap > 0.5) {
    float lum = dot(cur, vec3(0.2126, 0.7152, 0.0722));
    if (lum > 1e-4) cur *= (lum / (1.0 + lum * 0.78)) / lum;
  }
  // Background stays pure black: no ambient centre glow.
  cur *= uIntensity * uBoardFade;
  vec3 prev = texture(uPrev, uv).rgb * uDecay;
  prev = mix(prev, prev.brg, uTrailShift);
  o = vec4(max(cur, prev), 1.0);
}`

export const FS_BRIGHT = COMMON + `
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uThr;
void main(){ vec2 uv = gl_FragCoord.xy/uRes;
  vec3 c = .25*(texture(uSrc, uv+uTexel*vec2(-1,-1)).rgb + texture(uSrc, uv+uTexel*vec2(1,-1)).rgb + texture(uSrc, uv+uTexel*vec2(-1,1)).rgb + texture(uSrc, uv+uTexel*vec2(1,1)).rgb);
  // The feedback buffer is linear HDR now; gently compress (hue-preserving) so piled-up
  // lines feed the bloom about as much as before instead of washing the frame out.
  c /= 1. + max(max(c.r, c.g), c.b) * .6;
  o = vec4(max(c-uThr, 0.), 1.); }`

export const FS_BLUR = COMMON + `
uniform sampler2D uSrc; uniform vec2 uDir;
void main(){ vec2 uv = gl_FragCoord.xy/uRes;
  vec3 c = texture(uSrc, uv).rgb*.2270270;
  c += (texture(uSrc, uv+uDir*1.3846154).rgb + texture(uSrc, uv-uDir*1.3846154).rgb)*.3162162;
  c += (texture(uSrc, uv+uDir*3.2307692).rgb + texture(uSrc, uv-uDir*3.2307692).rgb)*.0702703;
  o = vec4(c, 1.); }`

export const FS_COMP = COMMON + `
uniform sampler2D uFb, uB1, uB2;
uniform float uChroma, uExposure, uSaturation, uTime, uGlitch, uHalo, uBloom, uGrain, uVignette;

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
  vec3 col = vec3(texture(uFb, uv + off).r, texture(uFb, uv).g, texture(uFb, uv - off).b);
  vec3 bl = texture(uB1, uv).rgb + texture(uB2, uv).rgb * 1.05;
  // Beat halo: a soft, rate-limited bloom swell around lit lines only. Bloom comes
  // from geometry, so black stays black and the frame never flashes as a whole.
  col += bl * (1. + .22 * uHalo) * uBloom;
  if (uGlitch > .05) col *= 1. + uGlitch * .45;
  col = toneMap(col * uExposure);
  float lum = dot(col, vec3(.2126, .7152, .0722));
  col = mix(vec3(lum), col, uSaturation);
  float vig = smoothstep(1.25, .26, length(c * vec2(1., 1.08)) * 1.12);
  col *= mix(1., vig, uVignette);
  // Fine grain on lit pixels only, so empty space stays pure black.
  float lit = smoothstep(.0, .08, lum);
  col += (h21(gl_FragCoord.xy + fract(uTime * 9.) * 91.) - .5) * .045 * uGrain * lit;
  o = vec4(clamp(col, 0., 1.), 1.);
}`
