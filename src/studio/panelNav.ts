import { hassStore } from '../sdk/hass/stores/hassStore';
import { panelUrlPath } from './workspace';

const PANEL_TIMEOUT_MS = 5000;

/**
 * Switch to another workspace dashboard in the HA sidebar.
 * Used after create — panels.py registers the path on save, but HA's frontend
 * only learns about it a moment later. Until then its router does not know the
 * path and would show the overview instead.
 */
export async function navigateToProjectPanel(projectId: string): Promise<void> {
  const urlPath = panelUrlPath(projectId);
  const from = window.location.pathname;
  if (from === `/${urlPath}`) return;

  const deadline = Date.now() + PANEL_TIMEOUT_MS;
  while (!isPanelKnown(urlPath)) {
    if (Date.now() > deadline) {
      throw new Error('Home Assistant zeigt das Dashboard noch nicht an — bitte die Seite neu laden.');
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  // The user went somewhere else in the meantime.
  if (window.location.pathname !== from) return;
  window.history.pushState(null, '', `/${urlPath}`);
  window.dispatchEvent(new Event('popstate'));
}

function isPanelKnown(urlPath: string): boolean {
  const panels = hassStore.getHass()?.panels as Record<string, unknown> | undefined;
  return !panels || urlPath in panels;
}
