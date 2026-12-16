"""Staff workspace. Personal credentials are never issued to platform profiles."""

from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request, UploadFile
from pydantic import AwareDatetime, Field
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert

from .access import count
from .admin import record
from .auth import Confirm, Handle, Input, Name, confirm, revoke_all
from .community import ProfileDetails, values
from .config import settings
from .media import store_upload
from .models import (
    Asset,
    Attachment,
    Audit,
    Comment,
    FeaturePause,
    Follow,
    Identity,
    LoginSession,
    Moderation,
    Post,
    Preferences,
    Privacy,
    Profile,
    Reaction,
    Rollout,
    Report,
    Story,
    User,
)
from .posts import validate_images
from .profile_media import delete_post
from .security import (
    DB,
    Owner,
    Publisher,
    Staff,
    enabled,
    fail,
    now,
    permission,
    staff_role,
)

router = APIRouter(prefix="/office")
Manager = Annotated[User, Depends(permission("manager"))]
Engineer = Annotated[User, Depends(permission("developer"))]
Feature = Literal[
    "registration",
    "posting",
    "comments",
    "messaging",
    "stories",
    "uploads",
    "promotions",
    "site",
    "groups",
    "pages",
    "market",
    "events",
    "jobs",
    "live",
    "ads",
]


def member(u, p):
    return {
        **values(u, "id username status"),
        "name": f"{p.first_name} {p.last_name}".strip(),
        "role": staff_role(u),
        "avatar": p.avatar,
    }


@router.get("/overview")
def overview(db: DB, me: Staff):
    stamp = now()
    today = stamp.replace(hour=0, minute=0, second=0, microsecond=0)
    start = today - timedelta(days=13)
    live = (Post.deleted_at.is_(None), Post.created_at <= stamp, ~Post.profile_only)
    people = (~User.official, User.status == "active")

    def series(model, *rules):
        day = func.date(func.timezone("UTC", model.created_at))
        return dict(
            db.execute(
                select(day, func.count())
                .where(*rules, model.created_at >= start)
                .group_by(day)
            ).all()
        )

    posts = series(Post, *live)
    users = series(User, *people)
    days = [(start + timedelta(days=i)).date() for i in range(14)]
    return {
        "me": member(me, db.get(Profile, me.id)),
        "origin": settings.frontend_origin,
        "stats": {
            "members": count(db, User, *people),
            "posts": count(db, Post, *live),
            "stories": count(db, Story, Story.expires > stamp),
            "reports": count(db, Report, ~Report.resolved),
            "comments": count(
                db, Comment, Comment.post_id.in_(select(Post.id).where(*live))
            ),
            "verified": count(db, User, *people, User.blue_badge),
            "suspended": count(db, User, ~User.official, User.status == "suspended"),
            "profiles": count(db, User, User.official),
            "sessions": count(db, LoginSession, LoginSession.expires > stamp),
        },
        "activity": [
            {"day": d, "members": users.get(d, 0), "posts": posts.get(d, 0)}
            for d in days
        ],
        "paused": list(db.scalars(select(FeaturePause.feature))),
        "rollouts": {r.feature: r.percent for r in db.scalars(select(Rollout))},
        "services": {
            "Database": True,
            "Image storage": settings.media,
            "Email delivery": settings.mail,
        },
        "updated": stamp,
    }


@router.get("/team")
def team(db: DB, me: Owner, q: str = ""):
    query = (
        select(User, Profile)
        .join(Profile)
        .join(Identity)
        .where(~User.official, Identity.verified)
    )
    term = q.strip().lower().lstrip("@")
    if term:
        query = query.where(
            User.status == "active", User.username.contains(term, autoescape=True)
        ).limit(20)
    else:
        query = query.where(or_(User.role == "admin", User.staff_role.is_not(None)))
    return [member(u, p) for u, p in db.execute(query.order_by(User.username))]


class Grant(Confirm):
    role: Literal["manager", "moderator", "publisher", "developer"] | None


@router.put("/team/{uid}")
def access(uid: UUID, data: Grant, req: Request, db: DB, me: Owner):
    confirm(db, me, data.password, req)
    user = db.scalar(select(User).where(User.id == uid).with_for_update())
    if not user or user.official or user.role == "admin" or user.id == me.id:
        fail("This account cannot be delegated.", 409)
    if data.role and (
        user.status != "active"
        or not db.scalar(select(Identity.verified).where(Identity.user_id == uid))
    ):
        fail("Choose an active member with a confirmed email.", 409)
    if user.staff_role == data.role:
        fail("This member already has that access level.", 409)
    user.staff_role = data.role
    revoke_all(db, uid)
    record(db, me.id, uid, "access_" + (data.role or "revoked"))


