import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DASHBOARD_DIR } from './dashboard-local.mjs';

export const SYNC_META_FILE = join(DASHBOARD_DIR, '.studio-sync.json');

/** Stable hash of the full workspace. */
export function workspaceHash(workspace) {
  const payload = JSON.stringify(workspace);
  return createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

/** Stable hash per project — independent of file order, unlike workspaceHash. */
export function projectHashes(workspace) {
  return Object.fromEntries(
    Object.entries(workspace?.projects ?? {}).map(([id, { name, entry, files }]) => {
      const sorted = Object.keys(files).sort().map((path) => [path, files[path]]);
      const payload = JSON.stringify([name, entry, sorted]);
      return [id, createHash('sha256').update(payload).digest('hex').slice(0, 16)];
    }),
  );
}

/**
 * Compare local and remote against the last sync and decide what a push does:
 *
 * - `changed`    edited locally, to upload
 * - `conflicts`  the part of `changed` that also changed in HA since then
 * - `outdated`   only changed in HA — uploading the old local copy would undo it
 * - `deleted`    synced before, removed locally since
 * - `remoteOnly` never synced, so nobody deleted it here — stays in HA
 */
export function planPush(local, remote, meta) {
  const localHashes = projectHashes(local);
  const remoteHashes = projectHashes(remote);
  // Sync states written before per-project hashes only cover the whole workspace.
  const unchangedSince = remote && meta?.workspaceHash === workspaceHash(remote);
  const base = meta?.projectHashes ?? (unchangedSince ? remoteHashes : {});

  const differing = Object.keys(localHashes).filter((id) => localHashes[id] !== remoteHashes[id]);
  const changed = differing.filter((id) => localHashes[id] !== base[id]);
  const missing = Object.keys(remoteHashes).filter((id) => !(id in localHashes));
  return {
    changed,
    conflicts: changed.filter((id) => remoteHashes[id] !== base[id]),
    outdated: differing.filter((id) => localHashes[id] === base[id]),
    deleted: missing.filter((id) => id in base),
    remoteOnly: missing.filter((id) => !(id in base)),
  };
}

export function readSyncState() {
  if (!existsSync(SYNC_META_FILE)) return null;
  try {
    return JSON.parse(readFileSync(SYNC_META_FILE, 'utf8'));
  } catch {
    return null;
  }
}

export function writeSyncState({ workspace, direction }) {
  writeFileSync(
    SYNC_META_FILE,
    JSON.stringify(
      {
        workspaceHash: workspaceHash(workspace),
        activeId: workspace.activeId,
        projectIds: Object.keys(workspace.projects).sort(),
        projectHashes: projectHashes(workspace),
        syncedAt: new Date().toISOString(),
        direction,
      },
      null,
      2,
    ) + '\n',
  );
}

export function localHasUnsyncedChanges(localWorkspace) {
  if (!localWorkspace) return false;
  const meta = readSyncState();
  if (!meta?.workspaceHash) return Object.keys(localWorkspace.projects).length > 0;
  return workspaceHash(localWorkspace) !== meta.workspaceHash;
}
