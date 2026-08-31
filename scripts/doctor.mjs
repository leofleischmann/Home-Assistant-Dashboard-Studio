// Checks a running Home Assistant against this checkout: is the integration the
// version we built, does the panel bundle load, is the Lovelace card loader
// injected, do the package commands work, and is the workspace up to date?
//
//   npm run doctor
//
// Exits non-zero when something is off, so it can gate a release.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { cdnUrl, vendorFileName } from '../src/studio/packages.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** A package that exists, is small, and has no dependencies of its own. */
const PROBE = { name: 'chroma-js', version: '3.1.2' };

function loadEnv() {
  const env = { ...process.env };
  const file = join(ROOT, '.env.local');
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
  return env;
}

const env = loadEnv();
const HASS_URL = (env.VITE_HASS_URL || '').replace(/\/+$/, '');
const TOKEN = env.VITE_HASS_TOKEN || '';
if (!HASS_URL || !TOKEN) {
  console.error('Fehlende .env.local (VITE_HASS_URL / VITE_HASS_TOKEN).');
  process.exit(1);
}

const VERSION = JSON.parse(
  readFileSync(join(ROOT, 'custom_components/homeassistant_dashboard_studio/manifest.json'), 'utf8'),
).version;

let failures = 0;
function check(passed, label, detail = '') {
  if (!passed) failures += 1;
  console.log(`${passed ? ' ok ' : 'FEHL'}  ${label.padEnd(24)} ${detail}`);
}

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${HASS_URL.replace(/^http/, 'ws')}/api/websocket`);
    const pending = new Map();
    let nextId = 1;
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'auth_required') {
        ws.send(JSON.stringify({ type: 'auth', access_token: TOKEN }));
        return;
      }
      if (msg.type === 'auth_ok') {
        resolve({
          call: (message) =>
            new Promise((res) => {
              const id = nextId++;
              pending.set(id, res);
              ws.send(JSON.stringify({ ...message, id }));
            }),
          close: () => ws.close(),
        });
        return;
      }
      if (msg.type === 'auth_invalid') reject(new Error('Token abgelehnt.'));
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    });
    ws.on('error', reject);
  });
}

const http = (path, init = {}) =>
  fetch(HASS_URL + path, { ...init, headers: { Authorization: `Bearer ${TOKEN}` } });

const conn = await connect();
console.log(`Erwartet: Version ${VERSION} aus diesem Checkout\n`);

// ── Integration ──────────────────────────────────────────────────────
console.log('── Integration ─────────────────────────────');
const panels = await conn.call({ type: 'get_panels' });
const panel = Object.values(panels.result).find(
  (p) => p.component_name === 'custom' && String(p.url_path).includes('dashboard_studio'),
);
const moduleUrl = panel?.config?._panel_custom?.module_url ?? '';
check(moduleUrl.includes(VERSION), 'Laufende Version', moduleUrl || '(kein Panel registriert)');
check(Boolean(panel), 'Sidebar-Panel', panel ? `${panel.url_path} — ${panel.title}` : '');

for (const file of [`dashboard.v${VERSION}.js`, `card-loader.v${VERSION}.js`]) {
  const res = await http(`/homeassistant_dashboard_studio/${file}`, { method: 'HEAD' });
  check(res.status === 200, file.split('.v')[0], `HTTP ${res.status}`);
}

const html = await (await http('/lovelace/0')).text();
check(
  html.includes(`card-loader.v${VERSION}`),
  'Loader in der Seite',
  html.includes('card-loader') ? 'injiziert' : 'fehlt — Frontend hart neu laden',
);

// ── npm packages ─────────────────────────────────────────────────────
console.log('\n── npm-Pakete ──────────────────────────────');
const list = await conn.call({ type: 'homeassistant_dashboard_studio/list_packages' });
const commandsExist = list.success !== false;
check(
  commandsExist,
  'Paket-Kommandos',
  commandsExist ? `${list.result.packages.length} gespeichert` : 'nicht registriert — alte Version?',
);

if (commandsExist) {
  const key = `${PROBE.name}@${PROBE.version}`;
  const vendored = await conn.call({
    type: 'homeassistant_dashboard_studio/vendor_packages',
    packages: [PROBE],
  });
  const url = vendored.result?.urls?.[key];
  check(Boolean(url), 'Download', url ?? JSON.stringify(vendored.error ?? vendored.result));

  if (url) {
    check(
      url.endsWith(vendorFileName(PROBE)),
      'Dateiname',
      `${url} (erwartet …/${vendorFileName(PROBE)})`,
    );

    const stored = await (await http(url)).text();
    const remote = await (await fetch(cdnUrl(PROBE))).text();
    // The CDN answers with a stub; follow it to compare against the real bundle.
    const target = remote.match(/export\s*\*\s*from\s*["'](\/[^"']+\.mjs)["']/);
    const expected = target
      ? await (await fetch(`https://esm.sh${target[1]}`)).text()
      : remote;

    // A truncated download still parses as JavaScript — only the size shows it.
    check(
      stored.length === expected.length,
      'Vollständig',
      `${Math.round(stored.length / 1024)} kB gespeichert, ${Math.round(expected.length / 1024)} kB erwartet`,
    );
    check(!/export\s*\*\s*from\s*["']\//.test(stored), 'Bundle statt Stub', '');

    const removed = await conn.call({
      type: 'homeassistant_dashboard_studio/remove_package',
      ...PROBE,
    });
    check(removed.result?.removed === true, 'Testpaket entfernt', '');
  }
}

// ── Workspace ────────────────────────────────────────────────────────
console.log('\n── Dashboards ──────────────────────────────');
const workspace = await conn.call({ type: 'homeassistant_dashboard_studio/get_workspace' });
const projects = workspace.result?.workspace?.projects ?? {};
check(Object.keys(projects).length > 0, 'Workspace geladen', Object.keys(projects).join(', '));
for (const [id, project] of Object.entries(projects)) {
  const count = Object.keys(project.files ?? {}).length;
  check(count > 0, `Projekt ${id}`, `"${project.name}" — ${count} Datei(en)`);
}

conn.close();
console.log(
  failures === 0
    ? '\nAlles in Ordnung.'
    : `\n${failures} Prüfung(en) fehlgeschlagen.`,
);
process.exit(failures === 0 ? 0 : 1);