class Switch(Confirm):
    paused: bool


@router.put("/features/{feature}")
def toggle(feature: Feature, data: Switch, req: Request, db: DB, me: Engineer):
    confirm(db, me, data.password, req)
    if data.paused:
        db.execute(
            insert(FeaturePause)
            .values(feature=feature, actor=me.id)
            .on_conflict_do_nothing()
        )
    else:
        db.query(FeaturePause).filter_by(feature=feature).delete()
    record(db, me.id, me.id, ("pause_" if data.paused else "resume_") + feature)


@router.get("/audit")
def audit(db: DB, me: Owner, offset: int = 0):
    rows = db.execute(
        select(Audit, User.username)
        .join(User, User.id == Audit.actor)
        .order_by(Audit.created_at.desc())
        .offset(max(0, offset))
        .limit(50)
    )
    return [{"by": name, **values(entry, "event created_at")} for entry, name in rows]


@router.get("/history")
def history(db: DB, me: Manager, offset: int = 0):
    rows = list(
        db.scalars(
            select(Moderation)
            .order_by(Moderation.created_at.desc())
            .offset(max(0, offset))
            .limit(50)
        )
    )
    ids = {uid for row in rows for uid in (row.admin, row.subject) if uid}
    names = dict(
        db.execute(select(User.id, User.username).where(User.id.in_(ids))).all()
    )
    return [
        {
            **values(row, "action created_at post_id"),
            "by": names.get(row.admin),
            "target": names.get(row.subject),
        }
        for row in rows
    ]


def add_page(db, username, name, bio):
    if db.scalar(select(User.id).where(User.username == username)):
        fail("That handle is already in use.", 409)
    page = User(username=username, status="active", official=True, blue_badge=True)
    db.add(page)
    db.flush()
    db.add_all(
        [
            Profile(
                user_id=page.id,
                first_name=name,
                last_name="",
                birthday=now().date(),
                bio=bio,
            ),
            Privacy(
                user_id=page.id,
                audience="public",
                requests="private",
                friends="private",
            ),
            Preferences(user_id=page.id, in_app=False, email=False),
        ]
    )
    return page


def provision(db):
    page = db.scalar(select(User).where(User.username == "openbook"))
    if page and not page.official:
        raise ValueError("The handle belongs to a personal account. No changes made.")
    if not page:
        page = add_page(
            db,
            "openbook",
            "OpenBook",
            "Official updates, new features and news from the OpenBook team.",
        )
        db.add(Audit(event="official.created"))
        db.commit()
    return page


def managed(db, uid):
    page = db.scalar(
        select(User).where(User.official, User.id == uid).with_for_update()
    )
    if not page:
        fail()
    return page


@router.get("/pages")
def pages(db: DB, me: Publisher):
    followers = (
        select(func.count())
        .select_from(Follow)
        .where(Follow.target == User.id)
        .scalar_subquery()
    )
    posts = (
        select(func.count())
        .select_from(Post)
        .where(
            Post.author == User.id,
            Post.deleted_at.is_(None),
            Post.created_at <= func.now(),
        )
        .scalar_subquery()
    )
    return [
        {**member(u, p), **values(p, "bio website cover"), "followers": f, "posts": n}
        for u, p, f, n in db.execute(
            select(User, Profile, followers, posts)
            .join(Profile)
            .where(User.official)
            .order_by(User.username)
        )
    ]


class NewPage(Input):
    handle: Handle
    name: Name
    bio: str = Field("", max_length=300)


@router.post("/pages", status_code=201)
def create_page(data: NewPage, db: DB, me: Manager):
    if len(data.handle) > 21:
        fail("Use 3 to 21 characters after openbook_.", 422)
    page = add_page(db, "openbook_" + data.handle, data.name, data.bio)
    record(db, me.id, page.id, "create_profile")
    return {"id": page.id}


class PageEdit(ProfileDetails):
    name: Name
    avatar: UUID | None = None
    cover: UUID | None = None


@router.put("/pages/{uid}")
def edit_page(uid: UUID, data: PageEdit, db: DB, me: Manager):
    page = managed(db, uid)
    p = db.get(Profile, uid)
    p.first_name = "OpenBook" if page.username == "openbook" else data.name
    for k, v in data.model_dump(exclude={"name"}, exclude_unset=True).items():
        if (
            k in ("avatar", "cover")
            and v
            and not db.scalar(select(Asset.id).where(Asset.id == v, Asset.owner == uid))
        ):
            fail()
        setattr(p, k, v)
    record(db, me.id, uid, "edit_profile")


