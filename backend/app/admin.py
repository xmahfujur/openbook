from typing import Literal
from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import func, or_, select

from .access import count, visible
from .auth import revoke_all
from .community import values
from .config import settings
from .db import Session
from .feed import discussion
from .models import (
    Attachment,
    Audit,
    Comment,
    Identity,
    Moderation,
    Post,
    Profile,
    Report,
    Story,
    User,
)
from .profile_media import delete_post
from .security import DB, Moderator, fail, staff_role
from .stories import available
from .stories import remove as remove_story

router = APIRouter(prefix="/admin")


@router.get("")
def dashboard(db: DB, me: Moderator, q: str = "", offset: int = 0):
    users = db.execute(
        select(User, Profile)
        .join(Profile)
        .where(
            or_(
                *(
                    func.lower(c).contains(
                        q.strip().lstrip("@").lower(), autoescape=True
                    )
                    for c in (
                        User.username,
                        Profile.first_name + " " + Profile.last_name,
                    )
                )
            )
        )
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
    attachments = {}
    ids = [p.id for _, _, p in reports if p]
    if ids:
        for pid, aid in db.execute(
            select(Attachment.post_id, Attachment.asset_id)
            .where(Attachment.post_id.in_(ids))
            .order_by(Attachment.position)
        ):
            attachments.setdefault(pid, []).append(aid)
    return dict(
        stats=dict(
            members=count(db, User, User.status == "active"),
            verified=count(db, User, User.status == "active", User.blue_badge),
            suspended=count(db, User, User.status == "suspended"),
            posts=count(db, Post, Post.deleted_at.is_(None)),
            comments=count(
                db,
                Comment,
                Comment.post_id.in_(select(Post.id).where(Post.deleted_at.is_(None))),
            ),
            stories=count(db, Story, Story.expires > func.now()),
            reports=count(db, Report, ~Report.resolved),
        ),
        users=[
            dict(
                **values(u, "id username role status"),
                name=f"{p.first_name} {p.last_name}",
                verified=u.blue_badge,
                official=u.official,
                staff_role=staff_role(u),
            )
            for u, p in users
        ],
        reports=[
            dict(
                username=u.username,
                body=p.body if p else None,
                images=attachments.get(r.post_id, []),
                **values(r, "id subject reason post_id"),
            )
            for r, u, p in reports
        ],
        history=[
            values(m, "admin subject action post_id created_at")
            for m in db.scalars(
                select(Moderation).order_by(Moderation.created_at.desc()).limit(50)
            )
        ]
        if staff_role(me) in ("owner", "manager")
        else [],
        audit=[
            values(a, "actor event created_at")
            for a in db.scalars(
                select(Audit)
                .where(Audit.actor.is_not(None))
                .order_by(Audit.created_at.desc())
                .limit(50)
            )
        ]
        if me.role == "admin"
        else [],
    )


ContentKind = Literal["post", "comment", "story"]


def public_content(kind, viewer):
    if kind == "story":
        return Story, select(Story).where(Story.audience == "public", available(viewer))
    public = (Post.audience == "public", visible(viewer))
    if kind == "comment":
        return Comment, select(Comment).join(Post, Comment.post_id == Post.id).where(
            *public, discussion(viewer)
        )
    return Post, select(Post).where(*public)


@router.get("/content")
def content(kind: ContentKind, db: DB, me: Moderator, q: str = "", offset: int = 0):
    model, stmt = public_content(kind, me.id)
    body = Story.caption if kind == "story" else model.body
    term = q.strip().lstrip("@").lower()
    rows = db.execute(
        stmt.add_columns(User.username)
        .join(User, User.id == model.author)
        .where(
            or_(
                User.username.contains(term, autoescape=True),
                func.lower(body).contains(term, autoescape=True),
            )
        )
        .order_by(model.created_at.desc(), model.id.desc())
        .offset(max(0, offset))
        .limit(40)
    ).all()
    images = {}
    if kind == "post" and rows:
        for pid, aid in db.execute(
            select(Attachment.post_id, Attachment.asset_id)
            .where(Attachment.post_id.in_([p.id for p, _ in rows]))
            .order_by(Attachment.position)
        ):
            images.setdefault(pid, []).append(aid)
    return [
        dict(
            id=r.id,
            username=name,
            created_at=r.created_at,
            body=r.caption if kind == "story" else r.body,
            images=images.get(r.id, [])
            if kind == "post"
            else ([r.image] if kind == "comment" and r.image else []),
            photo=bool(kind == "story" and r.object_key),
            post_id=r.post_id
            if kind == "comment"
            else (r.id if kind == "post" else None),
        )
        for r, name in rows
    ]


@router.delete("/content/{kind}/{uid}")
def remove_content(kind: ContentKind, uid: UUID, db: DB, me: Moderator):
    model, stmt = public_content(kind, me.id)
    row = db.scalar(stmt.where(model.id == uid).with_for_update(of=model))
    if not row:
        fail()
    pid = None
    if kind == "post":
        delete_post(db, row)
        pid = uid
    elif kind == "story":
        remove_story(db, row)
    else:
        pid = row.post_id
        db.delete(row)
    record(db, me.id, row.author, "remove_" + kind, pid)


def record(db, admin, subject, action, pid=None):
    db.add(Moderation(admin=admin, subject=subject, action=action, post_id=pid))
    db.add(Audit(actor=admin, event="moderation." + action))
    db.commit()


@router.post("/{action}/{uid}")
def moderate(
    action: Literal["suspend", "restore", "remove", "resolve", "verify", "unverify"],
    uid: UUID,
    db: DB,
    me: Moderator,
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
            delete_post(db, db.get(Post, pid))
        report.resolved = True
        subject = report.subject
    elif action in ("verify", "unverify"):
        user = db.get(User, uid, with_for_update=True)
        if staff_role(me) not in ("owner", "manager"):
            fail("Only managers and the owner can change badges.", 403)
        if (
            not user
            or user.official
            or (staff_role(user) and me.role != "admin")
            or (
                action == "verify"
                and (user.status != "active" or not db.get(Identity, uid).verified)
            )
        ):
            fail("An active account with a confirmed email is required.", 409)
        subject = user.id
        user.blue_badge = action == "verify"
    else:
        user = db.get(User, uid, with_for_update=True)
        if (
            not user
            or staff_role(user)
            or user.official
            or user.status != ("active" if action == "suspend" else "suspended")
        ):
            fail("Operation unavailable.", 409)
        subject = user.id
        user.status = "suspended" if action == "suspend" else "active"
        revoke_all(db, user.id)
    record(db, me.id, subject, action, pid)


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
