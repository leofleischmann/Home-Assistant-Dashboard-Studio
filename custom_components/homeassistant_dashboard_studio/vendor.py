"""Vendored npm packages.

A dashboard declares its dependencies in `packages.json`. The panel could load
them straight from the CDN, but then every client needs internet access, every
load tells the CDN what the household runs, and a package could change under a
dashboard. So the integration downloads each pinned package **once** and serves
it from Home Assistant itself.

esm.sh's `?bundle` gives one self-contained file per package, so this is a plain
download-and-store — no dependency graph to walk. The imports left in it are
React, which the panel rewrites to its own instance, and for some packages Node
polyfills, which it loads from the CDN (src/studio/externals.ts).
"""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

CDN_HOST = "esm.sh"
CDN_TARGET = "es2022"
# Mirrors EXTERNALS in src/studio/packages.mjs.
CDN_EXTERNALS = "react,react-dom"

# Mirror of NAME_RE / VERSION_RE in src/studio/packages.mjs. Exact versions only:
# a range would make the stored copy ambiguous.
NAME_RE = re.compile(r"^(?:@[a-z0-9][\w.-]*/)?[a-z0-9][\w.-]*$", re.IGNORECASE)
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+(?:-[\w.]+)?$")

# `?bundle` answers with a stub re-exporting the real file; follow it once.
# Mirror of STUB_TARGET_RE in src/studio/packages.mjs.
STUB_RE = re.compile(r"""export\s*\*\s*from\s*["'](/[^"']+\.mjs)["']""")

MAX_PACKAGE_BYTES = 8 * 1024 * 1024
DOWNLOAD_TIMEOUT = 60


def vendor_dir(hass: HomeAssistant) -> Path:
    """Where downloaded packages live (inside .storage, so backups include them)."""
    return Path(hass.config.path(".storage", f"{DOMAIN}_vendor"))


def vendor_file_name(name: str, version: str) -> str:
    """Mirror of vendorFileName() in src/studio/packages.mjs."""
    return f"{name.replace('/', '__')}@{version}.mjs"


def vendor_url(file_name: str) -> str:
    return f"/{DOMAIN}/vendor/{file_name}"


def _cdn_url(name: str, version: str) -> str:
    return (
        f"https://{CDN_HOST}/{name}@{version}"
        f"?bundle&target={CDN_TARGET}&external={CDN_EXTERNALS}"
    )


async def async_ensure_vendor_dir(hass: HomeAssistant) -> Path:
    """Create the directory so the static path can be registered at setup."""
    directory = vendor_dir(hass)
    await hass.async_add_executor_job(lambda: directory.mkdir(parents=True, exist_ok=True))
    return directory


async def _fetch_text(hass: HomeAssistant, url: str) -> str:
    session = async_get_clientsession(hass)
    async with session.get(url, timeout=DOWNLOAD_TIMEOUT) as response:
        if response.status != 200:
            raise RuntimeError(f"{url} antwortete mit HTTP {response.status}")

        # Reject oversized downloads before pulling them into memory.
        declared = response.content_length
        if declared is not None and declared > MAX_PACKAGE_BYTES:
            raise RuntimeError(
                f"{url} ist {declared} Bytes groß, erlaubt sind {MAX_PACKAGE_BYTES}"
            )

        # read() takes the whole body. `content.read(n)` would return only what
        # the first chunk happens to hold and silently truncate the package.
        raw = await response.read()

    if len(raw) > MAX_PACKAGE_BYTES:
        raise RuntimeError(f"{url} ist größer als {MAX_PACKAGE_BYTES // 1024 // 1024} MB")
    return raw.decode("utf-8")


async def _download_package(hass: HomeAssistant, name: str, version: str) -> str:
    """Entry file, following esm.sh's one-hop stub to the real bundle."""
    text = await _fetch_text(hass, _cdn_url(name, version))
    stub = STUB_RE.search(text)
    if stub:
        text = await _fetch_text(hass, f"https://{CDN_HOST}{stub.group(1)}")
    return text


async def async_ensure_packages(
    hass: HomeAssistant,
    packages: list[dict[str, Any]],
    *,
    allow_download: bool,
) -> dict[str, str]:
    """Return `name@version -> local URL` for everything stored (downloading if allowed).

    Packages that are neither stored nor downloadable are simply left out — the
    panel then falls back to the CDN, so a failure here degrades instead of
    breaking the dashboard.
    """
    directory = await async_ensure_vendor_dir(hass)
    urls: dict[str, str] = {}

    for entry in packages:
        name = str(entry.get("name", ""))
        version = str(entry.get("version", ""))
        if not NAME_RE.match(name) or not VERSION_RE.match(version):
            _LOGGER.warning("[Debug vendor]: ignoring invalid package %s@%s", name, version)
            continue

        file_name = vendor_file_name(name, version)
        target = directory / file_name
        key = f"{name}@{version}"

        if await hass.async_add_executor_job(target.is_file):
            urls[key] = vendor_url(file_name)
            continue

        if not allow_download:
            continue

        try:
            source = await _download_package(hass, name, version)
        except Exception as err:  # noqa: BLE001 - report and fall back to the CDN
            _LOGGER.warning("[Debug vendor]: download of %s failed: %s", key, err)
            continue

        # Write via a temp file so a torn download never leaves a half package.
        def _write() -> None:
            temp = target.with_suffix(".part")
            temp.write_text(source, encoding="utf-8")
            temp.replace(target)

        await hass.async_add_executor_job(_write)
        _LOGGER.info("[Debug vendor]: stored %s (%d bytes)", key, len(source))
        urls[key] = vendor_url(file_name)

    return urls


async def async_list_packages(hass: HomeAssistant) -> list[dict[str, Any]]:
    """Everything currently stored — for the editor and for cleanup."""
    directory = vendor_dir(hass)

    def _list() -> list[dict[str, Any]]:
        if not directory.is_dir():
            return []
        items: list[dict[str, Any]] = []
        for path in sorted(directory.glob("*.mjs")):
            stem = path.stem
            name, _, version = stem.rpartition("@")
            items.append(
                {
                    "name": name.replace("__", "/"),
                    "version": version,
                    "bytes": path.stat().st_size,
                    "url": vendor_url(path.name),
                }
            )
        return items

    return await hass.async_add_executor_job(_list)


async def async_remove_package(hass: HomeAssistant, name: str, version: str) -> bool:
    """Delete one stored package (editor cleanup)."""
    if not NAME_RE.match(name) or not VERSION_RE.match(version):
        return False
    target = vendor_dir(hass) / vendor_file_name(name, version)

    def _remove() -> bool:
        if not target.is_file():
            return False
        target.unlink()
        return True

    return await hass.async_add_executor_job(_remove)
