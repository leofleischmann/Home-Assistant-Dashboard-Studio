"""Dynamic sidebar panels — one HA panel per workspace project."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from homeassistant.components import frontend
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant, callback
from homeassistant.loader import async_get_integration

from .const import (
    DOMAIN,
    PANEL_ICON,
    PANEL_TAG,
    panel_url_path,
)
from .vendor import async_ensure_vendor_dir

_LOGGER = logging.getLogger(__name__)

DEFAULT_FALLBACK_PROJECT = "default"
DEFAULT_FALLBACK_TITLE = "Dashboard"


async def async_ensure_static_assets(hass: HomeAssistant) -> str:
    """Serve integration static files; return the versioned dashboard module URL.

    Both steps are guarded separately: the static path may only be registered
    once per HA run, but the card loader is removed on unload and has to come
    back when the entry is reloaded.
    """
    domain_data = hass.data.setdefault(DOMAIN, {})
    integration = await async_get_integration(hass, DOMAIN)
    static_url = f"/{DOMAIN}"

    if not domain_data.get("static_registered"):
        panel_dir = Path(__file__).parent
        # Bundle filenames are version-stamped (dashboard.v{version}.js), so a version
        # bump always busts the cache — but do NOT cache: HA applies the cache headers
        # to 404 responses too, and a client that 404s during an update window would
        # keep the poisoned response for 31 days ("Custom element doesn't exist" that
        # survives every server-side fix). Versioned URLs + no cache is the safe combo.
        await hass.http.async_register_static_paths(
            [StaticPathConfig(static_url, str(panel_dir), cache_headers=False)]
        )
        domain_data["static_registered"] = True
        domain_data["module_url"] = f"{static_url}/dashboard.v{integration.version}.js"

    if not domain_data.get("vendor_registered"):
        # Downloaded npm packages, served from HA so dashboards work offline.
        vendor_path = await async_ensure_vendor_dir(hass)
        await hass.http.async_register_static_paths(
            [StaticPathConfig(f"{static_url}/vendor", str(vendor_path), cache_headers=False)]
        )
        domain_data["vendor_registered"] = True

    if not domain_data.get("card_loader_url"):
        # Lovelace card loader — a few hundred bytes, loaded on every frontend
        # page. It pulls the panel bundle only once a card is actually rendered,
        # so a Studio project can live inside a normal Lovelace dashboard (and
        # thus be picked as the default dashboard, which custom panels cannot).
        card_loader_url = f"{static_url}/card-loader.v{integration.version}.js"
        frontend.add_extra_js_url(hass, card_loader_url)
        domain_data["card_loader_url"] = card_loader_url

    module_url: str = domain_data["module_url"]
    _LOGGER.debug(
        "[Debug dashboard_panels]: static assets at %s (card loader %s)",
        module_url,
        domain_data["card_loader_url"],
    )
    return module_url


@callback
def async_remove_card_loader(hass: HomeAssistant) -> None:
    """Stop injecting the Lovelace card loader (integration unload)."""
    domain_data = hass.data.get(DOMAIN, {})
    url = domain_data.pop("card_loader_url", None)
    if not url:
        return
    try:
        frontend.remove_extra_js_url(hass, url)
    except KeyError:
        # Already gone (e.g. two config entries removed back to back).
        pass
    _LOGGER.debug("[Debug dashboard_panels]: removed card loader %s", url)


def _projects_for_sync(workspace: dict[str, Any] | None) -> dict[str, dict[str, Any]]:
    """Projects that should have a sidebar entry (fallback when store is empty)."""
    if workspace and workspace.get("projects"):
        return workspace["projects"]
    return {DEFAULT_FALLBACK_PROJECT: {"name": DEFAULT_FALLBACK_TITLE}}


@callback
def _register_project_panel(
    hass: HomeAssistant,
    *,
    project_id: str,
    title: str,
    module_url: str,
) -> None:
    """Register or update a sidebar panel bound to one workspace project."""
    url_path = panel_url_path(project_id)
    exists = frontend.async_panel_exists(hass, url_path)

    custom_panel_config = {
        "name": PANEL_TAG,
        "module_url": module_url,
        "embed_iframe": False,
        "trust_external": False,
        # The panel fills the screen and keeps clear of status bar and home
        # indicator itself (studio.css). Otherwise HA adds padding around it.
        "handle_safe_area": True,
    }
    config: dict[str, Any] = {
        "project_id": project_id,
        "_panel_custom": custom_panel_config,
    }

    frontend.async_register_built_in_panel(
        hass,
        component_name="custom",
        sidebar_title=title,
        sidebar_icon=PANEL_ICON,
        frontend_url_path=url_path,
        config=config,
        require_admin=False,
        update=exists,
    )
    _LOGGER.debug(
        "[Debug dashboard_panels]: %s panel %s (%s)",
        "updated" if exists else "registered",
        url_path,
        project_id,
    )


@callback
def _remove_panel_if_exists(hass: HomeAssistant, url_path: str) -> None:
    if frontend.async_panel_exists(hass, url_path):
        frontend.async_remove_panel(hass, url_path)
        _LOGGER.debug("[Debug dashboard_panels]: removed panel %s", url_path)


async def async_sync_sidebar_panels(
    hass: HomeAssistant, workspace: dict[str, Any] | None
) -> None:
    """Align sidebar panels with workspace projects (add, update titles, remove orphans)."""
    module_url = await async_ensure_static_assets(hass)
    projects = _projects_for_sync(workspace)
    titles: dict[str, str] = {}

    domain_data = hass.data.setdefault(DOMAIN, {})
    previous: dict[str, str] = domain_data.get("panel_titles", {})

    for project_id, project in projects.items():
        name = project.get("name") if isinstance(project.get("name"), str) else project_id
        title = (name or project_id).strip() or project_id
        url_path = panel_url_path(project_id)
        titles[url_path] = title
        # Registering tells every connected client to reload its panel list.
        if previous.get(url_path) == title and frontend.async_panel_exists(hass, url_path):
            continue
        _register_project_panel(
            hass,
            project_id=str(project_id),
            title=title,
            module_url=module_url,
        )

    for url_path in previous:
        if url_path not in titles:
            _remove_panel_if_exists(hass, url_path)

    domain_data["panel_titles"] = titles
    _LOGGER.info(
        "[Debug dashboard_panels]: synced %d sidebar panel(s)",
        len(titles),
    )


async def async_unregister_all_panels(hass: HomeAssistant) -> None:
    """Remove every panel owned by this integration."""
    domain_data = hass.data.get(DOMAIN, {})
    for url_path in domain_data.get("panel_titles", ()):
        _remove_panel_if_exists(hass, url_path)
    domain_data.pop("panel_titles", None)
