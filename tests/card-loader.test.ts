import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardLoaderName, panelBundleNames, readPanelVersion } from '../scripts/bundle-names.mjs';
import { cardLoaderSource } from '../scripts/card-loader-source.mjs';

// Drift guard for the Lovelace card. Three files have to agree on names that no
// compiler checks:
//   src/card.tsx                     defines the implementation element
//   scripts/card-loader-source.mjs   looks that element up and imports the bundle
//   custom_components/.../panels.py  serves the loader under a versioned name
// Rename one without the others and the card silently stops resolving in HA.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

const VERSION = readPanelVersion();
const BUNDLES = panelBundleNames(VERSION);
const LOADER = cardLoaderSource({
  implUrl: `/homeassistant_dashboard_studio/${BUNDLES.dashboard}`,
  version: VERSION,
});

/** Tag `src/card.tsx` registers the implementation element under. */
function implTagFromCard(): string {
  const text = read('src/card.tsx');
  const match = text.match(/const IMPL_TAG = '([^']+)'/);
  expect(match, 'IMPL_TAG not found in src/card.tsx').toBeTruthy();
  expect(text).toContain('customElements.define(IMPL_TAG');
  return match![1];
}

describe('lovelace card loader', () => {
  it('looks up the element tag that src/card.tsx registers', () => {
    expect(LOADER).toContain(`const IMPL_TAG = '${implTagFromCard()}';`);
  });

  it('imports the panel bundle of the current manifest version', () => {
    expect(LOADER).toContain(
      `const IMPL_URL = '/homeassistant_dashboard_studio/${BUNDLES.dashboard}';`,
    );
  });

  it('registers the card type it also announces to the card picker', () => {
    const tag = LOADER.match(/const CARD_TAG = '([^']+)'/)?.[1];
    expect(tag).toBe('dashboard-studio-card');
    expect(LOADER).toContain('customElements.define(CARD_TAG');
    expect(LOADER).toContain('window.customCards.push');
  });

  it('is served by panels.py under the generated filename', () => {
    const python = read('custom_components/homeassistant_dashboard_studio/panels.py');
    // panels.py fills the version in at runtime, so compare the shape instead.
    expect(cardLoaderName('X')).toBe('card-loader.vX.js');
    expect(python).toContain('card-loader.v{integration.version}.js');
    expect(python).toContain('add_extra_js_url');
    expect(python).toContain('remove_extra_js_url');
  });

  it('has a committed copy matching the generator (run npm run build)', () => {
    const rel = `custom_components/homeassistant_dashboard_studio/${cardLoaderName(VERSION)}`;
    expect(existsSync(join(ROOT, rel)), `${rel} missing — run npm run build`).toBe(true);
    expect(read(rel)).toBe(LOADER);
  });
});
