// =====================================================================================
//  SHADERS — layer compositing, view modes, feedback tunnel, bloom, final grade.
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
uniform float uTime, uBeat, uBeatN, uBass, uMid, uHigh, uKick, uEnergy, uGlitch, uTravel, uFade, uSegA, uSegB;
uniform float uFillLod, uDecay, uZoom, uRot, uHue, uAspect, uZoomView, uViewRot, uSep, uIntensity, uBoardFade, uNetProb, uPulse, uTunnelK, uFlicker;
uniform int uModeA, uModeB;
uniform vec2 uFocus, uPar, uFieldTexel;
uniform vec4 uShow0, uShow1;      // top, bottom, inner, silk | drill, outline, pours, pads
uniform vec3 uCTopA, uCTopB, uCBotA, uCBotB, uCInA, uCInB, uCPad, uCVia, uCSilk, uCEdge;
uniform vec3 uCam;                // yaw, pitch, distance (stack mode)
uniform sampler2D uC0, uC1, uC2, uC3, uC4, uF, uN, uPrev;

float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
vec2 kfold(vec2 q, float n){ float r=length(q), a=atan(q.y,q.x), s=TAU/n; a=mod(a,s); a=abs(a-.5*s); return r*vec2(cos(a),sin(a)); }

// board space: x in [0,aspect], y in [0,1] (y up). wrap: 0 = black outside the board, 1 = mirrored tiling
float gWrap;
vec2 wrapB(vec2 b){ if(gWrap < .5) return b; vec2 s=vec2(uAspect,1.); vec2 m=mod(b,2.*s); return s-abs(m-s); }
float insideB(vec2 b){ if(gWrap > .5) return 1.; vec2 e=min(b, vec2(uAspect,1.)-b); return smoothstep(-.002,.004,min(e.x,e.y)); }
vec4 T(sampler2D s, vec2 b){ b=wrapB(b); return texture(s, vec2(b.x/uAspect, 1.-b.y)); }
// big solid copper (pours, planes drawn as strokes, huge pads) -> keep only a glowing rim
vec4 hollow(sampler2D s, vec2 b){ b=wrapB(b); vec4 v = textureLod(s, vec2(b.x/uAspect, 1.-b.y), uFillLod); return 1. - .88*smoothstep(.62, .95, v); }

float hueAt(vec2 b){ return .5+.5*sin(uHue + b.x*2.3 + b.y*3.1); }
float netFlash(float id, float salt){
  float pick = step(h11(floor(id*997.)*.0137 + uBeatN*1.37 + salt), uNetProb);
  return pick * exp(-uBeat*2.6);
}
float pulseAt(float ph, float id){
  float spd = (2.5+4.5*h11(id*91.3))*uPulse;
  float act = step(h11(floor(id*997.)*.031 + floor(uBeatN*.5)*1.37), .22+.5*uHigh+.3*uEnergy);
  return pow(max(0., cos(ph - uTime*spd)), 22.) * act;
}
float flick(float salt){ return 1. - uFlicker*step(.93-.25*uGlitch, h11(floor(uTime*24.)+salt))*.85; }

