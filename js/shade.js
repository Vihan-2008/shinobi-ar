// Shader layer: fire, lightning, water, chakra and distortion, drawn on the graphics card.
//
// Effects queue quads during a layer; flush() renders them in one go into an off-screen WebGL canvas
// and copies that into the 2D frame. Everything therefore ends up in the same canvas as the camera
// picture, so photos, recordings and the person cut-out keep working. Colours are written with their
// own opacity (premultiplied) instead of being added to the picture, so fire still looks like fire in
// front of a bright window.
//
// If WebGL2 is missing or only emulated on the processor, `ok` is false and every effect falls back to
// its plain canvas drawing.

import { fbmTile } from './particles.js';

const VERT = `#version 300 es
in vec4 v; uniform vec2 R; out vec2 p; out vec2 q;
void main(){ p = v.xy; q = v.zw; gl_Position = vec4(v.x / R.x * 2. - 1., 1. - v.y / R.y * 2., 0., 1.); }`;

const HEAD = `#version 300 es
precision highp float;
uniform sampler2D N, S; uniform vec2 R; uniform float T; uniform vec4 A, B, C; uniform vec3 K;
in vec2 p; in vec2 q; out vec4 o;
#define TAU 6.2831853
vec4 nz(vec2 x){ return texture(N, x); }
float sat(float x){ return clamp(x, 0., 1.); }
mat2 rot(float a){ float s = sin(a), c = cos(a); return mat2(c, -s, s, c); }
// Emissive colour with an opacity of its own: bright parts cover what is behind them.
vec4 emit(vec3 c, float a){ c = max(c, 0.); float m = max(c.r, max(c.g, c.b)); a = clamp(max(a, m), 0., 1.); return vec4(min(c, vec3(a)), a); }
vec3 burn(float h){
  vec3 c = mix(vec3(.16, .015, .0), vec3(.86, .13, .015), smoothstep(.0, .34, h));
  c = mix(c, vec3(1., .47, .05), smoothstep(.28, .58, h));
  c = mix(c, vec3(1., .83, .33), smoothstep(.55, .82, h));
  return mix(c, vec3(1., .98, .86), smoothstep(.82, 1.12, h));
}
`;

