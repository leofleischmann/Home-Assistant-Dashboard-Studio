"""Global dashboard workspace storage — multiple projects per HA instance."""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.storage import Store

from .const import DOMAIN, SIGNAL_WORKSPACE_UPDATED
from .history import VersionHistory, project_revision

_LOGGER = logging.getLogger(__name__)

STORAGE_VERSION = 2
WORKSPACE_VERSION = 2
PROJECT_SLUG_RE = re.compile(r"^[a-z][a-z0-9_-]{0,31}$")


class RevisionConflictError(Exception):
    """A project changed since the client loaded it."""

    def __init__(self, project_ids: list[str]) -> None:
        super().__init__(
            "Inzwischen an anderer Stelle geändert: " + ", ".join(project_ids)
        )
        self.project_ids = project_ids


def _is_project_slug(project_id: str) -> bool:
    return bool(PROJECT_SLUG_RE.match(project_id))


def normalize_project(
    project_id: str, data: dict[str, Any] | None
) -> dict[str, Any] | None:
    if not isinstance(data, dict):
        return None
    files = data.get("files")
    entry = data.get("entry")
    if not isinstance(files, dict) or not isinstance(entry, str) or not entry:
        return None
    if not files or entry not in files:
        return None
    name = data.get("name")
    name = name.strip() if isinstance(name, str) else ""
    return {"name": name or project_id, "files": files, "entry": entry}


def normalize_workspace(data: dict[str, Any] | None) -> dict[str, Any] | None:
    if not data or data.get("version") != WORKSPACE_VERSION:
        return None
    projects: dict[str, Any] = {}
    for project_id, raw in (data.get("projects") or {}).items():
        if not _is_project_slug(str(project_id)):
            continue
        project = normalize_project(str(project_id), raw)
        if project is not None:
            projects[str(project_id)] = project
    if not projects:
        return None
    return _workspace(projects, data.get("activeId"))


def _workspace(projects: dict[str, Any], active_id: Any) -> dict[str, Any]:
    known = isinstance(active_id, str) and active_id in projects
    active = active_id if known else sorted(projects)[0]
    return {"version": WORKSPACE_VERSION, "activeId": active, "projects": projects}


def workspace_revisions(workspace: dict[str, Any] | None) -> dict[str, str]:
    """Current revision per project — clients send them back when saving."""
    if not workspace:
        return {}
    return {pid: project_revision(p) for pid, p in workspace["projects"].items()}


class DashboardStore:
    """Persists dashboards under .storage/homeassistant_dashboard_studio."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._hass = hass
        self._store = Store(hass, STORAGE_VERSION, DOMAIN)
        self.history = VersionHistory(hass)
        self._workspace: dict[str, Any] | None = None
        self._loaded = False
        # Comparing revisions and writing must not interleave between clients.
        self._lock = asyncio.Lock()

    async def async_load(self) -> None:
        stored = await self._store.async_load()
        self._workspace = normalize_workspace(stored)
        self._loaded = True
        count = len(self._workspace["projects"]) if self._workspace else 0
        _LOGGER.debug("[Debug dashboard_store]: loaded workspace (%s project(s))", count)

    async def async_get_workspace(self) -> dict[str, Any] | None:
        if not self._loaded:
            await self.async_load()
        return self._workspace

    async def async_patch_workspace(
        self,
        changes: dict[str, dict[str, Any] | None],
        base_revisions: dict[str, str | None],
        *,
        active_id: str | None = None,
        force: bool = False,
    ) -> dict[str, str]:
        """Save (or delete, with `None`) single projects; leave all others alone.

        `base_revisions` holds the revision each change is based on, `None` for
        a new project. Raises RevisionConflictError if one of them is outdated,
        unless `force` is set. Returns the new revisions of the saved projects.
        """
        async with self._lock:
            return await self._async_patch(changes, base_revisions, active_id, force)

    async def async_save_workspace(self, workspace: dict[str, Any]) -> None:
        """Replace the whole workspace without a conflict check.

        Only for clients from before `patch_workspace`. What it replaces still
        ends up in the history.
        """
        normalized = normalize_workspace(workspace)
        if normalized is None:
            raise ValueError("Ungültiger Workspace — projects und activeId erforderlich.")
        async with self._lock:
            current = await self.async_get_workspace()
            changes: dict[str, Any] = dict.fromkeys(current["projects"]) if current else {}
            changes.update(normalized["projects"])
            await self._async_patch(changes, {}, normalized["activeId"], force=True)

    async def _async_patch(
        self,
        changes: dict[str, dict[str, Any] | None],
        base_revisions: dict[str, str | None],
        active_id: str | None,
        force: bool,
    ) -> dict[str, str]:
        current = await self.async_get_workspace()
        projects = dict(current["projects"]) if current else {}
        replaced: dict[str, dict[str, Any]] = {}
        saved: dict[str, str] = {}
        conflicts: list[str] = []

        for project_id, raw in changes.items():
            if not _is_project_slug(project_id):
                raise ValueError(f"Ungültige Projekt-ID „{project_id}“.")
            project = normalize_project(project_id, raw)
            if raw is not None and project is None:
                raise ValueError(f"Projekt „{project_id}“ hat keine gültige Einstiegsdatei.")

            existing = projects.get(project_id)
            if project is not None:
                saved[project_id] = project_revision(project)
            if project == existing:
                continue

            revision = project_revision(existing) if existing else None
            if not force and base_revisions.get(project_id) != revision:
                conflicts.append(project_id)
                continue
            if existing is not None:
                replaced[project_id] = existing
            if project is None:
                del projects[project_id]
            else:
                projects[project_id] = project

        if conflicts:
            raise RevisionConflictError(conflicts)
        if not projects:
            raise ValueError("Das letzte Dashboard kann nicht gelöscht werden.")

        previous_active = current["activeId"] if current else None
        workspace = _workspace(
            projects, active_id if active_id in projects else previous_active
        )
        if workspace == current:
            return saved

        # History first: a crash in between leaves a spare copy, never a gap.
        await self.history.async_add(replaced)
        await self._store.async_save(workspace)
        self._workspace = workspace
        _LOGGER.debug(
            "[Debug dashboard_store]: saved %d of %d project(s), active=%s",
            len(changes),
            len(projects),
            workspace["activeId"],
        )
        async_dispatcher_send(self._hass, SIGNAL_WORKSPACE_UPDATED, workspace)
        return saved

    async def async_clear(self) -> None:
        async with self._lock:
            await self._store.async_remove()
            await self.history.async_clear()
            self._workspace = None
            self._loaded = True
        _LOGGER.info("Global dashboard workspace cleared (reset to bundled default)")
        async_dispatcher_send(self._hass, SIGNAL_WORKSPACE_UPDATED, None)
