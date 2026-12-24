"""WebSocket API — global dashboard workspace for panel and sync scripts."""

from __future__ import annotations

import voluptuous as vol  # pyright: ignore[reportMissingImports]

from homeassistant.components import websocket_api  # pyright: ignore[reportMissingImports]
from homeassistant.core import HomeAssistant, callback  # pyright: ignore[reportMissingImports]
from homeassistant.exceptions import HomeAssistantError  # pyright: ignore[reportMissingImports]
from homeassistant.helpers.dispatcher import async_dispatcher_connect  # pyright: ignore[reportMissingImports]

from .const import (
    DOMAIN,
    SIGNAL_WORKSPACE_UPDATED,
    WS_TYPE_GET_VERSION,
    WS_TYPE_GET_WORKSPACE,
    WS_TYPE_LIST_PACKAGES,
    WS_TYPE_LIST_VERSIONS,
    WS_TYPE_PATCH_WORKSPACE,
    WS_TYPE_REMOVE_PACKAGE,
    WS_TYPE_SAVE_WORKSPACE,
    WS_TYPE_SUBSCRIBE_WORKSPACE,
    WS_TYPE_VENDOR_PACKAGES,
)
from .integration_options import workspace_message
from .panels import async_sync_sidebar_panels
from .store import DashboardStore, RevisionConflictError
from .vendor import async_ensure_packages, async_list_packages, async_remove_package


def async_setup(hass: HomeAssistant) -> None:
    """Register websocket commands."""
    websocket_api.async_register_command(hass, ws_get_workspace)
    websocket_api.async_register_command(hass, ws_save_workspace)
    websocket_api.async_register_command(hass, ws_patch_workspace)
    websocket_api.async_register_command(hass, ws_list_versions)
    websocket_api.async_register_command(hass, ws_get_version)
    websocket_api.async_register_command(hass, ws_subscribe_workspace)
    websocket_api.async_register_command(hass, ws_vendor_packages)
    websocket_api.async_register_command(hass, ws_list_packages)
    websocket_api.async_register_command(hass, ws_remove_package)


def _get_store(hass: HomeAssistant) -> DashboardStore:
    """The store — gone while the integration is disabled, unlike the commands."""
    store = hass.data[DOMAIN].get("store")
    if store is None:
        raise HomeAssistantError("Dashboard Studio ist deaktiviert.")
    return store


@websocket_api.websocket_command({vol.Required("type"): WS_TYPE_GET_WORKSPACE})
@websocket_api.async_response
async def ws_get_workspace(hass: HomeAssistant, connection, msg: dict) -> None:
    """Return the global dashboard workspace (all HA users)."""
    store = _get_store(hass)
    workspace = await store.async_get_workspace()
    connection.send_result(msg["id"], workspace_message(hass, workspace))


# Dashboard code runs in the browser of whoever opens it, with that user's
# permissions. Writing it therefore has to stay admin-only.
@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): WS_TYPE_SAVE_WORKSPACE,
        vol.Required("workspace"): dict,
    }
)
@websocket_api.async_response
async def ws_save_workspace(hass: HomeAssistant, connection, msg: dict) -> None:
    """Replace the whole workspace (clients from before patch_workspace)."""
    store = _get_store(hass)
    try:
        await store.async_save_workspace(msg["workspace"])
    except ValueError as err:
        connection.send_error(msg["id"], "invalid_workspace", str(err))
        return
    # Sidebar panels must exist before the client navigates (dispatcher alone is fire-and-forget).
    workspace = await store.async_get_workspace()
    await async_sync_sidebar_panels(hass, workspace)
    connection.send_result(msg["id"], {"success": True})


