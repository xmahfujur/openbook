"""Second factors and origin-bound, user-verified passkeys."""

import base64
import hashlib
import json
import secrets
import time
from datetime import timedelta
from urllib.parse import urlparse

import pyotp
import webauthn as wa
from cryptography.fernet import Fernet
from fastapi import APIRouter, BackgroundTasks, Request, Response
from pydantic import Field
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    ResidentKeyRequirement,
)
from webauthn.helpers.structs import UserVerificationRequirement as UV

from .auth import ChatPublic, Confirm, Input, confirm, start_session
from .config import settings
from .models import Audit, Ceremony, LoginSession, Protection, User, WebKey
from .security import COOKIE, DB, NONCE, Me, digest, fail, limit, now

router = APIRouter(prefix="/auth")
origin = settings.frontend_origin
rp = urlparse(origin).hostname


def vault():
    return Fernet(
        base64.urlsafe_b64encode(
            hashlib.sha256(
                ("authenticator:" + settings.session_secret).encode()
            ).digest()
        )
    )


def factor(db, uid, code):
    row = db.get(Protection, uid, with_for_update=True)
    if not row or not row.secret:
        return
    if not code:
        fail("Enter an authenticator or recovery code.", 428)
    value = code.strip().replace(" ", "")
    if digest("backup:" + value) in row.codes:
        row.codes = [v for v in row.codes if v != digest("backup:" + value)]
        db.add(Audit(actor=uid, event="recovery.used"))
        return
    current = int(time.time() // 30)
    otp = pyotp.TOTP(vault().decrypt(row.secret).decode())
    for step in (current, current - 1, current + 1):
        if step > (row.last_step or 0) and secrets.compare_digest(
            otp.at(step * 30).encode(), value.encode()
        ):
            row.last_step = step
            return
    fail("Invalid or already used code.", 428)


@router.get("/protection")
def status(db: DB, me: Me):
    p = db.get(Protection, me.id)
    return dict(
        enabled=bool(p and p.secret),
        remaining=len(p.codes) if p else 0,
        keys=[
            dict(id=k.id, device=k.device)
            for k in db.scalars(select(WebKey).where(WebKey.user_id == me.id))
        ],
    )


class Verify(Confirm):
    code: str = Field("", max_length=64)


@router.post("/protection/{action}")
def setup(action: str, data: Verify, req: Request, me: Me, db: DB):
    confirm(db, me, data.password, req)
    p = db.get(Protection, me.id, with_for_update=True)
    if not p:
        p = Protection(user_id=me.id)
        db.add(p)
    if action == "begin" and not p.secret:
        key = pyotp.random_base32()
        p.pending = vault().encrypt(key.encode()).decode()
        db.commit()
        return {
            "key": key,
            "uri": pyotp.TOTP(key).provisioning_uri(
                name=me.username, issuer_name="OpenBook"
            ),
        }
    if (
        action == "enable"
        and not p.secret
        and p.pending
        and p.updated_at > now() - timedelta(minutes=10)
    ):
        p.secret, p.pending = p.pending, None
        p.codes = []
        db.flush()
    elif action not in ("disable", "codes") or not p.secret:
        fail("Restart setup.", 400)
    factor(db, me.id, data.code)
    codes = [secrets.token_hex(8) for _ in range(8)]
    if action == "disable":
        p.secret, p.last_step = None, None
        codes = []
    p.codes = [digest("backup:" + v) for v in codes]
    db.execute(
        delete(LoginSession).where(
            LoginSession.user_id == me.id, LoginSession.id != req.state.sid
        )
    )
    db.add(Audit(actor=me.id, event="mfa." + action))
    db.commit()
    return {"codes": codes}


def binding(req, purpose):
    return digest(
        purpose + ":" + (req.cookies.get(COOKIE) or req.cookies.get(NONCE) or "")
    )


def begin(req, db, options, uid=None):
    purpose = "register" if uid else "login"
    key = binding(req, purpose)
    db.execute(delete(Ceremony).where(Ceremony.expires <= now()))
    values = dict(
        user_id=uid,
        purpose=purpose,
        challenge=wa.helpers.bytes_to_base64url(options.challenge),
        expires=now() + timedelta(minutes=4),
    )
    db.execute(
        insert(Ceremony)
        .values(id=key, **values)
        .on_conflict_do_update(index_elements=["id"], set_=values)
    )
    db.commit()
    return json.loads(wa.options_to_json(options))


def consume(req, db, uid=None):
    purpose = "register" if uid else "login"
    entry = db.scalar(
        delete(Ceremony)
        .where(
            Ceremony.id == binding(req, purpose),
            Ceremony.user_id == uid,
            Ceremony.purpose == purpose,
            Ceremony.expires > now(),
        )
        .returning(Ceremony)
    )
    db.commit()
    if not entry:
        fail("Passkey request expired.", 400)
    return dict(
        expected_challenge=wa.base64url_to_bytes(entry.challenge),
        expected_origin=origin,
        expected_rp_id=rp,
        require_user_verification=True,
    )


@router.post("/passkey/enroll")
def register(data: Verify, req: Request, me: Me, db: DB):
    confirm(db, me, data.password, req)
    factor(db, me.id, data.code)
    if len(status(db, me)["keys"]) >= 10:
        fail("Remove an existing passkey first.", 400)
    opts = wa.generate_registration_options(
        rp_id=rp,
        rp_name="OpenBook",
        user_name=me.username,
        user_id=me.id.bytes,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED, user_verification=UV.REQUIRED
        ),
    )
    return begin(req, db, opts, me.id)


