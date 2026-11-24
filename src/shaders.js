// =====================================================================================
//  SHADERS — layer compositing, rigid camera modes, feedback, bloom, final grade.
//  The CAD is never bent: only translate / rotate / uniform scale, camera, colour,
//  glow, opacity and line highlights.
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
uniform float uTime, uBeat, uBeatN, uBass, uMid, uHigh, uKick, uEnergy, uGlitch, uTravel, uFade;
uniform float uFillLod, uDecay, uZoom, uRot, uHue, uAspect, uZoomView, uViewRot, uSep, uIntensity, uBoardFade, uNetProb, uPulse, uFlicker;
uniform float uDrive, uTrace, uPeel, uActive, uReveal, uSweep, uInners;
uniform int uModeA, uModeB;
uniform vec2 uFocus, uPar, uFieldTexel;
uniform vec4 uShow0, uShow1;      // top, bottom, inner, silk | drill, outline, pours, pads
uniform vec3 uCTopA, uCTopB, uCBotA, uCBotB, uCInA, uCInB, uCPad, uCVia, uCSilk, uCEdge;
uniform vec3 uCam;                // yaw, pitch, distance (stack mode)
uniform sampler2D uC0, uC1, uC2, uC3, uC4, uF, uN, uPrev;

// board space: x in [0,aspect], y in [0,1] (y up). No tiling — outside the board is empty.
vec2 wrapB(vec2 b){ return b; }
float insideB(vec2 b){ vec2 e=min(b, vec2(uAspect,1.)-b); return smoothstep(-.002,.004,min(e.x,e.y)); }
vec4 T(sampler2D s, vec2 b){ b=wrapB(b); return texture(s, vec2(b.x/uAspect, 1.-b.y)); }
// big solid copper (pours, planes drawn as strokes, huge pads) -> keep only a glowing rim
vec4 hollow(sampler2D s, vec2 b){ b=wrapB(b); vec4 v = textureLod(s, vec2(b.x/uAspect, 1.-b.y), uFillLod); return 1. - .88*smoothstep(.62, .95, v); }

float hueAt(vec2 b){ return .5+.5*sin(uHue + b.x*2.3 + b.y*3.1); }
float driveGate(){ return smoothstep(.12, .5, uDrive); }
float netFlash(float id, float salt){
  float pick = step(h11(floor(id*997.)*.0137 + uBeatN*1.37 + salt), uNetProb);
  return pick * exp(-uBeat*3.1) * driveGate();
}
float pulseAt(float ph, float id){
  float spd = (1.6+2.4*h11(id*91.3))*uPulse;
  float chance = mix(.04, .55, uDrive) + uTrace*.28;
  float act = step(h11(floor(id*997.)*.031 + floor(uBeatN*.5)*1.37), chance);
  float sharp = mix(26., 7., uTrace);
  return pow(max(0., cos(ph - uTime*spd)), sharp) * act * mix(1., 1.55, uTrace);
}
float flick(float salt){
  float gate = step(.975 - .05*uGlitch, h11(floor(uTime*5.)+salt));
  return 1. - uFlicker * gate * .45 * uDrive;
}
float fitBoard(){
  float screenA = uRes.x / max(1., uRes.y);
  return max(1.16, uAspect / screenA * 1.12);
}

