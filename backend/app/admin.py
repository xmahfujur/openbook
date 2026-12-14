from typing import Literal
from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import select

from .auth import revoke_all
from .community import values
from .config import settings
from .db import Session
from .models import Attachment, Audit, Identity, Moderation, Post, Report, User
from .security import DB, Admin, fail, now

router = APIRouter(prefix="/admin")


@router.get("")
def dashboard(db: DB, me: Admin, q: str = "", offset: int = 0):
    users = db.scalars(
        select(User)
        .where(User.username.contains(q.lower(), autoescape=True))
        .order_by(User.username)
        .offset(max(0, offset))
        .limit(40)
    )
    reports = db.execute(
        select(Report, User, Post)
        .join(User, User.id == Report.subject)
        .outerjoin(Post, Post.id == Report.post_id)
        .where(~Report.resolved)
        .order_by(Report.created_at)
        .limit(40)
    ).all()
    return dict(
        users=[values(u, "id username role status") for u in users],
        reports=[
            dict(
                username=u.username,
                body=p.body if p else None,
                images=list(
                    db.scalars(
                        select(Attachment.asset_id).where(Attachment.post_id == p.id)
                    )
                )
                if p
                else [],
                **values(r, "id subject reason post_id"),
            )
            for r, u, p in reports
        ],
        history=[
            values(m, "admin subject action post_id created_at")
            for m in db.scalars(
                select(Moderation).order_by(Moderation.created_at.desc()).limit(50)
            )
        ],
        audit=[
            values(a, "actor event created_at")
            for a in db.scalars(
                select(Audit).order_by(Audit.created_at.desc()).limit(50)
            )
        ],
    )


@router.post("/{action}/{uid}")
def moderate(
    action: Literal["suspend", "restore", "remove", "resolve"],
    uid: UUID,
    db: DB,
    me: Admin,
):
    pid = None
    if action in ("remove", "resolve"):
        report = db.get(Report, uid, with_for_update=True)
        if not report or report.resolved:
            fail()
        pid = report.post_id
        if action == "remove":
            if not pid:
                fail()
            db.get(Post, pid).deleted_at = now()
        report.resolved = True
        subject = report.subject
    else:
        user = db.get(User, uid, with_for_update=True)
        if (
            not user
            or user.role == "admin"
            or user.status != ("active" if action == "suspend" else "suspended")
        ):
            fail("Operation unavailable.", 409)
        subject = user.id
        user.status = "suspended" if action == "suspend" else "active"
        revoke_all(db, user.id)
    db.add(Moderation(admin=me.id, subject=subject, action=action, post_id=pid))
    db.add(Audit(actor=me.id, event="moderation." + action))
    db.commit()


def bootstrap():
    if not settings.admin_email:
        raise SystemExit("Set ADMIN_EMAIL to a verified account")
    with Session.begin() as db:
        user = db.scalar(
            select(User)
            .join(Identity)
            .where(
                Identity.email == settings.admin_email.strip().lower(),
                Identity.verified,
                User.status == "active",
            )
        )
        if not user:
            raise SystemExit("Active verified account required")
        if user.role != "admin":
            user.role = "admin"
            revoke_all(db, user.id)
            db.add(Audit(actor=user.id, event="admin.granted"))


if __name__ == "__main__":
    bootstrap()
