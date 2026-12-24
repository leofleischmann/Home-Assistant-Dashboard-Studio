import { beforeEach, describe, expect, it, vi } from 'vitest';

// storage.ts pulls the bundled dashboard in; its content is irrelevant here.
vi.mock('../src/studio/defaultProject.generated', () => ({
  DEFAULT_PROJECT: { entry: 'dashboard.tsx', files: { 'dashboard.tsx': 'bundled' } },
}));

import { hassStore } from '../src/sdk/hass/stores/hassStore';
import type { AppHass } from '../src/sdk/hass/types';
import {
  WorkspaceConflictError,
  WorkspaceLoadError,
  loadStudioState,
  saveWorkspace,
} from '../src/studio/storage';
import { withActiveProject, workspaceChanges, type Workspace } from '../src/studio/workspace';

type Message = { type: string; [key: string]: unknown };

const project = (text: string) => ({ entry: 'dashboard.tsx', files: { 'dashboard.tsx': text } });
const stored: Workspace = {
  version: 2,
  activeId: 'home',
  projects: {
    home: { name: 'Home', ...project('home 1') },
    kino: { name: 'Kino', ...project('kino 1') },
  },
};
const revisions = { home: 'h1', kino: 'k1' };

let sent: Message[] = [];
function connect(reply: (message: Message) => unknown): void {
  sent = [];
  hassStore.setHass({
    states: {},
    callService: async () => undefined,
    connection: {
      sendMessagePromise: async (message: Message) => {
        sent.push(message);
        return reply(message);
      },
    },
  } as unknown as AppHass);
}

beforeEach(() => {
  // No local ./dashboard/ workspace (dev server route).
  vi.stubGlobal('fetch', async () => ({ ok: false }));
});

describe('loadStudioState', () => {
  it('reports a failed load instead of falling back to the bundled dashboard', async () => {
    for (const failure of [{ code: 'timeout', message: 'timeout' }, 3]) {
      connect(() => Promise.reject(failure));
      await expect(loadStudioState('home')).rejects.toBeInstanceOf(WorkspaceLoadError);
    }
  });

  it('uses the bundled dashboard only when nothing was saved yet', async () => {
    connect(() => ({ workspace: null, revisions: {} }));
    const state = await loadStudioState('home');
    expect(state.activeId).toBe('default');
    expect(state.revisions).toEqual({});
  });
});

describe('workspaceChanges', () => {
  const saved = { workspace: stored, revisions };

  it('contains only the edited project', () => {
    const next = withActiveProject(stored, 'home', project('home 2'));
    expect(Object.keys(workspaceChanges(saved, next))).toEqual(['home']);
  });

  it('ignores the order of files', () => {
    const files = { 'a.tsx': '1', 'b.tsx': '2' };
    const swapped = { 'b.tsx': '2', 'a.tsx': '1' };
    const ws = (f: Record<string, string>): Workspace => ({
      ...stored,
      projects: { home: { name: 'Home', entry: 'a.tsx', files: f } },
    });
    expect(workspaceChanges({ workspace: ws(files), revisions }, ws(swapped))).toEqual({});
  });

  it('marks removed projects as deleted', () => {
    const { kino: _kino, ...rest } = stored.projects;
    expect(workspaceChanges(saved, { ...stored, projects: rest })).toEqual({ kino: null });
  });

  it('includes a project that was never stored, even if unchanged', () => {
    expect(Object.keys(workspaceChanges({ workspace: stored, revisions: {} }, stored))).toEqual([
      'home',
      'kino',
    ]);
  });
});

describe('saveWorkspace', () => {
  it('sends the edited project with the revision it is based on', async () => {
    connect(() => ({ revisions: { home: 'h2' } }));
    const next = withActiveProject(stored, 'home', project('home 2'));
    const result = await saveWorkspace({ workspace: stored, revisions }, next);
    expect(sent).toEqual([
      {
        type: 'homeassistant_dashboard_studio/patch_workspace',
        changes: { home: next.projects.home },
        base_revisions: { home: 'h1' },
        active_id: 'home',
        force: false,
      },
    ]);
    expect(result).toEqual({ home: 'h2', kino: 'k1' });
  });

  it('forgets the revision of a deleted project', async () => {
    connect(() => ({ revisions: {} }));
    const { kino: _kino, ...rest } = stored.projects;
    const next = { ...stored, projects: rest };
    expect(await saveWorkspace({ workspace: stored, revisions }, next)).toEqual({ home: 'h1' });
  });

  it('turns a conflict into its own error type', async () => {
    connect(() => Promise.reject({ code: 'conflict', message: 'home' }));
    const next = withActiveProject(stored, 'home', project('home 2'));
    await expect(saveWorkspace({ workspace: stored, revisions }, next)).rejects.toBeInstanceOf(
      WorkspaceConflictError,
    );
  });
});
