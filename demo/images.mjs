// Takes the pictures for the README from the simulated home: npm run demo:images
// Needs Chrome or Edge, and ffmpeg for the animation. Nothing in the pictures
// comes from a real home, so they can be renewed with every release.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './server.mjs';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'images');
/** Just after sunset: the lamps do the work. */
const EVENING = '2026-10-14T19:12';
const FPS = 16;
const only = process.argv.slice(2);

const BROWSERS = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Runs in the page before anything else: time only passes when we say so. */
const CLOCK = `(() => {
  let now = Date.now(), id = 1;
  const timers = new Map(), frames = new Map(), RealDate = Date;
  const start = now;
  window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } };
  performance.now = () => now - start;
  window.requestAnimationFrame = (f) => (frames.set(id, f), id++);
  window.cancelAnimationFrame = (i) => frames.delete(i);
  window.setTimeout = (f, ms = 0, ...a) => (timers.set(id, { f: () => f(...a), at: now + Math.max(1, ms) }), id++);
  window.setInterval = (f, ms, ...a) => (timers.set(id, { f: () => f(...a), at: now + ms, every: ms }), id++);
  window.clearTimeout = window.clearInterval = (i) => timers.delete(i);
  const settle = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
  window.pass = async (ms) => {
    const end = now + ms;
    for (;;) {
      const [i, next] = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0] ?? [];
      if (!next) break;
      now = Math.max(now, next.at);
      if (next.every) next.at += next.every; else timers.delete(i);
      next.f();
      await settle();
    }
    now = end;
    const run = [...frames.values()];
    frames.clear();
    for (const f of run) f(now - start);
    await settle();
  };
})();`;

/** Finds things through the shadow roots Home Assistant and the Studio use. */
const FINDER = `window.all = (q, n = document) => [...n.querySelectorAll(q), ...[...n.querySelectorAll('*')].filter((e) => e.shadowRoot).flatMap((e) => all(q, e.shadowRoot))];
window.box = (q, text) => { const e = all(q).find((e) => !text || e.textContent.includes(text) || e.getAttribute('aria-label')?.startsWith(text)); const r = e?.getBoundingClientRect(); return r && [r.x, r.y, r.width, r.height]; };`;

