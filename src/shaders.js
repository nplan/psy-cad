// =====================================================================================
//  SHADERS — one zoomed-in crop of the real CAD.
//  Colour, a soft bead travelling the real nets, bloom and a registered trail.
//  The geometry is only translated (and the crop is one uniform scale). No warp.
//  Beats swell the glow; they do not flash the frame.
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
uniform float uTime, uBeats, uBeat, uBass, uMid, uHigh, uEnergy, uPunch, uDrive;
uniform float uZoom, uSep, uTravel, uHue, uIntensity, uBoardFade, uDecay, uAspect, uLight;
uniform vec2 uFocus;
uniform vec4 uShow0, uShow1;
uniform vec3 uBg, uTop, uTopB, uBot, uIn, uPad, uSilk, uVia;
uniform sampler2D uC0, uC1, uC2, uC3, uC4, uF, uN, uPrev;

vec4 T(sampler2D s, vec2 b){ return texture(s, vec2(b.x / uAspect, 1. - b.y)); }
vec4 T0(sampler2D s, vec2 b){ return textureLod(s, vec2(b.x / uAspect, 1. - b.y), 0.); }

float beadAt(vec2 b){
  vec4 F = T0(uF, b);
  float ph = atan(F.x * 2. - 1., F.y * 2. - 1.);
  float along = fract((ph - uTravel) / TAU);
  float d = min(along, 1. - along);
  return exp(-d * d * 46.);
}

vec3 paint(vec2 b){
  float s = uSep * uZoom * .045;
  vec4 C0 = T(uC0, b);
  vec4 C1 = T(uC1, b + vec2(0., -s));
  vec4 C2 = T(uC2, b + vec2(-s * .65, s * .4));
  vec4 C3 = T(uC3, b + vec2(s * .35, 0.));
  float slide = .5 + .5 * sin(uHue + b.x * 2.4 + b.y * 1.3);
  vec3 topC = mix(uTop, uTopB, slide);
  vec3 col = uBg;
  float inn = clamp((C2.r + C2.g + C2.b) * uShow0.z, 0., 1.);
  float bot = clamp((C1.r + C1.b * .8) * uShow0.y + C1.g * uShow1.w, 0., 1.);
  float top = clamp((C0.r + C0.b * .75) * uShow0.x, 0., 1.);
  float pad = clamp(C0.g * uShow1.w, 0., 1.);
  float silk = clamp((C3.r + C3.g) * uShow0.w, 0., 1.);
  float drill = C3.b * uShow1.x;
  col = mix(col, uIn, inn * (.42 + .18 * uBass));
  col = mix(col, uBot, bot * (.72 + .2 * uMid));
  col = mix(col, topC, top);
  col = mix(col, uPad, pad * (.85 + .15 * uPunch));
  float bead = beadAt(b);
  float host = clamp(C0.r + C1.r * .45 + C0.g * .35, 0., 1.);
  vec3 glow = mix(topC, uPad, .35);
  col += glow * bead * host * (.42 + 1.15 * uPunch + .28 * uEnergy);
  col += topC * host * (.08 + .1 * uEnergy) * (.5 + .5 * sin(b.x * 5. + uTravel * .35));
  col = mix(col, uSilk, silk * (.22 + .5 * uHigh));
  float rim = smoothstep(.12, .45, drill) * (1. - smoothstep(.62, .92, drill));
  col = mix(col, uBg * .35, smoothstep(.25, .8, drill) * (uLight > .5 ? .35 : 1.));
  col += uVia * rim * (.45 + .55 * uEnergy);
  return col;
}

void main(){
  vec2 q = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  vec2 b = uFocus + q * uZoom;
  vec3 col = paint(b);
  col *= uIntensity * uBoardFade * (.9 + .22 * uEnergy);
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 prev = texture(uPrev, uv).rgb * uDecay;
  prev *= mix(vec3(1., .96, 1.04), vec3(1.), uLight);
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
uniform sampler2D uFb, uB1, uB2;
uniform float uChroma, uExposure, uTime, uBloom, uGrain, uLight;
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 c = uv - .5;
  float ch = uChroma * (.0016 + .006 * dot(c, c));
  vec2 off = normalize(c + 1e-4) * ch;
  vec3 col = vec3(texture(uFb, uv + off).r, texture(uFb, uv).g, texture(uFb, uv - off).b);
  vec3 bl = texture(uB1, uv).rgb + texture(uB2, uv).rgb;
  col += bl * uBloom * (uLight > .5 ? .35 : 1.);
  col = 1. - exp(-col * uExposure);
  col += (h21(gl_FragCoord.xy + fract(uTime * .07) * 40.) - .5) * .03 * uGrain;
  o = vec4(max(col, 0.), 1.);
}
`