vec3 topLayer(vec2 b, float om, out float phase){
  vec4 F = T(uF, b);
  float ph = atan(F.x*2.-1., F.y*2.-1.);
  vec2 n = vec2(-sin(ph*1.7), cos(ph*1.3));
  b += n * sin(ph*2. - uTime*3.4) * .0018 * om;          // waves travelling along the copper
  vec4 C = T(uC0, b)*hollow(uC0, b), N = T(uN, b), P = T(uC4, b);
  float id = N.r, fl = netFlash(id, 0.), pk = pulseAt(ph, id);
  vec3 cT = mix(uCTopA, uCTopB, hueAt(b));
  float base = .22 + .25*uKick + .1*uBass;
  vec3 col = C.r*uShow0.x * cT * (base + 3.4*pk + 2.6*fl);
  float sp = step(.985 - .12*uHigh, h21(floor(b*vec2(220.)) + floor(uTime*10.)));
  col += C.g*uShow1.w * uCPad * (.2 + 1.8*fl + 2.*sp*uHigh + .35*uKick);
  col += C.b*uShow1.z * cT * (.3 + 1.2*fl);
  col += P.g*uShow1.z * cT * .045;
  col += P.r*uShow1.y * uCEdge * (.55 + .7*uKick);
  phase = ph;
  return col * insideB(b) * flick(1.);
}
vec3 botLayer(vec2 b, float om){
  vec4 F = T(uF, b);
  float ph = atan(F.z*2.-1., F.w*2.-1.);
  b += vec2(cos(ph*1.4), sin(ph*1.9)) * sin(ph*2. + uTime*2.7) * .0016 * om;
  vec4 C = T(uC1, b)*hollow(uC1, b), N = T(uN, b);
  float id = N.g, fl = netFlash(id, 7.), pk = pulseAt(ph + 1.3, id + .37);
  vec3 cB = mix(uCBotA, uCBotB, 1.-hueAt(b));
  vec3 col = C.r * cB * (.2 + .2*uKick + 3.2*pk + 2.4*fl);
  col += C.g*uShow1.w * cB * (.18 + 1.3*fl);
  col += C.b*uShow1.z * cB * (.26 + fl);
  return col * uShow0.y * insideB(b) * flick(2.);
}
vec3 innerLayer(vec2 b, float om, int k){
  vec4 C = T(uC2, b)*hollow(uC2, b), N = T(uN, b);
  float m = k==0 ? C.r : k==1 ? C.g : C.b;
  float saw = fract(N.a - uTime*.35*uPulse + float(k)*.31);
  float pk = smoothstep(.92, 1., saw) * step(h11(floor(N.b*997.)*.07+floor(uBeatN*.25)+float(k)), .45+.4*uEnergy);
  float fl = netFlash(N.b + float(k)*.13, 3.+float(k));
  vec3 c = mix(uCInA, uCInB, float(k)*.5);
  float via = T(uC3, b).b;
  return m * (1. - .85*via) * c * (.12 + .08*uBass + 2.*pk + 1.3*fl) * uShow0.z * insideB(b) * flick(3.+float(k));
}
vec3 silkLayer(vec2 b, int side){
  vec4 C = T(uC3, b);
  float m = side==0 ? C.r : C.g;
  return m * uCSilk * (.09 + .3*uKick*h11(floor(uTime*8.)) + .35*uGlitch) * uShow0.w * insideB(b) * flick(5.);
}
vec3 drillLayer(vec2 b){
  vec4 C = T(uC3, b)*hollow(uC3, b);
  float sp = step(.8 - .5*uHigh, h21(floor(b*vec2(150.)) + floor(uTime*12.)));
  return C.b * uCVia * (.32 + 3.*sp*uHigh + 1.*uKick) * uShow1.x * insideB(b);
}

// all layers flattened, with parallax: deeper layers shift and shrink relative to the focus
vec2 par(vec2 b, float d, float sep){ return uFocus + (b-uFocus)*(1. - d*sep*.05) + uPar*d*sep; }
vec3 layersAt(vec2 b, float sep, float om){
  b += (vec2(vnoise(b*14.+uTime*.25), vnoise(b*14.-uTime*.21+7.))-.5)*.004*om;
  float ph;
  vec3 col = (innerLayer(par(b, .75, sep), om, 0) + innerLayer(par(b, .55, sep), om, 1) + innerLayer(par(b, .35, sep), om, 2))*.6;
  col += botLayer(par(b, 1., sep), om) * .6;
  col += topLayer(b, om, ph);
  col += drillLayer(b);
  col += silkLayer(par(b, -.4, sep), 0);
  return col;
}

// exploded 3-D stack: every layer is its own plane
vec3 stackView(vec2 q, float n){
  vec2 c = vec2(uAspect*.5, .5);
  float yaw = uCam.x, pit = uCam.y, dist = uCam.z;
  vec3 ta = vec3(0.);
  vec3 ro = ta + dist*vec3(sin(pit)*cos(yaw), sin(pit)*sin(yaw), cos(pit));
  vec3 fw = normalize(ta-ro), rt = normalize(cross(fw, vec3(0,0,1))), up = cross(rt, fw);
  vec3 rd = normalize(fw*1.6 + q.x*rt + q.y*up);
  float s = .07 + .1*uSep;
  vec3 col = vec3(0.);
  float ph, trans = 1.;
  for(int i=0;i<7;i++){                          // front-to-back: top silk ... bottom silk
    float z = (3. - float(i))*s;
    float tt = (z - ro.z)/rd.z;
    if(tt <= 0.) continue;
    vec2 b = (ro + rd*tt).xy + c;
    float fog = exp(-tt*.4);
    vec3 l;
    if(i==0) l = silkLayer(b, 0)*1.4;
    else if(i==1) l = topLayer(b, 1., ph) + drillLayer(b);
    else if(i<5) l = innerLayer(b, 1., i-2) + drillLayer(b)*.3;
    else if(i==5) l = botLayer(b, 1.) + drillLayer(b);
    else l = silkLayer(b, 1);
    col += l*fog*trans;
    trans *= 1. - clamp(dot(l, vec3(.5))*1.2, 0., .85);
  }
  return col;
}

