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
    // Die Hoehe muss auf DIESES Element: Lovelace layoutet die Huelle, nicht
    // das Element darin. Ohne Angabe schrumpft die Karte auf ihren Inhalt.
    this.style.display = 'block';
    this.style.height = config.height || '';
    if (this._inner) this._inner.setConfig(config);
    else void this._upgrade();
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
