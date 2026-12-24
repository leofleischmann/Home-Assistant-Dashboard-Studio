import { useEffect, useState, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DashboardProvider } from './sdk/dashboard';
import { useHassReady } from './sdk/hass/hooks';
import { hassStore } from './sdk/hass/stores/hassStore';
import type { AppHass } from './sdk/hass/types';
import { ErrorBoundary } from './sdk/ui/ErrorBoundary';
import {
  OVERLAY_ROOT_ID,
  PANEL_ROOT_ID,
  RenderRootContext,
  useRenderRoot,
} from './sdk/renderRoot';
import { projectUsesDefaultDashboardStyles } from './lib/projectUsesDefaultStyles';
import { syncDefaultDashboardStyles } from './mount';
import { sdkPanelCss } from './panel-styles';
import { compileSavedProject } from './studio/compile';
import { preloadPackages } from './studio/externals';
import { LOAD_RETRY_MS, WorkspaceLoadError, loadStudioState } from './studio/storage';

/**
 * Lovelace card that renders a workspace project.
 *
 * Exists so a Studio dashboard can live inside a *normal* Lovelace dashboard:
 * Home Assistant's default-dashboard picker only offers its own built-in panels
 * plus the entries from `lovelace/dashboards/list` — a custom panel can never
 * appear there. As a card, the dashboard becomes an ordinary Lovelace dashboard
 * and gains everything that comes with it (default panel, sidebar order,
 * per-user visibility).
 *
 * The card only renders. Editing stays in the sidebar panel.
 */

// The loader shell (scripts/card-loader-source.mjs) upgrades to this tag.
// tests/card-loader.test.ts fails if the two drift apart.
const IMPL_TAG = 'homeassistant-dashboard-studio-card-impl';

export type DashboardCardConfig = {
  type?: string;
  /** Workspace project id; falls back to the workspace's active project. */
  project?: string;
  /** CSS length applied to the card host, e.g. "80vh". Handled by the loader. */
  height?: string;
};

function CardApp({ projectId }: { projectId?: string }) {
  const ready = useHassReady();
  const renderRoot = useRenderRoot();
  const [Dashboard, setDashboard] = useState<ComponentType | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    void loadStudioState(projectId)
      .then(async (state) => {
        // Declared packages have to be registered before the sync compile.
        await preloadPackages(state.project);
        if (cancelled) return;
        const Compiled = compileSavedProject(state.activeId, state.project);
        syncDefaultDashboardStyles(
          renderRoot as ShadowRoot,
          projectUsesDefaultDashboardStyles(state.project),
        );
        setDashboard(() => Compiled);
        setError(null);
        setVersion((v) => v + 1);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError((err as Error).message);
        if (err instanceof WorkspaceLoadError) {
          retry = setTimeout(() => setAttempt((n) => n + 1), LOAD_RETRY_MS);
        }
      });

    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [ready, projectId, attempt, renderRoot]);

  if (error) {
    return (
      <div className="rd-card__error">
        <strong>Dashboard Studio</strong>
        <pre>{error}</pre>
      </div>
    );
  }

  if (!Dashboard) return <div className="rd-card__loading" />;

  return (
    <ErrorBoundary
      key={version}
      fallback={(err) => (
        <div className="rd-card__error">
          <strong>Laufzeitfehler beim Rendern</strong>
          <pre>{err.message}</pre>
        </div>
      )}
    >
      <DashboardProvider>
        <Dashboard />
      </DashboardProvider>
    </ErrorBoundary>
  );
}

const CARD_CSS = `
/* Hat die Huelle eine Hoehe, fuellt das Dashboard sie aus; sonst bleibt es
   bei der Inhaltshoehe (height:100% auf auto-hohem Elternteil = auto). */
:host { display: block; height: 100%; }
#${PANEL_ROOT_ID} { height: 100%; }
.rd-card__loading { min-height: 120px; }
.rd-card__error {
  padding: 16px;
  border-radius: var(--ha-card-border-radius, 12px);
  background: var(--card-background-color, #fff);
  color: var(--error-color, #db4437);
  font-family: var(--paper-font-body1_-_font-family, system-ui, sans-serif);
  font-size: 13px;
}
.rd-card__error pre { margin: 8px 0 0; white-space: pre-wrap; }
`;

/** The element the loader shell upgrades to once this module is loaded. */
export class DashboardStudioCardImpl extends HTMLElement {
  private root?: Root;
  private config: DashboardCardConfig = {};

  setConfig(config: DashboardCardConfig): void {
    if (!config || typeof config !== 'object') {
      throw new Error('Ungültige Konfiguration für dashboard-studio-card.');
    }
    if (config.project !== undefined && typeof config.project !== 'string') {
      throw new Error('"project" muss die ID eines Workspace-Projekts sein.');
    }
    this.config = config;
    this.render();
  }

  set hass(hass: AppHass) {
    hassStore.setHass(hass);
  }

  connectedCallback(): void {
    this.render();
  }

  disconnectedCallback(): void {
    const root = this.root;
    this.root = undefined;
    // Deferred: unmounting inside a React render pass logs a warning.
    if (root) queueMicrotask(() => root.unmount());
  }

  /** Lovelace masonry sizing (~50 px per unit). */
  getCardSize(): number {
    return 12;
  }

  /** Lovelace sections sizing — a dashboard wants the full column. */
  getGridOptions(): Record<string, unknown> {
    return { columns: 'full', rows: 12, min_rows: 3 };
  }

  private render(): void {
    if (!this.isConnected) return;

    if (!this.root) {
      const shadow = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = `${CARD_CSS}\n${sdkPanelCss}`;
      const container = document.createElement('div');
      container.id = PANEL_ROOT_ID;
      const overlays = document.createElement('div');
      overlays.id = OVERLAY_ROOT_ID;
      overlays.setAttribute('aria-hidden', 'true');
      shadow.replaceChildren(style, container, overlays);
      this.root = createRoot(container);
      this.renderRootInto(shadow);
      return;
    }

    this.renderRootInto(this.shadowRoot as ShadowRoot);
  }

  private renderRootInto(shadow: ShadowRoot): void {
    this.root?.render(
      <RenderRootContext.Provider value={shadow}>
        <CardApp projectId={this.config.project} />
      </RenderRootContext.Provider>,
    );
  }
}

if (!customElements.get(IMPL_TAG)) {
  customElements.define(IMPL_TAG, DashboardStudioCardImpl);
}