/* Each shader's inputs: A, B, C are vec4s set by the effect that queues it, K a colour. */
const FRAG = {
  // Fireball or comet. A = tail xy, head xy · B = tail width, head radius, seed, strength
  fire: `void main(){
    vec2 a = A.xy, b = A.zw, ab = b - a; float L = max(length(ab), 1.), r0 = B.x, r1 = B.y;
    float u = sat(dot(p - a, ab) / (L * L));
    vec2 ax = ab / L, d = p - b;
    // the ball: noise wrapped round a sphere and rolling upwards, flames licking off its edge
    float l = length(d) / r1, z = sqrt(max(0., 1. - l * l));
    vec2 s = d / r1 / (1. + .75 * z);
    vec2 w = nz(s * .3 + vec2(B.z, T * .16)).rg - .5;
    float f = nz(s * .46 + w * .55 + vec2(B.z * 1.7, T * .34)).r;
    float g = nz(s * 1.15 + w * .8 + vec2(-B.z, T * .62)).g;
    float lift = max(0., -d.y / r1);
    float edge = .94 + (f - .5) * .5 + (g - .5) * .24 + lift * .2;
    float ball = smoothstep(edge, edge - .26, l);
    float vein = smoothstep(.35, .85, nz(s * .62 + w * .9 + vec2(B.z * 2.3, T * .28)).b);
    float h = ball * (.1 + .78 * f + .5 * (g - .5) + .3 * vein + .2 * z * z * smoothstep(.7, .0, l));
    // the stream that feeds it
    float wd = mix(r0, r1 * .55, u * u) + 1.;
    float side = dot(p - a, vec2(-ax.y, ax.x)) / wd;
    float along = dot(p - a, ax) / L;
    float sn = nz(vec2(side * .22 + B.z, u * L / (r1 * 3. + 60.) - T * 1.5)).r;
    float tail = smoothstep(1. , .1, abs(side) + (sn - .5) * 1.5) * smoothstep(-.02, .06, along) * smoothstep(1.06, .9, along);
    h = max(h, tail * (.3 + .62 * sn) * mix(1.15, .8, u));
    h *= B.w;
    float halo = exp(-l * 1.9) * .34 * B.w;
    o = emit(burn(h) * smoothstep(.03, .3, h) + vec3(1., .33, .05) * halo * (1. - ball), smoothstep(.1, .5, h) * .96);
  }`,

  // Black flames. A = base xy, size, seed · B.x = strength
  black: `void main(){
    vec2 d = (p - A.xy) / A.z; d.y = -d.y;
    float up = d.y + .28;
    vec2 w = nz(vec2(d.x * .22 + A.w, d.y * .16 - T * .3)).rg - .5;
    float f = nz(vec2(d.x * .5 + w.x * .5 + A.w, d.y * .3 - T * .55)).r;
    float t = nz(vec2(d.x * 1.3 + A.w * 2., d.y * .62 - T * .95 + w.y)).g;
    float wid = mix(.78, .16, sat(up / 1.75)) * smoothstep(-.12, .16, up);
    float x = d.x + w.x * .55 * sat(up);
    float body = 1.35 - abs(x) / max(wid, .001) - up * .3 + (f - .5) * 1.25 + (t - .5) * .8;
    body -= smoothstep(.3, -.08, up) * (.35 + t * 1.5); // ragged at the foot, never a cut edge
    body *= B.x;
    float k = smoothstep(.0, .16, body);
    float rim = smoothstep(-.12, .05, body) * smoothstep(.42, .06, body);
    float inner = smoothstep(.74, .98, t + f * .3) * k * smoothstep(1.3, .3, body);
    vec3 c = mix(vec3(.72, .03, .2), vec3(1., .62, .72), rim * rim) * rim + vec3(.42, .02, .17) * inner * .7;
    o = vec4(min(c, vec3(1.)), max(k * .97, max(c.r, c.b))) * smoothstep(1.75, 1.35, up);
  }`,

  // Lightning held in a hand. A = centre xy, size, seed · B = strength, reach
  spark: `void main(){
    vec2 d = (p - A.xy) / A.z; float l = length(d), th = atan(d.y, d.x), g = 0.;
    float step1 = floor(T * 17. + A.w);
    for (int i = 0; i < 11; i++) {
      float fi = float(i), s = floor(T * (11. + mod(fi, 4.) * 3.) + fi * 7.3);
      vec4 h = nz(vec2(s * .1371 + fi * .211, fi * .377 + A.w)).rgba;
      float a0 = fract(h.r * 7.3 + fi * .0909 + h.g * 3.1) * TAU;
      float len = B.y * (.45 + 1.25 * fract(h.g * 9.7 + fi * .37));
      float j = (nz(vec2(l * .19 + h.r * 5., s * .071)).r - .5) * 1.5 + (nz(vec2(l * .8 + h.g * 3., s * .13)).g - .5) * .5;
      float da = mod(th - a0 - j * smoothstep(0., .8, l) + 3.14159, TAU) - 3.14159;
      float dist = abs(da) * max(l, .12) + step(1.4, abs(da)) * 4.;
      float w = .011 * (1.25 - l / len);
      g += max(0., w) / (dist * dist * 9. + dist * .32 + .006) * smoothstep(len, len * .6, l);
    }
    float fl = .82 + .36 * nz(vec2(step1 * .137, .3)).r;
    float core = exp(-l * l * 9.) * 1.5 * fl, halo = exp(-l * 1.75) * .6 * fl;
    float veil = smoothstep(.52, .8, nz(d * .4 + vec2(T * .9, step1 * .31)).b) * exp(-l * 1.5) * .7;
    vec3 c = vec3(.2, .5, 1.) * (halo + g * .55) + vec3(.62, .86, 1.) * (g * .5 + veil) + vec3(1.) * (core + smoothstep(.55, 1.9, g) * .9);
    o = emit(c * B.x, 0.);
  }`,

  // Rasengan. A = centre xy, radius, blades (0..1) · B.x = strength
  orb: `
  float streak(vec3 n, vec3 ax, float a, float s){
    vec3 u = normalize(cross(ax, vec3(.31, .77, .55))), v = cross(ax, u);
    float lat = dot(n, ax), lon = atan(dot(n, v), dot(n, u)) + a;
    float w = nz(vec2(lon / TAU * 2. + lat * .7 + s, lat * .9 + s)).r;
    return smoothstep(.5, .92, nz(vec2(lon / TAU + s + w * .16, lat * 1.9 + s * 3.)).b + (w - .5) * .3) * (1.15 - abs(lat) * .6);
  }
  void main(){
    vec2 d = (p - A.xy) / A.z; float l = length(d), th = atan(d.y, d.x); vec3 c = vec3(0.); float al = 0.;
    if (A.w > .01) {
      // four wind blades, each trailing its own motion blur, and the thin disc they cut
      float turn = th + T * 13. - 1.15 * log(max(l, .2));
      float k = mod(turn, TAU / 4.) / (TAU / 4.);
      float out1 = smoothstep(3.75, 2.4, l), in1 = smoothstep(.8, 1.15, l);
      float thick = mix(.62, .1, sat((l - 1.) / 2.7));
      float blade = smoothstep(thick, 0., k) * smoothstep(-.001, .035, k);
      float ed = exp(-k * 26.) + exp(-(1. - k) * 40.);
      float fib = .65 + .7 * nz(vec2(k * .8, l * .42 - T * 1.8)).b;
      float disc = exp(-pow((l - 2.35) * 7., 2.)) * .4 + exp(-pow((l - 3.1) * 9., 2.)) * .22;
      c += (vec3(.5, .8, 1.) * blade * .62 * fib + vec3(.95, .99, 1.) * ed * .9 * smoothstep(3.7, 1.4, l)) * out1 * in1 * A.w;
      c += vec3(.55, .82, 1.) * disc * A.w * (.7 + .5 * nz(vec2(th / TAU * 3. + T * 2., .4)).r);
    }
    // the ball
    if (l < 1.) {
      vec3 n = vec3(d, sqrt(1. - l * l));
      float s = streak(n, normalize(vec3(.2, .9, .35)), T * 9., .13) + streak(n, normalize(vec3(-.8, .35, .4)), -T * 7.4, .47)
              + streak(n, normalize(vec3(.6, -.45, .66)), T * 11., .81);
      float fres = pow(1. - n.z, 2.2);
      float core = exp(-l * l * 5.5);
      c += vec3(.05, .24, .85) * (.5 + .3 * n.z) + vec3(.3, .68, 1.) * s * .62 + vec3(1.) * smoothstep(.75, 1.7, s) * .55
         + vec3(.55, .84, 1.) * fres * 1.15 + vec3(.95, .99, 1.) * core * 1.1;
      float sp = pow(sat(dot(n, normalize(vec3(-.45, -.6, .66)))), 34.);
      c += vec3(1.) * sp * .6; al = .72 * smoothstep(1., .95, l);
      c *= smoothstep(1., .965, l);
    }
    // wind being drawn round it
    float sw = nz(vec2(th / TAU * 2. + T * 1.3 + l * .55, l * .5 - T * .35)).b;
    float ring = smoothstep(.56, .86, sw) * smoothstep(.95, 1.1, l) * smoothstep(1.9, 1.1, l);
    c += vec3(.5, .8, 1.) * ring * .55 + vec3(.12, .42, 1.) * exp(-max(l - .9, 0.) * 2.1) * step(1., l) * .62;
    o = emit(c * B.x, al * B.x);
  }`,

  // Body of the water dragon. q = (across -1..1, along in radii) · S = picture · A.x = strength · B = foam, radius
  water: `void main(){
    float s = q.x, z = sqrt(max(0., 1. - s * s));
    vec2 uv = vec2(s * .42, q.y * .16);
    vec4 a = nz(uv + vec2(T * .05, -T * .5)), b = nz(uv * 2.3 + vec2(-T * .06, -T * .95));
    // overlapping scales catch the light down the length of the body
    vec2 g = vec2(asin(clamp(s, -1., 1.)) * 2.4, q.y * 2.2); g.x += step(1., mod(g.y, 2.)) * .5;
    vec2 cell = fract(g) - vec2(.5, .15); float sc = smoothstep(.62, .5, length(cell * vec2(1., .8)));
    vec3 n = normalize(vec3(s + (a.r - .5) * 1.1 + (b.g - .5) * .5, (b.r - .5) * .9 + cell.y * .35 * sc, z + .12));
    vec3 bg = texture(S, (p + n.xy * B.y * .55) / R).rgb;
    float fres = pow(1. - sat(n.z), 2.);
    vec3 c = mix(vec3(.02, .16, .42), vec3(.1, .52, .86), sat(.25 + z * .5 + a.r * .5));
    c = mix(c, bg * vec3(.55, .85, 1.1), .3 * z);
    c += vec3(.35, .75, 1.) * smoothstep(.5, .8, b.b) * .42 + vec3(.7, .93, 1.) * fres * .55 + sc * .05;
    vec3 L = normalize(vec3(-.45, -.55, .7));
    c += vec3(1.) * (pow(sat(dot(reflect(-L, n), vec3(0., 0., 1.))), 22.) * 1.1);
    float foam = smoothstep(.55, .95, abs(s) + (b.r - .5) * .9 + B.x * .35);
    c = mix(c, vec3(.93, .99, 1.), foam * .85);
    float al = smoothstep(1., .8, abs(s) + (a.g - .5) * .55) * A.x;
    o = vec4(min(c, vec3(1.)) * al, al);
  }`,

  // The person's outline on fire with chakra. S = body outline · A = mirror, centre x, height of the flames, strength
  aura: `float m(vec2 x){ vec2 u = x / R; if (A.x > .5) u.x = 1. - u.x; return texture(S, clamp(u, .002, .998)).a; }
  void main(){
    float h = A.z, best = 0., soft = 0.;
    vec2 w = nz(p / h * .16 + vec2(0., T * .42)).rg - .5;
    float f = nz(p / h * vec2(.42, .2) + w * .3 + vec2(0., T * .85)).r;
    for (int i = 0; i < 9; i++) {
      float k = float(i) / 8.;
      vec2 x = p + vec2(w.x * h * .75 * k, h * k);
      vec2 sp = vec2(h * (.05 + .1 * (1. - k)), 0.);
      float v = (m(x) + m(x + sp) + m(x - sp)) / 3.;
      best = max(best, v * (1. - k * .92)); soft += v;
    }
    soft /= 9.;
    float fl = best * 1.25 - (1. - f) * .95 + .1;
    float a = smoothstep(.0, .5, fl);
    vec3 c = K * (a * .85 + soft * .4) + mix(K, vec3(1.), .72) * smoothstep(.34, .95, fl) * .85;
    o = emit(c * A.w, a * .55 * A.w);
  }`,

  // The chakra guardian: takes its line drawing (S) and sets it alight. A = flame height px, strength
  guardian: `vec3 g(vec2 x){ vec2 u = x / R; vec4 c = texture(S, u); return c.rgb * step(0., u.y); }
  void main(){
    float h = A.x;
    vec2 w = nz(p / h * .05 + vec2(.2, T * .16)).rg - .5;
    vec2 w2 = nz(p / h * .17 + vec2(.6, T * .5)).rg - .5;
    vec2 j = w * h * .5 + w2 * h * .22;
    vec3 base = g(p + j * .16), rise = vec3(0.); float sum = 0.;
    for (int i = 1; i < 9; i++) {
      float k = float(i) / 8.;
      rise = max(rise, g(p + j * (.5 + 1.6 * k) + vec2(0., h * k)) * (1. - k * .9));
    }
    vec3 soft = (g(p + vec2(h * .3, 0.)) + g(p - vec2(h * .3, 0.)) + g(p + vec2(0., h * .3)) + g(p - vec2(0., h * .3)) + g(p + h * .2) + g(p - h * .2)) / 6.;
    float f = nz(p / h * vec2(.2, .1) + w * .35 + vec2(0., T * .5)).r;
    float lum = max(base.r, max(base.g, base.b)), rl = max(rise.r, max(rise.g, rise.b)), sl = max(soft.r, max(soft.g, soft.b));
    float lick = smoothstep(.36, .74, f + rl * .42) * rl;
    vec3 c = K * (sl * .22 + lick * .7) + base * (.62 + .5 * f) + mix(K, vec3(1.), .7) * smoothstep(.72, 1.15, lum + lick * .22) * .7;
    float body = sat(sl * .9 + lum * .6 + lick * .4);
    // a dense, darker tint inside, so it reads as a solid giant instead of light on a window
    o = emit(c * A.y, body * .8 * A.y);
  }`,

  // Space being pulled through a point. S = picture · A = centre xy, radius, strength
  warp: `void main(){
    vec2 d = p - A.xy; float l = length(d) / A.z; if (l > 1.25) { o = vec4(0.); return; }
    float k = sat(1. - l), e = A.w;
    float tw = e * (k * k * 9. + k * 1.6) + T * 2.6 * k * e;
    vec2 r = rot(tw) * d * (1. + k * 1.9 * e);
    vec2 ca = normalize(d + .001) * k * A.z * .055 * e;
    vec3 c = vec3(texture(S, (A.xy + r + ca) / R).r, texture(S, (A.xy + r) / R).g, texture(S, (A.xy + r - ca) / R).b);
    float th = atan(d.y, d.x);
    float arm = nz(vec2(th / TAU * 3. + log(max(l, .02)) * .62 + T * .55, l * .35 + T * .12)).b;
    float line = smoothstep(.6, .9, arm) * smoothstep(1.02, .7, l) * smoothstep(.03, .2, l);
    c = c * mix(1., .28, smoothstep(1., .25, l) * e) + vec3(.56, .36, 1.) * line * .5 * e;
    c = mix(c, vec3(.0), smoothstep(.26, .06, l) * e);
    c += vec3(.72, .55, 1.) * exp(-pow((l - .2) * 15., 2.)) * .75 * e;
    float a = smoothstep(1.02, .82, l);
    float edge = exp(-pow((l - .97) * 13., 2.)) * .4 * e;
    o = vec4(min(c * a + vec3(.5, .35, .95) * edge, vec3(1.)), max(a, edge));
  }`,

  // Shockwave that bends the picture. S = picture · A = centre xy, radius, width · B = strength, dust
  shock: `void main(){
    vec2 d = p - A.xy; float l = length(d); vec2 n = d / max(l, 1.);
    float th = atan(d.y, d.x), rag = (nz(vec2(th / TAU * 4., T * .2)).r - .5) * A.w * 1.1;
    float x = (l - A.z - rag) / A.w, band = exp(-x * x), lead = exp(-pow((x - .85) * 4.5, 2.));
    float push = band * A.w * .85 * B.x;
    vec2 u = p - n * push, ca = n * band * A.w * .13 * B.x;
    vec3 c = vec3(texture(S, (u - ca) / R).r, texture(S, u / R).g, texture(S, (u + ca) / R).b);
    float ray = smoothstep(.55, .95, nz(vec2(th / TAU * 9., l / 2400. - T * .6)).b) * smoothstep(1., .3, abs(l / max(A.z, 1.) - .72) * 3.);
    c = c * (1. + band * .3) + vec3(.92, .9, 1.) * (lead * .75 + ray * .28) * B.x;
    float a = smoothstep(.02, .3, band);
    c *= a; c += vec3(.86, .84, 1.) * (lead * .5 + ray * .25) * (1. - a) * B.x;
    o = vec4(min(c, vec3(1.)), max(a, max(c.r, c.b)));
  }`,

  // Drifting night clouds around a moon. A = moon xy, radius, strength · K = light colour
  sky: `void main(){
    vec2 x = p / R.y; vec2 w = nz(x * .22 + T * .004).rg - .5;
    float f = nz(vec2(x.x * .34 + T * .013, x.y * .85) + w * .35).r * .7 + nz(vec2(x.x * .9 + T * .03, x.y * 2.1) + w).g * .3;
    float l = length(p - A.xy) / A.z;
    float cl = smoothstep(.45, .72, f) * smoothstep(1., .25, x.y);
    float lit = exp(-max(l - .8, 0.) * .75);
    float th = atan(p.y - A.y, p.x - A.x);
    float ray = pow(nz(vec2(th / TAU * 3. + T * .008, .37)).r, 3.) * exp(-l * .28) * smoothstep(.95, 1.5, l);
    vec3 c = K * cl * (.1 + lit * .95) + K * ray * 1.1;
    float a = cl * mix(.72, .5, sat(1.3 - l));
    o = vec4(min(c, vec3(1.)) * A.w, sat(max(a, max(c.r, max(c.g, c.b)))) * A.w);
  }`,
};

