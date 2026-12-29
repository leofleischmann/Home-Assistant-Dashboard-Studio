import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';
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

  describe('height', () => {
    /** The card element with just enough DOM to look at its inline styles. */
    function card(config: Record<string, unknown>, layout?: string): Record<string, string> {
      let Card: new () => { layout?: string; style: Record<string, string>; setConfig(c: unknown): void };
      class Element {
        style: Record<string, string> = {};
      }
      runInNewContext(LOADER.replace('import(IMPL_URL)', 'new Promise(() => {})'), {
        HTMLElement: Element,
        customElements: { get: () => undefined, define: (_tag: string, c: typeof Card) => (Card = c) },
        window: {},
        console: { debug() {}, error() {} },
      });
      const element = new Card!();
      if (layout) element.layout = layout;
      element.setConfig(config);
      return element.style;
    }

    it('fills the screen in a panel view, so that the tab bar stays visible', () => {
      const { height, maxHeight, marginBottom } = card({}, 'panel');
      for (const part of ['100dvh', '--header-height', '--safe-area-inset-top', '--safe-area-inset-bottom']) {
        expect(height).toContain(part);
      }
      expect(maxHeight).toBe('');
      expect(marginBottom).toContain('env(safe-area-inset-bottom');
    });

    it('keeps heights from older instructions within the screen', () => {
      const old = 'calc(100vh - var(--header-height, 56px))';
      const { height, maxHeight } = card({ height: old }, 'panel');
      expect(height).toBe(old);
      expect(maxHeight).toContain('--safe-area-inset-top');
    });

    it('leaves other views and other heights alone', () => {
      expect(card({})).toMatchObject({ height: '', maxHeight: '', marginBottom: '' });
      expect(card({ height: '80vh' })).toMatchObject({ height: '80vh', maxHeight: '' });
      expect(card({ height: 'auto' }, 'panel')).toMatchObject({ height: 'auto', maxHeight: '' });
    });
  });

  it('has a committed copy matching the generator (run npm run build)', () => {
    const rel = `custom_components/homeassistant_dashboard_studio/${cardLoaderName(VERSION)}`;
    expect(existsSync(join(ROOT, rel)), `${rel} missing — run npm run build`).toBe(true);
    expect(read(rel)).toBe(LOADER);
  });
});
