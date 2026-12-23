// Sprite factory + pooled particle system used by all jutsu effects.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const easeOut = t => 1 - Math.pow(1 - clamp(t), 3);
export const easeIn = t => Math.pow(clamp(t), 3);
export const easeInOut = t => { t = clamp(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };

function mk(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(x => x + x).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const spriteCache = new Map();

/**
 * Tileable noise, one byte per channel: r and g are two different cloudy noises, b is thin bright
 * ridges (veins, streaks), a is r at double detail. The shaders and the smoke and rock pictures share it.
 */
let tile = null;
export function fbmTile(S = 256) {
  if (tile) return tile;
  const layer = (seed, cells, octaves, ridged) => {
    const out = new Float32Array(S * S);
    let amp = 1, sum = 0;
    for (let o = 0; o < octaves; o++, cells *= 2, amp *= 0.52) {
      const rnd = mulberry32(seed + o * 101), n = cells;
      const gx = new Float32Array(n * n), gy = new Float32Array(n * n);
      for (let i = 0; i < n * n; i++) { const a = rnd() * Math.PI * 2; gx[i] = Math.cos(a); gy[i] = Math.sin(a); }
      sum += amp;
      for (let y = 0; y < S; y++) {
        const fy = (y / S) * n, y0 = Math.floor(fy), v = fy - y0, sv = v * v * v * (v * (v * 6 - 15) + 10);
        const r0 = y0 * n, r1 = ((y0 + 1) % n) * n;
        for (let x = 0; x < S; x++) {
          const fx = (x / S) * n, x0 = Math.floor(fx), u = fx - x0, su = u * u * u * (u * (u * 6 - 15) + 10), x1 = (x0 + 1) % n;
          const d = (i, a, b) => gx[i] * a + gy[i] * b;
          const top = lerp(d(r0 + x0, u, v), d(r0 + x1, u - 1, v), su);
          const bot = lerp(d(r1 + x0, u, v - 1), d(r1 + x1, u - 1, v - 1), su);
          const k = lerp(top, bot, sv);
          out[y * S + x] += amp * (ridged ? 1 - Math.min(1, Math.abs(k) * 3.2) : k * 1.1 + 0.5);
        }
      }
    }
    for (let i = 0; i < out.length; i++) out[i] = clamp(ridged ? out[i] / sum : (out[i] / sum - 0.5) * 1.7 + 0.5);
    return out;
  };
  const a = layer(11, 4, 5), b = layer(57, 4, 5), c = layer(93, 5, 3, true);
  tile = new Uint8Array(S * S * 4);
  for (let y = 0, i = 0; y < S; y++) {
    for (let x = 0; x < S; x++, i++) {
      tile[i * 4] = a[i] * 255; tile[i * 4 + 1] = b[i] * 255; tile[i * 4 + 2] = c[i] * 255;
      tile[i * 4 + 3] = a[((y * 2) % S) * S + ((x * 2) % S)] * 255;
    }
  }
  return tile;
}

/**
 * Turn a height map into a lit picture. `height(x, y)` gives 0..1 (0 = outside), `shade(l, h, x, y)`
 * returns [r, g, b, alpha] for the light l falling on that spot. Drawn once, then used as an image.
 */
export function litSprite(w, h, height, shade, bump = 6) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d'), img = x.createImageData(w, h), H = new Float32Array(w * h);
  for (let j = 0, i = 0; j < h; j++) for (let k = 0; k < w; k++, i++) H[i] = height(k, j);
  for (let j = 0, i = 0; j < h; j++) {
    for (let k = 0; k < w; k++, i++) {
      if (H[i] <= 0) continue;
      const nx = (H[j * w + Math.max(0, k - 1)] - H[j * w + Math.min(w - 1, k + 1)]) * bump;
      const ny = (H[Math.max(0, j - 1) * w + k] - H[Math.min(h - 1, j + 1) * w + k]) * bump;
      const l = clamp((-nx * 0.5 - ny * 0.62 + 0.62) / Math.hypot(nx, ny, 1));
      const o = shade(l, H[i], k, j);
      img.data[i * 4] = o[0]; img.data[i * 4 + 1] = o[1]; img.data[i * 4 + 2] = o[2]; img.data[i * 4 + 3] = o[3] * 255;
    }
  }
  x.putImageData(img, 0, 0);
  return c;
}

/** Soft radial glow. `core` (0..1) controls how hard the center is. */
export function glowSprite(color, size = 64, core = 0.15) {
  const key = `g|${color}|${size}|${core}`;
  if (spriteCache.has(key)) return spriteCache.get(key);
  const [r, g, b] = hexToRgb(color);
  const c = mk(size), x = c.getContext('2d'), h = size / 2;
  const grd = x.createRadialGradient(h, h, 0, h, h, h);
  grd.addColorStop(0, `rgba(${r},${g},${b},1)`);
  grd.addColorStop(core, `rgba(${r},${g},${b},0.85)`);
  grd.addColorStop(0.45, `rgba(${r},${g},${b},0.32)`);
  grd.addColorStop(1, `rgba(${r},${g},${b},0)`);
  x.fillStyle = grd;
  x.fillRect(0, 0, size, size);
  spriteCache.set(key, c);
  return c;
}

/** Billow of smoke or dust: noise-edged lumps lit from the upper left, darker underneath. */
export function puffSprite(color, size = 128, seed = 1) {
  const key = `p|${color}|${size}|${seed}`;
  if (spriteCache.has(key)) return spriteCache.get(key);
  const [r, g, b] = hexToRgb(color), h = size / 2, N = fbmTile(), rnd = mulberry32(seed * 977);
  const ox = (rnd() * 256) | 0, oy = (rnd() * 256) | 0;
  const lumps = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2 + rnd(), d = i ? h * (0.22 + rnd() * 0.22) : 0;
    return [h + Math.cos(a) * d, h + Math.sin(a) * d, h * (0.3 + rnd() * 0.22)];
  });
  const at = (x, y) => N[((((y + oy) & 255) << 8) | ((x + ox) & 255)) * 4] / 255;
  const c = litSprite(size, size, (x, y) => {
    let v = 0;
    for (const [cx, cy, rr] of lumps) { const q = 1 - ((x - cx) ** 2 + (y - cy) ** 2) / (rr * rr); if (q > 0) v = Math.max(v, Math.sqrt(q)); }
    const edge = 1 - Math.hypot(x - h, y - h) / h;
    return edge <= 0 ? 0 : clamp(v * 0.8 + (at(x >> 1, y >> 1) - 0.45) * 0.7 + (at(x, y) - 0.5) * 0.1) * clamp(edge * 2.4);
  }, (l, v) => {
    const k = 0.62 + l * 0.52;
    return [Math.min(255, r * k + 6), Math.min(255, g * k + 6), Math.min(255, b * k + 10), clamp(v * 1.15) ** 1.4 * 0.85];
  }, size * 0.034);
  spriteCache.set(key, c);
  return c;
}

