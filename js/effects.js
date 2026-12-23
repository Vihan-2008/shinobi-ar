// Jutsu & dōjutsu-ability visual effects, plus the FX manager that layers them.

import {
  glowSprite, puffSprite, blackFlameSprite, rockSprite, flameSprite, litSprite, fbmTile, ParticleSystem,
  rand, clamp, lerp, easeOut, easeIn, mulberry32,
} from './particles.js';
import { patternCanvas } from './dojutsu.js';
import { HAND_CONNECTIONS, FACE_IDX } from './tracking.js';
import { Shade } from './shade.js';

const TAU = Math.PI * 2;
const hexRgb = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const unit = h => hexRgb(h).map(v => v / 255);
const pick = arr => arr[(Math.random() * arr.length) | 0];

/* ═════════════════════════ FX manager ═════════════════════════ */

export class FX {
  constructor(sfx) {
    this.sfx = sfx;
    this.ps = new ParticleSystem(3500);
    this.shade = new Shade();
    this.effects = [];
    this.world = { face: null, hands: [], W: 1280, H: 720 };
    this.shakeAmt = 0;
    this.flashes = [];
    this.callouts = [];
    this.hud = [];
    this.snapshot = null;      // canvas copy of the frame (set by main)
    this.person = null;        // { ready, canvas, history(delay) } (set by main)
    this.preview = false;      // the camera is off (set by main)
    this.mask = null;          // { ready, canvas, mirror, edges } (set by main)
    this.auraCanvas = document.createElement('canvas');
    this.spr = {
      fire: [glowSprite('#fff7d0', 64, 0.35), glowSprite('#ffd04a', 64, 0.25), glowSprite('#ff8a1a', 64, 0.18), glowSprite('#e0400e', 64, 0.12), glowSprite('#8a1a06', 64, 0.1)],
      fireSmoke: puffSprite('#3a302a', 128, 3),
      smoke: [puffSprite('#f4f1ea', 128, 1), puffSprite('#e2ddd4', 128, 2), puffSprite('#cfcac0', 128, 3), puffSprite('#ffffff', 128, 4)],
      blue: glowSprite('#3d8bff', 64, 0.1),
      cyan: glowSprite('#9fe6ff', 48, 0.25),
      white: glowSprite('#ffffff', 64, 0.3),
      spark: glowSprite('#e6f6ff', 32, 0.45),
      purple: glowSprite('#b48cff', 64, 0.15),
      violetRim: glowSprite('#8c1450', 48, 0.1),
      black: [blackFlameSprite(96, 1), blackFlameSprite(96, 2), blackFlameSprite(96, 3), blackFlameSprite(96, 4)],
      dust: [puffSprite('#8a735a', 128, 5), puffSprite('#a08868', 128, 6)],
      rocks: [rockSprite(48, 1), rockSprite(48, 2), rockSprite(48, 3), rockSprite(48, 4)],
      water: glowSprite('#7fd3ff', 48, 0.35),
      foam: glowSprite('#effcff', 32, 0.5),
      ember: glowSprite('#ffb347', 32, 0.45),
      eyeGlow: glowSprite('#ffb347', 256, 0.12),
      chakra: glowSprite('#58b4ff', 48, 0.3),
      moonlight: glowSprite('#f2e8ff', 64, 0.2),
    };
  }

  get W() { return this.world.W; }
  get H() { return this.world.H; }

  add(e) { this.effects.push(e); return e; }
  find(Cls) { return this.effects.find(e => e instanceof Cls && !e.done); }
  has(Cls) { return !!this.find(Cls); }

  clearAll() {
    for (const e of this.effects) e.finish();
    this.effects = [];
    this.ps.clear();
    this.callouts = [];
  }

  update(dt) {
    for (const e of this.effects) {
      if (e.done) continue;
      // A clone's copy of a jutsu ends as soon as its clone is gone.
      if (e.xf && !e.xf()) { e.finish(); continue; }
      e.update(dt);
    }
    this.effects = this.effects.filter(e => !e.done);
    this.ps.update(dt);
    this.shade.time += dt;
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 40);
    for (const f of this.flashes) f.a -= dt * f.decay;
    this.flashes = this.flashes.filter(f => f.a > 0);
    for (const c of this.callouts) c.t += dt;
    this.callouts = this.callouts.filter(c => c.t < c.dur);
  }

  needsSeg() { return this.effects.some(e => e.needsSeg); }
  needsSnapshot() { return this.effects.some(e => e.needsSnapshot); }

  /** Map face geometry into a clone's frame: q = (ox + x·s, oy + y·s). */
  xfFace(f, x) {
    if (!f || !x) return f;
    const P = p => ({ x: x.ox + p.x * x.s, y: x.oy + p.y * x.s });
    const eye = e => ({
      ...e, iris: P(e.iris), irisR: e.irisR * x.s, lowerLid: P(e.lowerLid), upperLid: P(e.upperLid),
      center: P(e.center), inner: P(e.inner), outer: P(e.outer), width: e.width * x.s, poly: e.poly.map(P),
    });
    return {
      ...f, pts: null, mouth: P(f.mouth), nose: P(f.nose), chin: P(f.chin), top: P(f.top), center: P(f.center),
      gaze: P(f.gaze), thirdEye: P(f.thirdEye), faceW: f.faceW * x.s, faceH: f.faceH * x.s, eyeSpan: f.eyeSpan * x.s,
      left: eye(f.left), right: eye(f.right),
    };
  }

  xfHands(hs, x) {
    if (!x) return hs;
    const P = p => ({ x: x.ox + p.x * x.s, y: x.oy + p.y * x.s, z: p.z });
    return hs.map(h => ({ ...h, pts: h.pts.map(P), palm: P(h.palm), tip: P(h.tip), size: h.size * x.s }));
  }
  wantsHistory() { return this.effects.some(e => e.wantsHistory); }
  hasBack() { return this.effects.some(e => e.hasBack); }

  modes() {
    const m = {};
    for (const e of this.effects) if (e.mode) m[e.mode] = Math.max(m[e.mode] || 0, e.modeWeight());
    return m;
  }

  drawBack(ctx) {
    for (const e of this.effects) e.hasBack && e.drawBack(ctx);
    this.shade.flush(ctx, this.W, this.H);
  }
  draw(ctx) {
    for (const e of this.effects) e.draw(ctx);
    this.shade.flush(ctx, this.W, this.H);
  }

  /**
   * Let the jutsu light the scene: the room dims a little and whatever is near the effect is lit in
   * its colour. Runs on the camera layer before anything is cut out of it, so you, your eyes and your
   * clones all catch the light.
   */
  drawLight(b) {
    let dim = 0;
    const lights = [];
    for (const e of this.effects) {
      const l = !e.done && !e.silent && e.light();
      if (l && l.k > 0.01) { lights.push(l); dim = Math.max(dim, (l.dim ?? 0.4) * clamp(l.k)); }
    }
    if (!lights.length) return;
    const { W, H } = this;
    b.save();
    b.globalAlpha = dim;
    b.fillStyle = '#05060c';
    b.fillRect(0, 0, W, H);
    b.globalAlpha = 1;
    b.globalCompositeOperation = 'color-dodge';
    for (const l of lights.slice(0, 3)) {
      const c = hexRgb(l.color), g = b.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r);
      for (const [at, v] of [[0, 0.72], [0.25, 0.52], [0.55, 0.24], [0.8, 0.07], [1, 0]]) {
        g.addColorStop(at, `rgb(${c.map(q => Math.round(q * v * clamp(l.k))).join(',')})`);
      }
      b.fillStyle = g;
      b.fillRect(l.x - l.r, l.y - l.r, l.r * 2, l.r * 2);
    }
    b.restore();
  }
  drawParticles(ctx) { this.ps.draw(ctx); }
  drawTop(ctx) {
    for (const e of this.effects) e.drawTop(ctx);
    for (const h of this.hud) drawChargeRing(ctx, h);
    this.hud.length = 0;
  }

  drawScreen(ctx) {
    const { W, H } = this;
    for (const f of this.flashes) {
      ctx.save();
      ctx.globalCompositeOperation = f.blend;
      ctx.globalAlpha = clamp(f.a);
      ctx.fillStyle = f.color;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
    for (const c of this.callouts) drawCallout(ctx, c, W, H, this.visibleW || W);
  }

  shake(a) { this.shakeAmt = Math.max(this.shakeAmt, a); }
  flash(color, a = 0.6, decay = 2, blend = 'lighter') { this.flashes.push({ color, a, decay, blend }); }

  callout(data) {
    this.callouts = [];
    const c = { ...data, t: 0, dur: data.dur || 2.6, brush: makeBrush(data.seed || Math.random() * 1e5) };
    c.text = makeCalloutText(c); // rendered once; drawing a pre-made image each frame is far cheaper than blurred text
    this.callouts.push(c);
  }

  ring(x, y, r, p, color) { this.hud.push({ x, y, r, p, color }); }

  /**
   * Additive coloured silhouette glow from the segmentation mask. The softness comes from drawing the
   * mask into a tiny canvas and stretching it back up, which costs almost nothing, unlike a canvas
   * blur filter (that can fall back to the CPU on some laptops and stall the whole page).
   */
  drawAura(ctx, color, scale, blur, alpha, cx) {
    const m = this.mask;
    if (!m || !m.ready) return false;
    const { W, H } = this;
    const div = Math.max(4, Math.min(22, Math.round(blur / 1.5)));
    const aw = Math.max(8, Math.round(W / div)), ah = Math.max(8, Math.round(H / div));
    this.auraCanvases ||= {};
    const a = this.auraCanvases[div] || (this.auraCanvases[div] = document.createElement('canvas'));
    if (a.width !== aw || a.height !== ah) { a.width = aw; a.height = ah; }
    const x = a.getContext('2d');
    x.globalCompositeOperation = 'source-over';
    x.clearRect(0, 0, aw, ah);
    x.save();
    x.imageSmoothingQuality = 'high';
    if (m.mirror) { x.translate(aw, 0); x.scale(-1, 1); }
    x.drawImage(m.canvas, 0, 0, aw, ah);
    x.restore();
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = color;
    x.fillRect(0, 0, aw, ah);
    x.globalCompositeOperation = 'source-over';
    const ax = cx ?? W / 2;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(alpha);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(a, ax - ax * scale, H - H * scale, W * scale, H * scale);
    ctx.restore();
    return true;
  }

  nearestHand(p, maxD = Infinity) {
    let best = null, bd = maxD;
    for (const h of this.world.hands) {
      const d = Math.hypot(h.palm.x - p.x, h.palm.y - p.y);
      if (d < bd) { bd = d; best = h; }
    }
    return best;
  }

  poof(x, y, scale = 1) {
    const S = this.spr;
    const n = Math.round(34 * this.ps.scale);
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU), sp = rand(80, 340) * scale;
      this.ps.emit({
        x: x + Math.cos(a) * 20 * scale, y: y + Math.sin(a) * 20 * scale,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, drag: 2.6,
        life: rand(0.6, 1.1), size: rand(70, 130) * scale, size1: rand(180, 280) * scale,
        sprite: pick(S.smoke), blend: 'source-over', alpha: 0.9, rot: rand(0, TAU), vr: rand(-1, 1), fadeIn: 0.02,
      });
    }
    this.sfx.poof();
  }
}

function drawChargeRing(ctx, { x, y, r, p, color }) {
  const w = Math.max(3, r * 0.08);
  const end = -Math.PI / 2 + TAU * clamp(p);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = w;
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.3; // soft halo without shadowBlur
  ctx.lineWidth = w * 3;
  ctx.beginPath();
  ctx.arc(x, y, r, -Math.PI / 2, end);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.arc(x, y, r, -Math.PI / 2, end);
  ctx.stroke();
  ctx.restore();
}

/* ───────── Callout banner ───────── */

function makeBrush(seed) {
  const rnd = mulberry32(seed | 0);
  const c = document.createElement('canvas');
  c.width = 1000; c.height = 220;
  const x = c.getContext('2d');
  x.fillStyle = '#0a0808';
  x.beginPath();
  const top = [], bot = [];
  for (let i = 0; i <= 40; i++) {
    const u = i / 40;
    const taper = Math.sin(u * Math.PI) ** 0.35;
    top.push([20 + u * 960, 110 - 78 * taper + (rnd() - 0.5) * 16]);
    bot.push([20 + u * 960, 110 + 70 * taper + (rnd() - 0.5) * 16]);
  }
  x.moveTo(...top[0]);
  top.forEach(p => x.lineTo(...p));
  bot.reverse().forEach(p => x.lineTo(...p));
  x.closePath();
  x.fill();
  // dry-brush streaks
  for (let i = 0; i < 26; i++) {
    x.globalAlpha = 0.25 + rnd() * 0.5;
    x.lineWidth = 1 + rnd() * 5;
    x.strokeStyle = '#0a0808';
    const y = 40 + rnd() * 140;
    x.beginPath();
    x.moveTo(rnd() * 120, y);
    x.bezierCurveTo(300, y + (rnd() - 0.5) * 20, 700, y + (rnd() - 0.5) * 20, 880 + rnd() * 120, y + (rnd() - 0.5) * 30);
    x.stroke();
  }
  // splatter
  x.globalAlpha = 1;
  for (let i = 0; i < 12; i++) {
    x.beginPath();
    x.arc(60 + rnd() * 880, rnd() < 0.5 ? 18 + rnd() * 20 : 185 + rnd() * 20, rnd() * 3 + 1, 0, TAU);
    x.fill();
  }
  return c;
}

// The banner text is laid out on a fixed 1000-wide canvas (brush height 240) and scaled at draw time.
const CT_W = 1000, CT_BH = 240, CT_H = 330, CT_CY = 115;

function makeCalloutText(c) {
  const cv = document.createElement('canvas');
  cv.width = CT_W; cv.height = CT_H;
  const x = cv.getContext('2d');
  x.translate(CT_W / 2, CT_CY);
  let kSize = Math.round(CT_BH * 0.4);
  x.font = `${kSize}px "Yuji Syuku", "Yu Mincho", serif`;
  const tw = x.measureText(c.kanji).width;
  if (tw > CT_W * 0.8) { kSize = Math.floor((kSize * CT_W * 0.8) / tw); x.font = `${kSize}px "Yuji Syuku", "Yu Mincho", serif`; }
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineJoin = 'round';
  x.lineWidth = kSize * 0.12;
  x.strokeStyle = 'rgba(0,0,0,0.9)';
  x.strokeText(c.kanji, 0, 0);
  x.shadowColor = c.color || '#e0312b';
  x.shadowBlur = kSize * 0.35;
  x.fillStyle = '#fff';
  x.fillText(c.kanji, 0, 0);
  x.shadowBlur = 0;
  x.font = `700 ${Math.round(CT_BH * 0.15)}px "Barlow Condensed", sans-serif`;
  if ('letterSpacing' in x) x.letterSpacing = `${Math.round(CT_BH * 0.02)}px`;
  x.fillStyle = '#f3ead8';
  x.fillText(c.title.toUpperCase(), 0, CT_BH * 0.43);
  if (c.sub) {
    x.font = `500 ${Math.round(CT_BH * 0.1)}px "Barlow Condensed", sans-serif`;
    x.fillStyle = 'rgba(243,234,216,0.75)';
    x.fillText(c.sub, 0, CT_BH * 0.6);
  }
  return cv;
}