export class Shade {
  constructor() {
    this.scale = 0.8;
    this.queue = [];
    this.time = 0;
    this.ok = this.init();
  }

  init() {
    const cv = this.canvas = document.createElement('canvas');
    cv.addEventListener('webglcontextlost', e => { e.preventDefault(); this.ok = false; });
    cv.addEventListener('webglcontextrestored', () => { this.ok = this.setup(); });
    this.gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true });
    if (!this.gl) return false;
    // Browsers without a graphics chip emulate one on the processor, which is slower than plain drawing.
    const info = this.gl.getExtension('WEBGL_debug_renderer_info');
    if (info && /swiftshader|llvmpipe|software|basic render/i.test(this.gl.getParameter(info.UNMASKED_RENDERER_WEBGL))) return false;
    return this.setup();
  }

  setup() {
    const gl = this.gl;
    this.progs = {};
    this.tex = new Map();
    this.vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.noise = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, fbmTile(256));
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    // Compile everything up front, so the first cast of a jutsu never stutters.
    const vs = this.shader(gl.VERTEX_SHADER, VERT);
    for (const [name, src] of Object.entries(FRAG)) {
      const pr = gl.createProgram();
      gl.attachShader(pr, vs);
      gl.attachShader(pr, this.shader(gl.FRAGMENT_SHADER, HEAD + src));
      gl.bindAttribLocation(pr, 0, 'v');
      gl.linkProgram(pr);
      this.progs[name] = { pr };
    }
    return true;
  }

  shader(type, src) {
    const gl = this.gl, s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  }

  /** A linked program with its uniform places, or null when this card can't run it. */
  program(name) {
    const e = this.progs[name], gl = this.gl;
    if (e.at === undefined) {
      if (!gl.getProgramParameter(e.pr, gl.LINK_STATUS)) {
        console.error(`Effect shader "${name}" did not build`, gl.getProgramInfoLog(e.pr), gl.getAttachedShaders(e.pr).map(s => gl.getShaderInfoLog(s)).join(''));
        e.at = null;
        this.ok = false;
      } else {
        e.at = {};
        for (const u of ['N', 'S', 'R', 'T', 'A', 'B', 'C', 'K']) e.at[u] = gl.getUniformLocation(e.pr, u);
        gl.useProgram(e.pr);
        gl.uniform1i(e.at.N, 0);
        gl.uniform1i(e.at.S, 1);
      }
    }
    return e.at && e;
  }

  /** Queue a rectangle (x, y, w, h in frame pixels) for the current layer. */
  quad(name, x, y, w, h, opts) {
    const X = x + w, Y = y + h;
    this.queue.push({ name, box: [x, y, X, Y], verts: [x, y, 0, 0, X, y, 1, 0, x, Y, 0, 1, X, Y, 1, 1], ...opts });
  }

  /** Queue a triangle strip: verts = [x, y, across, along, …]. */
  strip(name, verts, opts) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < verts.length; i += 4) {
      x0 = Math.min(x0, verts[i]); x1 = Math.max(x1, verts[i]);
      y0 = Math.min(y0, verts[i + 1]); y1 = Math.max(y1, verts[i + 1]);
    }
    this.queue.push({ name, box: [x0, y0, x1, y1], verts, ...opts });
  }

  upload(src) {
    const gl = this.gl;
    let t = this.tex.get(src);
    gl.activeTexture(gl.TEXTURE1);
    if (!t) {
      t = gl.createTexture();
      this.tex.set(src, t);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } else gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  }

  /** Render the queued layer and copy it into the frame. */
  flush(ctx, W, H) {
    const Q = this.queue, gl = this.gl;
    if (!Q.length) return;
    this.queue = [];
    if (!this.ok || gl.isContextLost()) return;
    const w = Math.max(2, Math.round(W * this.scale)), h = Math.max(2, Math.round(H * this.scale));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const sent = new Set();
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (const q of Q) {
      const pr = this.program(q.name);
      if (!pr) return;
      gl.useProgram(pr.pr);
      if (q.src) {
        if (sent.has(q.src)) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tex.get(q.src)); } else { this.upload(q.src); sent.add(q.src); }
      }
      gl.uniform2f(pr.at.R, W, H);
      gl.uniform1f(pr.at.T, q.t ?? this.time);
      if (q.A) gl.uniform4fv(pr.at.A, q.A);
      if (q.B) gl.uniform4fv(pr.at.B, q.B);
      if (q.C) gl.uniform4fv(pr.at.C, q.C);
      if (q.K) gl.uniform3fv(pr.at.K, q.K);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(q.verts), gl.STREAM_DRAW);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, q.verts.length / 4);
      x0 = Math.min(x0, q.box[0]); y0 = Math.min(y0, q.box[1]);
      x1 = Math.max(x1, q.box[2]); y1 = Math.max(y1, q.box[3]);
    }
    // Copy only the part that was touched, on whole pixels of the small canvas so nothing shimmers.
    const kx = W / w, ky = H / h;
    const sx = Math.max(0, Math.floor(x0 / kx)), sy = Math.max(0, Math.floor(y0 / ky));
    const sw = Math.min(w, Math.ceil(x1 / kx)) - sx, sh = Math.min(h, Math.ceil(y1 / ky)) - sy;
    if (sw <= 0 || sh <= 0) return;
    ctx.drawImage(this.canvas, sx, sy, sw, sh, sx * kx, sy * ky, sw * kx, sh * ky);
  }
}
