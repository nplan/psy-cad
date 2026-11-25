// =====================================================================================
//  SHADERS — five calm crops of the real Gerber. No warp: each layer is sampled
//  with a translate (and, for the crop, one uniform scale). Colour, opacity and
//  a soft light do the rest. Nothing here strobes.
//
//  0 Dusk    tempo-locked pan, copper warms with the bass
//  1 Ember   still crop, one soft glow walking a real net
//  2 Strata  still crop, three layer inks breathing over eight beats
//  3 Lamp    a wide soft lamp circling the detail once per eight bars
//  4 Sodium  tempo-locked vertical scroll under a standing horizontal band
// =====================================================================================
export const VS = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`

const COMMON = `#version 300 es
precision highp float;
#define PI 3.14159265
#define TAU 6.2831853
out vec4 o;
uniform vec2 uRes;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
`

export const FS_SCENE = COMMON + `
uniform float uTime, uBeats, uBeat, uBass, uMid, uHigh, uEnergy, uDrive;
uniform float uZoom, uSep, uTravel, uNetA, uNetB, uNetMix, uIntensity, uBoardFade, uDecay, uAspect;
uniform int uConcept;
uniform vec2 uFocus;
uniform vec4 uShow0, uShow1;
uniform sampler2D uC0, uC1, uC2, uC3, uC4, uF, uN, uPrev;

vec4 T(sampler2D s, vec2 b){ return texture(s, vec2(b.x/uAspect, 1.-b.y)); }
vec4 T0(sampler2D s, vec2 b){ return textureLod(s, vec2(b.x/uAspect, 1.-b.y), 0.); }

float sat(float x){ return clamp(x, 0., 1.); }

void copper(vec2 b, out float top, out float bot, out float inn, out float silk, out float drill){
  vec4 C0 = T(uC0, b);
  vec4 C1 = T(uC1, b);
  vec4 C2 = T(uC2, b);
  vec4 C3 = T(uC3, b);
  top = sat((C0.r + C0.b * .85) * uShow0.x + C0.g * uShow1.w);
  bot = sat((C1.r + C1.b * .85) * uShow0.y + C1.g * .75 * uShow1.w);
  inn = sat((C2.r + C2.g + C2.b) * uShow0.z);
  silk = sat((C3.r + C3.g) * uShow0.w);
  drill = C3.b * uShow1.x;
}

vec3 hole(vec3 col, float drill){
  return mix(col, col * .22, smoothstep(.18, .72, drill));
}

vec3 dusk(vec2 q){
  vec2 b = uFocus + q * uZoom;
  float top, bot, inn, silk, drill;
  copper(b, top, bot, inn, silk, drill);
  vec3 mask = vec3(.075, .082, .098);
  vec3 gold = mix(vec3(.58, .38, .22), vec3(1.02, .76, .46), uBass);
  vec3 teal = vec3(.30, .50, .55);
  vec3 inner = vec3(.46, .38, .32);
  vec3 col = mask;
  col = mix(col, inner, inn * .55);
  col = mix(col, teal, bot * .78);
  col = mix(col, gold, top);
  col = mix(col, vec3(.72, .68, .60), silk * (.28 + .22 * uHigh));
  return hole(col, drill);
}

vec3 ember(vec2 q){
  vec2 b = uFocus + q * uZoom;
  float top, bot, inn, silk, drill;
  copper(b, top, bot, inn, silk, drill);
  vec3 mask = vec3(.020, .055, .042);
  vec3 trace = vec3(.13, .30, .23);
  vec3 col = mask;
  float metal = sat(top * .9 + bot * .28 + inn * .18);
  col = mix(col, trace, metal);
  col = mix(col, vec3(.55, .58, .50), silk * .22);
  vec4 F = T0(uF, b);
  float ph = atan(F.x * 2. - 1., F.y * 2. - 1.);
  float along = fract((ph - uTravel) / TAU);
  float distP = min(along, 1. - along);
  float bump = exp(-distP * distP * 10.);
  float id = T0(uN, b).r;
  float mA = 1. - smoothstep(.0015, .005, abs(id - uNetA));
  float mB = 1. - smoothstep(.0015, .005, abs(id - uNetB));
  float sel = uNetA < 0. ? 1. : mix(mA, mB, uNetMix);
  float host = sat(T(uC0, b).r + T(uC0, b).g * .65);
  float live = sel * host;
  col = mix(col, vec3(.62, .40, .18), live * .72);
  col += vec3(1.25, .78, .36) * bump * live;
  return hole(col, drill);
}

