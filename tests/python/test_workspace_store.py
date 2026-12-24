"""Tests for saving dashboards: admin check, conflict detection, version history.

Runs with the standard library alone — the few Home Assistant pieces the store
touches are stubbed below, so CI needs no Home Assistant install:

    python -m unittest discover -s tests/python
"""

from __future__ import annotations

import asyncio
import copy
import importlib
from pathlib import Path
import sys
import types
import unittest

PACKAGE = "homeassistant_dashboard_studio"
SOURCE = Path(__file__).parents[2] / "custom_components" / PACKAGE

DISK: dict[str, object] = {}
SIGNALS: list[object] = []


class FakeStore:
    """Home Assistant's Store, backed by a dict instead of .storage."""

    def __init__(self, _hass, _version, key) -> None:
        self._key = key

    async def async_load(self):
        await asyncio.sleep(0)
        return copy.deepcopy(DISK.get(self._key))

    async def async_save(self, data) -> None:
        await asyncio.sleep(0)
        DISK[self._key] = copy.deepcopy(data)

    async def async_remove(self) -> None:
        DISK.pop(self._key, None)


def _module(name: str, **attributes) -> types.ModuleType:
    module = types.ModuleType(name)
    module.__dict__.update(attributes)
    sys.modules[name] = module
    return module


def _require_admin(func):
    async def wrapper(hass, connection, msg):
        if not connection.is_admin:
            connection.send_error(msg["id"], "unauthorized", "Unauthorized")
            return
        await func(hass, connection, msg)

    return wrapper


def _install_stubs() -> None:
    def passthrough(value):
        return value

    def callback(func):
        func._hass_callback = True  # the mark Home Assistant's dispatcher looks for
        return func

    ws = _module(
        "homeassistant.components.websocket_api",
        websocket_command=lambda _schema: passthrough,
        async_response=passthrough,
        require_admin=_require_admin,
    )
    _module("homeassistant")
    _module("homeassistant.components", websocket_api=ws)
    _module("homeassistant.core", HomeAssistant=object, callback=callback)
    _module("homeassistant.exceptions", HomeAssistantError=type("HomeAssistantError", (Exception,), {}))
    _module("homeassistant.helpers")
    _module(
        "homeassistant.helpers.dispatcher",
        async_dispatcher_send=lambda _hass, _signal, data: SIGNALS.append(data),
        async_dispatcher_connect=lambda *_args: lambda: None,
    )
    _module("homeassistant.helpers.storage", Store=FakeStore)

    def marker(key, default=None):
        return key

    _module(
        "voluptuous", Required=marker, Optional=marker, Any=lambda *options: options
    )

    # The package without its __init__, which would pull in the config entry code.
    package = _module(PACKAGE)
    package.__path__ = [str(SOURCE)]

    async def sync_panels(_hass, _workspace) -> None:
        return None

    _module(f"{PACKAGE}.panels", async_sync_sidebar_panels=sync_panels)
    _module(
        f"{PACKAGE}.vendor",
        async_ensure_packages=None,
        async_list_packages=None,
        async_remove_package=None,
    )


_install_stubs()
const = importlib.import_module(f"{PACKAGE}.const")
store_module = importlib.import_module(f"{PACKAGE}.store")
history_module = importlib.import_module(f"{PACKAGE}.history")
api = importlib.import_module(f"{PACKAGE}.websocket_api")


def project(text: str, name: str = "Home") -> dict:
    return {"name": name, "entry": "dashboard.tsx", "files": {"dashboard.tsx": text}}


def workspace(**projects) -> dict:
    return {"version": 2, "activeId": sorted(projects)[0], "projects": projects}


class Connection:
    def __init__(self, *, is_admin: bool) -> None:
        self.is_admin = is_admin
        self.result = None
        self.error = None

    def send_result(self, _id, result) -> None:
        self.result = result

    def send_error(self, _id, code, _message) -> None:
        self.error = code