async function openBrowser() {
  const path = BROWSERS.find((candidate) => candidate && existsSync(candidate));
  if (!path) throw new Error('No Chrome found. Set CHROME to its path.');
  const profile = mkdtempSync(join(tmpdir(), 'studio-images-'));
  const child = spawn(path, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', '--force-color-profile=srgb', '--lang=en-GB', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const endpoint = await new Promise((found, failed) => {
    let text = '';
    child.stderr.on('data', (chunk) => {
      text += chunk;
      const url = text.match(/ws:\/\/\S+/)?.[0];
      if (url) found(url);
    });
    child.on('exit', () => failed(new Error(`The browser did not start: ${text}`)));
  });
  const socket = new WebSocket(endpoint);
  await new Promise((open) => { socket.onopen = open; });
  let id = 0;
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const [done, failed] = waiting.get(message.id) ?? [];
    waiting.delete(message.id);
    if (message.error) failed?.(new Error(message.error.message));
    else done?.(message.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((done, failed) => {
    waiting.set(++id, [done, failed]);
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return {
    send,
    async close() {
      await send('Browser.close').catch(() => {});
      await new Promise((gone) => { if (child.exitCode !== null) gone(); else child.on('exit', gone); });
      await sleep(300);
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

async function openPage(browser, url, { width, height, scale = 2, touch = false, frozen = false }) {
  // A context of its own: nothing remembered from the other pictures.
  const { browserContextId } = await browser.send('Target.createBrowserContext');
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  const run = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  await send('Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: touch });
  if (frozen) await send('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK });
  await send('Page.navigate', { url });
  // The editor and the first light fields need a moment.
  const pass = (ms) => (frozen ? run(`await pass(${ms})`) : sleep(ms));
  await sleep(1_500);
  await run(FINDER);
  for (let i = 0; i < 40; i++) await pass(frozen ? 50 : 80);
  const mouse = (type, x, y, buttons = 0) => send('Input.dispatchMouseEvent', { type, x, y, button: buttons || type === 'mouseReleased' ? 'left' : 'none', buttons, clickCount: 1 });
  return {
    run, pass, mouse,
    find: async (query, text) => {
      let box;
      for (let tries = 0; !box; tries++) {
        if (tries > 60) throw new Error(`Not on the page: ${query} ${text ?? ''}`);
        if (tries) await pass(100);
        box = await run(`return box(${JSON.stringify(query)}, ${JSON.stringify(text ?? '')})`);
      }
      const [x, y, w, h] = box;
      return { x, y, w, h, at: (u = 0.5, v = 0.5) => [x + w * u, y + h * v] };
    },
    async click(query, text) {
      const point = (await this.find(query, text)).at();
      await mouse('mouseMoved', ...point);
      await mouse('mousePressed', ...point, 1);
      await mouse('mouseReleased', ...point);
    },
    shot: async (format = 'png', quality) => Buffer.from((await send('Page.captureScreenshot', { format, quality })).data, 'base64'),
    close: () => browser.send('Target.disposeBrowserContext', { browserContextId }),
  };
}

function ffmpeg(args) {
  const { status, stderr, error } = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { encoding: 'utf8' });
  if (error || status) throw new Error(`ffmpeg: ${error?.message ?? stderr}`);
}

/** Lossy WebP keeps the soft light without weighing megabytes. */
function save(name, png) {
  const source = join(tmpdir(), `studio-${process.pid}-${name}.png`);
  writeFileSync(source, png);
  if (name.endsWith('.webp')) ffmpeg(['-i', source, '-c:v', 'libwebp', '-quality', '88', '-compression_level', '6', join(OUT, name)]);
  else ffmpeg(['-i', source, '-compression_level', '100', '-pred', 'mixed', join(OUT, name)]);
  rmSync(source);
}

const PICTURES = {
  /** The editor next to the running dashboard. */
  async 'preview.png'(open) {
    const page = await open('edit&project=loft', { width: 1500, height: 860, scale: 1.5 });
    await page.click('button', 'Bearbeiten');
    await page.click('.rd-files__name', 'RoomPanel.tsx');
    await sleep(3_000);
    return page.shot();
  },
  async 'phone.webp'(open) {
    const page = await open('project=loft', { width: 390, height: 844, touch: true });
    return page.shot();
  },
  async 'phone-temperature.webp'(open) {
    const page = await open('project=loft', { width: 390, height: 844, touch: true });
    await page.click('button', 'Bedroom');
    await sleep(1_500);
    await page.click('button', 'Whole flat');
    await page.click('button', 'Temperature');
    await sleep(1_800);
    return page.shot();
  },
  async 'phone-movie.webp'(open) {
    const page = await open('project=loft', { width: 390, height: 844, touch: true }, '2026-10-14T21:10');
    await page.click('button', 'Movie night');
    await sleep(3_500);
    await page.click('.lo-house__room', 'Living');
    await sleep(2_000);
    return page.shot();
  },
  async 'starter.webp'(open) {
    const page = await open('project=default', { width: 1240, height: 760 });
    return page.shot();
  },
};

/** A walk through the loft: dim, turn, feel the temperature, movie night, and back through the day. */
async function animation(browser, base) {
  const page = await openPage(browser, `${base}/?project=loft&at=${EVENING}`, { width: 1200, height: 740, scale: 1, frozen: true });
  const frames = mkdtempSync(join(tmpdir(), 'studio-frames-'));
  await page.run(`const dot = document.createElement('div'); dot.id = 'dot'; dot.style.cssText = 'position:fixed;left:-60px;top:0;width:30px;height:30px;margin:-15px;border-radius:50%;border:2px solid #fff;background:rgb(255 255 255 / .22);box-shadow:0 0 0 1px rgb(0 0 0 / .3);pointer-events:none;z-index:9'; document.body.append(dot)`);
  let count = 0;
  let pointer = [600, 700];
  let pressed = 0;
  const frame = async () => {
    await page.run(`await pass(${1000 / FPS}); dot.style.left = '${pointer[0]}px'; dot.style.top = '${pointer[1]}px'; dot.style.scale = '${pressed ? 0.8 : 1}'`);
    writeFileSync(join(frames, `${String(count++).padStart(4, '0')}.png`), await page.shot());
  };
  const rest = async (seconds) => { for (let i = 0; i < seconds * FPS; i++) await frame(); };
  const glide = async (to, seconds) => {
    const from = pointer;
    const steps = Math.max(1, Math.round(seconds * FPS));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const eased = t * t * (3 - 2 * t);
      pointer = [from[0] + (to[0] - from[0]) * eased, from[1] + (to[1] - from[1]) * eased];
      await page.mouse('mouseMoved', ...pointer, pressed);
      await frame();
    }
  };
  const press = async () => { pressed = 1; await page.mouse('mousePressed', ...pointer, 1); };
  const lift = async () => { pressed = 0; await page.mouse('mouseReleased', ...pointer); };
  const tap = async (query, text, seconds = 0.5) => {
    await glide((await page.find(query, text)).at(), seconds);
    await press();
    await frame();
    await frame();
    await lift();
  };

  await rest(0.5);
  const slider = await page.find('[role=slider]', 'Helligkeit');
  await glide(slider.at(0.8), 0.5);
  await press();
  await glide(slider.at(0.12), 0.9);
  await glide(slider.at(0.97), 0.9);
  await lift();
  const house = await page.find('.lo-house');
  await glide(house.at(0.62, 0.86), 0.5);
  await press();
  await glide(house.at(0.2, 0.8), 1.1);
  await glide(house.at(0.62, 0.86), 1.1);
  await lift();
  await rest(0.3);
  await tap('.lo-chip', 'Temperature');
  await rest(1.5);
  await tap('.lo-chip', 'Temperature', 0.1);
  await tap('.lo-chip', 'Movie night', 0.7);
  await rest(1.1);
  await tap('.lo-house__room', 'Living', 0.6);
  await rest(1.7);
  await tap('.lo-chip', 'Whole flat', 0.6);
  await rest(0.7);
  const track = await page.find('.lo-time__track');
  await glide(track.at(0.995, 0.4), 0.6);
  await press();
  await glide(track.at(0.06, 0.4), 3.4);
  await glide(track.at(0.995, 0.4), 1.4);
  await lift();
  await tap('.lo-chip', 'Dinner', 0.6);
  await rest(1);
  await page.close();

  ffmpeg(['-framerate', String(FPS), '-i', join(frames, '%04d.png'), '-c:v', 'libwebp_anim', '-quality', '60', '-compression_level', '2', '-loop', '0', join(OUT, 'loft.webp')]);
  console.log(`  loft.webp (${readdirSync(frames).length} frames)`);
  rmSync(frames, { recursive: true });
}

const server = await serve(0);
const base = `http://localhost:${server.address().port}`;
const browser = await openBrowser();
try {
  const wanted = (name) => !only.length || only.includes(name);
  const pictures = Object.entries(PICTURES).filter(([name]) => wanted(name)).map(async ([name, take]) => {
    let page;
    save(name, await take(async (query, options, at = EVENING) => {
      page = await openPage(browser, `${base}/?${query}&at=${at}`, options);
      return page;
    }));
    await page.close();
    console.log(`  ${name}`);
  });
  await Promise.all(pictures);
  if (wanted('loft.webp')) await animation(browser, base);
} finally {
  await browser.close();
  server.close();
}