vec3 strata(vec2 q){
  float p = uBeats / 8. * TAU;
  float wT = .30 + .70 * (.5 + .5 * cos(p));
  float wI = .30 + .70 * (.5 + .5 * cos(p + 2.094));
  float wB = .30 + .70 * (.5 + .5 * cos(p + 4.189));
  wT = sat(wT + uMid * .12);
  wB = sat(wB + uBass * .12);
  float s = uSep * uZoom * .055;
  vec2 bT = uFocus + q * uZoom + vec2(s * (wT - .5), 0.);
  vec2 bI = uFocus + q * uZoom + vec2(-s * .45, s * .4 * (wI - .5));
  vec2 bB = uFocus + q * uZoom + vec2(0., -s * (wB - .5));
  float tT, bTm, iT, sT, dT;
  float tB, bBm, iB, sB, dB;
  float tI, bIu, iI, sI, dI;
  copper(bT, tT, bTm, iT, sT, dT);
  copper(bB, tB, bBm, iB, sB, dB);
  copper(bI, tI, bIu, iI, sI, dI);
  vec3 mask = vec3(.055, .052, .064);
  vec3 col = mask;
  col = mix(col, vec3(.28, .48, .72), bBm * wB);
  col = mix(col, vec3(.58, .50, .78), iI * wI);
  col = mix(col, vec3(.86, .42, .40), tT * wT);
  col = mix(col, vec3(.78, .74, .82), sT * (.18 + .2 * (.5 + .5 * cos(p * .5))));
  return hole(col, dT);
}

vec3 lamp(vec2 q){
  vec2 b = uFocus + q * uZoom;
  float top, bot, inn, silk, drill;
  copper(b, top, bot, inn, silk, drill);
  vec3 mask = vec3(.07, .072, .066);
  vec3 col = mask;
  col = mix(col, vec3(.55, .62, .74), inn * .4);
  col = mix(col, vec3(.45, .55, .72), bot * .72);
  col = mix(col, vec3(.86, .84, .78), top);
  col = mix(col, vec3(.74, .70, .62), silk * .35);
  col = hole(col, drill);
  float ang = uBeats / 32. * TAU;
  vec2 lp = vec2(sin(ang), sin(ang * 2.) * .5) * .58;
  float r = .42 + .07 * uBass;
  float d = length((q - lp) * vec2(.92, 1.08));
  float lit = smoothstep(r, r * .2, d);
  vec3 cool = col * vec3(.58, .64, .70);
  vec3 warm = col * vec3(1.14, 1.05, .94) + vec3(.025, .018, .01);
  return mix(cool, warm, lit);
}

vec3 sodium(vec2 q){
  vec2 b = uFocus + q * uZoom;
  float top, bot, inn, silk, drill;
  copper(b, top, bot, inn, silk, drill);
  vec3 mask = vec3(.07, .05, .035);
  vec3 amber = vec3(.86, .55, .26);
  float metal = sat(top + bot * .75 + inn * .4);
  vec3 col = mix(mask, amber, metal);
  col = mix(col, vec3(.78, .66, .48), silk * .3);
  float rim = smoothstep(.12, .4, drill) * (1. - smoothstep(.55, .85, drill));
  col = hole(col, drill);
  col += vec3(.35, .62, .66) * rim * .45;
  float band = exp(-pow((q.y - .04) / .2, 2.));
  col += vec3(.14, .08, .025) * band;
  col *= 1. + band * (.1 + .16 * uMid + .1 * uBass);
  return col;
}

void main(){
  vec2 q = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  vec3 col = dusk(q);
  if(uConcept == 1) col = ember(q);
  else if(uConcept == 2) col = strata(q);
  else if(uConcept == 3) col = lamp(q);
  else if(uConcept == 4) col = sodium(q);
  col *= uIntensity * uBoardFade;
  vec3 prev = texture(uPrev, gl_FragCoord.xy / uRes).rgb * uDecay;
  o = vec4(max(col, prev), 1.);
}
`

export const FS_BRIGHT = COMMON + `
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uThr;
void main(){ vec2 uv = gl_FragCoord.xy/uRes;
  vec3 c = .25*(texture(uSrc, uv+uTexel*vec2(-1,-1)).rgb + texture(uSrc, uv+uTexel*vec2(1,-1)).rgb + texture(uSrc, uv+uTexel*vec2(-1,1)).rgb + texture(uSrc, uv+uTexel*vec2(1,1)).rgb);
  o = vec4(max(c-uThr, 0.), 1.); }`

export const FS_BLUR = COMMON + `
uniform sampler2D uSrc; uniform vec2 uDir;
void main(){ vec2 uv = gl_FragCoord.xy/uRes;
  vec3 c = texture(uSrc, uv).rgb*.2270270;
  c += (texture(uSrc, uv+uDir*1.3846154).rgb + texture(uSrc, uv-uDir*1.3846154).rgb)*.3162162;
  c += (texture(uSrc, uv+uDir*3.2307692).rgb + texture(uSrc, uv-uDir*3.2307692).rgb)*.0702703;
  o = vec4(c, 1.); }`

export const FS_COMP = COMMON + `
uniform sampler2D uFb, uB1, uB2; uniform float uExposure, uTime, uBloom, uGrain;
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 col = texture(uFb, uv).rgb;
  vec3 bl = texture(uB1, uv).rgb + texture(uB2, uv).rgb;
  col += bl * uBloom * .65;
  col = 1. - exp(-col * uExposure);
  col += (h21(gl_FragCoord.xy) - .5) * .028 * uGrain;
  o = vec4(max(col, 0.), 1.);
}`
