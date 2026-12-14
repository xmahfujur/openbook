import logging
from importlib import import_module
from typing import Protocol

import httpx

from .config import settings


class SmsProvider(Protocol):
    def send(self, phone: str) -> str: ...
    def confirm(self, challenge: str, code: str) -> bool: ...


def sms_provider() -> SmsProvider | None:
    if not settings.sms_provider:
        return None
    module, factory = settings.sms_provider.split(":")
    return getattr(import_module(module), factory)()


def send(email, subject, body):
    if not settings.mail:
        return False
    try:
        r = httpx.post(
            settings.email_provider_url,
            headers={"Authorization": "Bearer " + settings.email_provider_api_key},
            json={
                "from": settings.email_from,
                "to": [email],
                "subject": subject,
                "text": body,
            },
            timeout=8,
        )
        if r.is_success:
            return True
    except httpx.HTTPError:
        pass
    logging.warning("Email delivery unavailable")
    return False