/** Amaterasu flame: dark body with a crimson/violet rim. */
export function blackFlameSprite(size = 96, seed = 1) {
  const key = `bf|${size}|${seed}`;
  if (spriteCache.has(key)) return spriteCache.get(key);
  const c = mk(size), x = c.getContext('2d'), h = size / 2;
  const rnd = mulberry32(seed * 31 + 7);
  for (let i = 0; i < 7; i++) {
    const cx = h + (rnd() - 0.5) * h * 0.5, cy = h + (rnd() - 0.5) * h * 0.5, rr = h * (0.45 + rnd() * 0.3);
    const grd = x.createRadialGradient(cx, cy, 0, cx, cy, rr);
    grd.addColorStop(0, 'rgba(0,0,0,0.75)');
    grd.addColorStop(0.55, 'rgba(12,0,10,0.55)');
    grd.addColorStop(0.8, 'rgba(70,0,40,0.28)');
    grd.addColorStop(1, 'rgba(90,0,30,0)');
    x.fillStyle = grd;
    x.beginPath();
    x.arc(cx, cy, rr, 0, Math.PI * 2);
    x.fill();
  }
  spriteCache.set(key, c);
  return c;
}

/** Tall teardrop flame tongue for chakra-fire auras (drawn in a square, point up). */
export function flameSprite(color, size = 64) {
  const key = `fl|${color}|${size}`;
  if (spriteCache.has(key)) return spriteCache.get(key);
  const [r, g, b] = hexToRgb(color);
  const c = mk(size), x = c.getContext('2d'), h = size / 2;
  x.save();
  x.translate(h, h * 1.25);
  x.scale(0.42, 1);
  const grd = x.createRadialGradient(0, 0, 0, 0, 0, h * 0.95);
  grd.addColorStop(0, `rgba(${Math.min(255, r + 120)},${Math.min(255, g + 120)},${Math.min(255, b + 120)},0.95)`);
  grd.addColorStop(0.35, `rgba(${r},${g},${b},0.7)`);
  grd.addColorStop(1, `rgba(${r},${g},${b},0)`);
  x.fillStyle = grd;
  x.beginPath();
  x.arc(0, 0, h * 0.95, 0, Math.PI * 2);
  x.fill();
  x.restore();
  spriteCache.set(key, c);
  return c;
}

