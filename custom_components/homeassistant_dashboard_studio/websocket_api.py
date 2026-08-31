"""WebSocket API — global dashboard workspace for panel and sync scripts."""

from __future__ import annotations

import voluptuous as vol  # pyright: ignore[reportMissingImports]

from homeassistant.components import websocket_api  # pyright: ignore[reportMissingImports]
from homeassistant.core import HomeAssistant, callback  # pyright: ignore[reportMissingImports]
from homeassistant.helpers.dispatcher import async_dispatcher_connect  # pyright: ignore[reportMissingImports]

from .const import (
    DOMAIN,
    SIGNAL_WORKSPACE_UPDATED,
    WS_TYPE_GET_WORKSPACE,
    WS_TYPE_LIST_PACKAGES,
    WS_TYPE_REMOVE_PACKAGE,
    WS_TYPE_SAVE_WORKSPACE,
    WS_TYPE_SUBSCRIBE_WORKSPACE,
    WS_TYPE_VENDOR_PACKAGES,
)
from .integration_options import workspace_message
from .panels import async_sync_sidebar_panels
from .vendor import async_ensure_packages, async_list_packages, async_remove_package


def async_setup(hass: HomeAssistant) -> None:
    """Register websocket commands."""
    websocket_api.async_register_command(hass, ws_get_workspace)
    websocket_api.async_register_command(hass, ws_save_workspace)
    websocket_api.async_register_command(hass, ws_subscribe_workspace)
    websocket_api.async_register_command(hass, ws_vendor_packages)
    websocket_api.async_register_command(hass, ws_list_packages)
    websocket_api.async_register_command(hass, ws_remove_package)


@websocket_api.websocket_command({vol.Required("type"): WS_TYPE_GET_WORKSPACE})
@websocket_api.async_response
async def ws_get_workspace(hass: HomeAssistant, connection, msg: dict) -> None:
    """Return the global dashboard workspace (all HA users)."""
    store = hass.data[DOMAIN]["store"]
    workspace = await store.async_get_workspace()
    connection.send_result(msg["id"], workspace_message(hass, workspace))


@websocket_api.websocket_command(
    {
        vol.Required("type"): WS_TYPE_SAVE_WORKSPACE,
        vol.Required("workspace"): dict,
    }
)
@websocket_api.async_response
async def ws_save_workspace(hass: HomeAssistant, connection, msg: dict) -> None:
    """Save the global dashboard workspace."""
    store = hass.data[DOMAIN]["store"]
    try:
        await store.async_save_workspace(msg["workspace"])
    except ValueError as err:
        connection.send_error(msg["id"], "invalid_workspace", str(err))
        return
    # Sidebar panels must exist before the client navigates (dispatcher alone is fire-and-forget).
    workspace = await store.async_get_workspace()
    await async_sync_sidebar_panels(hass, workspace)
    connection.send_result(msg["id"], {"success": True})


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

    store = hass.data[DOMAIN]["store"]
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