function drawCallout(ctx, c, W, H, visibleW) {
  const kIn = easeOut(c.t / 0.28);
  const kOut = c.t > c.dur - 0.45 ? clamp((c.dur - c.t) / 0.45) : 1;
  const cy = H * 0.19;
  const bw = Math.min(W * 0.64, H * 1.15, visibleW * 1.04), bh = bw * 0.24;
  ctx.save();
  // brush stroke wipes in from the left
  ctx.save();
  ctx.beginPath();
  ctx.rect(W / 2 - bw / 2, cy - bh, bw * kIn, bh * 2);
  ctx.clip();
  ctx.globalAlpha = 0.86 * kOut;
  ctx.drawImage(c.brush, W / 2 - bw / 2, cy - bh / 2, bw, bh);
  ctx.restore();
  // accent bar in the jutsu colour
  ctx.fillStyle = c.color || '#e0312b';
  ctx.globalAlpha = 0.9 * kOut;
  ctx.fillRect(W / 2 - bw * 0.36, cy + bh * 0.3, bw * 0.72 * kIn, Math.max(2, bh * 0.025));
  // pre-rendered kanji + title, settling from a slight zoom
  const s = (1 + (1 - kIn) * 0.35) * (bw / CT_W);
  ctx.globalAlpha = kOut * kIn;
  ctx.translate(W / 2, cy - bh * 0.02);
  ctx.scale(s, s);
  ctx.drawImage(c.text, -CT_W / 2, -CT_CY);
  ctx.restore();
}

/* ═════════════════════════ Effect base ═════════════════════════ */

// Stand-in for the sound engine on clone copies, so five fireballs don't play five roars.
const MUTE = new Proxy({}, {
  get: (_, key) => (key === 'rasenganLoop' ? () => ({ stop() {}, shuriken() {} })
    : key === 'chidoriLoop' || key === 'auraLoop' ? () => () => {} : () => {}),
});

class Effect {
  /**
   * opts.xf     — for a shadow clone's copy: a function returning the clone transform {s, ox, oy}
   *               (or null once the clone is gone). Face and hand geometry are mapped through it.
   * opts.silent — no sound, flash, shake or banner (the original cast already provides them).
   * opts.rateK  — particle emission multiplier, so many copies stay affordable.
   */
  constructor(fx, opts = {}) {
    this.fx = fx;
    this.t = 0;
    this.done = false;
    this.needsSeg = false;
    this.needsSnapshot = false;
    this.wantsHistory = false;
    this.hasBack = false;
    this.mode = null;
    this.xf = opts.xf || null;
    this.silent = !!opts.silent;
    this.rateK = opts.rateK ?? 1;
  }
  get W() { return this.fx.world.W; }
  get H() { return this.fx.world.H; }
  get face() { const f = this.fx.world.face; return this.xf ? this.fx.xfFace(f, this.xf()) : f; }
  get hands() { const hs = this.fx.world.hands; return this.xf ? this.fx.xfHands(hs, this.xf()) : hs; }
  get ps() { return this.fx.ps; }
  get S() { return this.fx.spr; }
  /** The shader layer, or null when this device draws effects the plain way. */
  get gl() { return this.fx.shade.ok ? this.fx.shade : null; }
  get snd() { return this.silent ? MUTE : this.fx.sfx; }
  shake(a) { if (!this.silent) this.fx.shake(a); }
  flash(...args) { if (!this.silent) this.fx.flash(...args); }
  /** Map a world point into this effect's clone frame (identity for the original). */
  xfPoint(p) {
    const x = this.xf && this.xf();
    return x ? { x: x.ox + p.x * x.s, y: x.oy + p.y * x.s } : { ...p };
  }
  nearestHand(p, maxD = Infinity) {
    let best = null, bd = maxD;
    for (const h of this.hands) {
      const d = Math.hypot(h.palm.x - p.x, h.palm.y - p.y);
      if (d < bd) { bd = d; best = h; }
    }
    return best;
  }
  update(dt) { this.t += dt; }
  drawBack() {}
  draw() {}
  drawTop() {}
  /** The light this effect throws on the scene: { x, y, r, color, k, dim } or null. */
  light() { return null; }
  modeWeight() { return 0; }
  finish() {
    if (this.done) return;
    this.done = true;
    this.onEnd && this.onEnd();
  }
}

/* ═════════════════════════ Fire ═════════════════════════ */

export class Fireball extends Effect {
  constructor(fx, opts) {
    super(fx, opts);
    this.dur = 3.5;
    this.seed = Math.random();
    this.o = this.mouth();
    this.snd.fire(2.9);
  }
  mouth() {
    const f = this.face;
    return f ? { x: f.mouth.x, y: f.mouth.y, s: f.faceW } : { x: this.W / 2, y: this.H * 0.55, s: this.W * 0.18 };
  }
  update(dt) {
    super.update(dt);
    const t = this.t, S = this.S, ps = this.ps;
    const m = this.mouth();
    const o = this.o, gl = this.gl;
    o.x = lerp(o.x, m.x, 0.35); o.y = lerp(o.y, m.y, 0.35); o.s = lerp(o.s, m.s, 0.2);
    if (t < 0.55) {
      for (let i = ps.count(110 * this.rateK, dt); i > 0; i--) {
        ps.emit({ x: o.x + rand(-1, 1) * o.s * 0.07, y: o.y, vx: rand(-40, 40), vy: rand(-150, -40), life: rand(0.25, 0.5), size: o.s * 0.16, size1: o.s * 0.03, sprites: S.fire });
      }
    } else if (t < 2.75) {
      const k = (t - 0.55) / 2.2;
      const R = o.s * (0.35 + 4.4 * Math.pow(k, 1.45));
      const b = this.ball = { x: lerp(o.x, this.W / 2, k * 0.4), y: lerp(o.y, this.H * 0.5, k * 0.4) - k * o.s * 0.25, R };
      if (gl) {
        for (let i = ps.count(150 * this.rateK, dt); i > 0; i--) {
          const a = rand(0, TAU), v = R * rand(1.2, 3.2);
          ps.emit({ x: b.x + Math.cos(a) * R * 0.75, y: b.y + Math.sin(a) * R * 0.75, vx: Math.cos(a) * v, vy: Math.sin(a) * v - R * 0.9, drag: 1.4, life: rand(0.35, 0.9), size: rand(3, 8), size1: 1, sprite: S.ember, stretch: 0.03 });
        }
      }
      const rate = gl ? 0 : (460 * Math.min(1, 200 / R) + 45) * this.rateK;
      for (let i = ps.count(rate, dt); i > 0; i--) {
        const a = rand(0, TAU), r = R * Math.sqrt(Math.random()) * 0.8;
        ps.emit({
          x: b.x + Math.cos(a) * r, y: b.y + Math.sin(a) * r,
          vx: Math.cos(a) * R * rand(0.4, 1.1), vy: Math.sin(a) * R * rand(0.4, 1.1) - R * 0.35,
          drag: 1.6, life: rand(0.35, 0.7), size: R * rand(0.3, 0.5), size1: R * rand(0.55, 0.85), sprites: S.fire, rot: rand(0, TAU), alpha: 0.42,
        });
      }
      for (let i = ps.count(gl ? 0 : 160 * this.rateK, dt); i > 0; i--) {
        const u = Math.random();
        ps.emit({ x: lerp(o.x, b.x, u) + rand(-8, 8), y: lerp(o.y, b.y, u), vx: rand(-30, 30), vy: rand(-80, 0), life: 0.25, size: lerp(o.s * 0.2, R * 0.6, u), size1: lerp(o.s * 0.1, R * 0.4, u), sprites: S.fire, alpha: 0.5 });
      }
      if (R > o.s * 0.8 && !this.silent) {
        for (let i = ps.count(10, dt); i > 0; i--) {
          ps.emit({ x: b.x + rand(-1, 1) * R * 0.6, y: b.y - R * 0.7, vx: rand(-50, 50), vy: -R * 0.6, life: 1.4, size: R * 0.8, size1: R * 1.5, sprite: S.fireSmoke, blend: 'source-over', alpha: 0.22 });
        }
      }
      this.shake(4 + k * 14);
    } else {
      if (!this.flashed) { this.flashed = true; this.flash('#ff7a1a', 0.6, 1.3); this.ball = null; }
      for (let i = ps.count(this.silent ? 0 : 70, dt); i > 0; i--) {
        ps.emit({ x: rand(0, this.W), y: rand(0, this.H), vx: rand(-40, 40), vy: rand(-140, -30), life: rand(0.8, 1.6), size: rand(4, 10), sprite: S.ember });
      }
    }
    if (t > this.dur) this.finish();
  }
  light() {
    const b = this.ball;
    if (!b) return null;
    return { x: b.x, y: b.y, r: Math.max(b.R * 3.4, this.W * 0.42), color: '#ff8a3a', k: clamp((this.t - 0.55) / 0.3) * rand(0.86, 1), dim: 0.42 };
  }
  draw(ctx) {
    const b = this.ball;
    if (!b) return;
    if (this.gl) {
      const o = this.o, m = b.R * 1.75, x = Math.min(b.x - m, o.x - o.s * 0.3), y = Math.min(b.y - m * 1.1, o.y - o.s * 0.3);
      this.gl.quad('fire', x, y, Math.max(b.x + m, o.x + o.s * 0.3) - x, Math.max(b.y + m, o.y + o.s * 0.3) - y,
        { A: [o.x, o.y, b.x, b.y], B: [o.s * 0.1, b.R, this.seed, clamp((this.t - 0.55) / 0.15) * clamp((2.75 - this.t) / 0.18)] });
      return;
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.R * 1.25);
    g.addColorStop(0, 'rgba(255,240,190,0.85)');
    g.addColorStop(0.3, 'rgba(255,170,50,0.55)');
    g.addColorStop(0.62, 'rgba(240,80,10,0.3)');
    g.addColorStop(1, 'rgba(180,30,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.R * 1.25, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}

export class PhoenixFlower extends Effect {
  constructor(fx, opts) {
    super(fx, opts);
    const f = this.face;
    this.o = f ? { x: f.mouth.x, y: f.mouth.y, s: f.faceW } : { x: this.W / 2, y: this.H * 0.55, s: this.W * 0.18 };
    this.balls = [];
    const n = 9;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (i / (n - 1) - 0.5) * Math.PI * 1.5 + rand(-0.15, 0.15);
      const sp = rand(280, 520) * (this.W / 1280);
      this.balls.push({ x: this.o.x, y: this.o.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, delay: i * 0.07 + rand(0, 0.05), seed: Math.random(), r: this.o.s * 0.06, wob: rand(0, TAU), launched: false });
    }
    this.dur = 2.9;
    this.snd.fire(1.8);
  }
  update(dt) {
    super.update(dt);
    const S = this.S, ps = this.ps, gl = this.gl;
    for (const b of this.balls) {
      if (this.t < b.delay) continue;
      if (!b.launched) { b.launched = true; this.snd.whoosh(0.4, true); }
      const age = this.t - b.delay;
      b.vy += 60 * dt;
      b.x += (b.vx + Math.sin(age * 6 + b.wob) * 40) * dt;
      b.y += b.vy * dt;
      b.r = this.o.s * (0.06 + age * 0.13);
      if (gl) {
        for (let i = ps.count(38 * this.rateK, dt); i > 0; i--) {
          ps.emit({ x: b.x + rand(-1, 1) * b.r, y: b.y + rand(-1, 1) * b.r, vx: -b.vx * 0.3 + rand(-70, 70), vy: -b.vy * 0.3 + rand(-120, 20), life: rand(0.3, 0.8), size: rand(3, 7), size1: 1, sprite: S.ember, stretch: 0.03 });
        }
        continue;
      }
      for (let i = ps.count(160 * this.rateK, dt); i > 0; i--) {
        ps.emit({ x: b.x + rand(-1, 1) * b.r * 0.5, y: b.y + rand(-1, 1) * b.r * 0.5, vx: -b.vx * 0.2 + rand(-30, 30), vy: -b.vy * 0.2 - 40, life: rand(0.25, 0.5), size: b.r * 2.2, size1: b.r * 0.6, sprites: S.fire });
      }
    }
    this.shake(3);
    if (this.t > this.dur) this.finish();
  }
  light() {
    const L = this.balls.filter(b => b.launched);
    if (!L.length) return null;
    const x = L.reduce((n, b) => n + b.x, 0) / L.length, y = L.reduce((n, b) => n + b.y, 0) / L.length;
    return { x, y, r: this.W * 0.55, color: '#ff8f42', k: clamp(this.t / 0.3) * clamp((this.dur - this.t) / 0.6) * rand(0.86, 1), dim: 0.38 };
  }
  draw(ctx) {
    if (this.gl) {
      for (const b of this.balls) {
        if (!b.launched) continue;
        const age = this.t - b.delay, v = Math.hypot(b.vx, b.vy) || 1, R = b.r * 1.5, L = Math.min(R * 5, v * age);
        const ax = b.x - (b.vx / v) * L, ay = b.y - (b.vy / v) * L, m = R * 1.8;
        const x = Math.min(ax, b.x) - m, y = Math.min(ay, b.y) - m;
        this.gl.quad('fire', x, y, Math.abs(ax - b.x) + m * 2, Math.abs(ay - b.y) + m * 2,
          { A: [ax, ay, b.x, b.y], B: [R * 0.12, R, b.seed, clamp(age / 0.12) * clamp((this.dur - this.t) / 0.4)] });
      }
      return;
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const b of this.balls) {
      if (!b.launched) continue;
      const r = b.r * 2.6;
      ctx.drawImage(this.S.fire[0], b.x - r, b.y - r, r * 2, r * 2);
      ctx.drawImage(this.S.fire[2], b.x - r * 1.6, b.y - r * 1.6, r * 3.2, r * 3.2);
    }
    ctx.restore();
  }
}

/* ═════════════════════════ Lightning ═════════════════════════ */

function makeBolt(x, y, ang, len, w, jag = 0.32) {
  let pts = [[x, y], [x + Math.cos(ang) * len, y + Math.sin(ang) * len]];
  let disp = len * jag;
  for (let it = 0; it < 5; it++) {
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy) || 1;
      const o = (Math.random() - 0.5) * disp;
      next.push([mx - (dy / l) * o, my + (dx / l) * o], pts[i + 1]);
    }
    pts = next;
    disp *= 0.55;
  }
  return { pts, w };
}

function strokeBolt(ctx, b, scale) {
  ctx.beginPath();
  b.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.lineWidth = b.w * 5 * scale; ctx.strokeStyle = 'rgba(50,120,255,0.22)'; ctx.stroke();
  ctx.lineWidth = b.w * 2 * scale; ctx.strokeStyle = 'rgba(140,205,255,0.75)'; ctx.stroke();
  ctx.lineWidth = b.w * 0.75 * scale; ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.stroke();
}

