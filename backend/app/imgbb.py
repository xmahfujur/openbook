"""ImgBB v1. Keep provider links and credentials inside the API."""

from io import BytesIO
from urllib.parse import urlsplit

import httpx
from PIL import Image

from .config import settings
from .security import fail


def trusted(url, host):
    if not isinstance(url, str) or len(url) > 1024:
        return False
    parsed = urlsplit(url)
    return (
        parsed.scheme == "https"
        and parsed.netloc == host
        and bool(parsed.path.strip("/"))
    )


def store(name, data, *, expiration=None):
    try:
        response = httpx.post(
            "https://api.imgbb.com/1/upload"
            + (f"?expiration={expiration}" if expiration else ""),
            data={"key": settings.imgbb_api_key},
            files={"image": (name, data, "image/webp")},
            timeout=30,
        )
        response.raise_for_status()
        payload = response.json()
        photo = payload["data"]
        if (
            payload["success"] is True
            and trusted(photo["url"], "i.ibb.co")
            and trusted(photo["delete_url"], "ibb.co")
        ):
            return photo["url"], photo["delete_url"]
    except (httpx.HTTPError, KeyError, TypeError, ValueError):
        pass
    fail("Photo hosting is unavailable. Please retry the upload.", 502)


def download(url, maximum):
    with httpx.stream(
        "GET", url, timeout=httpx.Timeout(14, connect=6), follow_redirects=False
    ) as response:
        response.raise_for_status()
        data = bytearray()
        for chunk in response.iter_bytes(65536):
            data.extend(chunk)
            if len(data) > maximum:
                fail("Photo unavailable.", 502)
    with Image.open(BytesIO(data), formats=["WEBP"]) as image:
        if max(image.size) <= 2048:
            image.verify()
            return bytes(data)
    fail("Invalid hosted photo.", 502)


def fetch(url, maximum):
    try:
        if trusted(url, "i.ibb.co"):
            try:
                return download(url, maximum)
            except httpx.TransportError:
                # Retry transient CDN failures only on idempotent reads.
                return download(url, maximum)
    except (httpx.HTTPError, ValueError, OSError, Image.DecompressionBombError):
        pass
    fail("Photo unavailable. Please try again later.", 502)
