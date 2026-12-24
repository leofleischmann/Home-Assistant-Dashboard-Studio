import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppHass } from '../src/sdk/hass/types';
import { hassStore } from '../src/sdk/hass/stores/hassStore';
import { navigateToProjectPanel } from '../src/studio/panelNav';
import { panelUrlPath } from '../src/studio/workspace';

const NEW_PANEL = panelUrlPath('neu');

function setPanels(...urlPaths: string[]): void {
  const panels = Object.fromEntries(urlPaths.map((path) => [path, {}]));
  hassStore.setHass({ states: {}, panels } as unknown as AppHass);
}

describe('opening a new dashboard', () => {
  const location = { pathname: '/old' };
  const pushState = vi.fn((_state: unknown, _title: string, path: string) => {
    location.pathname = path;
  });

  beforeEach(() => {
    vi.useFakeTimers();
    location.pathname = '/old';
    pushState.mockClear();
    vi.stubGlobal('window', { location, history: { pushState }, dispatchEvent: vi.fn() });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('waits until HA knows its panel', async () => {
    setPanels('old');
    const done = navigateToProjectPanel('neu');
    await vi.advanceTimersByTimeAsync(300);
    expect(pushState).not.toHaveBeenCalled();
    setPanels('old', NEW_PANEL);
    await vi.advanceTimersByTimeAsync(100);
    await done;
    expect(location.pathname).toBe(`/${NEW_PANEL}`);
  });

  it('does not pull the user back from another page', async () => {
    setPanels('old');
    const done = navigateToProjectPanel('neu');
    location.pathname = '/history';
    setPanels('old', NEW_PANEL);
    await vi.advanceTimersByTimeAsync(100);
    await done;
    expect(location.pathname).toBe('/history');
  });

  it('gives up with a message instead of waiting forever', async () => {
    setPanels('old');
    const failed = expect(navigateToProjectPanel('neu')).rejects.toThrow('neu laden');
    await vi.advanceTimersByTimeAsync(6000);
    await failed;
    expect(pushState).not.toHaveBeenCalled();
  });
});
