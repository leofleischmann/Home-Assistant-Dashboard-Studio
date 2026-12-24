"""Version history — keeps what a save or delete replaced, so it can be restored."""

from __future__ import annotations

from datetime import UTC, datetime
import hashlib
import json
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import DOMAIN

HISTORY_VERSION = 1
MAX_VERSIONS_PER_PROJECT = 20


def project_revision(project: dict[str, Any]) -> str:
    """Content hash of a project — changes exactly when the project changes.

    Derived instead of stored, so existing workspaces need no migration.
    """
    payload = json.dumps(
        [project["name"], project["entry"], project["files"]], sort_keys=True
    )
    return hashlib.sha256(payload.encode()).hexdigest()[:16]


class VersionHistory:
    """Replaced project versions under .storage/homeassistant_dashboard_studio_history.

    Read on demand rather than kept in memory: it is only needed while saving
    and in the editor's history panel. Callers serialize writes (DashboardStore).
    """

    def __init__(self, hass: HomeAssistant) -> None:
        self._store = Store(hass, HISTORY_VERSION, f"{DOMAIN}_history")

    async def _async_load(self) -> dict[str, list[dict[str, Any]]]:
        stored = await self._store.async_load()
        return dict(stored["projects"]) if stored else {}

    async def async_add(self, replaced: dict[str, dict[str, Any]]) -> None:
        """Append the versions a save is about to replace or delete."""
        if not replaced:
            return
        projects = await self._async_load()
        now = datetime.now(UTC).isoformat()
        for project_id, project in replaced.items():
            revision = project_revision(project)
            # Same content again (A → B → A): keep only the most recent entry.
            versions = [
                v for v in projects.get(project_id, []) if v["revision"] != revision
            ]
            versions.append({"revision": revision, "replaced_at": now, **project})
            projects[project_id] = versions[-MAX_VERSIONS_PER_PROJECT:]
        await self._store.async_save({"projects": projects})

    async def async_list(self) -> dict[str, list[dict[str, Any]]]:
        """Metadata per project, newest first — without the file contents."""
        return {
            project_id: [
                {
                    "revision": v["revision"],
                    "replaced_at": v["replaced_at"],
                    "name": v["name"],
                    "file_count": len(v["files"]),
                }
                for v in reversed(versions)
            ]
            for project_id, versions in (await self._async_load()).items()
        }

    async def async_get(self, project_id: str, revision: str) -> dict[str, Any] | None:
        """One full version, or None if it is no longer kept."""
        for version in (await self._async_load()).get(project_id, []):
            if version["revision"] == revision:
                return {key: version[key] for key in ("name", "entry", "files")}
        return None

    async def async_clear(self) -> None:
        await self._store.async_remove()
