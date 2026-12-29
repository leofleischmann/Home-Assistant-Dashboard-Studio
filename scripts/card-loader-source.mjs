// Source of the generated Lovelace card loader (custom_components/.../card-loader.v*.js).
// Written by copy-dashboard.mjs with the panel bundle URL baked in.
//
// Beeinflusst: tests/card-loader.test.ts (Inhalt 1:1), panels.py (add_extra_js_url),
// und jedes Android/iOS Companion WebView. Keine privaten Class-Fields (#foo) und
// kein replaceChildren: aeltere Android System WebViews parsen das sonst nicht und
// die Karte bleibt bei "Custom element doesn't exist", waehrend iOS WKWebView laeuft.

/**
 * Why a separate loader instead of shipping the card in the panel bundle:
 * the loader is registered with `add_extra_js_url`, so Home Assistant loads it
 * on *every* frontend page. It stays a couple of hundred bytes and only
 * imports the ~600 kB panel bundle once a card is really rendered.
 */
export function cardLoaderSource({ implUrl, version }) {
  return `/**
 * Home Assistant Dashboard Studio – Lovelace-Card-Loader v${version}
 *
 * GENERIERT von scripts/copy-dashboard.mjs – nicht von Hand bearbeiten.
 *
 * Registriert <dashboard-studio-card> und laedt das Panel-Bundle erst, wenn
 * eine Karte tatsaechlich gerendert wird. Die eigentliche Implementierung
 * steckt in src/card.tsx und meldet sich als IMPL_TAG an.
 *
 * Absichtlich ohne private Class-Fields / replaceChildren: Android Companion
 * WebViews sind oft aelter als iOS und verweigern sonst den ganzen Loader.
 */
const IMPL_URL = '${implUrl}';
const IMPL_TAG = 'homeassistant-dashboard-studio-card-impl';
const CARD_TAG = 'dashboard-studio-card';

// Was in einer Panel-Ansicht (eine Karte, volle Flaeche) vom Schirm uebrig ist:
// ohne HAs Kopfzeile und die Raender, die HA um die Ansicht laesst. Bis an die
// Unterkante, soweit das Dashboard den Rand dort selbst freihaelt (env()).
const BOTTOM = 'env(safe-area-inset-bottom, 0px)';
const FILL =
  'calc(100vh - var(--header-height, 56px) - var(--safe-area-inset-top, 0px)' +
  ' - var(--safe-area-inset-bottom, 0px) - var(--view-container-padding-top, 0px)' +
  ' - var(--view-container-padding-bottom, 0px) + ' + BOTTOM + ')';

let pending = null;

function loadImpl() {
  if (!pending) {
    console.debug('[Debug card-loader]: loading impl', IMPL_URL);
    pending = import(IMPL_URL);
  }
  return pending;
}

class DashboardStudioCard extends HTMLElement {
  constructor() {
    super();
    this._config = null;
    this._hass = null;
    this._inner = null;
    this._failed = false;
    this._layout = null;
  }

  // Setzt Home Assistant: 'panel', wenn die Karte allein die Ansicht fuellt.
  set layout(layout) {
    this._layout = layout;
    this._size();
  }

  get layout() {
    return this._layout;
  }

  setConfig(config) {
    if (!config || typeof config !== 'object') {
      throw new Error('Ungueltige Konfiguration fuer ' + CARD_TAG + '.');
    }
    if (config.project !== undefined && typeof config.project !== 'string') {
      throw new Error('"project" muss die ID eines Workspace-Projekts sein.');
    }
    if (config.height !== undefined && typeof config.height !== 'string') {
      throw new Error('"height" muss eine CSS-Laenge sein, z. B. "80vh".');
    }
    this._config = config;
    this._size();
    if (this._inner) this._inner.setConfig(config);
    else void this._upgrade();
  }

  // Die Hoehe muss auf DIESES Element: Lovelace layoutet die Huelle, nicht das
  // Element darin. In einer Panel-Ansicht fuellt die Karte genau den Schirm,
  // damit eine Navigation am unteren Rand sichtbar bleibt; sonst schrumpft sie
  // auf ihren Inhalt. Hoehen in vh sind fuer den Schirm gedacht und duerfen in
  // der Panel-Ansicht nicht darueber hinausragen.
  _size() {
    const height = (this._config && this._config.height) || '';
    const panel = this._layout === 'panel';
    const style = this.style;
    style.display = 'block';
    this._set('height', panel && !height ? FILL : height);
    this._set('maxHeight', panel && /vh/.test(height) ? FILL : '');
    style.marginBottom = panel && (!height || /vh/.test(height)) ? 'calc(-1 * ' + BOTTOM + ')' : '';
  }

  // Aeltere WebViews kennen dvh nicht und behalten dann die Angabe in vh.
  _set(property, value) {
    this.style[property] = value;
    if (value === FILL) this.style[property] = value.replace('100vh', '100dvh');
  }

  set hass(hass) {
    this._hass = hass;
    if (this._inner) this._inner.hass = hass;
  }

  get hass() {
    return this._hass;
  }

  async _upgrade() {
    if (this._inner || this._failed || !this._config) return;
    try {
      await loadImpl();
    } catch (err) {
      console.error('[Debug card-loader]: impl import failed', err);
      this._failed = true;
      this._showError(err);
      return;
    }
    if (this._inner || !this._config) return;
    const element = document.createElement(IMPL_TAG);
    element.setConfig(this._config);
    if (this._hass) element.hass = this._hass;
    this._inner = element;
    while (this.firstChild) this.removeChild(this.firstChild);
    this.appendChild(element);
    console.debug('[Debug card-loader]: upgraded to', IMPL_TAG);
  }

  _showError(err) {
    const message = err && err.message ? err.message : String(err);
    this.textContent = 'Dashboard Studio konnte nicht geladen werden: ' + message;
    this.style.display = 'block';
    this.style.padding = '16px';
    this.style.color = 'var(--error-color, #db4437)';
  }

  getCardSize() {
    return this._inner && this._inner.getCardSize ? this._inner.getCardSize() : 12;
  }

  getGridOptions() {
    return this._inner && this._inner.getGridOptions
      ? this._inner.getGridOptions()
      : { columns: 'full', rows: 12, min_rows: 3 };
  }

  static getStubConfig() {
    return {};
  }
}

if (!customElements.get(CARD_TAG)) {
  customElements.define(CARD_TAG, DashboardStudioCard);
  console.debug('[Debug card-loader]: registered', CARD_TAG, 'v${version}');
}

window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === CARD_TAG)) {
  window.customCards.push({
    type: CARD_TAG,
    name: 'Dashboard Studio',
    description: 'Rendert ein Dashboard-Studio-Projekt als Lovelace-Karte.',
    preview: false,
    documentationURL: 'https://github.com/leofleischmann/Home-Assistant-Dashboard-Studio',
  });
}
`;
}
