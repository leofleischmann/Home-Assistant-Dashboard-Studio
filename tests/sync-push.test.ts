import { describe, it, expect } from 'vitest';
// @ts-expect-error — plain JS script without type declarations
import { planPush, projectHashes, workspaceHash } from '../scripts/sync-state.mjs';

const project = (text: string) => ({
  name: 'P',
  entry: 'dashboard.tsx',
  files: { 'dashboard.tsx': text },
});
const workspace = (projects: Record<string, string>) => ({
  version: 2,
  activeId: Object.keys(projects)[0],
  projects: Object.fromEntries(Object.entries(projects).map(([id, t]) => [id, project(t)])),
});
const synced = (ws: unknown) => ({ projectHashes: projectHashes(ws) });

describe('planPush', () => {
  it('uploads only what changed locally', () => {
    const base = workspace({ home: '1', kino: '1' });
    expect(planPush(workspace({ home: '2', kino: '1' }), base, synced(base))).toEqual({
      changed: ['home'],
      conflicts: [],
      outdated: [],
      deleted: [],
      remoteOnly: [],
    });
  });

  it('reports a project that was also edited in HA', () => {
    const base = workspace({ home: '1', kino: '1' });
    const plan = planPush(
      workspace({ home: 'local', kino: '1' }),
      workspace({ home: 'studio', kino: 'studio' }),
      synced(base),
    );
    // kino was only edited in HA: pushing the old local copy would undo that.
    expect(plan).toMatchObject({
      changed: ['home'],
      conflicts: ['home'],
      outdated: ['kino'],
    });
  });

  it('never deletes a project that only exists in HA', () => {
    const base = workspace({ home: '1' });
    const plan = planPush(base, workspace({ home: '1', neu: '1' }), synced(base));
    expect(plan).toMatchObject({ changed: [], deleted: [], remoteOnly: ['neu'] });
  });

  it('offers to delete what was synced before and removed locally', () => {
    const base = workspace({ home: '1', kino: '1' });
    const plan = planPush(workspace({ home: '1' }), base, synced(base));
    expect(plan).toMatchObject({ deleted: ['kino'], remoteOnly: [] });
  });

  it('treats the first push onto different content as a conflict', () => {
    const plan = planPush(workspace({ home: 'a' }), workspace({ home: 'b' }), null);
    expect(plan.conflicts).toEqual(['home']);
  });

  it('uploads new projects without asking', () => {
    expect(planPush(workspace({ home: '1' }), null, null)).toMatchObject({
      changed: ['home'],
      conflicts: [],
    });
  });

  it('understands sync states from before per-project hashes', () => {
    const remote = workspace({ home: '1', kino: '1' });
    const local = workspace({ home: '2' });
    const unchanged = { workspaceHash: workspaceHash(remote) };
    expect(planPush(local, remote, unchanged)).toMatchObject({ conflicts: [], deleted: ['kino'] });
    const outdated = { workspaceHash: 'something else' };
    expect(planPush(local, remote, outdated)).toMatchObject({
      conflicts: ['home'],
      deleted: [],
      remoteOnly: ['kino'],
    });
  });
});
