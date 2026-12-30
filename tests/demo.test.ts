import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { validateDashboardProject } from '../scripts/compile-check.mjs';

// The README promises that `npm run demo` works and shows the loft. Both live
// from entities that only exist in demo/home.js, so they have to stay in step.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOFT = join(ROOT, 'examples/loft');
const files: Record<string, string> = {};
for (const entry of readdirSync(LOFT, { recursive: true }) as string[]) {
  if (/\.tsx?$/.test(entry)) files[entry.replaceAll('\\', '/')] = readFileSync(join(LOFT, entry), 'utf8');
}
const home = readFileSync(join(ROOT, 'demo/home.js'), 'utf8');

describe('the loft and its simulated home', () => {
  it('records lamps like Home Assistant does: on and off, no brightness, no colour', async () => {
    vi.stubGlobal('location', { search: '' });
    const { callApi } = await import('../demo/home.js');
    const day = new Date(Date.now() - 86_400_000).toISOString();
    const [rows] = await callApi('GET', `history/period/${day}?filter_entity_id=light.living_room&end_time=${new Date().toISOString()}`);
    expect(new Set(rows.map((row: { state: string }) => row.state))).toEqual(new Set(['on', 'off']));
    for (const { attributes } of rows) expect(Object.keys(attributes)).toEqual(['friendly_name']);
  });

  it('compiles the way the Studio compiles it', () => {
    expect(() => validateDashboardProject({ entry: 'dashboard.tsx', files, label: 'loft' })).not.toThrow();
  });

  it('only uses entities the simulated home has', () => {
    const code = Object.values(files).join('\n');
    const areas = [...code.matchAll(/room\('(\w+)'/g)].map((m) => m[1]);
    expect(areas.length).toBeGreaterThan(3);
    for (const area of areas) expect(home, area).toContain(`${area}: '`);
    const named = new Set([...code.matchAll(/'((?:sensor|cover|climate|media_player|scene|weather)\.[a-z_]+)'/g)].map((m) => m[1]));
    for (const id of named) {
      const device = id.match(/^sensor\.(\w+)_power$/)?.[1];
      expect(home.includes(`'${id}'`) || (device && home.includes(`['${device}', `)), id).toBeTruthy();
    }
  });
});
