import hashlib
import hmac
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import settings
from .db import database
from .models import Audit, LoginSession, User

DB = Annotated[Session, Depends(database)]
COOKIE = "__Host-openbook" if settings.production else "openbook"
NONCE = COOKIE + "-guest"


def now():
    return datetime.now(UTC)


def fail(message="Not found", code=404):
    raise HTTPException(code, message)


def digest(value):
    return hmac.new(
        settings.session_secret.encode(), value.encode(), hashlib.sha256
    ).hexdigest()


def token():
    return secrets.token_urlsafe(32)


def cookie(response: Response, key, value, age=None):
    cross = settings.production and settings.cross_site
    response.set_cookie(
        key,
        value,
        max_age=age,
        secure=settings.production,
        httponly=True,
        samesite="none" if cross else "lax",
    )
    if cross:
        name, header = response.raw_headers[-1]
        response.raw_headers[-1] = (name, header + b"; Partitioned")


def csrf(req: Request, res: Response):
    nonce = req.cookies.get(COOKIE) or req.cookies.get(NONCE)
    if not nonce:
        nonce = token()
        cookie(res, NONCE, nonce)
    return digest("csrf:" + nonce)


def guard(req: Request):
    if req.method in ("GET", "OPTIONS", "HEAD"):
        return
    nonce = req.cookies.get(COOKIE) or req.cookies.get(NONCE)
    if (
        req.headers.get("origin") != settings.frontend_origin
        or not nonce
        or not secrets.compare_digest(
            req.headers.get("x-csrf-token", "").encode(),
            digest("csrf:" + nonce).encode(),
        )
    ):
        fail("Session changed or cookies blocked. Refresh and try again.", 403)


def session_user(db, cookie_value):
    return db.execute(
        select(User, LoginSession)
        .join(LoginSession)
        .where(
            LoginSession.digest == digest(cookie_value),
            LoginSession.expires > now(),
            User.status == "active",
        )
    ).first()


def current(req: Request, db: DB):
    row = session_user(db, req.cookies.get(COOKIE, ""))
    if not row:
        fail("Sign in to continue.", 401)
    req.state.sid = row[1].id
    return row[0]


Me = Annotated[User, Depends(current)]


def require_admin(me: Me):
    if me.role != "admin":
        fail("Administrator access required", 403)
    return me


Admin = Annotated[User, Depends(require_admin)]


def limit(db, req, action, identifier, maximum):
    # One worker. Persist attempts independently of any subsequent validation failure.
    keys = [
        (digest("ip:" + req.client.host), maximum * 5),
        (digest("account:" + identifier), maximum),
    ]
    for key, n in keys:
        db.execute(select(func.pg_advisory_xact_lock(int(key[:15], 16))))
        count = db.scalar(
            select(func.count())
            .select_from(Audit)
            .where(
                Audit.event == action,
                Audit.fingerprint == key,
                Audit.created_at > now() - timedelta(minutes=15),
            )
        )
        if count >= n:
            fail("Too many attempts. Try again in 15 minutes.", 429)
        db.add(Audit(event=action, fingerprint=key))
    db.commit()