class StoreTestCase(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        DISK.clear()
        SIGNALS.clear()
        DISK[const.DOMAIN] = workspace(home=project("home 1"), kino=project("kino 1", "Kino"))
        self.store = store_module.DashboardStore(None)

    async def revisions(self) -> dict[str, str]:
        return store_module.workspace_revisions(await self.store.async_get_workspace())

    def on_disk(self, project_id: str) -> str:
        return DISK[const.DOMAIN]["projects"][project_id]["files"]["dashboard.tsx"]


class PatchTest(StoreTestCase):
    async def test_saves_one_project_and_leaves_the_others_alone(self) -> None:
        base = await self.revisions()
        saved = await self.store.async_patch_workspace({"home": project("home 2")}, base)
        self.assertEqual(self.on_disk("home"), "home 2")
        self.assertEqual(self.on_disk("kino"), "kino 1")
        self.assertEqual(saved, {"home": (await self.revisions())["home"]})
        self.assertNotEqual(saved["home"], base["home"])

    async def test_stale_client_cannot_overwrite_a_newer_version(self) -> None:
        base = await self.revisions()
        await self.store.async_patch_workspace({"home": project("tab A")}, base)
        with self.assertRaises(store_module.RevisionConflictError) as caught:
            await self.store.async_patch_workspace({"home": project("tab B")}, base)
        self.assertEqual(caught.exception.project_ids, ["home"])
        self.assertEqual(self.on_disk("home"), "tab A")

    async def test_simultaneous_saves_let_only_one_through(self) -> None:
        base = await self.revisions()
        results = await asyncio.gather(
            self.store.async_patch_workspace({"home": project("tab A")}, base),
            self.store.async_patch_workspace({"home": project("tab B")}, base),
            return_exceptions=True,
        )
        conflicts = [r for r in results if isinstance(r, store_module.RevisionConflictError)]
        self.assertEqual(len(conflicts), 1)

    async def test_conflict_in_one_project_saves_nothing(self) -> None:
        base = await self.revisions()
        await self.store.async_patch_workspace({"home": project("tab A")}, base)
        with self.assertRaises(store_module.RevisionConflictError):
            await self.store.async_patch_workspace(
                {"home": project("tab B"), "kino": project("kino 2")}, base
            )
        self.assertEqual(self.on_disk("kino"), "kino 1")

    async def test_fallback_dashboard_cannot_wipe_the_workspace(self) -> None:
        # What a client did after a failed load: save the bundled default.
        await self.store.async_patch_workspace(
            {"default": project("bundled")}, {"default": None}
        )
        self.assertEqual(
            sorted(DISK[const.DOMAIN]["projects"]), ["default", "home", "kino"]
        )

    async def test_new_project_does_not_replace_an_existing_one(self) -> None:
        with self.assertRaises(store_module.RevisionConflictError):
            await self.store.async_patch_workspace({"home": project("x")}, {"home": None})

    async def test_same_content_is_no_conflict(self) -> None:
        await self.store.async_patch_workspace({"home": project("home 1")}, {"home": "old"})
        self.assertEqual(SIGNALS, [])

    async def test_deletes_only_what_the_client_knew(self) -> None:
        base = await self.revisions()
        await self.store.async_patch_workspace({"kino": project("kino 2")}, base)
        with self.assertRaises(store_module.RevisionConflictError):
            await self.store.async_patch_workspace({"kino": None}, base)
        await self.store.async_patch_workspace({"kino": None}, await self.revisions())
        self.assertEqual(list(DISK[const.DOMAIN]["projects"]), ["home"])

    async def test_last_dashboard_stays(self) -> None:
        with self.assertRaises(ValueError):
            await self.store.async_patch_workspace(
                {"home": None, "kino": None}, await self.revisions()
            )
        self.assertEqual(len(DISK[const.DOMAIN]["projects"]), 2)

    async def test_rejects_a_project_without_entry_file(self) -> None:
        broken = {"name": "Home", "entry": "missing.tsx", "files": {"a.tsx": ""}}
        with self.assertRaises(ValueError):
            await self.store.async_patch_workspace({"home": broken}, await self.revisions())

    async def test_first_save_on_a_fresh_install(self) -> None:
        DISK.clear()
        await self.store.async_patch_workspace({"default": project("a")}, {"default": None})
        self.assertEqual(DISK[const.DOMAIN]["activeId"], "default")


class HistoryTest(StoreTestCase):
    async def test_forced_overwrite_can_be_restored(self) -> None:
        old = (await self.revisions())["home"]
        await self.store.async_patch_workspace({"home": project("forced")}, {}, force=True)
        versions = (await self.store.history.async_list())["home"]
        self.assertEqual([v["revision"] for v in versions], [old])
        self.assertEqual(await self.store.history.async_get("home", old), project("home 1"))

    async def test_deleted_project_can_be_restored(self) -> None:
        base = await self.revisions()
        await self.store.async_patch_workspace({"kino": None}, base)
        restored = await self.store.history.async_get("kino", base["kino"])
        self.assertEqual(restored, project("kino 1", "Kino"))

    async def test_old_clients_replacing_everything_leave_a_copy(self) -> None:
        base = await self.revisions()
        await self.store.async_save_workspace(workspace(default=project("bundled")))
        self.assertEqual(list(DISK[const.DOMAIN]["projects"]), ["default"])
        for project_id in ("home", "kino"):
            self.assertIsNotNone(
                await self.store.history.async_get(project_id, base[project_id])
            )

    async def test_keeps_a_limited_number_of_versions_newest_first(self) -> None:
        limit = history_module.MAX_VERSIONS_PER_PROJECT
        for number in range(limit + 5):
            await self.store.async_patch_workspace(
                {"home": project(f"save {number}")}, await self.revisions()
            )
        versions = (await self.store.history.async_list())["home"]
        self.assertEqual(len(versions), limit)
        newest = await self.store.history.async_get("home", versions[0]["revision"])
        self.assertEqual(newest, project(f"save {limit + 3}"))

    async def test_factory_reset_clears_the_history(self) -> None:
        await self.store.async_patch_workspace({"kino": None}, await self.revisions())
        await self.store.async_clear()
        self.assertEqual(DISK, {})


class WebSocketTest(StoreTestCase):
    async def call(self, handler, *, is_admin: bool, **msg) -> Connection:
        connection = Connection(is_admin=is_admin)
        hass = types.SimpleNamespace(data={const.DOMAIN: {"store": self.store}})
        await handler(hass, connection, {"id": 1, **msg})
        return connection

    async def test_only_admins_may_write_or_read_the_history(self) -> None:
        before = copy.deepcopy(DISK)
        calls = [
            (api.ws_save_workspace, {"workspace": workspace(evil=project("x"))}),
            (
                api.ws_patch_workspace,
                {"changes": {"home": project("x")}, "base_revisions": {}, "force": True},
            ),
            (api.ws_list_versions, {}),
            (api.ws_get_version, {"project_id": "home", "revision": "x"}),
        ]
        for handler, msg in calls:
            connection = await self.call(handler, is_admin=False, **msg)
            self.assertEqual(connection.error, "unauthorized")
            self.assertIsNone(connection.result)
        self.assertEqual(DISK, before)

    async def test_admin_saves_and_gets_conflicts_reported(self) -> None:
        base = await self.revisions()
        patch = {"base_revisions": base, "force": False}
        first = await self.call(
            api.ws_patch_workspace, is_admin=True, changes={"home": project("a")}, **patch
        )
        self.assertIn("home", first.result["revisions"])
        second = await self.call(
            api.ws_patch_workspace, is_admin=True, changes={"home": project("b")}, **patch
        )
        self.assertEqual(second.error, "conflict")


class DisabledTest(unittest.IsolatedAsyncioTestCase):
    async def test_open_dashboards_get_a_clear_error(self) -> None:
        # The commands stay registered when the integration is disabled.
        hass = types.SimpleNamespace(data={const.DOMAIN: {}})
        with self.assertRaisesRegex(api.HomeAssistantError, "deaktiviert"):
            await api.ws_get_workspace(hass, Connection(is_admin=True), {"id": 1})


if __name__ == "__main__":
    unittest.main()