export class Chidori extends Effect {
  constructor(fx, opts) {
    super(fx, opts);
    const h = this.pickHand();
    this.a = h ? { ...h.palm } : this.xfPoint({ x: this.W * 0.5, y: this.H * 0.7 });
    this.size = h ? h.size : this.W * 0.06 * (this.xf ? this.xf().s : 1);
    this.anchored = !!h; // cast by button/voice with no hand: stay put until a hand shows up
    this.dur = 11;
    this.lost = 0;
    this.bolts = [];
    this.seed = rand(0, 9);
    this.stopSnd = this.snd.chidoriLoop();
    this.onEnd = () => this.stopSnd();
    this.flash('#bfe4ff', 0.45, 3);
  }
  pickHand() {
    const hs = this.hands;
    if (!hs.length) return null;
    return hs.reduce((a, b) => (b.palm.y > a.palm.y ? b : a));
  }
  update(dt) {
    super.update(dt);
    const h = this.nearestHand(this.a, this.anchored ? this.size * 6 : Infinity);
    if (h) {
      this.anchored = true;
      this.a.x = lerp(this.a.x, h.palm.x, 0.6);
      this.a.y = lerp(this.a.y, h.palm.y, 0.6);
      this.size = lerp(this.size, h.size, 0.2);
      this.lost = 0;
    } else if (this.anchored) this.lost += dt;
    if (this.lost > 2.2 || this.t > this.dur) { this.finish(); return; }
    const s = this.size;
    const gl = this.gl;
    this.hold = (this.hold || 0) - dt;
    if (!gl || this.hold <= 0) {
    // A bolt stays for a few frames before it jumps, or the eye only sees flicker.
    this.hold = rand(0.035, 0.08);
    this.bolts = [];
    const n = gl ? 3 : 7 + ((Math.random() * 6) | 0);
    for (let i = 0; i < n; i++) {
      const long = !this.silent && Math.random() < (gl ? 0.16 : 0.08);
      const len = long ? rand(this.W * 0.25, this.W * 0.5) : s * rand(0.7, 2.4);
      const b = makeBolt(this.a.x, this.a.y, rand(0, TAU), len, rand(1.2, 2.4));
      this.bolts.push(b);
      if (Math.random() < 0.35) {
        const p = b.pts[(b.pts.length * rand(0.3, 0.7)) | 0];
        this.bolts.push(makeBolt(p[0], p[1], rand(0, TAU), len * 0.4, b.w * 0.6));
      }
    }
    }
    const S = this.S, ps = this.ps;
    for (let i = ps.count(170 * this.rateK, dt); i > 0; i--) {
      const a = rand(0, TAU), sp = rand(150, 520) * (s / 80);
      ps.emit({ x: this.a.x, y: this.a.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, ay: 500, life: rand(0.12, 0.35), size: rand(3, 7), sprite: S.spark, stretch: 0.025 });
    }
    if (Math.random() < dt * 3) this.shake(3);
  }
  get fade() { return this.t > this.dur - 0.6 ? clamp((this.dur - this.t) / 0.6) : Math.min(1, this.t / 0.2); }
  light() { return { x: this.a.x, y: this.a.y, r: Math.max(this.size * 7, this.W * 0.38), color: '#7fbcff', k: this.fade * rand(0.62, 1), dim: 0.46 }; }
  draw(ctx) {
    const fade = this.fade;
    const s = this.size, S = this.S;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = fade;
    if (this.gl) {
      const m = s * 4;
      this.gl.quad('spark', this.a.x - m, this.a.y - m, m * 2, m * 2, { A: [this.a.x, this.a.y, s, this.seed], B: [fade, 2.3, 0, 0] });
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const b of this.bolts) strokeBolt(ctx, b, s / 80);
      ctx.restore();
      return;
    }
    const gr = s * 2.6 * rand(0.85, 1.15);
    ctx.drawImage(S.blue, this.a.x - gr, this.a.y - gr, gr * 2, gr * 2);
    const cr = s * 0.8 * rand(0.8, 1.1);
    ctx.drawImage(S.white, this.a.x - cr, this.a.y - cr, cr * 2, cr * 2);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const b of this.bolts) strokeBolt(ctx, b, s / 80);
    ctx.restore();
  }
}

/* ═════════════════════════ Rasengan ═════════════════════════ */

