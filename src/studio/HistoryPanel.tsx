import { useCallback, useEffect, useState } from 'react';
import type { Project } from './project';
import { listVersions, loadVersion, type ProjectVersion } from './storage';
import type { DashboardProject } from './workspace';

export type HistoryPanelProps = {
  projectId: string;
  /** Ids of all current dashboards — anything else in the history was deleted. */
  existingIds: string[];
  dirty: boolean;
  onOpenVersion: (version: Project) => void;
  onRestoreDeleted: (id: string, version: DashboardProject) => Promise<void>;
  onClose: () => void;
};

const when = (iso: string): string =>
  new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'medium' });

/** Earlier versions of this dashboard, and dashboards that were deleted. */
export function HistoryPanel({
  projectId,
  existingIds,
  dirty,
  onOpenVersion,
  onRestoreDeleted,
  onClose,
}: HistoryPanelProps) {
  const [versions, setVersions] = useState<Record<string, ProjectVersion[]> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setVersions(await listVersions());
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  // `dirty` turns false right after a save, which is when a new entry appears.
  useEffect(() => {
    void refresh();
  }, [refresh, dirty]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const open = (version: ProjectVersion) => {
    if (dirty && !window.confirm('Ungespeicherte Änderungen im Editor ersetzen?')) return;
    void run(async () => onOpenVersion(await loadVersion(projectId, version.revision)));
  };

  const restore = (id: string, version: ProjectVersion) =>
    void run(async () => {
      await onRestoreDeleted(id, await loadVersion(id, version.revision));
      await refresh();
    });

  const own = versions?.[projectId] ?? [];
  const deleted = Object.entries(versions ?? {}).filter(([id]) => !existingIds.includes(id));

  return (
    <div className="rd-inserter" role="dialog" aria-label="Verlauf">
      <div className="rd-inserter__head">
        <span className="rd-history__title">Verlauf</span>
        <button className="rd-inserter__close" onClick={onClose} title="Schließen">
          ✕
        </button>
      </div>

      {error && <p className="rd-history__error">{error}</p>}

      <div className="rd-inserter__list">
        {versions && own.length === 0 && (
          <p className="rd-inserter__empty">Noch keine früheren Versionen.</p>
        )}
        {own.length > 0 && <p className="rd-history__heading">Im Editor öffnen</p>}
        {own.map((version) => (
          <button
            key={version.revision}
            type="button"
            className="rd-inserter__item rd-history__item"
            disabled={busy}
            title="Wird erst mit „Speichern“ übernommen"
            onClick={() => open(version)}
          >
            <span className="rd-inserter__name">Stand bis {when(version.replaced_at)}</span>
            <span className="rd-inserter__id">
              {version.file_count} {version.file_count === 1 ? 'Datei' : 'Dateien'}
            </span>
          </button>
        ))}

        {deleted.length > 0 && (
          <p className="rd-history__heading">Gelöschte Dashboards wiederherstellen</p>
        )}
        {deleted.map(([id, [latest]]) => (
          <button
            key={id}
            type="button"
            className="rd-inserter__item rd-history__item"
            disabled={busy}
            onClick={() => restore(id, latest)}
          >
            <span className="rd-inserter__name">{latest.name}</span>
            <span className="rd-inserter__id">gelöscht {when(latest.replaced_at)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