/** A broken stone, its faces lit from the upper left. */
export function rockSprite(size = 48, seed = 1) {
  const key = `r|${size}|${seed}`;
  if (spriteCache.has(key)) return spriteCache.get(key);
  const c = mk(size), x = c.getContext('2d'), h = size / 2, rnd = mulberry32(seed * 53);
  const n = 8, P = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2, rr = h * (0.62 + rnd() * 0.36);
    return [h + Math.cos(a) * rr, h + Math.sin(a) * rr];
  });
  const m = [h + (rnd() - 0.6) * h * 0.4, h + (rnd() - 0.6) * h * 0.4];
  P.forEach((p, i) => {
    const q = P[(i + 1) % n], a = Math.atan2((p[1] + q[1]) / 2 - m[1], (p[0] + q[0]) / 2 - m[0]);
    const l = clamp(0.5 - 0.5 * Math.cos(a - Math.PI / 4) + (rnd() - 0.5) * 0.16);
    x.fillStyle = `rgb(${(52 + 124 * l) | 0},${(43 + 108 * l) | 0},${(35 + 90 * l) | 0})`;
    x.strokeStyle = x.fillStyle;
    x.beginPath(); x.moveTo(...m); x.lineTo(...p); x.lineTo(...q); x.closePath(); x.fill(); x.stroke();
  });
  spriteCache.set(key, c);
  return c;
}

const DEFAULTS = {
  x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0, drag: 0, life: 1, size: 20, size1: null,
  alpha: 1, sprite: null, sprites: null, blend: 'lighter', rot: 0, vr: 0, fadeIn: 0.08, stretch: 0,
};

export class ParticleSystem {
  constructor(max = 3000) {
    this.max = max;
    this.live = [];
    this.pool = [];
    this.scale = 1; // quality multiplier for emit counts
  }

  emit(o) {
    if (this.live.length >= this.max) return null;
    const p = this.pool.pop() || {};
    Object.assign(p, DEFAULTS, o);
    if (p.size1 === null) p.size1 = p.size;
    p.age = 0;
    this.live.push(p);
    return p;
  }

  /** Number of particles to emit this frame for a given rate (per second). */
  count(rate, dt) {
    const n = rate * dt * this.scale;
    return Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
  }

  clear() {
    for (const p of this.live) this.pool.push(p);
    this.live.length = 0;
  }

  update(dt) {
    const L = this.live;
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i];
      p.age += dt;
      if (p.age >= p.life) {
        L[i] = L[L.length - 1];
        L.pop();
        this.pool.push(p);
        continue;
      }
      p.vx += p.ax * dt;
      p.vy += p.ay * dt;
      if (p.drag) {
        const k = Math.max(0, 1 - p.drag * dt);
        p.vx *= k;
        p.vy *= k;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
  }

  draw(ctx) {
    const L = this.live;
    if (!L.length) return;
    ctx.save();
    for (const blend of ['source-over', 'lighter']) {
      ctx.globalCompositeOperation = blend;
      for (let i = 0; i < L.length; i++) {
        const p = L[i];
        if (p.blend !== blend) continue;
        const t = p.age / p.life;
        const s = p.size + (p.size1 - p.size) * t;
        if (s <= 0.5) continue;
        const fi = p.fadeIn > 0 ? Math.min(1, t / p.fadeIn) : 1;
        const a = p.alpha * fi * (1 - t);
        if (a <= 0.01) continue;
        const spr = p.sprites ? p.sprites[Math.min(p.sprites.length - 1, (t * p.sprites.length) | 0)] : p.sprite;
        if (!spr) continue;
        ctx.globalAlpha = a > 1 ? 1 : a;
        if (p.stretch) { // sparks and spray: drawn out along the way they fly
          const v = Math.hypot(p.vx, p.vy), len = s + v * p.stretch;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(Math.atan2(p.vy, p.vx));
          ctx.drawImage(spr, -len, -s / 2, len * 1.2, s);
          ctx.restore();
        } else if (p.rot) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.drawImage(spr, -s / 2, -s / 2, s, s);
          ctx.restore();
        } else {
          ctx.drawImage(spr, p.x - s / 2, p.y - s / 2, s, s);
        }
      }
    }
    ctx.restore();
  }
}
