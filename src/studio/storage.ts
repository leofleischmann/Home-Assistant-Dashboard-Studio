import { hassStore } from '../sdk/hass/stores/hassStore';
import { applyFactoryResetCount } from '../sdk/dashboard/store';
import { applyIntegrationSettings } from '../sdk/debug/store';
import { DEFAULT_PROJECT, blankProject, type Project } from './project';
import {
  normalizeWorkspace,
  workspaceChanges,
  type DashboardProject,
  type Revisions,
  type SavedWorkspace,
  type Workspace,
} from './workspace';

const WS_GET = 'homeassistant_dashboard_studio/get_workspace';
const WS_PATCH = 'homeassistant_dashboard_studio/patch_workspace';
const WS_LIST_VERSIONS = 'homeassistant_dashboard_studio/list_versions';
const WS_GET_VERSION = 'homeassistant_dashboard_studio/get_version';
const WS_SUBSCRIBE = 'homeassistant_dashboard_studio/subscribe_workspace';
const LOCAL_WORKSPACE_URL = '/__dashboard/workspace.json';

/** Retry interval while the dashboards cannot be loaded (wall tablets recover alone). */
export const LOAD_RETRY_MS = 5_000;

/**
 * The stored dashboards could not be read. Never to be treated like "nothing
 * stored yet": saving the bundled default on top would replace real dashboards.
 */
export class WorkspaceLoadError extends Error {}

/** Somebody else saved the same project since it was loaded here. */
export class WorkspaceConflictError extends Error {}

let localDashboardMode = false;

export function isLocalDashboardMode(): boolean {
  return localDashboardMode;
}

/** HA rejects with `{ code, message }`, or a bare number once the socket is gone. */
function haError(err: unknown): { code?: unknown; message: string } {
  if (err && typeof err === 'object' && 'message' in err) {
    const { code, message } = err as { code?: unknown; message: unknown };
    return { code, message: String(message) };
  }
  return { message: 'Verbindung zu Home Assistant unterbrochen.' };
}

async function callHa<T>(message: { type: string; [key: string]: unknown }): Promise<T> {
  const connection = hassStore.getHass()?.connection;
  if (!connection) throw new Error('Keine Verbindung zu Home Assistant.');
  try {
    return await connection.sendMessagePromise<T>(message);
  } catch (err) {
    const { code, message: text } = haError(err);
    if (code === 'conflict') throw new WorkspaceConflictError(text);
    throw Object.assign(new Error(text), { code });
  }
}

async function loadLocalWorkspace(): Promise<Workspace | null> {
  if (!import.meta.env.DEV) return null;
  try {
    const res = await fetch(LOCAL_WORKSPACE_URL);
    if (!res.ok) return null;
    const data = await res.json();
    return normalizeWorkspace(data);
  } catch {
    return null;
  }
}

/**
 * Load all projects. `workspace: null` means nothing was ever saved; every
 * failure throws a WorkspaceLoadError instead.
 */
async function loadWorkspace(): Promise<{ workspace: Workspace | null; revisions: Revisions }> {
  const local = await loadLocalWorkspace();
  if (local) {
    localDashboardMode = true;
    return { workspace: local, revisions: {} };
  }
  localDashboardMode = false;

  try {
    const res = await callHa<{
      workspace: unknown;
      revisions?: Revisions;
      reset_count?: number;
      debug_logs?: boolean;
    }>({ type: WS_GET });
    applyIntegrationSettings(res);
    applyFactoryResetCount(res?.reset_count ?? 0);
    return {
      workspace: normalizeWorkspace(res?.workspace),
      revisions: res?.revisions ?? {},
    };
  } catch (err) {
    // `npm run dev` against an HA without the integration: preview the default.
    if (import.meta.env.DEV && (err as { code?: unknown }).code === 'unknown_command') {
      return { workspace: null, revisions: {} };
    }
    throw new WorkspaceLoadError((err as Error).message);
  }
}