@router.post("/passkey/save")
def save(data: dict, req: Request, me: Me, db: DB):
    expected = consume(req, db, me.id)
    try:
        v = wa.verify_registration_response(credential=data, **expected)
    except Exception:
        fail("Passkey registration failed.", 400)
    key = wa.helpers.bytes_to_base64url(v.credential_id)
    if len(key) > 1500 or db.get(WebKey, key):
        fail("Duplicate or invalid passkey.", 400)
    db.add(
        WebKey(
            id=key,
            user_id=me.id,
            material=wa.helpers.bytes_to_base64url(v.credential_public_key),
            counter=v.sign_count,
            device=req.headers.get("user-agent", "Unknown")[:180],
        )
    )
    db.commit()


class RemoveKey(Verify):
    id: str


@router.post("/passkey/remove")
def remove(data: RemoveKey, req: Request, me: Me, db: DB):
    confirm(db, me, data.password, req)
    factor(db, me.id, data.code)
    db.execute(delete(WebKey).where(WebKey.user_id == me.id, WebKey.id == data.id))
    db.commit()


@router.post("/passkey/options")
def options(req: Request, db: DB):
    limit(db, req, "passkey.begin", binding(req, "login"), 30)
    return begin(
        req,
        db,
        wa.generate_authentication_options(rp_id=rp, user_verification=UV.REQUIRED),
    )


class Assertion(Input):
    chat_device: ChatPublic | None = None
    credential: dict
    code: str = Field("", max_length=64)


@router.post("/passkey/login")
def signin(
    data: Assertion, req: Request, res: Response, tasks: BackgroundTasks, db: DB
):
    expected = consume(req, db)
    key = data.credential.get("id")
    if not isinstance(key, str) or len(key) > 1500:
        fail("Invalid passkey.", 400)
    limit(db, req, "passkey.use", key, 10)
    k = db.get(WebKey, key, with_for_update=True)
    if not k:
        fail("Unknown passkey.", 401)
    try:
        v = wa.verify_authentication_response(
            credential=data.credential,
            credential_public_key=wa.base64url_to_bytes(k.material),
            credential_current_sign_count=k.counter,
            **expected,
        )
    except Exception:
        fail("Passkey verification failed.", 401)
    user = db.get(User, k.user_id, with_for_update=True)
    if user.status != "active" or user.official:
        fail("Account unavailable.", 403)
    factor(db, user.id, data.code)
    k.counter = v.new_sign_count
    return start_session(db, user, req, res, tasks, False, data.chat_device)
