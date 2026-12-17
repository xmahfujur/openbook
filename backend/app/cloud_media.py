"""Private Cloudinary objects. Persist a namespaced key, never a delivery URL."""

import re
import time
from urllib.parse import unquote, urlsplit

import cloudinary.exceptions
import cloudinary.uploader
import cloudinary.utils
import httpx
from PIL import Image
from urllib3.exceptions import HTTPError

from . import imgbb
from .config import settings
from .security import fail

PREFIX = "cloudinary/"
PATTERN = re.compile(r"cloudinary/((?:reels|stories|uploads)/[0-9a-f]{32})\.(mp4|webp)")


def options(key):
    match = PATTERN.fullmatch(key)
    if not match or not settings.cloudinary_url:
        fail("Cloudinary storage is unavailable.", 503)
    cloud = urlsplit(settings.cloudinary_url)
    return (
        "openbook/" + match[1],
        match[2],
        {
            "cloud_name": cloud.hostname,
            "api_key": unquote(cloud.username),
            "api_secret": unquote(cloud.password),
            "type": "authenticated",
            "resource_type": "video" if match[2] == "mp4" else "image",
            "signature_algorithm": "sha256",
            "secure": True,
        },
    )


def upload(key, source):
    name, ext, opts = options(key)
    try:
        result = cloudinary.uploader.upload(
            source,
            public_id=name,
            overwrite=False,
            timeout=90 if ext == "mp4" else 30,
            **opts,
        )
        if (
            result.get("public_id") == name
            and result.get("type") == "authenticated"
            and result.get("format") == ext
        ):
            return
    except (cloudinary.exceptions.Error, HTTPError, OSError, ValueError):
        pass
    fail("Cloudinary could not store this upload. Please retry.", 502)


def temporary_url(key):
    name, ext, opts = options(key)
    return cloudinary.utils.private_download_url(
        name, ext, attachment=False, expires_at=int(time.time()) + 300, **opts
    )


def photo(key, maximum):
    try:
        # Use the same size and WebP validation as the primary host.
        return imgbb.download(temporary_url(key), maximum)
    except (httpx.HTTPError, ValueError, OSError, Image.DecompressionBombError):
        fail("Photo unavailable. Please try again later.", 502)


def destroy(key):
    name, _, opts = options(key)
    try:
        result = cloudinary.uploader.destroy(name, invalidate=True, timeout=20, **opts)
        if result.get("result") in ("ok", "not found"):
            return
    except (cloudinary.exceptions.Error, HTTPError, OSError, ValueError):
        pass
    fail("Cloudinary removal needs a retry.", 502)