@router.post("/pages/{uid}/media")
def upload(uid: UUID, file: UploadFile, req: Request, db: DB, me: Publisher):
    managed(db, uid)
    return store_upload(file, req, db, me.id, uid)


class Announcement(Input):
    body: str = Field(max_length=5000)
    images: list[UUID] = Field(default_factory=list, max_length=6)
    publish_at: AwareDatetime | None = None
    days: int = Field(0, ge=0, le=90)
    ai_label: bool = False
    comments: bool = True


@router.post("/pages/{uid}/posts", status_code=201)
def publish(uid: UUID, data: Announcement, db: DB, me: Publisher):
    managed(db, uid)
    if not data.body.strip() and not data.images:
        fail("Write an update or choose a photo.", 422)
    if data.publish_at and data.publish_at <= now():
        fail("Choose a future time.", 422)
    if data.days:
        enabled(db, "promotions")
    stamp = data.publish_at or now()
    validate_images(db, uid, data.images)
    p = Post(
        author=uid,
        body=data.body.strip(),
        created_at=stamp,
        audience="public",
        ai_label=data.ai_label,
        comment_scope="everyone" if data.comments else "off",
        sponsor_until=stamp + timedelta(days=data.days) if data.days else None,
    )
    db.add(p)
    db.flush()
    for i, aid in enumerate(data.images):
        db.add(Attachment(post_id=p.id, asset_id=aid, position=str(i)))
    record(db, me.id, uid, "sponsor" if data.days else "publish", p.id)
    return {"id": p.id}


@router.get("/posts")
def library(
    db: DB,
    me: Publisher,
    sponsored: bool = False,
    offset: int = 0,
    author: UUID | None = None,
):
    def total(model):
        return (
            select(func.count())
            .select_from(model)
            .where(model.post_id == Post.id)
            .scalar_subquery()
        )

    stmt = (
        select(Post, User.username, total(Reaction), total(Comment), total(Attachment))
        .join(User, User.id == Post.author)
        .where(User.official, Post.deleted_at.is_(None))
    )
    if author:
        stmt = stmt.where(Post.author == author)
    if sponsored:
        stmt = stmt.where(Post.sponsor_until.is_not(None))
    return [
        {
            **values(p, "id author body created_at sponsor_until sponsor_paused"),
            "username": name,
            "reactions": r,
            "comments": c,
            "photos": images,
        }
        for p, name, r, c, images in db.execute(
            stmt.order_by(Post.created_at.desc(), Post.id.desc())
            .offset(max(0, offset))
            .limit(40)
        )
    ]


class Revision(Input):
    body: str = Field(max_length=5000)


@router.put("/posts/{pid}/{action}")
def change(
    pid: UUID,
    action: Literal["edit", "remove", "pause", "resume"],
    db: DB,
    me: Publisher,
    data: Revision | None = None,
):
    p = db.scalar(
        select(Post)
        .join(User, Post.author == User.id)
        .where(User.official, Post.deleted_at.is_(None), Post.id == pid)
        .with_for_update(of=Post)
    )
    if not p:
        fail()
    if action == "remove":
        delete_post(db, p)
    elif action == "edit":
        if not data or (
            not data.body.strip()
            and not db.scalar(
                select(Attachment.asset_id).where(Attachment.post_id == pid)
            )
        ):
            fail("Enter a caption.", 422)
        p.body = data.body.strip()
    else:
        if not p.sponsor_until or p.sponsor_until <= now():
            fail("No current promotion.", 409)
        p.sponsor_paused = action == "pause"
    record(db, me.id, p.author, action + "_official_post", pid)


if __name__ == "__main__":
    from .db import Session

    with Session() as session:
        provision(session)


class Percentage(Confirm):
    percent: int = Field(ge=0, le=100)


@router.put("/rollouts/{feature}")
def rollout(
    feature: Literal["groups", "pages", "market", "jobs", "events", "live", "ads"],
    data: Percentage,
    req: Request,
    me: Engineer,
    db: DB,
):
    from .models import Rollout

    confirm(db, me, data.password, req)
    db.merge(Rollout(feature=feature, percent=data.percent))
    record(db, me.id, me.id, f"release_{feature}_{data.percent}")