vec3 topLayer(vec2 b, out float phase){
  vec4 F = T(uF, b);
  float ph = atan(F.x*2.-1., F.y*2.-1.);
  vec4 C = T(uC0, b)*hollow(uC0, b), N = T(uN, b), P = T(uC4, b);
  float id = N.r, fl = netFlash(id, 0.), pk = pulseAt(ph, id);
  vec3 cT = mix(uCTopA, uCTopB, hueAt(b));
  float base = .36 + .16*uKick + .08*uBass;
  vec3 col = C.r*uShow0.x * cT * (base + 2.4*pk + 1.7*fl);
  float sp = step(.992 - .06*uHigh*uDrive, h21(floor(b*vec2(180.)) + floor(uTime*4.)));
  col += C.g*uShow1.w * uCPad * (.28 + 1.15*fl + 1.1*sp*uHigh + .2*uKick);
  col += C.b*uShow1.z * cT * (.34 + .7*fl);
  col += P.g*uShow1.z * cT * .05;
  phase = ph;
  return col * insideB(b) * flick(1.);
}
vec3 botLayer(vec2 b){
  vec4 F = T(uF, b);
  float ph = atan(F.z*2.-1., F.w*2.-1.);
  vec4 C = T(uC1, b)*hollow(uC1, b), N = T(uN, b);
  float id = N.g, fl = netFlash(id, 7.), pk = pulseAt(ph + 1.3, id + .37);
  vec3 cB = mix(uCBotA, uCBotB, 1.-hueAt(b));
  vec3 col = C.r * cB * (.32 + .14*uKick + 2.2*pk + 1.5*fl);
  col += C.g*uShow1.w * cB * (.22 + .8*fl);
  col += C.b*uShow1.z * cB * (.3 + .6*fl);
  return col * uShow0.y * insideB(b) * flick(2.);
}
vec3 innerLayer(vec2 b, int k){
  if(float(k) + .5 > uInners) return vec3(0.);
  vec4 C = T(uC2, b)*hollow(uC2, b), N = T(uN, b);
  float m = k==0 ? C.r : k==1 ? C.g : C.b;
  float saw = fract(N.a - uTime*.22*uPulse + float(k)*.31);
  float pk = smoothstep(.9, 1., saw) * step(h11(floor(N.b*997.)*.07+floor(uBeatN*.25)+float(k)), .08+.55*uDrive);
  float fl = netFlash(N.b + float(k)*.13, 3.+float(k));
  vec3 c = mix(uCInA, uCInB, float(k)*.5);
  float via = T(uC3, b).b;
  return m * (1. - .85*via) * c * (.26 + .06*uBass + 1.5*pk + .9*fl) * uShow0.z * insideB(b) * flick(3.+float(k));
}
vec3 silkLayer(vec2 b, int side){
  vec4 C = T(uC3, b);
  float m = side==0 ? C.r : C.g;
  return m * uCSilk * (.2 + .18*uKick*uDrive) * uShow0.w * insideB(b) * flick(5.);
}
vec3 drillLayer(vec2 b){
  vec4 C = T(uC3, b)*hollow(uC3, b);
  float sp = step(.92 - .25*uHigh*uDrive, h21(floor(b*vec2(120.)) + floor(uBeatN)));
  return C.b * uCVia * (.4 + 1.3*sp*uHigh + .45*uKick) * uShow1.x * insideB(b);
}
vec3 edgeLayer(vec2 b){
  return T(uC4, b).r * uCEdge * (.62 + .3*uKick) * uShow1.y * insideB(b);
}

// flattened board. Deeper layers get a small rigid offset (translate + uniform scale).
vec2 par(vec2 b, float d, float sep){ return uFocus + (b-uFocus)*(1. - d*sep*.035) + uPar*d*sep; }
vec3 layersAt(vec2 b, float sep){
  float ph;
  vec3 col = (innerLayer(par(b, .75, sep), 0) + innerLayer(par(b, .55, sep), 1) + innerLayer(par(b, .35, sep), 2)) * .9;
  col += botLayer(par(b, 1., sep)) * .8;
  col += topLayer(b, ph);
  col += drillLayer(b);
  col += silkLayer(par(b, -.35, sep), 0);
  col += edgeLayer(b);
  return col;
}

// exploded 3-D stack: every layer is its own rigid plane
vec3 stackView(vec2 q){
  vec2 c = vec2(uAspect*.5, .5);
  float yaw = uCam.x, pit = uCam.y, dist = uCam.z;
  vec3 ta = vec3(0.);
  vec3 ro = ta + dist*vec3(sin(pit)*cos(yaw), sin(pit)*sin(yaw), cos(pit));
  vec3 fw = normalize(ta-ro), rt = normalize(cross(fw, vec3(0,0,1))), up = cross(rt, fw);
  vec3 rd = normalize(fw*1.7 + q.x*rt + q.y*up);
  float s = .055 + .085*uSep;
  vec3 col = vec3(0.);
  float ph, trans = 1.;
  for(int i=0;i<7;i++){
    float z = (3. - float(i))*s;
    float tt = (z - ro.z)/rd.z;
    if(tt <= 0.) continue;
    vec2 b = (ro + rd*tt).xy + c;
    float fog = exp(-tt*.22);
    vec3 l = vec3(0.);
    if(i==0) l = silkLayer(b, 0)*1.35;
    else if(i==1) l = topLayer(b, ph) + drillLayer(b) + edgeLayer(b);
    else if(i<5) l = innerLayer(b, i-2) + drillLayer(b)*.25;
    else if(i==5) l = botLayer(b) + drillLayer(b);
    else l = silkLayer(b, 1);
    col += l*fog*trans;
    trans *= 1. - clamp(dot(l, vec3(.45))*.9, 0., .72);
  }
  return col;
}

