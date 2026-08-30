// Source of the generated Lovelace card loader (custom_components/.../card-loader.v*.js).
// Written by copy-dashboard.mjs with the panel bundle URL baked in.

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
 */
const IMPL_URL = '${implUrl}';
const IMPL_TAG = 'homeassistant-dashboard-studio-card-impl';
const CARD_TAG = 'dashboard-studio-card';

let pending = null;

function loadImpl() {
  if (!pending) pending = import(IMPL_URL);
  return pending;
}

class DashboardStudioCard extends HTMLElement {
  #config = null;
  #hass = null;
  #inner = null;
  #failed = false;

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
    this.#config = config;
    // Die Hoehe muss auf DIESES Element: Lovelace layoutet die Huelle, nicht
    // das Element darin. Ohne Angabe schrumpft die Karte auf ihren Inhalt.
    this.style.display = 'block';
    this.style.height = config.height || '';
    if (this.#inner) this.#inner.setConfig(config);
    else void this.#upgrade();
  }

  set hass(hass) {
    this.#hass = hass;
    if (this.#inner) this.#inner.hass = hass;
  }

  get hass() {
    return this.#hass;
  }

  async #upgrade() {
    if (this.#inner || this.#failed || !this.#config) return;
    try {
      await loadImpl();
    } catch (err) {
      this.#failed = true;
      this.#showError(err);
      return;
    }
    if (this.#inner || !this.#config) return;
    const element = document.createElement(IMPL_TAG);
    element.setConfig(this.#config);
    if (this.#hass) element.hass = this.#hass;
    this.#inner = element;
    this.replaceChildren(element);
  }

  #showError(err) {
    const message = err && err.message ? err.message : String(err);
    this.textContent = 'Dashboard Studio konnte nicht geladen werden: ' + message;
    this.style.display = 'block';
    this.style.padding = '16px';
    this.style.color = 'var(--error-color, #db4437)';
  }

  getCardSize() {
    return this.#inner && this.#inner.getCardSize ? this.#inner.getCardSize() : 12;
  }

  getGridOptions() {
    return this.#inner && this.#inner.getGridOptions
      ? this.#inner.getGridOptions()
      : { columns: 'full', rows: 12, min_rows: 3 };
  }

  static getStubConfig() {
    return {};
  }
}

if (!customElements.get(CARD_TAG)) {
  customElements.define(CARD_TAG, DashboardStudioCard);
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
