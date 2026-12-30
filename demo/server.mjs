// The Studio with a simulated home: npm run demo. Needs Node, nothing else –
// no Home Assistant, no npm install. It serves the same bundle HA would load.

import { createServer } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const INTEGRATION = join(ROOT, 'custom_components', 'homeassistant_dashboard_studio');
const PROJECTS = { default: ['Dashboard', 'default-dashboard'], loft: ['The Loft', 'examples/loft'] };

function project([name, folder]) {
  const base = join(ROOT, folder);
  const files = {};
  for (const entry of readdirSync(base, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isFile() && ['.ts', '.tsx'].includes(extname(path))) files[relative(base, path).replaceAll('\\', '/')] = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  }
  return { name, entry: 'dashboard.tsx', files };
}

function page() {
  const { version } = JSON.parse(readFileSync(join(INTEGRATION, 'manifest.json'), 'utf8'));
  const workspace = { version: 2, activeId: 'loft', projects: Object.fromEntries(Object.entries(PROJECTS).map(([id, entry]) => [id, project(entry)])) };
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, viewport-fit=cover"><title>Dashboard Studio demo</title>
<style>
  html { --primary-background-color: #111; --card-background-color: #1c1c1c; --primary-text-color: #e4e4e6; --secondary-text-color: #9b9ba1; --primary-color: #3b9fd8; --divider-color: rgb(225 225 225 / 0.12); color-scheme: dark; }
  html.light { --primary-background-color: #fafafa; --card-background-color: #fff; --primary-text-color: #16171b; --secondary-text-color: #61646d; --divider-color: rgb(0 0 0 / 0.12); color-scheme: light; }
  body { margin: 0; background: var(--primary-background-color); font-family: Roboto, "Segoe UI", system-ui, sans-serif; }
  #app { height: 100dvh; }
</style>
<div id="app"></div>
<script type="module">
  const query = new URLSearchParams(location.search);
  document.documentElement.classList.toggle('light', query.get('theme') === 'light');
  window.workspace = ${JSON.stringify(workspace).replaceAll('</', '<\\/')};
  const { start } = await import('/home.js');
  await import('/homeassistant_dashboard_studio/dashboard.v${version}.js');
  start(query.get('project') ?? 'loft');
</script>`;
}

export function serve(port = Number(process.env.PORT) || 5180) {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const bundle = pathname.match(/^\/homeassistant_dashboard_studio\/([\w.-]+\.js)$/)?.[1];
    try {
      const [type, body] = pathname === '/' ? ['text/html; charset=utf-8', page()]
        : ['text/javascript; charset=utf-8', readFileSync(bundle ? join(INTEGRATION, bundle) : pathname === '/home.js' ? join(ROOT, 'demo', 'home.js') : '')];
      response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  return new Promise((ready) => server.listen(port, '127.0.0.1', () => ready(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await serve();
  const url = `http://localhost:${server.address().port}`;
  console.log(`\n  The Loft (3D)       ${url}\n  Starter dashboard   ${url}/?project=default\n  Studio editor       ${url}/?edit\n`);
}
