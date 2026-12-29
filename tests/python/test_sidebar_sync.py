"""Tests for keeping the sidebar in line with the saved dashboards."""

from __future__ import annotations

import asyncio
import importlib.util
import sys
import threading
import types
import unittest

# Installs the Home Assistant stubs both test files run against.
import test_workspace_store as base

EVENTS: list[tuple[str, str]] = []


class Frontend(types.ModuleType):
    """The panel registry of homeassistant.components.frontend."""

    def __init__(self) -> None:
        super().__init__("homeassistant.components.frontend")
        self.panels: dict[str, str] = {}
        self.configs: dict[str, dict] = {}

    def async_panel_exists(self, _hass, url_path):
        return url_path in self.panels

    def async_register_built_in_panel(
        self, _hass, *, sidebar_title, frontend_url_path, update, config, **_kwargs
    ):
        if not update and frontend_url_path in self.panels:
            raise ValueError(f"Overwriting panel {frontend_url_path}")
        self.panels[frontend_url_path] = sidebar_title
        self.configs[frontend_url_path] = config
        EVENTS.append(("register", frontend_url_path))

    def async_remove_panel(self, _hass, url_path):
        del self.panels[url_path]
        EVENTS.append(("remove", url_path))

    def add_extra_js_url(self, _hass, _url):
        pass


class Hass:
    def __init__(self) -> None:
        self.data: dict = {}
        self.tasks: list[asyncio.Task] = []
        self._thread = threading.get_ident()

        async def register_static_paths(_paths):
            await asyncio.sleep(0)

        self.http = types.SimpleNamespace(async_register_static_paths=register_static_paths)

    def async_create_task(self, coro):
        # Home Assistant refuses this outside the event loop, too.
        if threading.get_ident() != self._thread:
            coro.close()
            raise RuntimeError("async_create_task called from a thread")
        self.tasks.append(asyncio.create_task(coro))


async def dispatch(listener, data) -> None:
    """Like Home Assistant's dispatcher: only callbacks run in the event loop."""
    if getattr(listener, "_hass_callback", False):
        listener(data)
    else:
        await asyncio.get_running_loop().run_in_executor(None, listener, data)


def load(name: str, file_name: str) -> types.ModuleType:
    spec = importlib.util.spec_from_file_location(
        f"{base.PACKAGE}.{name}", base.SOURCE / file_name
    )
    spec.submodule_search_locations = None  # `from .const` means the package above
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def _integration(_hass, _domain):
    return types.SimpleNamespace(version="0.0.0")


async def _vendor_dir(_hass):
    return "vendor"


frontend = Frontend()
sys.modules["homeassistant.components"].frontend = frontend
sys.modules[frontend.__name__] = frontend
base._module("homeassistant.components.http", StaticPathConfig=lambda *_a, **_k: None)
base._module("homeassistant.loader", async_get_integration=_integration)
base._module("homeassistant.config_entries", ConfigEntry=object)
sys.modules[f"{base.PACKAGE}.vendor"].async_ensure_vendor_dir = _vendor_dir

panels = load("panels_under_test", "panels.py")
stubbed_panels = sys.modules[f"{base.PACKAGE}.panels"]
sys.modules[f"{base.PACKAGE}.panels"] = panels
setup = load("setup_under_test", "__init__.py")
sys.modules[f"{base.PACKAGE}.panels"] = stubbed_panels


class SidebarTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        EVENTS.clear()
        frontend.panels.clear()
        base.DISK.clear()
        self.workspace = base.workspace(home=base.project("1"), kino=base.project("1", "Kino"))
        base.DISK[base.const.DOMAIN] = self.workspace

    async def test_saving_updates_the_sidebar(self) -> None:
        listeners = []
        setup.websocket_api = types.SimpleNamespace(async_setup=lambda _hass: None)
        setup.async_dispatcher_connect = lambda _hass, _signal, target: listeners.append(target)
        hass = Hass()
        await setup.async_setup_entry(hass, None)

        renamed = base.workspace(home=base.project("1", "Zuhause"))
        await dispatch(listeners[0], renamed)
        await asyncio.gather(*hass.tasks)
        self.assertEqual(list(frontend.panels.values()), ["Zuhause"])

    async def test_panels_take_care_of_the_screen_edges(self) -> None:
        # Otherwise HA (2026.8+) adds padding around a panel that already fills the
        # screen, which pushes the bottom of every dashboard off a phone's screen.
        await panels.async_sync_sidebar_panels(Hass(), self.workspace)
        for config in frontend.configs.values():
            self.assertTrue(config["_panel_custom"]["handle_safe_area"])

    async def test_unchanged_panels_are_not_announced_again(self) -> None:
        # Every announcement makes each connected client reload its panel list.
        hass = Hass()
        await panels.async_sync_sidebar_panels(hass, self.workspace)
        EVENTS.clear()
        edited = base.workspace(home=base.project("2"), kino=base.project("2", "Kino"))
        await panels.async_sync_sidebar_panels(hass, edited)
        self.assertEqual(EVENTS, [])

        await panels.async_unregister_all_panels(hass)
        self.assertEqual(frontend.panels, {})
        await panels.async_sync_sidebar_panels(hass, edited)
        self.assertEqual(sorted(frontend.panels.values()), ["Home", "Kino"])


if __name__ == "__main__":
    unittest.main()