vec2 tunnel(vec2 q, float n, float K, out float fog){
  float r=max(length(q), 1e-4), a=atan(q.y,q.x), s=TAU/n;
  a=mod(a,s); a=abs(a-.5*s);
  fog = smoothstep(.0, .3, r) * (.3+.7*smoothstep(.0,.1,r));
  return vec2(a*K + uFocus.x, -K*log(r) + uTravel*.25*K/.16 + uFocus.y);
}

vec3 modeColor(int m, vec2 q, float n){
  float t = uTime;
  if(m==0){                                    // CRUISE: flying low over the real board
    gWrap = 0.;
    q *= 1. - .05*uKick;
    q = rot(uViewRot)*q;
    vec2 b = uFocus + q*uZoomView;
    b.y += .004*sin(b.x*7.+t*.9)*uZoomView*3.;
    float vig = .8 + .2*smoothstep(.9,.1,length(q));
    return layersAt(b, uSep, 1.) * vig;
  }
  if(m==1){ gWrap = 0.; return stackView(q, n); }   // STACK
  if(m==2){                                    // KALEIDO
    gWrap = 1.;
    float r = length(q);
    q = rot(t*.045)*q;
    q *= (1.-.13*uKick)*(.88+.12*sin(t*.21));
    vec2 p = kfold(q, n);
    p = rot(.12*sin(t*.13))*p;
    p = kfold(p - vec2(.42+.05*sin(t*.3), 0.), 4.) + vec2(.42, 0.);
    return layersAt(uFocus + p*(.2 + .1*sin(t*.07)), uSep*.6, 1.2) * (.5+.5*smoothstep(0.,.35,r));
  }
  if(m==3){                                    // TUNNEL: conformal log-polar, infinite depth
    gWrap = 1.;
    q = rot(t*.03)*q;
    float k = 1.;
    for(int i=0;i<2;i++){ q = abs(q) - .06*(1.+.5*sin(t*.17+float(i)*1.7)); q = rot(.5+.2*sin(t*.11+float(i)))*q; q *= 1.15; k *= 1.15; }
    float fog; vec2 b = tunnel(q/k*1.3, n, uTunnelK, fog);
    return layersAt(b, uSep*.4, 1.) * fog * .85;
  }
  // OVERDRIVE
  gWrap = 1.;
  q *= 1.-.18*uKick;
  q = rot(-t*.07)*q;
  vec2 p = kfold(q, n);
  for(int i=0;i<3;i++){ p = abs(p)/dot(p,p) - vec2(.92+.06*sin(t*.23), .58+.08*cos(t*.19)); p = rot(.3)*p; }
  float fog; vec2 b = tunnel(q, n, uTunnelK*1.25, fog);
  b += p*.012;
  return layersAt(b, uSep*1.6, 1.6) * fog * .5;
}

void main(){
  vec2 fc = gl_FragCoord.xy;
  vec2 q = (fc - .5*uRes)/uRes.y;
  if(uGlitch > 0.){
    float sl = floor(fc.y/uRes.y*28.), g = h21(vec2(sl, floor(uTime*11.)));
    q.x += (g > .78 ? (g-.78)*1.6 : 0.) * uGlitch * sign(h11(sl+3.)-.5);
  }
  vec3 col = modeColor(uModeA, q, uSegA);
  if(uFade > .001) col = mix(col, modeColor(uModeB, q, uSegB), uFade);
  col *= uIntensity * uBoardFade;
  vec2 uv = fc/uRes, c = uv-.5; float asp = uRes.x/uRes.y;
  c.x *= asp; c = rot(uRot)*c*(1.-uZoom); c.x /= asp;
  vec3 prev = texture(uPrev, c+.5).rgb * uDecay;
  prev = mix(prev, prev.brg, .025);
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
  if(uGlitch > .3){ float blk = floor(uv.y*14.); float g = h21(vec2(blk, floor(uTime*13.))); if(g > .86) uv.x += (g-.86)*.35*uGlitch; }
  float ch = uChroma*(.003 + .025*r2) + uGlitch*.01*step(.6, h11(floor(uTime*9.)));
  vec2 off = normalize(c+1e-5)*ch;
  vec3 col = vec3(texture(uFb, uv+off).r, texture(uFb, uv).g, texture(uFb, uv-off).b);
  if(uGlitch > .5 && h11(floor(uTime*7.)) > .7) col = col.brg;
  vec3 bl = texture(uB1, uv).rgb + texture(uB2, uv).rgb*1.1;
  col += bl*(1.+.4*uKick)*uBloom;
  col = 1.-exp(-col*uExposure);
  col *= smoothstep(1.05, .2, length(c*vec2(1.,1.15))*1.25);
  col *= .97 + .03*sin(gl_FragCoord.y*1.7);
  col += (h21(gl_FragCoord.xy + fract(uTime*7.)*91.) - .5)*.03*uGrain;
  o = vec4(max(col, 0.), 1.); }`
