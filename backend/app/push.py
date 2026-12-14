"""Web Push subscriptions are scoped to a single authenticated browser session."""

import base64
import hashlib
import hmac
import logging
import re
from urllib.parse import urlsplit

import requests
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from fastapi import APIRouter, Request
from py_vapid import Vapid
from pydantic import BaseModel, Field
from pywebpush import WebPushException, webpush
from sqlalchemy import delete, select

from .config import settings
from .db import Session
from .models import LoginSession, PushDevice, User
from .security import DB, Me, fail, limit, now

router = APIRouter(prefix="/push")
logger = logging.getLogger(__name__)
# Domain-separated key so deploys and worker restarts retain subscriptions.
seed = hmac.digest(
    settings.session_secret.encode(), b"openbook/webpush/vapid/v1", "sha256"
)
private = ec.derive_private_key(int.from_bytes(seed), ec.SECP256R1())
public = private.public_key().public_bytes(
    Encoding.X962, PublicFormat.UncompressedPoint
)
endpoint_pattern = re.compile(
    r"https://(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|"
    r"(?:[a-z0-9-]+\.)?notify\.windows\.com|web\.push\.apple\.com)/[A-Za-z0-9_:.%/?=&-]+"
)


class Subscription(BaseModel):
    endpoint: str = Field(max_length=2048)
    keys: dict[str, str]


def decode(value):
    if not re.fullmatch(r"[a-zA-Z0-9_-]{20,90}", value):
        raise ValueError
    return base64.urlsafe_b64decode(value + "==")


@router.get("")
def status(req: Request, db: DB, me: Me):
    device = db.get(PushDevice, req.state.sid)
    return {
        "publicKey": base64.urlsafe_b64encode(public).decode().rstrip("="),
        "device": hashlib.sha256(device.endpoint.encode()).hexdigest()
        if device
        else None,
    }


@router.put("")
def subscribe(data: Subscription, req: Request, db: DB, me: Me):
    if not endpoint_pattern.fullmatch(data.endpoint):
        fail("Unsupported push service. Try Chrome or Firefox.", 422)
    try:
        if set(data.keys) != {"p256dh", "auth"} or len(decode(data.keys["auth"])) != 16:
            raise ValueError
        ec.EllipticCurvePublicKey.from_encoded_point(
            ec.SECP256R1(), decode(data.keys["p256dh"])
        )
    except ValueError:
        fail("Invalid subscription.", 422)
    db.execute(
        delete(PushDevice).where(
            (PushDevice.session_id == req.state.sid)
            | (PushDevice.endpoint == data.endpoint)
        )
    )
    db.add(PushDevice(session_id=req.state.sid, endpoint=data.endpoint, keys=data.keys))
    db.commit()


@router.delete("")
def unsubscribe(req: Request, db: DB, me: Me):
    db.execute(delete(PushDevice).where(PushDevice.session_id == req.state.sid))
    db.commit()


class PushSession(requests.Session):
    def post(self, url, **kwargs):
        return super().post(url, allow_redirects=False, **kwargs)


@router.post("/test")
def test_device(req: Request, db: DB, me: Me):
    limit(db, req, "push.test", str(me.id), 10)
    if not deliver(me.id, "test", req.state.sid):
        fail(
            "Push service unavailable. Enable notifications again on this device.", 502
        )
    return {"accepted": True}


def deliver(uid, kind, sid=None):
    accepted = False
    with Session() as db:
        devices = db.scalars(
            select(PushDevice)
            .join(LoginSession)
            .join(User)
            .where(
                User.id == uid, User.status == "active", LoginSession.expires > now()
            )
        ).all()
    for device in devices:
        if sid and device.session_id != sid:
            continue
        try:
            with PushSession() as client:
                result = webpush(
                    subscription_info={
                        "endpoint": device.endpoint,
                        "keys": device.keys,
                    },
                    data=kind,
                    vapid_private_key=Vapid(private_key=private),
                    vapid_claims={
                        "sub": "https://" + urlsplit(settings.frontend_origin).hostname
                    },
                    requests_session=client,
                    timeout=6,
                    ttl=900,
                )
                if 200 <= result.status_code < 300:
                    accepted = True
        except WebPushException as error:
            if error.response is not None and error.response.status_code in (404, 410):
                with Session.begin() as db:
                    db.execute(
                        delete(PushDevice).where(
                            PushDevice.endpoint == device.endpoint,
                            PushDevice.session_id == device.session_id,
                        )
                    )
            else:
                logger.warning("Push delivery failed")
        except Exception as error:  # noqa: BLE001 - isolate failures per device without logging secrets
            logger.warning("Push delivery failed: %s", type(error).__name__)
    return accepted