@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): WS_TYPE_PATCH_WORKSPACE,
        # Project id -> project, or None to delete it.
        vol.Required("changes"): {str: vol.Any(dict, None)},
        # Project id -> revision the change is based on, None for a new project.
        vol.Required("base_revisions"): {str: vol.Any(str, None)},
        vol.Optional("active_id"): str,
        vol.Optional("force", default=False): bool,
    }
)
@websocket_api.async_response
async def ws_patch_workspace(hass: HomeAssistant, connection, msg: dict) -> None:
    """Save or delete single projects, refusing to overwrite newer versions."""
    store = _get_store(hass)
    try:
        revisions = await store.async_patch_workspace(
            msg["changes"],
            msg["base_revisions"],
            active_id=msg.get("active_id"),
            force=msg["force"],
        )
    except RevisionConflictError as err:
        connection.send_error(msg["id"], "conflict", str(err))
        return
    except ValueError as err:
        connection.send_error(msg["id"], "invalid_workspace", str(err))
        return
    # Sidebar panels must exist before the client navigates (see ws_save_workspace).
    await async_sync_sidebar_panels(hass, await store.async_get_workspace())
    connection.send_result(msg["id"], {"revisions": revisions})


@websocket_api.require_admin
@websocket_api.websocket_command({vol.Required("type"): WS_TYPE_LIST_VERSIONS})
@websocket_api.async_response
async def ws_list_versions(hass: HomeAssistant, connection, msg: dict) -> None:
    """Earlier versions of all projects, including deleted ones."""
    versions = await _get_store(hass).history.async_list()
    connection.send_result(msg["id"], {"versions": versions})


@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): WS_TYPE_GET_VERSION,
        vol.Required("project_id"): str,
        vol.Required("revision"): str,
    }
)
@websocket_api.async_response
async def ws_get_version(hass: HomeAssistant, connection, msg: dict) -> None:
    """One earlier version with its files."""
    project = await _get_store(hass).history.async_get(
        msg["project_id"], msg["revision"]
    )
    if project is None:
        connection.send_error(
            msg["id"], "not_found", "Diese Version ist nicht mehr gespeichert."
        )
        return
    connection.send_result(msg["id"], {"project": project})


@websocket_api.websocket_command({vol.Required("type"): WS_TYPE_SUBSCRIBE_WORKSPACE})
@websocket_api.async_response
async def ws_subscribe_workspace(hass: HomeAssistant, connection, msg: dict) -> None:
    """Push workspace updates (save, reset, sync) to connected clients."""

    @callback
    def forward(workspace: dict | None) -> None:
        connection.send_message(
            websocket_api.event_message(msg["id"], workspace_message(hass, workspace))
        )

    unsub = async_dispatcher_connect(hass, SIGNAL_WORKSPACE_UPDATED, forward)
    connection.subscriptions[msg["id"]] = unsub

    store = _get_store(hass)
    workspace = await store.async_get_workspace()
    connection.send_message(
        websocket_api.event_message(msg["id"], workspace_message(hass, workspace))
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): WS_TYPE_VENDOR_PACKAGES,
        vol.Required("packages"): [
            {vol.Required("name"): str, vol.Required("version"): str}
        ],
    }
)
@websocket_api.async_response
async def ws_vendor_packages(hass: HomeAssistant, connection, msg: dict) -> None:
    """Return local URLs for the given packages, downloading what is missing.

    Only admins trigger downloads; everyone else gets whatever is already
    stored. The panel falls back to the CDN for the rest, so a viewer without
    admin rights still sees the dashboard.
    """
    urls = await async_ensure_packages(
        hass,
        msg["packages"],
        allow_download=bool(connection.user and connection.user.is_admin),
    )
    connection.send_result(msg["id"], {"urls": urls})


@websocket_api.websocket_command({vol.Required("type"): WS_TYPE_LIST_PACKAGES})
@websocket_api.async_response
async def ws_list_packages(hass: HomeAssistant, connection, msg: dict) -> None:
    """Everything currently stored locally."""
    connection.send_result(msg["id"], {"packages": await async_list_packages(hass)})


@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): WS_TYPE_REMOVE_PACKAGE,
        vol.Required("name"): str,
        vol.Required("version"): str,
    }
)
@websocket_api.async_response
async def ws_remove_package(hass: HomeAssistant, connection, msg: dict) -> None:
    """Delete one stored package."""
    removed = await async_remove_package(hass, msg["name"], msg["version"])
    connection.send_result(msg["id"], {"removed": removed})