vec3 copperById(int id, vec2 b){
  float ph;
  if(id==0) return topLayer(b, ph) + silkLayer(b, 0);
  if(id==1) return innerLayer(b, 0);
  if(id==2) return innerLayer(b, 1);
  if(id==3) return innerLayer(b, 2);
  return botLayer(b) + silkLayer(b, 1);
}

// Orthographic peel / reveal: one real layer slides off (rigid translate) while the rest stay put.
vec3 peelView(vec2 q){
  vec2 c = vec2(uAspect*.5, .5);
  vec2 b = c + q * fitBoard();
  vec3 col = vec3(0.);
  for(int n=0;n<5;n++){
    int i = 4 - n;
    if(i>=1 && i<=3 && float(i) > uInners + .01) continue;
    float sel = 1. - smoothstep(0., .49, abs(float(i) - uActive));
    vec2 bb = b - vec2(0., sel * uPeel * .2);
    float dim = mix(1. - uReveal * .62, 1., sel);
    col += copperById(i, bb) * dim;
  }
  col += drillLayer(b) + edgeLayer(b);
  return col;
}

vec3 traceView(vec2 q){
  vec2 mid = vec2(uAspect * .5, .5);
  float fit = mix(fitBoard(), fitBoard() * .74, uDrive);
  vec2 cam = mix(mid, uFocus, uDrive * .45);
  vec2 b = cam + rot(uViewRot) * q * fit;
  return layersAt(b, uSep * .12);
}

vec3 sweepView(vec2 q){
  float amp = mix(.04, .62, uDrive);
  vec2 cam = vec2(mix(.5 - amp*.5, .5 + amp*.5, uSweep) * uAspect, mix(.5, .5 + .1*sin(uTime*.6), uDrive));
  float zoom = mix(fitBoard(), fitBoard() * .72, uDrive * .55);
  vec2 b = cam + rot(uViewRot * .35) * q * zoom;
  vec3 col = layersAt(b, uSep * .1);
  float band = exp(-abs(b.x - cam.x) * mix(6., 16., uDrive));
  col *= 1. + band * (.06 + .38*uDrive);
  return col;
}

vec3 modeColor(int m, vec2 q){
  if(m==0){
    q *= 1. - .016*uKick;
    q = rot(uViewRot)*q;
    vec2 b = uFocus + q*uZoomView;
    float vig = .88 + .12*smoothstep(.95, .2, length(q));
    return layersAt(b, uSep) * vig;
  }
  if(m==1) return stackView(q);
  if(m==2) return peelView(q);
  if(m==3) return traceView(q);
  return sweepView(q);
}

void main(){
  vec2 fc = gl_FragCoord.xy;
  vec2 q = (fc - .5*uRes)/uRes.y;
  vec3 col = modeColor(uModeA, q);
  if(uFade > .001) col = mix(col, modeColor(uModeB, q), uFade);
  // faint life while the room is quiet; music eases this out
  col *= 1. + (1. - uDrive) * .035 * sin(uTime * 1.1 + q.y * 3.);
  col *= uIntensity * uBoardFade;
  vec2 uv = fc/uRes, c = uv-.5; float asp = uRes.x/uRes.y;
  c.x *= asp; c = rot(uRot)*c*(1.-uZoom); c.x /= asp;
  vec3 prev = texture(uPrev, c+.5).rgb * uDecay;
  prev = mix(prev, prev.brg, .008);
  o = vec4(max(col, prev), 1.);
}`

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
uniform sampler2D uFb, uB1, uB2; uniform float uChroma, uExposure, uTime, uGlitch, uKick, uBloom, uGrain;
void main(){ vec2 uv = gl_FragCoord.xy/uRes, c = uv-.5; float r2 = dot(c,c);
  float ch = uChroma * (.0022 + .012*r2);
  vec2 off = normalize(c+1e-5)*ch;
  vec3 col = vec3(texture(uFb, uv+off).r, texture(uFb, uv).g, texture(uFb, uv-off).b);
  vec3 bl = texture(uB1, uv).rgb + texture(uB2, uv).rgb*1.05;
  col += bl * (1. + .22*uKick) * uBloom;
  if(uGlitch > .05) col *= 1. + uGlitch * .45;
  col = 1.-exp(-col*uExposure);
  col *= smoothstep(1.2, .28, length(c*vec2(1., 1.08)) * 1.15);
  col *= .985 + .015*sin(gl_FragCoord.y*1.7);
  col += (h21(gl_FragCoord.xy + fract(uTime*9.)*91.) - .5) * .045 * uGrain;
  o = vec4(max(col, 0.), 1.); }`
