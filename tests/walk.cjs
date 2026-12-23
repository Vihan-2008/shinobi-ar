// Opens the app without a camera, then casts every jutsu and eye power on a drawn figure.
// Needs playwright-core and Chrome; .github/workflows/tests.yml shows how.
const { chromium } = require('playwright-core');
const { spawn } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PICTURES = path.join(ROOT, 'walk-pictures');
const URL_ = 'http://127.0.0.1:4416/';
let bad = 0;
const check =
  (tag) =>
  (name, good, seen = '') => {
    console.log(good ? 'ok  ' : 'BAD ', `[${tag}]`, name, good ? '' : seen);
    if (!good) bad++;
  };
// Chrome as installed, or the one named in CHROME.
const browser = () =>
  chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
async function serve() {
  const server = spawn(process.execPath, ['server.js', '4416'], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 240; i++) {
    if (
      await fetch(URL_).then(
        (r) => r.ok,
        () => false,
      )
    )
      return server;
    if (server.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  server.kill();
  throw new Error('the app did not start');
}

function listen(p) {
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errs.push(m.text().slice(0, 200)));
  return errs;
}

async function screens(b, W, H, tag) {
  const ok = check(tag);
  const p = await b.newPage({ viewport: { width: W, height: H } });
  p.setDefaultTimeout(15000);
  const errs = listen(p);
  const shot = (n) => p.screenshot({ path: path.join(PICTURES, `${tag}-${n}.png`) });
  await p.goto(URL_);
  await p.waitForTimeout(1200);
  await shot('start');
  await p.click('#btnNoCam');
  await p.waitForTimeout(1500);
  await shot('app');
  ok('no sideways scroll', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (tag === 'computer') {
    for (const [open, box] of [
      ['#btnGuide', '#guideModal'],
      ['#btnSettings', '#settingsModal'],
    ]) {
      await p.click(open);
      await p.locator(`${box} [data-close]`).first().waitFor();
      await shot(box.slice(1));
      await p.locator(`${box} [data-close]`).first().click();
      await p.locator(`${box} [data-close]`).first().waitFor({ state: 'hidden' });
      ok(`${box.slice(1)} opens and closes`, true);
    }
  } else {
    await p.click('[data-show=eyes]');
    await p.waitForTimeout(400);
    await shot('eyes');
    ok('the eyes can be reached', await p.locator('#railEyes').isVisible());
  }
  ok('no page errors', !errs.length, errs.join(' | '));
  await p.close();
}

async function effects(b, tag) {
  const ok = check(tag);
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, bypassCSP: true });
  const p = await ctx.newPage();
  const errs = listen(p);
  await p.goto(URL_);
  await p.waitForFunction(() => window.shinobi);
  await p.addScriptTag({ path: path.join(__dirname, 'scene.js') });
  const list = await p.evaluate(async () => {
    const { JUTSUS, ABILITIES } = await import('/js/config.js');
    window.__scene([850, 430]);
    return [...JUTSUS.map((j) => ['castJutsu', j.id]), ...ABILITIES.map((a) => ['useAbility', a.id])];
  });
  ok('there are effects to try', list.length > 10, list.length);
  const plain = await p.evaluate(() => {
    window.__run(0.5);
    return window.__shot();
  });
  ok('the figure is drawn', plain.length > 20000, plain.length);
  for (const [how, id] of list) {
    const seen = errs.length;
    const crash = await p.evaluate(
      async ([how, id]) => {
        const a = window.shinobi;
        a.fx.effects = [];
        a.fx.ps.clear();
        try {
          a[how](id, how === 'useAbility' ? { at: { x: 500, y: 300 } } : {});
          window.__run(1.2);
          window.__shot();
          window.__run(3);
        } catch (e) {
          return e.message;
        }
        return '';
      },
      [how, id],
    );
    ok(`${id} plays`, !crash && errs.length === seen, crash || errs.slice(seen).join(' | '));
  }
  await ctx.close();
}

const walk = (b, ...w) => (w.length === 1 ? effects(b, ...w) : screens(b, ...w));
const WALKS = [[1280, 800, 'computer'], [390, 844, 'phone'], ['effects']];
(async () => {
  mkdirSync(PICTURES, { recursive: true });
  const server = await serve();
  const b = await browser();
  try {
    await Promise.all(WALKS.map((w) => walk(b, ...w).catch((e) => check(w.at(-1))('went all the way through', false, e.message.slice(0, 700)))));
  } finally {
    await b.close();
    server.kill();
  }
  console.log(bad ? `${bad} went wrong` : 'all ok');
  process.exit(bad ? 1 : 0);
})();