export class Rasengan extends Effect {
  constructor(fx, hand, opts) {
    super(fx, opts);
    const k = this.xf ? this.xf().s : 1;
    this.a = this.xfPoint(hand ? this.handPoint(hand) : { x: this.W * 0.5, y: this.H * 0.65 });
    this.size = (hand ? hand.size : this.W * 0.07) * k;
    this.anchored = !!hand;
    this.R = 0;
    this.blade = 0; // 0 = plain ball, 1 = wind blades fully out
    this.mode = null;
    this.shuriken = false;
    this.ending = false;
    this.lost = 0; this.fist = 0; this.raised = 0;
    this.orbits = Array.from({ length: 26 }, () => ({ tilt: rand(0, Math.PI), phi: rand(0, TAU), sp: rand(5, 11) * (Math.random() < 0.5 ? 1 : -1), r: rand(0.55, 1.05), th: rand(0, TAU), w: rand(1, 2.6) }));
    this.loop = this.snd.rasenganLoop();
    this.onEnd = () => this.loop.stop();
  }
  handPoint(h) { return { x: h.palm.x + (h.pts[9].x - h.pts[0].x) * 0.25, y: h.palm.y + (h.pts[9].y - h.pts[0].y) * 0.25 }; }
  evolve() {
    if (this.shuriken) return;
    this.shuriken = true;
    this.loop.shuriken();
    this.snd.whoosh(0.8, true);
    this.flash('#d8f0ff', 0.4, 2.5);
    if (!this.silent) this.fx.callout({ kanji: '風遁・螺旋手裏剣', title: 'Wind Style: Rasenshuriken', color: '#9fe6ff' });
  }
  release() { this.ending = true; }
  update(dt) {
    super.update(dt);
    const h = this.nearestHand(this.a, this.anchored ? this.size * 5 : Infinity);
    if (h) {
      this.anchored = true;
      const p = this.handPoint(h);
      this.a.x = lerp(this.a.x, p.x, 0.55);
      this.a.y = lerp(this.a.y, p.y, 0.55);
      this.size = lerp(this.size, h.size, 0.15);
      this.lost = 0;
      this.fist = h.shape === 'F' ? this.fist + dt : 0;
      const f = this.face;
      if (f && this.a.y < f.top.y - f.faceH * 0.05) this.raised += dt;
      else this.raised = Math.max(0, this.raised - dt);
    } else if (this.anchored) this.lost += dt;
    if (this.lost > 1.6 || this.fist > 0.5 || this.t > (this.anchored ? 30 : 12)) this.ending = true;
    if (!this.shuriken && this.raised > 0.4 && !this.ending) this.evolve();
    const target = this.ending ? 0 : this.size * (this.shuriken ? 0.95 : 0.85);
    this.R = lerp(this.R, target, Math.min(1, dt * (this.ending ? 9 : 4)));
    if (this.ending && this.R < 2) { this.finish(); return; }
    this.blade = clamp(this.blade + (this.shuriken ? dt * 2.6 : 0));
    const spd = this.shuriken ? 2.2 : 1;
    for (const o of this.orbits) o.th += o.sp * dt * spd;
    const S = this.S, ps = this.ps, R = this.R;
    for (let i = ps.count((this.shuriken ? 140 : 70) * this.rateK, dt); i > 0; i--) {
      const a = rand(0, TAU), r = R * rand(1.4, 2.2);
      const x = this.a.x + Math.cos(a) * r, y = this.a.y + Math.sin(a) * r;
      const tx = -Math.sin(a), ty = Math.cos(a);
      const out = this.shuriken ? 1 : -1;
      ps.emit({ x, y, vx: tx * R * 4 + Math.cos(a) * R * 1.5 * out, vy: ty * R * 4 + Math.sin(a) * R * 1.5 * out, life: 0.3, size: rand(3, 7) * (R / 60), sprite: this.shuriken ? S.white : S.cyan, alpha: 0.8, stretch: 0.03 });
    }
  }
  light() { return { x: this.a.x, y: this.a.y, r: Math.max(this.R * 8, this.W * 0.34), color: this.shuriken ? '#a9d8ff' : '#62a8ff', k: clamp(this.R / (this.size * 0.7)) * rand(0.93, 1), dim: 0.42 }; }
  draw(ctx) {
    const R = this.R;
    if (R < 1) return;
    const { x, y } = this.a, S = this.S;
    if (this.gl) {
      const m = R * (this.shuriken ? 4.2 : 3);
      this.gl.quad('orb', x - m, y - m, m * 2, m * 2, { A: [x, y, R, this.blade], B: [clamp(R / (this.size * 0.25)), 0, 0, 0] });
      return;
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g1 = R * (this.shuriken ? 3.6 : 2.8);
    ctx.globalAlpha = 0.6;
    ctx.drawImage(S.blue, x - g1, y - g1, g1 * 2, g1 * 2);
    ctx.globalAlpha = 1;
    if (this.shuriken) this.drawBlades(ctx, x, y, R);
    const body = ctx.createRadialGradient(x, y, 0, x, y, R * 1.05);
    body.addColorStop(0, 'rgba(225,245,255,0.9)');
    body.addColorStop(0.35, 'rgba(120,195,255,0.5)');
    body.addColorStop(0.85, 'rgba(40,120,255,0.38)');
    body.addColorStop(0.97, 'rgba(160,215,255,0.5)');
    body.addColorStop(1, 'rgba(40,110,255,0)');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(x, y, R * 1.05, 0, TAU);
    ctx.fill();
    ctx.lineCap = 'round';
    for (const o of this.orbits) {
      ctx.beginPath();
      ctx.ellipse(x, y, R * o.r, R * o.r * Math.abs(Math.cos(o.tilt)) + 0.5, o.phi, o.th, o.th + 1.5 * Math.sign(o.sp), o.sp < 0);
      ctx.lineWidth = o.w * (R / 55);
      ctx.strokeStyle = 'rgba(200,235,255,0.7)';
      ctx.stroke();
    }
    const c = R * 0.95;
    ctx.drawImage(S.white, x - c, y - c, c * 2, c * 2);
    ctx.restore();
  }
  drawBlades(ctx, x, y, R) {
    const base = this.t * 16;
    const P = (r, a) => [x + Math.cos(a) * r, y + Math.sin(a) * r];
    for (let ghost = 0; ghost < 4; ghost++) {
      const a0 = base - ghost * 0.16;
      ctx.fillStyle = `rgba(220,242,255,${0.42 - ghost * 0.09})`;
      for (let b = 0; b < 4; b++) {
        const a = a0 + (b * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(...P(R * 0.9, a));
        ctx.quadraticCurveTo(...P(R * 2.7, a - 0.18), ...P(R * 3.6, a + 0.55));
        ctx.quadraticCurveTo(...P(R * 2.1, a + 0.32), ...P(R * 0.9, a + 0.5));
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.lineWidth = R * 0.07;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.arc(x, y, R * 2.3, 0, TAU);
    ctx.stroke();
  }
}

/* ═════════════════════════ Shadow clones ═════════════════════════ */

export class ShadowClones extends Effect {
  constructor(fx) {
    super(fx);
    this.needsSeg = true;
    this.wantsHistory = true;
    this.hasBack = true;
    this.dur = 45;
    // Small frame delays keep each clone close to your pose, so jutsu they copy line up with them.
    this.clones = [
      { dx: -0.27, s: 0.86, delay: 2, at: 0.05 },
      { dx: 0.27, s: 0.86, delay: 3, at: 0.17 },
      { dx: -0.5, s: 0.72, delay: 4, at: 0.29 },
      { dx: 0.5, s: 0.72, delay: 5, at: 0.41 },
    ];
    this.ending = false;
  }
  get active() { return !this.done && !this.ending && this.clones.some(c => c.shown); }
  /** Where clone i sits: its image is the frame scaled by s about your feet and shifted sideways. */
  xfFor(i) {
    const c = this.clones[i];
    if (this.done || this.ending || !c || !c.shown) return null;
    const cx = this.cx(), W = this.W, H = this.H;
    return { s: c.s, ox: cx + c.dx * W - cx * c.s, oy: H - H * c.s };
  }
  cx() { return this.face ? this.face.nose.x : this.W / 2; }
  cloneCenter(c) {
    const cx = this.cx();
    const cy = this.face ? this.face.nose.y : this.H * 0.45;
    return { x: cx + c.dx * this.W, y: this.H - (this.H - cy) * c.s };
  }
  dispel() {
    if (this.ending) return;
    this.ending = true;
    this.endT = this.t;
    for (const c of this.clones) if (c.shown) { const p = this.cloneCenter(c); this.fx.poof(p.x, p.y, this.W / 1280); c.shown = false; }
  }
  update(dt) {
    super.update(dt);
    if (!this.ending) {
      for (const c of this.clones) {
        if (!c.shown && this.t >= c.at) {
          c.shown = true;
          const p = this.cloneCenter(c);
          this.fx.poof(p.x, p.y, (this.W / 1280) * c.s);
        }
      }
      if (this.t > this.dur) this.dispel();
    } else if (this.t - this.endT > 0.3) this.finish();
  }
  drawBack(ctx) {
    const person = this.fx.person;
    if (!person || !person.ready) return;
    const cx = this.cx(), W = this.W, H = this.H;
    const list = this.clones.filter(c => c.shown && this.t > c.at + 0.06).sort((a, b) => a.s - b.s);
    for (const c of list) {
      const img = person.history(c.delay);
      if (!img) continue;
      ctx.drawImage(img, cx + c.dx * W - cx * c.s, H - H * c.s, W * c.s, H * c.s);
    }
  }
}

/* ═════════════════════════ Summoning ═════════════════════════ */

export class Summoning extends Effect {
  constructor(fx) {
    super(fx);
    this.dur = 6.8;
    this.hasBack = true;
    this.needsSeg = true; // the beast stands behind you
    this.seed = (Math.random() * 1e6) | 0;
    this.burst = false;
    fx.sfx.whoosh(0.6, false);
  }
  get cx() { return this.face ? this.face.nose.x : this.W / 2; }
  update(dt) {
    super.update(dt);
    const t = this.t, W = this.W, H = this.H, ps = this.ps, S = this.S;
    const gy = H * 0.94, rx = W * 0.36;
    if (t > 0.7 && !this.burst) {
      this.burst = true;
      this.fx.shake(28);
      this.fx.sfx.boom(1.3);
      this.fx.sfx.poof();
      this.fx.flash('#ffffff', 0.4, 1.8);
      for (let i = 0; i < 90 * ps.scale; i++) {
        const a = rand(Math.PI, TAU);
        ps.emit({ x: this.cx + rand(-1, 1) * rx * 0.6, y: gy, vx: Math.cos(a) * rand(100, 500), vy: Math.sin(a) * rand(200, 700), drag: 1.4, life: rand(2, 3.2), size: H * 0.18, size1: H * rand(0.5, 0.75), sprite: pick(S.smoke), blend: 'source-over', alpha: 0.95, rot: rand(0, TAU), vr: rand(-0.6, 0.6), fadeIn: 0.02 });
      }
    }
    if (t > 0.7 && t < 3.6) {
      for (let i = ps.count(70, dt); i > 0; i--) {
        ps.emit({ x: this.cx + rand(-1, 1) * rx, y: gy - rand(0, H * 0.1), vx: rand(-60, 60), vy: rand(-280, -90), drag: 0.6, life: rand(2, 3), size: H * 0.22, size1: H * rand(0.5, 0.7), sprite: pick(S.smoke), blend: 'source-over', alpha: 0.85, rot: rand(0, TAU), vr: rand(-0.5, 0.5) });
      }
    }
    if (t > this.dur) this.finish();
  }
  drawBack(ctx) {
    this.drawSealCircle(ctx);
    if (!this.shows) return;
    const { k, x, y, w, h } = this.beast();
    if (k <= 0) return;
    ctx.save();
    ctx.globalAlpha = clamp(k * 1.6);
    ctx.drawImage(beastSprite(), x, y, w, h);
    ctx.restore();
  }
  /** The toad stands behind you, so with the camera on it waits for your outline. The preview has nobody in front. */
  get shows() { return this.fx.preview || !!(this.fx.mask && this.fx.mask.ready); }
  /** Where the summoned toad is right now; k is how far it has come up. */
  beast() {
    const t = this.t, k = easeOut((t - 0.85) / 0.9) * clamp((5.9 - t) / 0.7);
    const w = Math.min(this.W * 0.92, this.H * 1.5), h = w * 0.68;
    return { k, w, h, x: this.cx - w / 2, y: this.H * 1.02 - h * (0.55 + 0.45 * k) + Math.sin(t * 2.1) * h * 0.006 };
  }
  drawSealCircle(ctx) {
    const W = this.W, H = this.H;
    const prog = easeOut(this.t / 0.6);
    const fade = this.t > this.dur - 1.2 ? clamp((this.dur - this.t) / 1.2) : 1;
    const gy = H * 0.94, rx = W * 0.34, ry = H * 0.075;
    const rnd = mulberry32(this.seed);
    ctx.save();
    ctx.globalAlpha = 0.85 * fade;
    ctx.translate(this.cx, gy);
    ctx.scale(1, ry / rx);
    ctx.strokeStyle = '#0b0808';
    ctx.fillStyle = '#0b0808';
    ctx.lineWidth = rx * 0.018;
    ctx.beginPath(); ctx.arc(0, 0, rx, -Math.PI / 2, -Math.PI / 2 + TAU * prog); ctx.stroke();
    ctx.lineWidth = rx * 0.01;
    ctx.beginPath(); ctx.arc(0, 0, rx * 0.82, Math.PI / 2, Math.PI / 2 + TAU * prog); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, rx * 0.12, 0, TAU * prog); ctx.stroke();
    const n = 28;
    for (let i = 0; i < n; i++) {
      const L = rnd();
      if (i / n > prog) break;
      const a = (i / n) * TAU;
      const r1 = rx * (1.05 + L * 0.5);
      ctx.lineWidth = rx * 0.012;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * rx * 0.82, Math.sin(a) * rx * 0.82);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.stroke();
      for (let k = 0; k < 3; k++) {
        const rr = rx * (1.1 + k * 0.12 + L * 0.2);
        if (rr > r1 + rx * 0.1) break;
        ctx.save();
        ctx.translate(Math.cos(a + 0.05) * rr, Math.sin(a + 0.05) * rr);
        ctx.rotate(a);
        ctx.fillRect(-rx * 0.012, -rx * 0.03, rx * 0.04 * (0.5 + rnd()), rx * 0.03);
        ctx.restore();
      }
    }
    ctx.restore();
  }
  drawTop(ctx) {
    const t = this.t;
    if (t < 1.3 || t > 5.6) return;
    const a = clamp((t - 1.3) / 0.6) * clamp((5.6 - t) / 0.7);
    const W = this.W, H = this.H;
    const blink = t > 3.4 && t < 3.6 ? 0.12 : 1;
    const B = this.beast(), seen = this.shows;
    const ex = seen ? B.w * BEAST_EYE.x : W * 0.15, ey = seen ? B.y + B.h * BEAST_EYE.y : H * 0.36, er = seen ? B.w * 0.052 : Math.min(W, H) * 0.075;
    ctx.save();
    for (const sx of [-1, 1]) {
      const x = this.cx + sx * ex;
      ctx.save();
      ctx.translate(x, ey);
      ctx.rotate(sx * 0.18);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.55 * a;
      ctx.drawImage(this.S.eyeGlow, -er * 3, -er * 3, er * 6, er * 6);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = a;
      ctx.scale(1, blink);
      ctx.beginPath();
      ctx.moveTo(-er * 1.3, 0);
      ctx.quadraticCurveTo(0, -er * 1.1, er * 1.3, 0);
      ctx.quadraticCurveTo(0, er * 1.1, -er * 1.3, 0);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, er * 1.3);
      g.addColorStop(0, '#fff6b0');
      g.addColorStop(0.6, '#ffc21f');
      g.addColorStop(1, '#c46a00');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.fillStyle = '#120a02';
      ctx.beginPath();
      if (seen) ctx.ellipse(0, 0, er * 0.62, er * 0.2, 0, 0, TAU); else ctx.ellipse(0, 0, er * 0.16, er * 0.5, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
}

/** A giant toad's head and shoulders, modelled as rounded masses and lit once. */
const BEAST_EYE = { x: 0.187, y: 0.17 };
let beast = null;
function beastSprite() {
  if (beast) return beast;
  const w = 640, h = 474, N = fbmTile();
  // x, y, radius x, radius y, height
  const masses = [[320, 420, 330, 230, 0.8], [320, 215, 236, 132, 1], [200, 92, 62, 58, 1.02], [440, 92, 62, 58, 1.02], [92, 400, 120, 150, 0.98], [548, 400, 120, 150, 0.98], [320, 300, 205, 88, 1.06]];
  const at = (x, y, k) => N[((((y * k) & 255) << 8) | ((x * k) & 255)) * 4] / 255;
  beast = litSprite(w, h, (x, y) => {
    let v = 0;
    for (const [cx, cy, a, b, z] of masses) { const q = 1 - ((x - cx) / a) ** 2 - ((y - cy) / b) ** 2; if (q > 0) v = Math.max(v, Math.sqrt(q) * z); }
    if (v <= 0) return 0;
    const wart = Math.max(0, at(x, y, 2) - 0.66) * 0.12;
    const mouth = 262 + ((x - 320) / 230) ** 2 * -46, m = Math.abs(y - mouth);
    const groove = Math.abs(x - 320) < 226 ? Math.max(0, 1 - m / 7) * 0.14 : 0;
    return clamp(v * 0.86 + wart + (at(x, y, 1) - 0.5) * 0.04 - groove, 0.004, 1.2);
  }, (l, v, x, y) => {
    const mark = clamp((at(x + 90, y + 40, 1) - 0.52) * 9), belly = clamp((y - 268) / 60) * clamp(1 - Math.abs(x - 320) / 230);
    const base = [[176, 78, 44], [104, 40, 38]], k = 0.14 + l * 1.15 + Math.max(0, l - 0.82) * 1.6;
    const col = [0, 1, 2].map(i => lerp(lerp(base[0][i], base[1][i], mark), [196, 158, 112][i], belly * 0.85));
    return [Math.min(255, col[0] * k), Math.min(255, col[1] * k), Math.min(255, col[2] * k + 6), clamp(v * 9)];
  }, 26);
  return beast;
}

/* ═════════════════════════ Earth wall ═════════════════════════ */

let rockTexture = null;
function getRockTexture() {
  if (rockTexture) return rockTexture;
  // Layered stone: broad strata, cracks where the ridged noise peaks, lit so every edge catches light.
  const S = 512, N = fbmTile();
  const n = (x, y, ch) => N[(((y & 255) << 8) | (x & 255)) * 4 + ch] / 255;
  const c = litSprite(S, S, (x, y) => {
    const a = n(x >> 1, y >> 1, 0), b = n(x, y, 1), ridge = n(x >> 1, (y >> 1) + 60, 2);
    const strata = Math.floor((y / S) * 8 + a * 2.4) * 0.045;
    return 0.3 + a * 0.5 + b * 0.2 + (strata % 0.09) - Math.max(0, ridge - 0.8) * 1.3 + n(x * 2, y * 2, 1) * 0.08;
  }, (l, v, x, y) => {
    const k = 0.28 + l * 1.05, t = n(x >> 1, y >> 1, 1);
    return [(118 + 34 * t) * k, (98 + 26 * t) * k, (80 + 14 * t) * k, 1];
  }, 11);
  rockTexture = c;
  return c;
}

export class EarthWall extends Effect {
  constructor(fx) {
    super(fx);
    this.dur = 7.6;
    const W = this.W, H = this.H;
    const n = 9;
    const rnd = mulberry32((Math.random() * 1e6) | 0);
    this.slabs = [];
    for (let i = 0; i < n; i++) {
      const w = (W * 1.12) / n * (1.15 + rnd() * 0.2);
      const x = -W * 0.06 + (i * W * 1.12) / n - w * 0.08;
      const h = H * (0.34 + rnd() * 0.18);
      const top = [];
      const steps = 6;
      for (let s = 0; s <= steps; s++) top.push([(s / steps) * w, (s === 0 || s === steps ? rnd() * 0.12 : rnd() * 0.18) * h]);
      const cracks = [];
      for (let k = 0; k < 3; k++) {
        const pts = [[rnd() * w, h * (0.2 + rnd() * 0.3)]];
        for (let s = 0; s < 4; s++) pts.push([pts[pts.length - 1][0] + (rnd() - 0.5) * w * 0.3, pts[pts.length - 1][1] + h * 0.12]);
        cracks.push(pts);
      }
      this.slabs.push({ x, w, h, top, cracks, delay: rnd() * 0.25, fallV: 0, fallY: 0, rot: 0, vr: (rnd() - 0.5) * 0.6, dusted: false });
    }
    this.pattern = null;
    fx.sfx.rumble(1.6);
    fx.shake(20);
  }
  update(dt) {
    super.update(dt);
    const H = this.H, ps = this.ps, S = this.S;
    const crumble = this.t > this.dur - 1.5;
    for (const s of this.slabs) {
      const p = easeOut((this.t - s.delay) / 0.55);
      s.rise = p;
      if (p > 0 && p < 1) {
        for (let i = ps.count(40, dt); i > 0; i--) {
          ps.emit({ x: s.x + rand(0, s.w), y: H - rand(0, 20), vx: rand(-80, 80), vy: rand(-220, -60), drag: 1.2, life: rand(0.8, 1.4), size: rand(40, 90), size1: rand(120, 200), sprite: pick(S.dust), blend: 'source-over', alpha: 0.6 });
        }
      }
      if (crumble) {
        if (!s.dusted) {
          s.dusted = true;
          for (let i = 0; i < 14 * ps.scale; i++) {
            ps.emit({ x: s.x + rand(0, s.w), y: H - s.h * rand(0.3, 1), vx: rand(-120, 120), vy: rand(-200, 50), ay: 1600, life: rand(0.7, 1.2), size: rand(10, 30), sprite: pick(S.rocks), blend: 'source-over', rot: rand(0, TAU), vr: rand(-6, 6), fadeIn: 0 });
          }
          if (this.slabs[0] === s) { this.fx.sfx.rumble(1); this.fx.shake(10); }
        }
        s.fallV += 1700 * dt * (0.6 + s.delay);
        s.fallY += s.fallV * dt;
        s.rot += s.vr * dt;
      }
    }
    if (this.t > this.dur) this.finish();
  }
  draw(ctx) {
    const H = this.H;
    if (!this.pattern) this.pattern = ctx.createPattern(getRockTexture(), 'repeat');
    const fade = clamp((this.dur - this.t) / 0.5);
    ctx.save();
    ctx.globalAlpha = fade;
    for (const s of this.slabs) {
      if (!s.rise) continue;
      const y0 = H - s.h * s.rise + s.fallY;
      ctx.save();
      ctx.translate(s.x + s.w / 2, y0 + s.h / 2);
      ctx.rotate(s.rot);
      ctx.translate(-s.w / 2, -s.h / 2);
      ctx.beginPath();
      ctx.moveTo(0, s.h + 40);
      s.top.forEach(([x, y]) => ctx.lineTo(x, y));
      ctx.lineTo(s.w, s.h + 40);
      ctx.closePath();
      ctx.fillStyle = this.pattern;
      ctx.fill();
      const g = ctx.createLinearGradient(0, 0, s.w, s.h);
      g.addColorStop(0, 'rgba(255,235,205,0.18)');
      g.addColorStop(0.5, 'rgba(0,0,0,0.05)');
      g.addColorStop(1, 'rgba(0,0,0,0.5)');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(22,15,10,0.85)';
      ctx.stroke();
      // the broken top edge catches the light
      ctx.lineWidth = Math.max(3, s.w * 0.035);
      ctx.strokeStyle = 'rgba(232,206,168,0.55)';
      ctx.beginPath();
      s.top.forEach(([x, y], i) => (i ? ctx.lineTo(x, y + ctx.lineWidth * 0.5) : ctx.moveTo(x, y + ctx.lineWidth * 0.5)));
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(20,14,10,0.6)';
      for (const c of s.cracks) {
        ctx.beginPath();
        c.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }
}

/* ═════════════════════════ Water dragon ═════════════════════════ */

function catmull(pts, t) {
  const n = pts.length - 1;
  const f = clamp(t) * n;
  const i = Math.min(n - 1, Math.floor(f));
  const u = f - i;
  const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n, i + 2)];
  const c = (a, b, c2, d) => 0.5 * (2 * b + (-a + c2) * u + (2 * a - 5 * b + 4 * c2 - d) * u * u + (-a + 3 * b - 3 * c2 + d) * u * u * u);
  return [c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])];
}

/** The dragon's head in profile (facing right), shaped once and lit as if it were made of water. */
let dragon = null;
function dragonSprite() {
  if (dragon) return dragon;
  const W = 520, H = 380, make = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  const P = (x, pts, close = true) => { x.beginPath(); x.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 4) x.quadraticCurveTo(pts[i], pts[i + 1], pts[i + 2], pts[i + 3]); if (close) x.closePath(); };
  const sil = make(), a = sil.getContext('2d');
  a.fillStyle = a.strokeStyle = '#fff'; a.lineCap = a.lineJoin = 'round';
  // mane: long blades of water swept back
  for (const [y0, x1, y1, b] of [[92, 20, 18, 40], [128, 2, 78, 44], [168, 0, 150, 46], [206, 6, 222, 46], [238, 34, 296, 42], [250, 96, 344, 34]]) { P(a, [190, y0 - b / 2, 90, y0 - b * 0.7, x1, y1, 110, y0 + b * 0.5, 200, y0 + b * 0.7]); a.fill(); }
  // horns
  P(a, [226, 96, 170, 40, 78, 6, 168, 74, 252, 108]); a.fill();
  P(a, [262, 92, 226, 46, 150, 2, 212, 66, 288, 102]); a.fill();
  // skull and upper jaw, then the open lower jaw
  P(a, [160, 150, 190, 82, 282, 88, 340, 92, 372, 122, 428, 112, 474, 138, 498, 152, 488, 178, 430, 190, 372, 188, 318, 192, 292, 226, 210, 270, 150, 226]); a.fill();
  P(a, [226, 238, 292, 226, 330, 236, 392, 262, 452, 250, 470, 262, 452, 280, 380, 312, 300, 292, 236, 280, 214, 250]); a.fill();
  // brow, nostril ridge, teeth, beard
  P(a, [268, 104, 306, 62, 352, 80, 340, 104, 318, 118]); a.fill();
  P(a, [440, 120, 462, 94, 486, 116, 486, 134, 470, 142]); a.fill();
  for (const [x, l] of [[470, 34], [438, 22], [408, 20], [380, 18]]) { P(a, [x - 9, 180, x - 6, 190, x, 180 + l, x + 6, 190, x + 9, 180]); a.fill(); }
  for (const [x, l] of [[446, 30], [414, 18], [384, 18]]) { P(a, [x - 8, 262, x - 5, 252, x, 258 - l, x + 5, 252, x + 8, 262]); a.fill(); }
  for (const [x, l] of [[300, 60], [336, 46], [262, 70]]) { P(a, [x - 14, 284, x - 20, 310, x - 46, 288 + l, x - 4, 316, x + 14, 288]); a.fill(); }
  a.lineWidth = 6; P(a, [462, 160, 520, 210, 440, 238, 380, 262, 330, 344], false); a.stroke();
  // height: the outline, softened at two sizes, plus carved lines
  const soft = n => { const s = make(), m = make(), y = m.getContext('2d'), z = s.getContext('2d'); y.drawImage(sil, 0, 0, W / n, H / n); z.imageSmoothingQuality = 'high'; z.drawImage(m, 0, 0, W / n, H / n, 0, 0, W, H); return z.getImageData(0, 0, W, H).data; };
  const cut = make(), g = cut.getContext('2d');
  g.strokeStyle = '#fff'; g.lineCap = 'round'; g.lineWidth = 5;
  for (const l of [[250, 214, 330, 196, 430, 184], [282, 128, 320, 142, 356, 126], [196, 128, 214, 170, 190, 226], [226, 124, 246, 172, 222, 236], [396, 132, 420, 146, 452, 144], [250, 262, 320, 284, 420, 272]]) { P(g, l, false); g.stroke(); }
  const s0 = a.getImageData(0, 0, W, H).data, s1 = soft(8), s2 = soft(26), gd = g.getImageData(0, 0, W, H).data, N = fbmTile();
  const nz = (x, y, ch) => N[(((y & 255) << 8) | (x & 255)) * 4 + ch] / 255;
  dragon = litSprite(W, H, (x, y) => {
    const i = (y * W + x) * 4 + 3;
    if (s0[i] < 90) return 0;
    return clamp((s1[i] / 255) * 0.42 + (s2[i] / 255) * 0.62 - (gd[i] / 255) * 0.1 + (nz(x, y, 1) - 0.5) * 0.12, 0.02, 1.2);
  }, (l, v, x, y) => {
    const foam = clamp((0.42 - v) * 4) * 0.8 + clamp((nz(x, y, 2) - 0.72) * 3) * 0.5, hi = Math.max(0, l - 0.8) * 5;
    const c = [lerp(6, 74, l) + hi * 170, lerp(46, 178, l) + hi * 110, lerp(112, 238, l) + hi * 40];
    return [Math.min(255, lerp(c[0], 232, foam)), Math.min(255, lerp(c[1], 248, foam)), Math.min(255, lerp(c[2], 255, foam)), 0.95];
  }, 13);
  return dragon;
}

export class WaterDragon extends Effect {
  constructor(fx) {
    super(fx);
    this.dur = 5.4;
    this.needsSnapshot = true;
    this.path = [[-0.15, 1.2], [0.08, 0.55], [0.22, 0.12], [0.5, 0.02], [0.8, 0.14], [0.93, 0.5], [0.7, 0.72], [0.5, 0.52]];
    this.trail = [];
    this.splashed = false;
    fx.sfx.water(4);
  }
  update(dt) {
    super.update(dt);
    const W = this.W, H = this.H, ps = this.ps, S = this.S;
    const s = clamp(this.t / 3.7);
    const [nx, ny] = catmull(this.path, s);
    const z = 1 + Math.pow(clamp((s - 0.78) / 0.22), 2) * 6;
    this.head = { x: nx * W, y: ny * H, z };
    if (!this.splashed) {
      this.trail.push({ ...this.head });
      if (this.trail.length > 70) this.trail.shift();
    } else if (this.trail.length) this.trail.splice(0, 3);
    if (s >= 1 && !this.splashed) {
      this.splashed = true;
      this.fx.sfx.splash();
      this.fx.flash('#c8eeff', 0.7, 1.6);
      this.fx.shake(24);
      for (let i = 0; i < 260 * ps.scale; i++) {
        const a = rand(0, TAU), sp = rand(300, 1600);
        ps.emit({ x: W / 2, y: H / 2, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, ay: 900, drag: 0.8, life: rand(0.6, 1.4), size: rand(8, 30), sprite: Math.random() < 0.4 ? S.foam : S.water, alpha: 0.75, stretch: 0.02 });
      }
    }
    if (!this.splashed && this.trail.length > 4) {
      for (let i = ps.count(240, dt); i > 0; i--) {
        const p = this.trail[(Math.random() * this.trail.length) | 0];
        ps.emit({ x: p.x + rand(-20, 20) * p.z, y: p.y + rand(-20, 20) * p.z, vx: rand(-90, 90), vy: rand(-80, 40), ay: 800, life: rand(0.5, 1.0), size: rand(3, 9) * p.z, sprite: Math.random() < 0.55 ? S.foam : S.water, alpha: 0.7, stretch: 0.02 });
      }
    }
    if (this.t > this.dur) this.finish();
  }
  draw(ctx) {
    const tr = this.trail;
    if (tr.length < 3) return;
    const base = this.W * 0.034;
    if (this.gl) {
      this.drawRibbon(this.gl, tr, base);
      this.gl.flush(ctx, this.W, this.H);
      if (!this.splashed) this.drawHead(ctx, tr[tr.length - 1], tr[Math.max(0, tr.length - 4)], base);
      return;
    }
    ctx.save();
    for (let i = 0; i < tr.length; i++) {
      const p = tr[i];
      const r = base * p.z * (0.3 + 0.7 * (i / tr.length));
      const g = ctx.createRadialGradient(p.x - r * 0.3, p.y - r * 0.35, r * 0.1, p.x, p.y, r);
      g.addColorStop(0, 'rgba(225,248,255,0.95)');
      g.addColorStop(0.45, 'rgba(70,170,240,0.85)');
      g.addColorStop(1, 'rgba(10,70,170,0.75)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, TAU);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(220,250,255,0.35)';
    for (let i = 1; i < tr.length; i++) {
      const a = tr[i - 1], b = tr[i];
      ctx.lineWidth = base * b.z * 0.18 * (i / tr.length);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y - base * a.z * 0.35);
      ctx.lineTo(b.x, b.y - base * b.z * 0.35);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
    if (!this.splashed) this.drawHead(ctx, tr[tr.length - 1], tr[Math.max(0, tr.length - 4)], base);
    ctx.restore();
  }
  light() {
    const h = this.head;
    return h && !this.splashed ? { x: h.x, y: h.y, r: this.W * 0.4, color: '#4aa6e8', k: clamp(this.t / 0.5) * 0.8, dim: 0.34 } : null;
  }
  /** The body as one continuous tube: a strip of triangles that the water shader rounds and lights. */
  drawRibbon(gl, tr, base) {
    const verts = [], n = tr.length;
    let along = this.fallen || 0;
    for (let i = 0; i < n; i++) {
      const a = tr[Math.max(0, i - 2)], b = tr[Math.min(n - 1, i + 2)], p = tr[i];
      const l = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / l, ny = (b.x - a.x) / l;
      const u = i / (n - 1), r = base * p.z * (0.12 + 1.15 * Math.sin(Math.min(1, u * 1.25) * Math.PI * 0.5)) * (1 + 0.07 * Math.sin(i * 0.7 - this.t * 12));
      if (i) along += Math.hypot(p.x - tr[i - 1].x, p.y - tr[i - 1].y) / (base * p.z);
      verts.push(p.x - nx * r, p.y - ny * r, -1, along, p.x + nx * r, p.y + ny * r, 1, along);
    }
    gl.strip('water', verts, { src: this.fx.snapshot, A: [this.splashed ? clamp(n / 40) : clamp(this.t / 0.3), 0, 0, 0], B: [this.splashed ? 1 : 0.25, base, 0, 0] });
  }
  drawHead(ctx, h, prev, base) {
    const ang = Math.atan2(h.y - prev.y, h.x - prev.x);
    if (this.gl) {
      const k = (base * h.z * 5.4) / 520;
      ctx.save();
      ctx.translate(h.x, h.y);
      ctx.rotate(ang + Math.sin(this.t * 7) * 0.05);
      if (Math.cos(ang) < 0) ctx.scale(1, -1); // keep the horns on top whichever way it swims
      ctx.scale(k, k);
      ctx.globalAlpha = clamp(this.t / 0.3) * clamp((9 - h.z) / 3);
      ctx.drawImage(dragonSprite(), -190, -190);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(this.S.ember, 55, -92, 74, 74);
      ctx.drawImage(this.S.white, 78, -69, 28, 28);
      ctx.restore();
      return;
    }
    const r = base * h.z * 1.5;
    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.rotate(ang);
    const open = 0.35 + 0.2 * Math.sin(this.t * 9);
    const g = ctx.createLinearGradient(-r, -r, r, r);
    g.addColorStop(0, 'rgba(200,240,255,0.95)');
    g.addColorStop(1, 'rgba(20,100,200,0.95)');
    ctx.fillStyle = g;
    ctx.beginPath(); // upper jaw
    ctx.moveTo(-r * 0.6, -r * 0.1);
    ctx.quadraticCurveTo(r * 0.4, -r * 0.9, r * 1.6, -r * open);
    ctx.lineTo(r * 0.2, 0);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath(); // lower jaw
    ctx.moveTo(-r * 0.5, r * 0.1);
    ctx.quadraticCurveTo(r * 0.4, r * 0.7, r * 1.4, r * open);
    ctx.lineTo(r * 0.2, 0);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath(); // skull
    ctx.ellipse(-r * 0.2, 0, r * 0.75, r * 0.6, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(230,250,255,0.8)'; // horns
    ctx.lineWidth = r * 0.08;
    ctx.lineCap = 'round';
    for (const sy of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(-r * 0.4, sy * r * 0.4);
      ctx.quadraticCurveTo(-r * 1.1, sy * r * 0.9, -r * 1.7, sy * r * 0.6);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const sy of [-1, 1]) {
      const ex = r * 0.25, ey = sy * r * 0.32, er = r * 0.35;
      ctx.drawImage(this.S.ember, ex - er, ey - er, er * 2, er * 2);
      ctx.drawImage(this.S.white, ex - er * 0.4, ey - er * 0.4, er * 0.8, er * 0.8);
    }
    ctx.restore();
  }
}

/* ═════════════════════════ Genjutsu: Tsukuyomi ═════════════════════════ */

function moonCanvas(kind) {
  const key = `moon-${kind}`;
  moonCanvas.cache ||= {};
  if (moonCanvas.cache[key]) return moonCanvas.cache[key];
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const x = c.getContext('2d');
  const rnd = mulberry32(kind === 'red' ? 5 : 9);
  x.translate(256, 256);
  const g = x.createRadialGradient(-60, -60, 20, 0, 0, 250);
  if (kind === 'red') { g.addColorStop(0, '#ff5a3a'); g.addColorStop(0.6, '#c8101a'); g.addColorStop(1, '#5a0006'); }
  else { g.addColorStop(0, '#ffffff'); g.addColorStop(0.65, '#e9e0ff'); g.addColorStop(1, '#a796d8'); }
  x.fillStyle = g;
  x.beginPath();
  x.arc(0, 0, 250, 0, TAU);
  x.fill();
  x.save();
  x.clip();
  for (let i = 0; i < 26; i++) {
    const cx = (rnd() - 0.5) * 440, cy = (rnd() - 0.5) * 440, r = 10 + rnd() * 50;
    const cg = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    cg.addColorStop(0, kind === 'red' ? 'rgba(60,0,0,0.4)' : 'rgba(120,100,170,0.25)');
    cg.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = cg;
    x.beginPath();
    x.arc(cx, cy, r, 0, TAU);
    x.fill();
  }
  x.restore();
  moonCanvas.cache[key] = c;
  return c;
}

export class Tsukuyomi extends Effect {
  constructor(fx, eyeType, origin) {
    super(fx);
    this.dur = 7.8;
    this.eyeType = eyeType;
    this.origin = origin || { x: this.W / 2, y: this.H / 2 };
    this.mode = 'tsukuyomi';
    this.hasBack = true;
    this.crows = Array.from({ length: 11 }, (_, i) => ({ x: rand(-0.3, 1.1), y: rand(0.08, 0.6), sp: rand(0.06, 0.16) * (Math.random() < 0.5 ? 1 : -1), s: rand(0.6, 1.4), ph: rand(0, TAU), delay: 1 + i * 0.25 }));
    this.feathers = Array.from({ length: 26 }, () => ({ x: rand(0, 1), y: rand(-0.4, 0), vy: rand(0.04, 0.09), rot: rand(0, TAU), vr: rand(-2, 2), s: rand(0.6, 1.2) }));
    fx.sfx.drone(7.5);
    fx.sfx.activate();
  }
  modeWeight() {
    return clamp((this.t - 0.55) / 0.4) * clamp((this.dur - this.t) / 0.8);
  }
  update(dt) {
    super.update(dt);
    for (const f of this.feathers) { f.y += f.vy * dt; f.rot += f.vr * dt; f.x += Math.sin(this.t * 2 + f.rot) * 0.01 * dt; }
    if (this.t > this.dur) this.finish();
  }
  drawBack(ctx) {
    const k = this.modeWeight();
    if (k <= 0) return;
    const W = this.W, H = this.H;
    const r = H * 0.21, x = W * 0.8, y = H * 0.25;
    ctx.save();
    ctx.globalAlpha = k;
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(glowSprite('#ff2010', 64, 0.05), x - r * 2.4, y - r * 2.4, r * 4.8, r * 4.8);
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(moonCanvas('red'), x - r, y - r, r * 2, r * 2);
    ctx.restore();
    if (this.gl) this.gl.quad('sky', 0, 0, W, H, { A: [x, y, r, k], K: [1, 0.13, 0.07] });
  }
  draw(ctx) {
    const k = this.modeWeight();
    if (k <= 0) return;
    const W = this.W, H = this.H;
    ctx.save();
    ctx.globalAlpha = k;
    ctx.fillStyle = '#050000';
    for (const c of this.crows) {
      if (this.t < c.delay) continue;
      const x = ((c.x + c.sp * (this.t - c.delay)) % 1.4 + 1.4) % 1.4 - 0.2;
      const s = c.s * W * 0.022;
      const flap = Math.sin(this.t * 11 + c.ph);
      ctx.save();
      ctx.translate(x * W, c.y * H + Math.sin(this.t * 2 + c.ph) * 10);
      if (c.sp < 0) ctx.scale(-1, 1);
      ctx.beginPath();
      ctx.ellipse(0, 0, s * 1.1, s * 0.35, 0, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-s * 0.3, 0);
      ctx.quadraticCurveTo(-s * 0.6, -s * 1.6 * flap - s * 0.3, -s * 1.6, -s * 1.2 * flap);
      ctx.quadraticCurveTo(-s * 0.4, -s * 0.2, s * 0.4, 0);
      ctx.moveTo(s * 0.2, 0);
      ctx.quadraticCurveTo(s * 0.1, -s * 1.5 * flap - s * 0.3, s * 1.0, -s * 1.3 * flap);
      ctx.quadraticCurveTo(s * 0.4, -s * 0.2, s * 0.6, 0);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(s * 1.0, -s * 0.1);
      ctx.lineTo(s * 1.5, 0);
      ctx.lineTo(s * 1.0, s * 0.12);
      ctx.fill();
      ctx.restore();
    }
    for (const f of this.feathers) {
      ctx.save();
      ctx.translate(f.x * W, f.y * H);
      ctx.rotate(f.rot);
      ctx.beginPath();
      ctx.ellipse(0, 0, W * 0.004 * f.s, W * 0.014 * f.s, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
  drawTop(ctx) {
    // Opening: the user's Mangekyō pattern expands from the eye to swallow the screen.
    const t = this.t;
    if (t > 1.1) return;
    const k = easeIn(t / 0.95);
    const W = this.W, H = this.H;
    const maxR = Math.hypot(W, H) * 1.1;
    const r = lerp(12, maxR, k);
    ctx.save();
    ctx.globalAlpha = t < 0.95 ? 1 : clamp((1.1 - t) / 0.15);
    ctx.translate(lerp(this.origin.x, W / 2, k), lerp(this.origin.y, H / 2, k));
    ctx.rotate(t * 9);
    ctx.drawImage(patternCanvas(this.eyeType), -r, -r, r * 2, r * 2);
    ctx.restore();
  }
}

export class InfiniteTsukuyomi extends Effect {
  constructor(fx) {
    super(fx);
    this.dur = 9.5;
    this.mode = 'infinite';
    this.hasBack = true;
    this.needsSeg = true; // the moon rises behind you
    fx.sfx.drone(9);
    fx.sfx.shimmer();
    fx.flash('#ffffff', 0.8, 1.2);
  }
  modeWeight() { return clamp(this.t / 0.8) * clamp((this.dur - this.t) / 1.2); }
  update(dt) {
    super.update(dt);
    const k = this.modeWeight(), ps = this.ps;
    for (let i = ps.count(50 * k, dt); i > 0; i--) {
      ps.emit({ x: rand(0, this.W), y: this.H + 10, vx: rand(-15, 15), vy: rand(-140, -60), life: rand(2, 4), size: rand(4, 12), sprite: Math.random() < 0.5 ? this.S.moonlight : this.S.purple, alpha: 0.8 });
    }
    if (this.t > this.dur) this.finish();
  }
  drawBack(ctx) {
    const k = this.modeWeight();
    if (k <= 0) return;
    const W = this.W, H = this.H;
    const r = H * 0.23, x = W * 0.5, y = H * 0.2;
    ctx.save();
    ctx.globalAlpha = k;
    ctx.globalCompositeOperation = 'lighter';
    const bg = ctx.createLinearGradient(0, y, 0, H);
    bg.addColorStop(0, 'rgba(220,200,255,0.35)');
    bg.addColorStop(1, 'rgba(220,200,255,0)');
    ctx.fillStyle = bg;
    const bw = r * (1.4 + 0.1 * Math.sin(this.t * 3));
    if (!this.gl) { // the shader sky has its own rays
      ctx.fillRect(x - bw, y, bw * 2, H);
      ctx.drawImage(this.S.moonlight, x - r * 3, y - r * 3, r * 6, r * 6);
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = k * 0.62;
      ctx.fillStyle = '#1c1438';
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = k * 0.4;
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(this.S.moonlight, x - r * 2.2, y - r * 2.2, r * 4.4, r * 4.4);
      ctx.globalAlpha = k;
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(moonCanvas('white'), x - r, y - r, r * 2, r * 2);
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.98, 0, TAU);
    ctx.clip();
    ctx.globalAlpha = k * 0.92;
    ctx.translate(x, y);
    ctx.rotate(this.t * 0.25);
    ctx.drawImage(patternCanvas('rinne_sharingan'), -r * 0.98, -r * 0.98, r * 1.96, r * 1.96);
    ctx.restore();
    ctx.restore();
    if (this.gl) this.gl.quad('sky', 0, 0, W, H, { A: [x, y, r, k], K: [0.8, 0.68, 1] });
  }
}

/* ═════════════════════════ Amaterasu ═════════════════════════ */

export class Amaterasu extends Effect {
  constructor(fx) {
    super(fx);
    this.fires = [];
    this.tear = null;
    this.idle = 0;
  }
  ignite(x, y, scale) {
    this.fires.push({ x, y, age: 0, life: rand(7, 9.5), scale, seed: rand(0, 1) });
    if (this.fires.length > 16) this.fires.shift();
    this.idle = 0;
  }
  bleed(side) {
    if (!this.tear || this.tear.t > 4) this.tear = { side, t: 0 };
  }
  update(dt) {
    super.update(dt);
    const ps = this.ps, S = this.S, gl = this.gl;
    for (const f of this.fires) {
      f.age += dt;
      const grow = clamp(f.age / 0.35), fade = clamp((f.life - f.age) / 1.2);
      const s = f.scale * grow * fade;
      if (s < 2) continue;
      if (gl) {
        for (let i = ps.count(12, dt); i > 0; i--) {
          ps.emit({ x: f.x + rand(-0.45, 0.45) * s, y: f.y - rand(0, 0.7) * s, vx: rand(-25, 25), vy: -rand(0.9, 1.9) * s, life: rand(0.5, 1), size: rand(3, 7), size1: 1, sprite: S.violetRim, stretch: 0.03 });
        }
        continue;
      }
      for (let i = ps.count(55, dt); i > 0; i--) {
        ps.emit({ x: f.x + rand(-0.45, 0.45) * s, y: f.y + rand(-0.15, 0.2) * s, vx: rand(-25, 25), vy: -rand(1.0, 2.0) * s, drag: 0.5, life: rand(0.55, 1.0), size: s * rand(0.55, 0.9), size1: s * 0.25, sprite: pick(S.black), blend: 'source-over', alpha: 0.95, rot: rand(0, TAU), vr: rand(-1.5, 1.5), fadeIn: 0.05 });
      }
      for (let i = ps.count(22, dt); i > 0; i--) {
        ps.emit({ x: f.x + rand(-0.4, 0.4) * s, y: f.y - rand(0, 0.5) * s, vx: rand(-20, 20), vy: -rand(0.8, 1.6) * s, life: rand(0.3, 0.6), size: s * 0.4, size1: s * 0.1, sprite: S.violetRim, alpha: 0.55 });
      }
    }
    this.fires = this.fires.filter(f => f.age < f.life);
    if (this.tear) this.tear.t += dt;
    if (!this.fires.length && (!this.tear || this.tear.t > 6)) {
      this.idle += dt;
      if (this.idle > 0.5) this.finish();
    }
  }
  light() {
    const f = this.fires[this.fires.length - 1];
    return f ? { x: f.x, y: f.y - f.scale * 0.6, r: f.scale * 4.5, color: '#b0265e', k: clamp(f.age / 0.4) * clamp((f.life - f.age) / 1.2) * rand(0.8, 1) * 0.8, dim: 0.3 } : null;
  }
  draw(ctx) {
    if (this.gl) {
      for (const f of this.fires) {
        const s = f.scale * (0.5 + 0.5 * easeOut(f.age / 0.5)) * 1.12;
        this.gl.quad('black', f.x - s * 1.2, f.y - s * 1.7, s * 2.4, s * 2.15, { A: [f.x, f.y, s, f.seed], B: [clamp(f.age / 0.3) * clamp((f.life - f.age) / 1.2), 0, 0, 0] });
      }
    }
    const f = this.face, tr = this.tear;
    if (!f || !tr) return;
    const eye = f[tr.side];
    const L = f.faceH * 0.3 * easeOut(tr.t / 1.6);
    const a = clamp((6 - tr.t) / 1.5);
    const x0 = eye.lowerLid.x, y0 = eye.lowerLid.y;
    ctx.save();
    ctx.globalAlpha = 0.85 * a;
    ctx.fillStyle = '#5a0006';
    ctx.beginPath();
    const w = f.faceW * 0.018;
    ctx.moveTo(x0 - w, y0);
    ctx.bezierCurveTo(x0 - w * 0.6, y0 + L * 0.4, x0 + w * 0.8, y0 + L * 0.7, x0 + w * 0.2, y0 + L);
    ctx.bezierCurveTo(x0 + w * 1.4, y0 + L * 0.7, x0 + w * 0.8, y0 + L * 0.4, x0 + w, y0);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x0 + w * 0.5, y0 + L, w * 1.1, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}

/* ═════════════════════════ Kamui ═════════════════════════ */

export class Kamui extends Effect {
  constructor(fx, x, y) {
    super(fx);
    this.x = x; this.y = y;
    this.needsSnapshot = true;
    this.dur = 3.1;
    this.Rmax = Math.min(this.W, this.H) * 0.3;
    fx.sfx.vortex(2.7);
  }
  light() { return { x: this.x, y: this.y, r: this.Rmax * 3, color: '#8a6cff', k: this.env() * 0.55, dim: 0.34 }; }
  env() {
    const t = this.t;
    if (t < 0.6) return easeOut(t / 0.6);
    if (t < 2.4) return 1;
    return 1 - easeIn((t - 2.4) / 0.6);
  }
  update(dt) {
    super.update(dt);
    if (this.t > 2.95 && !this.popped) { this.popped = true; this.fx.flash('#d9c6ff', 0.35, 3); this.fx.shake(10); }
    const ps = this.ps;
    const R = this.Rmax * this.env();
    for (let i = ps.count(60, dt); i > 0; i--) {
      const a = rand(0, TAU), r = R * rand(1, 1.4);
      ps.emit({ x: this.x + Math.cos(a) * r, y: this.y + Math.sin(a) * r, vx: -Math.cos(a) * R * 1.4 - Math.sin(a) * R * 2.2, vy: -Math.sin(a) * R * 1.4 + Math.cos(a) * R * 2.2, life: 0.5, size: rand(3, 6), sprite: this.S.purple, alpha: 0.7, stretch: 0.03 });
    }
    if (this.t > this.dur) this.finish();
  }
  draw(ctx) {
    const snap = this.fx.snapshot;
    const e = this.env();
    const R = this.Rmax * e;
    if (R < 3) return;
    const { x, y } = this;
    if (this.gl && snap) {
      const m = R * 1.25;
      this.gl.quad('warp', x - m, y - m, m * 2, m * 2, { src: snap, A: [x, y, R, e], t: this.t });
      return;
    }
    if (snap) {
      const N = 16;
      for (let i = 0; i < N; i++) {
        const f = i / N, r = R * (1 - f);
        if (r < 2) break;
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.clip();
        ctx.translate(x, y);
        ctx.rotate(6 * e * f * f + this.t * 3 * f);
        const sc = 1 - 0.4 * f * e;
        ctx.scale(sc, sc);
        ctx.translate(-x, -y);
        ctx.drawImage(snap, 0, 0);
        ctx.restore();
      }
    }
    ctx.save();
    const g = ctx.createRadialGradient(x, y, 0, x, y, R);
    g.addColorStop(0, 'rgba(0,0,0,0.95)');
    g.addColorStop(0.25, 'rgba(10,0,20,0.75)');
    g.addColorStop(0.6, 'rgba(30,0,50,0.15)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(15,0,25,0.55)';
    ctx.lineWidth = Math.max(1.5, R * 0.025);
    for (let arm = 0; arm < 3; arm++) {
      ctx.beginPath();
      for (let s = 0; s <= 40; s++) {
        const th = (s / 40) * 3.2 * Math.PI;
        const r = R * Math.exp(-0.22 * th);
        const a = th + (arm * TAU) / 3 + this.t * 4;
        const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
        if (s) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

/* ═════════════════════════ Susanoo ═════════════════════════ */

/** Tileable flame texture in a given colour: soft blobs of varying brightness, wrapped at the edges. */
const flameTexCache = new Map();
function flameTexture(color) {
  if (flameTexCache.has(color)) return flameTexCache.get(color);
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d');
  const rnd = mulberry32(777);
  const h = color.replace('#', '');
  const n = parseInt(h, 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  for (let i = 0; i < 140; i++) {
    const cx = rnd() * S, cy = rnd() * S, rr = 10 + rnd() * 46;
    const hot = rnd() < 0.25;
    const a = 0.25 + rnd() * 0.4;
    const col = hot ? `${Math.min(255, r + 90)},${Math.min(255, g + 90)},${Math.min(255, b + 60)}` : `${r},${g},${b}`;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      if (cx + ox + rr < 0 || cx + ox - rr > S || cy + oy + rr < 0 || cy + oy - rr > S) continue;
      const grd = x.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, rr);
      grd.addColorStop(0, `rgba(${col},${a})`);
      grd.addColorStop(1, `rgba(${col},0)`);
      x.fillStyle = grd;
      x.fillRect(cx + ox - rr, cy + oy - rr, rr * 2, rr * 2);
    }
  }
  flameTexCache.set(color, c);
  return c;
}

/**
 * Susanoo: a spectral guardian that manifests around you in stages: chakra flames, then the spine
 * and ribs, then the arms and helm, then armour. Each eye has its own original guardian, sharing only
 * its colour and mood with the character: warden (crimson, ward-disc), storm (violet, spiked helm and
 * bow of light), tide (cyan, visor and twin blades), gale (green, wing fins), titan (blue, horned
 * crown, four arms). Drawn in face-relative units (1 = face width) with the origin at the chin.
 */
export class Susanoo extends Effect {
  constructor(fx, color, variant) {
    super(fx);
    this.color = color;
    this.variant = variant || 'storm';
    this.needsSeg = true;
    this.hasBack = true;
    this.on = true;
    this.k = 0;
    this.stopSnd = fx.sfx.auraLoop();
    this.onEnd = () => this.stopSnd();
    fx.sfx.activate();
    fx.sfx.rumble(1.4);
    fx.shake(14);
    fx.flash(color, 0.22, 2);
  }

  setStyle(color, variant) {
    if (color === this.color && variant === this.variant) return;
    this.color = color;
    this.variant = variant || this.variant;
    this.t = Math.min(this.t, 1.0); // re-form the new guardian's upper body and armour
  }

  toggleOff() {
    if (!this.on) return;
    this.on = false;
    this.fx.sfx.deactivate();
    // The guardian breaks apart into rising embers.
    const fr = this.frame();
    const ps = this.ps, spr = flameSprite(this.color);
    for (let i = 0; i < 70 * ps.scale; i++) {
      const lx = rand(-2.4, 2.4), ly = rand(-2.6, 3);
      const p = this.toScreen(fr, lx, ly);
      ps.emit({ x: p.x, y: p.y, vx: rand(-40, 40), vy: rand(-220, -80), life: rand(0.6, 1.2), size: rand(14, 30) * fr.u / 110, size1: 2, sprite: spr, alpha: 0.7 });
    }
  }

  /**
   * The guardian's frame: origin at the chin, unit u a bit under one face width. The helm sits just
   * above your head and is nudged down if it would leave the top of the screen.
   */
  frame() {
    const f = this.face;
    const fr = f ? { x: f.chin.x, y: f.chin.y, rot: f.roll, u: f.faceW * 0.68 }
      : { x: this.W / 2, y: this.H * 0.55, rot: 0, u: this.W * 0.08 };
    let helmY = -2.05;
    if (f) helmY = -Math.hypot(f.top.x - f.chin.x, f.top.y - f.chin.y) / fr.u - 0.6;
    const r = 1.05 * fr.u, top = fr.y + helmY * fr.u * Math.cos(fr.rot) - r;
    const minTop = this.H * 0.03;
    if (top < minTop) helmY += (minTop - top) / fr.u;
    fr.helmY = helmY;
    return fr;
  }

  toScreen(fr, lx, ly) {
    const c = Math.cos(fr.rot), s = Math.sin(fr.rot);
    return { x: fr.x + (lx * c - ly * s) * fr.u, y: fr.y + (lx * s + ly * c) * fr.u };
  }

  update(dt) {
    super.update(dt);
    this.k = clamp(this.k + (this.on ? dt * 1.6 : -dt * 1.3));
    if (!this.on && this.k <= 0) { this.finish(); return; }
    const ps = this.ps, spr = flameSprite(this.color);
    const fr = this.frame();
    const edges = this.fx.mask && this.fx.mask.ready ? this.fx.mask.edges : null;
    const sizeK = fr.u / 110;
    // Chakra flames licking up off your silhouette (or around you when there is no body outline yet).
    for (let i = ps.count(150 * this.k, dt); i > 0; i--) {
      let x, y;
      if (edges && edges.length) {
        const e = edges[(Math.random() * edges.length) | 0];
        x = e.x; y = e.y;
      } else {
        const p = this.toScreen(fr, rand(-1.6, 1.6), rand(-1.3, 2.6));
        x = p.x; y = p.y;
      }
      ps.emit({ x, y, vx: rand(-25, 25), vy: rand(-230, -110) * sizeK, life: rand(0.45, 0.85), size: rand(26, 50) * sizeK, size1: 4, sprite: spr, alpha: 0.6 * this.k });
    }
    // Embers drifting off the guardian's frame once it has formed.
    if (this.t > 1.2) {
      for (let i = ps.count(25 * this.k, dt); i > 0; i--) {
        const p = this.toScreen(fr, rand(-2.2, 2.2), rand(-2.8, 3));
        ps.emit({ x: p.x, y: p.y, vx: rand(-15, 15), vy: rand(-90, -40), life: rand(0.6, 1.2), size: rand(4, 9) * sizeK, sprite: glowSprite(this.color, 32, 0.3), alpha: 0.8 * this.k });
      }
    }
  }

  drawBack(ctx) {
    const flick = 0.85 + 0.15 * Math.sin(this.t * 17) * Math.sin(this.t * 7.3);
    const cx = this.face ? this.face.nose.x : this.W / 2, gl = this.gl;
    if (gl) {
      if (!this.fx.mask || !this.fx.mask.ready) return;
      this.burnGuardian(gl, 0.95);
      gl.quad('aura', 0, 0, this.W, this.H, { src: this.fx.mask.canvas, A: [this.fx.mask.mirror ? 1 : 0, cx, this.frame().u * 1.15, this.k * flick], K: unit(this.color) });
      return;
    }
    const ok = this.fx.drawAura(ctx, this.color, 1.08, 18, 0.9 * this.k * flick, cx);
    this.fx.drawAura(ctx, this.color, 1.22, 34, 0.42 * this.k * (0.8 + 0.2 * Math.sin(this.t * 2.2)), cx);
    this.drawGuardian(ctx, ok ? 0.9 : 0);
  }

  draw(ctx) {
    // Without a body outline the guardian can't sit behind you, so draw a fainter version in front.
    if (this.fx.mask && this.fx.mask.ready) return;
    if (this.gl) this.burnGuardian(this.gl, 0.5); else this.drawGuardian(ctx, 0.42);
  }

  /** Draw the guardian's figure on a small canvas and let the shader set it alight. */
  burnGuardian(gl, strength) {
    const c = this.fig || (this.fig = document.createElement('canvas')), q = 0.5;
    const w = Math.round(this.W * q), h = Math.round(this.H * q);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const x = c.getContext('2d');
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, w, h);
    x.setTransform(q, 0, 0, q, 0, 0);
    this.drawGuardian(x, 0.9, true);
    gl.quad('guardian', 0, 0, this.W, this.H, { src: c, A: [this.frame().u * 0.62, strength, 0, 0], K: unit(this.color) });
  }

  light() {
    const f = this.frame();
    return { x: f.x, y: f.y + f.u * 0.6, r: f.u * 7, color: this.color, k: this.k * 0.34 * rand(0.94, 1), dim: 0.62 };
  }

  drawGuardian(ctx, alpha, solid = false) {
    if (alpha <= 0) return;
    const fr = this.frame(), t = this.t;
    const breathe = 1 + 0.012 * Math.sin(t * 2.2);
    const flick = 0.88 + 0.12 * Math.sin(t * 13) * Math.sin(t * 5.1);
    ctx.save();
    ctx.translate(fr.x, fr.y);
    ctx.rotate(fr.rot);
    ctx.scale(fr.u * breathe, fr.u * breathe);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = this.color;
    ctx.fillStyle = this.color;
    const A = alpha * this.k * flick;
    const stage = (start, len) => clamp((t - start) / len);

    // Strokes are drawn twice: a wide faint glow and a bright core. A dash offset "grows" each bone.
    const bone = (path, w, p) => {
      if (p <= 0) return;
      ctx.setLineDash([14, 14]);
      ctx.lineDashOffset = 14 * (1 - p);
      ctx.globalAlpha = A * 0.2;
      ctx.lineWidth = w * 3.2;
      path(); ctx.stroke();
      ctx.globalAlpha = A * 0.85;
      ctx.lineWidth = w;
      path(); ctx.stroke();
      ctx.setLineDash([]);
    };
    const plate = (path, p, fillA = 0.12) => {
      if (p <= 0) return;
      ctx.globalAlpha = A * fillA * p;
      path(); ctx.fill();
      ctx.globalAlpha = A * 0.7 * p;
      ctx.lineWidth = 0.035;
      path(); ctx.stroke();
    };
    const line = (x0, y0, x1, y1) => () => { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); };
    const quad = (x0, y0, cx, cy, x1, y1) => () => { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(cx, cy, x1, y1); };
    this.fr = fr;

    // Behind everything: the variant's large motif (ward-disc, wings, bow).
    this.drawMotifBack(ctx, A, stage(1.9, 0.9), bone, plate);
    // The towering chakra-flame body: translucent masses filled with rising flame texture.
    this.drawFlameBody(ctx, A, fr, stage(0.15, 1.6));
    if (solid) {
      this.drawBody(ctx, A, stage);
      this.drawHelm(ctx, A, stage(1.4, 0.7), bone, plate, true);
      this.drawArmour(ctx, A, stage(1.9, 0.9), bone, plate);
      ctx.restore();
      return;
    }
    this.drawSwirls(ctx, A, stage(1.6, 1.0));

    // Spine and ribs.
    bone(line(0, 0.15, 0, 3.0), 0.07, stage(0.25, 0.45));
    for (let i = 0; i < 6; i++) {
      const y = 0.55 + i * 0.34, rx = 1.6 - i * 0.08, p = stage(0.45 + i * 0.09, 0.35);
      for (const sx of [-1, 1]) bone(quad(sx * 0.08, y, sx * rx * 0.95, y - 0.35, sx * rx, y + 0.28), 0.06, p);
    }
    // Shoulders, collarbones and arms.
    const pu = stage(1.0, 0.6);
    for (const sx of [-1, 1]) {
      bone(quad(sx * 0.1, 0.22, sx * 1.0, -0.12, sx * 1.85, -0.02), 0.06, pu);
      bone(line(sx * 2.05, 0.25, sx * 2.35, 1.85), 0.08, pu);
      bone(line(sx * 2.35, 1.95, sx * 1.95, 3.2), 0.07, stage(1.25, 0.6));
      if (pu > 0) {
        ctx.globalAlpha = A * 0.6 * pu;
        ctx.lineWidth = 0.05;
        ctx.beginPath(); ctx.arc(sx * 2.0, 0.05, 0.2, 0, TAU); ctx.stroke();
      }
    }
    if (this.variant === 'titan') {
      const p2 = stage(1.5, 0.7);
      for (const sx of [-1, 1]) {
        bone(line(sx * 1.6, 0.8, sx * 2.9, 1.5), 0.07, p2);
        bone(line(sx * 2.9, 1.55, sx * 3.35, 0.45), 0.06, stage(1.75, 0.6));
      }
    }
    // Helm with glowing eyes, then shoulder plates and the variant's front details.
    this.drawHelm(ctx, A, stage(1.4, 0.7), bone, plate);
    this.drawArmour(ctx, A, stage(1.9, 0.9), bone, plate);
    ctx.restore();
  }

  /**
   * Flame body: big translucent masses (head, shoulders, torso) filled with a flame texture that
   * scrolls upward, so the guardian reads as a giant made of chakra fire rather than a wireframe.
   */
  drawFlameBody(ctx, A, fr, p) {
    if (p <= 0) return;
    const tex = flameTexture(this.color);
    const pat = ctx.createPattern(tex, 'repeat');
    if (pat && pat.setTransform) {
      const k = 1.4 / fr.u;
      pat.setTransform(new DOMMatrix().translate(0, -(this.t * 0.55) % 4).scale(k, k));
    }
    const hy = fr.helmY;
    const masses = () => {
      ctx.beginPath();
      ctx.ellipse(0, hy, 1.25, 1.35, 0, 0, TAU);
      ctx.moveTo(2.9, 0.2);
      ctx.ellipse(1.95, 0.15, 0.95, 0.7, 0.25, 0, TAU);
      ctx.moveTo(-1.0, 0.15);
      ctx.ellipse(-1.95, 0.15, 0.95, 0.7, -0.25, 0, TAU);
      ctx.moveTo(-2.35, -0.1);
      ctx.bezierCurveTo(-2.8, 1.4, -2.2, 3.0, -1.4, 3.6);
      ctx.lineTo(1.4, 3.6);
      ctx.bezierCurveTo(2.2, 3.0, 2.8, 1.4, 2.35, -0.1);
      ctx.quadraticCurveTo(0, hy + 1.25, -2.35, -0.1);
    };
    const pulse = 0.85 + 0.15 * Math.sin(this.t * 2.6);
    ctx.save();
    ctx.globalAlpha = A * 0.7 * p * pulse;
    ctx.fillStyle = pat || this.color;
    masses();
    ctx.fill('nonzero');
    // A soft inner glow so the centre of the body is denser than its edges.
    ctx.globalAlpha = A * 0.3 * p;
    const g = ctx.createRadialGradient(0, 0.6, 0.3, 0, 0.6, 3.6);
    g.addColorStop(0, this.color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    masses();
    ctx.fill('nonzero');
    ctx.restore();
  }

  /** Flowing spiral flame patterns on the shoulders and sides, turning slowly. */
  drawSwirls(ctx, A, p) {
    if (p <= 0) return;
    const spots = [[2.05, 0.15, 0.55, 1], [-2.05, 0.15, 0.55, -1], [1.6, 2.2, 0.45, -1], [-1.6, 2.2, 0.45, 1]];
    ctx.save();
    ctx.lineWidth = 0.035;
    for (const [x, y, r, dir] of spots) {
      ctx.globalAlpha = A * 0.65 * p;
      ctx.beginPath();
      for (let s = 0; s <= 48; s++) {
        const th = (s / 48) * 3.4 * Math.PI;
        const rr = r * (1 - s / 56);
        const a = dir * th + this.t * 0.6 * dir;
        const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr * 0.8;
        if (s) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * The armoured giant the shader sets alight: ribs, arms and layered shoulder plates as solid shapes,
   * dark in the gaps and bright along the upper edges. It assembles from the spine outwards.
   */
  drawBody(ctx, A, stage) {
    const shape = (p, fill, rim, path) => {
      if (p <= 0) return;
      ctx.beginPath();
      path();
      ctx.globalCompositeOperation = 'destination-out'; // clear what is behind, so plates overlap cleanly
      ctx.globalAlpha = p * 0.85;
      ctx.fill();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = A * fill * p;
      ctx.fill();
      if (rim) { ctx.globalAlpha = A * rim * p; ctx.lineWidth = 0.05; ctx.stroke(); }
    };
    ctx.setLineDash([]);
    for (const s of [-1, 1]) {
      // ribs: tapered crescents wrapping round you, one after another
      for (let i = 5; i >= 0; i--) {
        const p = stage(0.35 + i * 0.1, 0.4), y = 0.42 + i * 0.44, r = (2.02 - i * 0.09) * (0.3 + 0.7 * easeOut(p));
        shape(p, 0.62 - i * 0.04, 0.55, () => {
          ctx.moveTo(0, y - 0.1);
          ctx.bezierCurveTo(s * r * 0.55, y - 0.52, s * r * 1.02, y - 0.36, s * r, y + 0.42);
          ctx.bezierCurveTo(s * r * 0.86, y - 0.02, s * r * 0.5, y - 0.16, 0, y + 0.14);
        });
      }
      // arms: upper arm, forearm guard, fist
      const pa = stage(1.0, 0.6), pf = stage(1.25, 0.6), sway = Math.sin(this.t * 1.7 + s) * 0.05;
      shape(pa, 0.42, 0.5, () => { ctx.moveTo(s * 2.05, 0.4); ctx.quadraticCurveTo(s * 2.95, 0.6, s * (3.05 + sway), 1.95); ctx.lineTo(s * (2.5 + sway), 2.02); ctx.quadraticCurveTo(s * 2.35, 1.1, s * 1.95, 0.8); });
      shape(pf, 0.55, 0.6, () => { ctx.moveTo(s * (3.18 + sway), 1.78); ctx.quadraticCurveTo(s * (3.25 + sway), 2.7, s * 2.72, 3.4); ctx.lineTo(s * 2.12, 3.3); ctx.quadraticCurveTo(s * 2.5, 2.6, s * (2.42 + sway), 1.86); });
      shape(pf, 0.7, 0.6, () => { ctx.ellipse(s * 2.35, 3.6, 0.42, 0.36, s * 0.4, 0, TAU); });
      // three overlapping shoulder plates, lowest first
      for (let i = 2; i >= 0; i--) {
        const p = stage(1.3 + (2 - i) * 0.16, 0.4), x = 2.12 + i * 0.2, y = 0.02 + i * 0.32, w = 0.95 - i * 0.1;
        shape(p, 0.58 - i * 0.08, 0.85, () => {
          ctx.moveTo(s * (x - w), y + 0.16);
          ctx.quadraticCurveTo(s * (x - w * 0.4), y - 0.66, s * (x + w * 0.62), y - 0.34);
          ctx.quadraticCurveTo(s * (x + w * 1.02), y - 0.06, s * (x + w * 0.96), y + 0.46);
          ctx.quadraticCurveTo(s * (x + w * 0.2), y + 0.02, s * (x - w), y + 0.16);
        });
      }
      // neck guard rising from the collar to the helm
      shape(stage(1.2, 0.5), 0.4, 0.5, () => { ctx.moveTo(s * 0.35, 0.3); ctx.quadraticCurveTo(s * 1.5, 0.1, s * 1.62, -0.55); ctx.quadraticCurveTo(s * 1.1, -0.35, s * 0.8, -0.9); ctx.lineTo(s * 0.4, -0.5); });
    }
    // helm: brow, cheek guards and a crest, with the sockets left dark
    const p = stage(1.4, 0.7), cy = this.fr.helmY;
    shape(p, 0.6, 0.8, () => {
      ctx.moveTo(0, cy - 1.12);
      ctx.bezierCurveTo(0.8, cy - 1.14, 1.2, cy - 0.6, 1.18, cy + 0.1);
      ctx.quadraticCurveTo(1.32, cy + 0.7, 0.98, cy + 1.25);
      ctx.lineTo(0.62, cy + 0.7); ctx.lineTo(-0.62, cy + 0.7); ctx.lineTo(-0.98, cy + 1.25);
      ctx.quadraticCurveTo(-1.32, cy + 0.7, -1.18, cy + 0.1);
      ctx.bezierCurveTo(-1.2, cy - 0.6, -0.8, cy - 1.14, 0, cy - 1.12);
    });
    if (p > 0) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.globalAlpha = 0.9 * p;
      for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * 0.12, cy - 0.12); ctx.lineTo(s * 0.92, cy - 0.5); ctx.quadraticCurveTo(s * 0.95, cy - 0.05, s * 0.3, cy + 0.12); ctx.fill(); }
      ctx.globalCompositeOperation = 'lighter';
    }
    shape(p, 0.8, 0.9, () => { ctx.moveTo(0, cy - 1.42); ctx.lineTo(0.2, cy - 0.72); ctx.lineTo(0, cy - 0.2); ctx.lineTo(-0.2, cy - 0.72); });
  }

  drawHelm(ctx, A, p, bone, plate, solid = false) {
    if (p <= 0) return;
    const v = this.variant, cy = this.fr ? this.fr.helmY : -2.05;
    const arc = (r) => () => { ctx.beginPath(); ctx.arc(0, cy, r, Math.PI * 0.95, Math.PI * 2.05); };
    if (!solid) bone(arc(1.05), 0.07, p);
    if (!solid) bone(() => { ctx.beginPath(); ctx.moveTo(-1.02, cy + 0.15); ctx.quadraticCurveTo(-0.9, cy + 1.0, 0, cy + 1.15); ctx.quadraticCurveTo(0.9, cy + 1.0, 1.02, cy + 0.15); }, 0.06, p);
    // Glowing eyes: a hot core inside a soft halo, brighter than the body around them.
    for (const sx of [-1, 1]) {
      ctx.globalAlpha = A * 0.45 * p;
      const ex = sx * (solid ? 0.52 : 0.38), ey = cy + (solid ? -0.18 : 0.1);
      ctx.drawImage(glowSprite('#ffd27a', 48, 0.2), ex - 0.42, ey - 0.42, 0.84, 0.84);
      ctx.globalAlpha = A * p;
      ctx.fillStyle = '#fff1c4';
      ctx.beginPath();
      ctx.ellipse(ex, ey, 0.24, 0.075, sx * -0.4, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = this.color;
    if (v === 'warden') {
      bone(() => { ctx.beginPath(); ctx.moveTo(0, cy - 1.05); ctx.quadraticCurveTo(0.15, cy - 1.6, -0.25, cy - 1.95); }, 0.07, p);
      for (const sx of [-1, 1]) plate(() => { ctx.beginPath(); ctx.moveTo(sx * 1.0, cy + 0.1); ctx.quadraticCurveTo(sx * 1.25, cy + 0.7, sx * 0.6, cy + 1.05); ctx.lineTo(sx * 0.75, cy + 0.2); ctx.closePath(); }, p);
    } else if (v === 'storm') {
      for (const sx of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          const a = -0.4 - i * 0.35;
          const bx = sx * Math.cos(a) * 1.0, by = cy + Math.sin(a) * 1.0;
          plate(() => { ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + sx * (0.5 + i * 0.15), by - 0.9 + i * 0.2); ctx.lineTo(bx - sx * 0.12, by + 0.15); ctx.closePath(); }, p, 0.18);
        }
      }
    } else if (v === 'tide') {
      plate(() => { ctx.beginPath(); ctx.moveTo(-0.95, cy - 0.05); ctx.lineTo(0, cy + 0.75); ctx.lineTo(0.95, cy - 0.05); ctx.lineTo(0, cy + 0.25); ctx.closePath(); }, p, 0.16);
      bone(() => { ctx.beginPath(); ctx.moveTo(0, cy - 1.05); ctx.lineTo(0, cy - 1.45); }, 0.05, p);
    } else if (v === 'gale') {
      for (const sx of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          plate(() => { ctx.beginPath(); ctx.moveTo(sx * 0.8, cy - 0.4 + i * 0.3); ctx.quadraticCurveTo(sx * 1.6, cy - 0.9 + i * 0.35, sx * (2.0 - i * 0.2), cy - 0.2 + i * 0.4); ctx.quadraticCurveTo(sx * 1.4, cy - 0.15 + i * 0.35, sx * 0.8, cy - 0.25 + i * 0.3); ctx.closePath(); }, p, 0.14);
        }
      }
    } else if (v === 'titan') {
      for (const sx of [-1, 1]) {
        bone(() => { ctx.beginPath(); ctx.moveTo(sx * 0.75, cy - 0.7); ctx.quadraticCurveTo(sx * 1.6, cy - 1.3, sx * 1.35, cy - 2.4); }, 0.1, p);
      }
      bone(() => { ctx.beginPath(); ctx.moveTo(-0.6, cy - 0.85); ctx.lineTo(0, cy - 1.25); ctx.lineTo(0.6, cy - 0.85); }, 0.05, p);
    }
  }

  drawArmour(ctx, A, p, bone, plate) {
    if (p <= 0) return;
    const v = this.variant;
    for (const sx of [-1, 1]) {
      // Shoulder plates, shaped per guardian.
      if (v === 'storm') {
        plate(() => { ctx.beginPath(); ctx.moveTo(sx * 1.55, -0.1); ctx.lineTo(sx * 2.7, -0.75); ctx.lineTo(sx * 2.45, 0.1); ctx.lineTo(sx * 2.75, 0.55); ctx.lineTo(sx * 1.7, 0.35); ctx.closePath(); }, p, 0.14);
      } else if (v === 'titan') {
        for (let i = 0; i < 3; i++) plate(() => { ctx.beginPath(); ctx.ellipse(sx * (2.0 + i * 0.12), -0.05 + i * 0.32, 0.75 - i * 0.1, 0.3, sx * 0.35, 0, TAU); }, p, 0.1);
      } else if (v === 'tide') {
        plate(() => { ctx.beginPath(); ctx.moveTo(sx * 1.6, -0.15); ctx.lineTo(sx * 2.55, -0.3); ctx.lineTo(sx * 2.6, 0.45); ctx.lineTo(sx * 1.75, 0.3); ctx.closePath(); }, p, 0.12);
        // Twin blades held low.
        bone(() => { ctx.beginPath(); ctx.moveTo(sx * 1.95, 3.2); ctx.lineTo(sx * 1.05, 4.6); }, 0.09, p);
      } else {
        plate(() => { ctx.beginPath(); ctx.ellipse(sx * 2.05, 0.0, 0.7, 0.42, sx * 0.3, Math.PI, TAU); ctx.closePath(); }, p, 0.12);
      }
    }
  }

  drawMotifBack(ctx, A, p, bone, plate) {
    if (p <= 0) return;
    const v = this.variant, t = this.t;
    if (v === 'warden') {
      ctx.save();
      ctx.translate(0, 0.9);
      ctx.rotate(t * 0.25);
      bone(() => { ctx.beginPath(); ctx.arc(0, 0, 2.75, 0, TAU); }, 0.05, p);
      bone(() => { ctx.beginPath(); ctx.arc(0, 0, 2.35, 0, TAU); }, 0.03, p);
      ctx.globalAlpha = A * 0.55 * p;
      ctx.lineWidth = 0.04;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 2.4, Math.sin(a) * 2.4);
        ctx.lineTo(Math.cos(a) * 2.7, Math.sin(a) * 2.7);
        ctx.stroke();
      }
      ctx.restore();
    } else if (v === 'storm') {
      // A bow of light at your left side, its string shimmering.
      bone(() => { ctx.beginPath(); ctx.moveTo(-2.9, -1.3); ctx.quadraticCurveTo(-3.9, 0.85, -2.9, 3.0); }, 0.08, p);
      ctx.globalAlpha = A * (0.35 + 0.25 * Math.sin(t * 9)) * p;
      ctx.lineWidth = 0.025;
      ctx.beginPath(); ctx.moveTo(-2.9, -1.3); ctx.lineTo(-2.9, 3.0); ctx.stroke();
    } else if (v === 'gale') {
      for (const sx of [-1, 1]) {
        for (let i = 0; i < 4; i++) {
          const sway = Math.sin(t * 1.6 + i) * 0.08;
          const a = -1.2 + i * 0.32 + sway;
          const ex = sx * (1.8 + Math.cos(a) * 2.4), ey = Math.sin(a) * 2.4;
          plate(() => { ctx.beginPath(); ctx.moveTo(sx * 1.8, 0); ctx.quadraticCurveTo(sx * 1.8 + sx * Math.cos(a - 0.25) * 1.6, Math.sin(a - 0.25) * 1.6, ex, ey); ctx.quadraticCurveTo(sx * 1.8 + sx * Math.cos(a + 0.2) * 1.2, Math.sin(a + 0.2) * 1.2, sx * 1.8, 0.15); ctx.closePath(); }, p, 0.1);
        }
      }
    } else if (v === 'titan') {
      bone(() => { ctx.beginPath(); ctx.arc(0, this.fr.helmY, 1.7, Math.PI * 1.1, Math.PI * 1.9); }, 0.04, p);
    }
  }
}

/* ═════════════════════════ Shinra Tensei ═════════════════════════ */

export class ShinraTensei extends Effect {
  constructor(fx, origin) {
    super(fx);
    this.o = origin || { x: this.W / 2, y: this.H / 2 };
    this.needsSnapshot = true;
    this.dur = 2.1;
    this.maxR = Math.hypot(this.W, this.H);
    fx.sfx.boom(1.5);
    fx.sfx.whoosh(0.8, false);
    fx.shake(32);
    fx.flash('#ffffff', 0.75, 2.6);
    const ps = this.ps, S = this.S;
    for (let i = 0; i < 130 * ps.scale; i++) {
      const a = rand(0, TAU), sp = rand(700, 1900) * (this.W / 1280);
      const rock = Math.random() < 0.55;
      ps.emit({
        x: this.o.x + Math.cos(a) * 30, y: this.o.y + Math.sin(a) * 30, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, drag: 1.6,
        life: rand(0.8, 1.5), size: rock ? rand(8, 26) : rand(60, 140), size1: rock ? null : rand(180, 260),
        sprite: rock ? pick(S.rocks) : pick(S.dust), blend: 'source-over', alpha: rock ? 1 : 0.5, rot: rand(0, TAU), vr: rand(-8, 8), fadeIn: 0,
      });
    }
  }
  update(dt) { super.update(dt); if (this.t > this.dur) this.finish(); }
  draw(ctx) {
    const k = clamp(this.t / 1.1);
    const r = this.maxR * easeOut(k);
    const w = 80 * (1 - k) + 12;
    const a = 1 - k;
    const { x, y } = this.o;
    const snap = this.fx.snapshot;
    if (this.gl && snap) {
      if (a > 0.02) this.gl.quad('shock', 0, 0, this.W, this.H, { src: snap, A: [x, y, r, this.H * (0.1 + 0.12 * k)], B: [Math.sqrt(a), 0, 0, 0] });
      return;
    }
    if (snap && a > 0.02) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r + w, 0, TAU);
      ctx.arc(x, y, Math.max(0, r - w), 0, TAU, true);
      ctx.clip();
      ctx.globalAlpha = a;
      ctx.translate(x, y);
      ctx.scale(1.08, 1.08);
      ctx.translate(-x, -y);
      ctx.drawImage(snap, 0, 0);
      ctx.restore();
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = `rgba(255,255,255,${0.7 * a})`;
    ctx.lineWidth = w * 0.35;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = `rgba(200,180,255,${0.35 * a})`;
    ctx.lineWidth = w * 0.2;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.78, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255,255,255,${0.22 * a})`;
    ctx.lineWidth = 2;
    for (let i = 0; i < 40; i++) {
      const ang = (i / 40) * TAU + i;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(ang) * r * 0.55, y + Math.sin(ang) * r * 0.55);
      ctx.lineTo(x + Math.cos(ang) * r * 0.95, y + Math.sin(ang) * r * 0.95);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/* ═════════════════════════ Byakugan sight ═════════════════════════ */

export class ByakuganSight extends Effect {
  constructor(fx) {
    super(fx);
    this.on = true;
    this.k = 0;
    this.mode = 'byakugan';
    this.needsSeg = true;
    this.hasBack = true;
    fx.sfx.shimmer();
  }
  toggleOff() { this.on = false; this.fx.sfx.deactivate(); }
  modeWeight() { return this.k; }
  update(dt) {
    super.update(dt);
    this.k = clamp(this.k + (this.on ? dt * 2.5 : -dt * 3));
    if (!this.on && this.k <= 0) this.finish();
  }
  drawBack(ctx) {
    const cx = this.face ? this.face.nose.x : this.W / 2;
    const m = this.fx.mask;
    if (this.gl && m && m.ready) {
      const h = (this.face ? this.face.faceW : this.W * 0.14) * 0.4;
      this.gl.quad('aura', 0, 0, this.W, this.H, { src: m.canvas, A: [m.mirror ? 1 : 0, cx, h, 0.8 * this.k], K: unit('#6fa8ff') });
      return;
    }
    this.fx.drawAura(ctx, '#6fa8ff', 1.02, 10, 0.75 * this.k, cx);
  }
  draw(ctx) {
    const k = this.k;
    if (k <= 0) return;
    const S = this.S;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const h of this.hands) {
      for (const pass of [[0.2, 0.22], [0.06, 0.9]]) {
        ctx.lineWidth = h.size * pass[0];
        ctx.strokeStyle = `rgba(120,190,255,${pass[1] * k})`;
        ctx.beginPath();
        for (const [a, b] of HAND_CONNECTIONS) { ctx.moveTo(h.pts[a].x, h.pts[a].y); ctx.lineTo(h.pts[b].x, h.pts[b].y); }
        ctx.stroke();
      }
      ctx.globalAlpha = k;
      h.pts.forEach((p, i) => {
        const s = h.size * (0.22 + 0.12 * Math.sin(this.t * 6 + i));
        ctx.drawImage(S.cyan, p.x - s / 2, p.y - s / 2, s, s);
      });
      ctx.globalAlpha = 1;
    }
    const f = this.face;
    if (f) {
      ctx.globalAlpha = 0.7 * k;
      for (let j = 0; j < FACE_IDX.faceOval.length; j += 2) {
        const p = f.pts[FACE_IDX.faceOval[j]];
        const s = f.faceW * (0.05 + 0.03 * Math.sin(this.t * 5 + j));
        ctx.drawImage(S.cyan, p.x - s / 2, p.y - s / 2, s, s);
      }
      ctx.globalAlpha = 1;
      if (ctx.createConicGradient) {
        const g = ctx.createConicGradient(this.t * 2.2, f.center.x, f.center.y);
        g.addColorStop(0, `rgba(160,200,255,${0.22 * k})`);
        g.addColorStop(0.06, 'rgba(160,200,255,0)');
        g.addColorStop(1, 'rgba(160,200,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, this.W, this.H);
      }
    }
    ctx.restore();
  }
}

/* ═════════════════════════ Seal burst ═════════════════════════ */

const SEAL_GLYPH_FONT = 96;
const glyphCache = new Map();
function sealGlyph(kanji) {
  if (glyphCache.has(kanji)) return glyphCache.get(kanji);
  const c = document.createElement('canvas');
  c.width = c.height = 160;
  const x = c.getContext('2d');
  x.font = `${SEAL_GLYPH_FONT}px "Yuji Syuku", "Yu Mincho", serif`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.shadowColor = '#4aa8ff';
  x.shadowBlur = 24;
  x.lineWidth = SEAL_GLYPH_FONT * 0.1;
  x.strokeStyle = 'rgba(0,10,30,0.8)';
  x.strokeText(kanji, 80, 80);
  x.fillStyle = '#fff';
  x.fillText(kanji, 80, 80);
  glyphCache.set(kanji, c);
  return c;
}

export class SealBurst extends Effect {
  constructor(fx, seal, at) {
    super(fx);
    this.seal = seal;
    this.at = at;
    this.dur = 0.95;
    const ps = this.ps;
    for (let i = 0; i < 26 * ps.scale; i++) {
      const a = rand(0, TAU), sp = rand(120, 380);
      ps.emit({ x: at.x, y: at.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, drag: 3, life: rand(0.4, 0.8), size: rand(6, 13), sprite: this.S.chakra, alpha: 0.9, stretch: 0.03 });
    }
  }
  update(dt) { super.update(dt); if (this.t > this.dur) this.finish(); }
  drawTop(ctx) {
    const k = this.t / this.dur;
    const img = sealGlyph(this.seal.kanji);
    const size = this.H * 0.11 * (1 + 0.35 * (1 - easeOut(k * 2)));
    const d = size * (img.width / SEAL_GLYPH_FONT);
    const y = this.at.y - this.H * 0.12 - k * 30;
    ctx.save();
    ctx.globalAlpha = 1 - easeIn(k);
    ctx.drawImage(img, this.at.x - d / 2, y - d / 2, d, d);
    ctx.restore();
  }
}
