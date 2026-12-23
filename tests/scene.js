// Runs in the page: replaces the camera with a drawn figure and feeds the app matching face, hand and outline data.
window.__scene = (hand) => {
  const app = window.shinobi,
    W = 1280,
    H = 720;
  const v = document.createElement('canvas');
  v.width = W;
  v.height = H;
  const x = v.getContext('2d');
  const body = (c) => {
    c.beginPath();
    c.ellipse(640, 300, 92, 122, 0, 0, 7);
    c.fill();
    c.fillRect(600, 390, 80, 80);
    c.beginPath();
    c.moveTo(400, 720);
    c.quadraticCurveTo(405, 480, 560, 452);
    c.lineTo(720, 452);
    c.quadraticCurveTo(875, 480, 880, 720);
    c.fill();
    c.beginPath();
    c.ellipse(640, 235, 108, 88, 0, 3.0, 6.42);
    c.fill();
  };
  // room
  let g = x.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#b9b2a4');
  g.addColorStop(1, '#857c70');
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);
  g = x.createRadialGradient(1080, 130, 10, 1080, 130, 420);
  g.addColorStop(0, 'rgba(255,246,222,.9)');
  g.addColorStop(1, 'rgba(255,246,222,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);
  x.fillStyle = '#e8e4d6';
  x.fillRect(980, 40, 210, 230);
  x.strokeStyle = '#6d6558';
  x.lineWidth = 10;
  x.strokeRect(980, 40, 210, 230);
  x.strokeRect(1085, 40, 1, 230);
  x.fillStyle = '#5e4a38';
  x.fillRect(60, 150, 260, 16);
  x.fillRect(60, 300, 260, 16);
  ['#8b3f35', '#3f5d78', '#c29b4b', '#56734f', '#6b4a72', '#a96b43', '#45606b'].forEach((c, i) => {
    x.fillStyle = c;
    x.fillRect(76 + i * 32, 70 + (i % 3) * 8, 24, 80 - (i % 3) * 8);
    x.fillRect(90 + i * 30, 226 + (i % 2) * 10, 22, 74 - (i % 2) * 10);
  });
  x.fillStyle = '#6f675c';
  x.fillRect(0, 600, W, 120);
  // figure
  x.fillStyle = '#2f3b4c';
  body(x);
  x.fillStyle = '#c4906c';
  x.fillRect(603, 390, 74, 74);
  g = x.createRadialGradient(665, 275, 20, 640, 300, 130);
  g.addColorStop(0, '#e2b08a');
  g.addColorStop(1, '#b67f5c');
  x.fillStyle = g;
  x.beginPath();
  x.ellipse(640, 300, 90, 120, 0, 0, 7);
  x.fill();
  x.fillStyle = '#231a16';
  x.beginPath();
  x.ellipse(640, 235, 106, 86, 0, 3.0, 6.42);
  x.quadraticCurveTo(700, 215, 640, 228);
  x.quadraticCurveTo(580, 215, 534, 247);
  x.fill();
  for (const s of [-1, 1]) {
    x.fillStyle = '#f3ece3';
    x.beginPath();
    x.ellipse(640 + s * 38, 288, 21, 10, 0, 0, 7);
    x.fill();
    x.fillStyle = '#3a2418';
    x.beginPath();
    x.arc(640 + s * 38, 288, 8.5, 0, 7);
    x.fill();
    x.strokeStyle = '#231a16';
    x.lineWidth = 6;
    x.beginPath();
    x.moveTo(640 + s * 16, 266);
    x.quadraticCurveTo(640 + s * 40, 256, 640 + s * 64, 268);
    x.stroke();
  }
  x.strokeStyle = '#9c6a4c';
  x.lineWidth = 4;
  x.beginPath();
  x.moveTo(636, 300);
  x.lineTo(630, 330);
  x.lineTo(646, 332);
  x.stroke();
  x.strokeStyle = '#8e4a3c';
  x.lineWidth = 6;
  x.beginPath();
  x.moveTo(616, 364);
  x.quadraticCurveTo(640, 372, 664, 364);
  x.stroke();
  // hand
  let lm = null;
  if (hand) {
    const [hx, hy] = hand,
      k = 1.15,
      P = [];
    const F = [
      [-34, -8, -1.0],
      [-26, -56, -0.28],
      [-6, -62, -0.05],
      [14, -58, 0.16],
      [32, -46, 0.4],
    ];
    P[0] = [hx, hy + 34 * k];
    F.forEach(([dx, dy, a], f) => {
      for (let j = 0; j < 4; j++) {
        const l = (f ? 22 : 17) * j * (f === 4 ? 0.8 : 1);
        P[1 + f * 4 + j] = [hx + (dx + Math.sin(a) * l) * k, hy + (dy + 18 - Math.cos(a) * l) * k];
      }
    });
    x.strokeStyle = '#2f3b4c';
    x.lineCap = 'round';
    x.lineWidth = 62;
    x.beginPath();
    x.moveTo(hx < 640 ? 440 : 840, 720);
    x.lineTo(hx, hy + 110);
    x.stroke();
    x.strokeStyle = '#c4906c';
    x.lineWidth = 40;
    x.beginPath();
    x.moveTo(hx, hy + 104);
    x.lineTo(...P[0]);
    x.stroke();
    x.fillStyle = '#d6a27c';
    x.beginPath();
    x.ellipse(hx, hy - 4, 44, 46, 0, 0, 7);
    x.fill();
    x.strokeStyle = '#d6a27c';
    x.lineWidth = 19;
    for (let f = 0; f < 5; f++) {
      x.beginPath();
      x.moveTo(...P[1 + f * 4]);
      for (let j = 1; j < 4; j++) x.lineTo(...P[1 + f * 4 + j]);
      x.stroke();
    }
    lm = P.map((p) => ({ x: 1 - p[0] / W, y: p[1] / H, z: 0 }));
  }
  // camera picture is the mirror image
  const cam = document.createElement('canvas');
  cam.width = W;
  cam.height = H;
  const cx = cam.getContext('2d');
  cx.translate(W, 0);
  cx.scale(-1, 1);
  cx.drawImage(v, 0, 0);
  const at = (px, py) => ({ x: 1 - px / W, y: py / H, z: 0 });
  const f = Array.from({ length: 478 }, (_, i) => at(640 + 80 * Math.cos(i), 300 + 110 * Math.sin(i)));
  const oval = [
    10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127,
    162, 21, 54, 103, 67, 109,
  ];
  oval.forEach((id, i) => {
    const a = -Math.PI / 2 - (i / 36) * Math.PI * 2;
    f[id] = at(640 + 90 * Math.cos(a), 300 + 120 * Math.sin(a));
  });
  const eye = (poly, iris, s) => {
    poly.forEach((id, i) => {
      const a = (i / 16) * Math.PI * 2;
      f[id] = at(640 + s * 38 + s * 21 * Math.cos(a), 288 - 10 * Math.sin(a));
    });
    iris.forEach((id, i) => {
      f[id] = i ? at(640 + s * 38 + 8.5 * Math.cos(i * 1.571), 288 + 8.5 * Math.sin(i * 1.571)) : at(640 + s * 38, 288);
    });
  };
  eye([33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7], [468, 469, 470, 471, 472], 1);
  eye([263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249], [473, 474, 475, 476, 477], -1);
  Object.assign(f, { 1: at(640, 326), 13: at(640, 366), 14: at(640, 369), 61: at(664, 365), 291: at(616, 365), 9: at(640, 262), 151: at(640, 225) });
  const mc = document.createElement('canvas');
  mc.width = 256;
  mc.height = 144;
  const m = mc.getContext('2d');
  m.setTransform(-0.2, 0, 0, 0.2, 256, 0);
  m.fillStyle = '#fff';
  body(m);
  if (hand) {
    m.strokeStyle = '#fff';
    m.lineCap = 'round';
    m.lineWidth = 62;
    m.beginPath();
    m.moveTo(hand[0] < 640 ? 440 : 840, 720);
    m.lineTo(hand[0], hand[1] + 110);
    m.lineTo(hand[0], hand[1]);
    m.stroke();
    m.beginPath();
    m.arc(hand[0], hand[1] - 20, 58, 0, 7);
    m.fill();
  }
  const md = m.getImageData(0, 0, 256, 144).data,
    mask = new Float32Array(256 * 144).map((_, i) => md[i * 4 + 3] / 255);
  let n = 0;
  Object.defineProperties(cam, {
    videoWidth: { value: W },
    videoHeight: { value: H },
    readyState: { value: 4 },
    currentTime: { get: () => (n += 0.033) },
  });
  app.video = cam;
  const t = app.tracker;
  t.seg = {};
  t.segLoading = true;
  t.initSeg = async () => {};
  t.detectFace = () => f;
  t.detectHands = () => (lm ? [{ lm, world: null }] : []);
  t.segment = (_, cb) => cb(mask, 256, 144);
  app.cameraOn = true;
  app.modelsReady = true;
  app.readyAt = performance.now() + 1e9;
  app.settings.unlimitedChakra = true;
  app.settings.gestures = false;
  app.settings.quality = 'high';
  app.settings.music = false;
  app.sfx.setVolume(0);
  document.getElementById('app').classList.add('ui-hidden');
  app.running = true;
  document.getElementById('startScreen').classList.add('hidden');
  app.resizeForVideo();
  // drive time by hand so every picture is taken at the same moment of the effect
  app.frame = () => {};
  let now = 1000;
  window.__run = (s) => {
    for (let k = Math.round(s * 60); k > 0; k--) {
      now += 1000 / 60;
      app.step(now, 1 / 60);
    }
  };
  window.__shot = () => app.canvas.toDataURL('image/jpeg', 0.9);
};