export type LoadedStudioState = SavedWorkspace & {
  activeId: string;
  project: Project;
};

/** @throws WorkspaceLoadError when the stored dashboards could not be read. */
export async function loadStudioState(boundProjectId?: string): Promise<LoadedStudioState> {
  const { workspace, revisions } = await loadWorkspace();
  if (workspace) {
    const panelId = boundProjectId?.trim();
    const activeId =
      panelId && workspace.projects[panelId]
        ? panelId
        : workspace.activeId;
    const p = workspace.projects[activeId];
    return {
      workspace,
      revisions,
      activeId,
      project: p ? { files: p.files, entry: p.entry } : DEFAULT_PROJECT,
    };
  }
  const fallback: Workspace = {
    version: 2,
    activeId: 'default',
    projects: {
      default: { name: 'Dashboard', ...DEFAULT_PROJECT },
    },
  };
  return {
    workspace: fallback,
    revisions: {},
    activeId: 'default',
    project: DEFAULT_PROJECT,
  };
}

export function subscribeWorkspaceReset(onReset: () => void): () => void {
  const connection = hassStore.getHass()?.connection;
  if (!connection?.subscribeMessage) return () => {};

  let active = true;
  let unsub: (() => void) | undefined;
  let skipInitial = true;
  void connection
    .subscribeMessage<{ workspace: unknown; reset_count?: number; debug_logs?: boolean }>(
      (msg) => {
        applyIntegrationSettings(msg);
        applyFactoryResetCount(msg?.reset_count ?? 0);
        if (skipInitial) {
          skipInitial = false;
          return;
        }
        if (!normalizeWorkspace(msg?.workspace)) {
          onReset();
        }
      },
      { type: WS_SUBSCRIBE },
    )
    .then((fn) => {
      if (active) unsub = fn;
      else fn();
    });

  return () => {
    active = false;
    unsub?.();
  };
}

/**
 * Store the difference between `saved` and `next`; returns the new revisions.
 *
 * @throws WorkspaceConflictError when a changed project was saved elsewhere in
 * the meantime. `force` overwrites it — HA keeps the other version in the history.
 */
export async function saveWorkspace(
  saved: SavedWorkspace,
  next: Workspace,
  { force = false }: { force?: boolean } = {},
): Promise<Revisions> {
  if (localDashboardMode) {
    const res = await fetch(LOCAL_WORKSPACE_URL, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    if (!res.ok) {
      const err = await res.text().catch(() => '');
      throw new Error(err || 'Lokales Speichern fehlgeschlagen.');
    }
    return saved.revisions;
  }

  const changes = workspaceChanges(saved, next);
  const { revisions } = await callHa<{ revisions: Revisions }>({
    type: WS_PATCH,
    changes,
    base_revisions: Object.fromEntries(
      Object.keys(changes).map((id) => [id, saved.revisions[id] ?? null]),
    ),
    active_id: next.activeId,
    force,
  });

  const merged = { ...saved.revisions, ...revisions };
  for (const [id, project] of Object.entries(changes)) {
    if (project === null) delete merged[id];
  }
  return merged;
}

export type ProjectVersion = {
  revision: string;
  /** ISO timestamp of the save that replaced this version. */
  replaced_at: string;
  name: string;
  file_count: number;
};

/** Earlier versions per project id, newest first — deleted projects included. */
export async function listVersions(): Promise<Record<string, ProjectVersion[]>> {
  const res = await callHa<{ versions: Record<string, ProjectVersion[]> }>({
    type: WS_LIST_VERSIONS,
  });
  return res.versions;
}

export async function loadVersion(
  projectId: string,
  revision: string,
): Promise<DashboardProject> {
  const res = await callHa<{ project: DashboardProject }>({
    type: WS_GET_VERSION,
    project_id: projectId,
    revision,
  });
  return res.project;
}

export { blankProject };
export type { Workspace } from './workspace';
