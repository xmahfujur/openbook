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
from .models import Audit, FeaturePause, Identity, LoginSession, User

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


def console_request(req: Request):
    if req.headers.get("origin") != settings.office_origin:
        return False
    return req.url.path.startswith(
        ("/api/v1/office/", "/api/v1/admin/")
    ) or req.url.path in ("/api/v1/auth/login", "/api/v1/auth/logout")


def guard(req: Request):
    if req.method in ("GET", "OPTIONS", "HEAD"):
        return
    nonce = req.cookies.get(COOKIE) or req.cookies.get(NONCE)
    if (
        (
            req.headers.get("origin") != settings.frontend_origin
            and not console_request(req)
        )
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
    if not staff_role(row[0]) and db.get(FeaturePause, "site"):
        fail("OpenBook is undergoing maintenance. Please try again shortly.", 503)
    req.state.sid = row[1].id
    return row[0]


Me = Annotated[User, Depends(current)]


def staff_role(user):
    return "owner" if user.role == "admin" else user.staff_role


def staff(me: Me, db: DB):
    if (
        not staff_role(me)
        or me.official
        or not db.scalar(select(Identity.verified).where(Identity.user_id == me.id))
    ):
        fail("Team access required.", 403)
    return me


Staff = Annotated[User, Depends(staff)]


def permission(*roles):
    def check(me: Staff):
        if staff_role(me) not in ("owner", *roles):
            fail("This role does not have permission.", 403)
        return me

    return check


Moderator = Annotated[User, Depends(permission("moderator", "manager"))]
Publisher = Annotated[User, Depends(permission("publisher", "manager"))]
Owner = Annotated[User, Depends(permission())]


def enabled(db, feature):
    if db.get(FeaturePause, feature):
        fail(
            "OpenBook has temporarily paused " + feature + ". Please try again later.",
            503,
        )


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


def released(db, feature, uid):
    from .models import Rollout

    r = db.get(Rollout, feature)
    return (
        not r
        or int(digest("release:" + feature + ":" + str(uid))[:8], 16) % 100 < r.percent
    )


def available_to(db, feature, user):
    enabled(db, feature)
    if not staff_role(user) and not released(db, feature, user.id):
        fail("This feature is rolling out gradually. Please check back later.", 403)
