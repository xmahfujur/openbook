"""Member controls, profile collections and first-party recommendation signals."""

from datetime import date, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Request
from pydantic import Field, HttpUrl
from sqlalchemy import delete, func, or_, select
from sqlalchemy.dialects.postgresql import insert

from .access import active, allowed, blocked, friends, visible
from .auth import Confirm, Input, confirm
from .community import find, values
from .models import (
    Attachment,
    Attention,
    Board,
    Comment,
    Daily,
    FeedPreferences,
    Follow,
    Friendship,
    Identity,
    Letter,
    Limited,
    LoginSession,
    Message,
    Notice,
    Portrait,
    Post,
    Privacy,
    Profile,
    Reaction,
    Saved,
    Story,
    Supervision,
    User,
)
from .security import DB, Me, fail, now

router = APIRouter()


def moderate(db, me, text, model=None, owner=None):
    if owner and owner != me.id:
        p = db.get(Portrait, owner)
        if db.get(Limited, (owner, me.id)) or (
            p and any(w.casefold() in text.casefold() for w in p.filters)
        ):
            fail("The author's interaction settings prevent this comment.", 403)
    if not text.strip():
        return
    repeated = (
        model is not None
        and len(text) > 12
        and db.scalar(
            select(func.count())
            .select_from(model)
            .where(
                model.author == me.id,
                model.body == text.strip(),
                model.created_at > now() - timedelta(minutes=10),
            )
        )
        >= 3
    )
    if repeated or text.lower().count("http") >= 7:
        if not db.scalar(
            select(Notice.id).where(
                Notice.recipient == me.id,
                Notice.kind == "spam",
                Notice.created_at > now() - timedelta(hours=1),
            )
        ):
            db.add(
                Notice(
                    recipient=me.id,
                    kind="spam",
                    body="Automatic moderation stopped repeated content or excessive links. You can appeal this warning.",
                )
            )
            db.commit()
        fail("Please remove repeated content or excessive links.", 429)


class Look(Input):
    seconds: int = Field(ge=0, le=60)
    slides: int = Field(ge=0, le=10)
    campaign: UUID | None = None
    click: bool = False


@router.post("/attention/{pid}")
def attention(pid: UUID, data: Look, db: DB, me: Me):
    prefs = db.get(Portrait, me.id)
    if prefs and not prefs.measure:
        return
    if not db.scalar(
        select(Post.id).where(Post.id == pid, Post.author != me.id, visible(me.id))
    ):
        return
    if data.campaign and not db.scalar(
        select(Board.id).where(
            Board.id == data.campaign,
            Board.post_id == pid,
            Board.kind == "ads",
            Board.state == "active",
            Board.starts > now(),
        )
    ):
        return
    db.execute(
        insert(Attention)
        .values(
            user_id=me.id,
            post_id=pid,
            dwell=data.seconds,
            slides=data.slides,
            campaign=data.campaign,
            clicks=data.click,
        )
        .on_conflict_do_update(
            index_elements=["user_id", "post_id"],
            set_=dict(
                dwell=func.greatest(Attention.dwell, data.seconds),
                slides=func.greatest(Attention.slides, data.slides),
                clicks=Attention.clicks | data.click,
                campaign=data.campaign or Attention.campaign,
                updated_at=now(),
            ),
        )
    )
    db.commit()


class Album(Input):
    title: str = Field(min_length=1, max_length=64)
    posts: list[UUID] = Field(max_length=30)


class Intro(Input):
    mode: Literal["Personal", "Professional", "Creator"] = "Personal"
    education: str = Field("", max_length=90)
    workplace: str = Field("", max_length=90)
    relationship: str = Field("", max_length=80)
    headline: str = Field("", max_length=90)
    intro: str = Field("", max_length=320)
    music: HttpUrl | None = None
    support: HttpUrl | None = None
    links: list[HttpUrl] = Field(default_factory=list, max_length=6)
    featured: list[UUID] = Field(default_factory=list, max_length=4)
    albums: list[Album] = Field(default_factory=list, max_length=10)


class Controls(Input):
    hide_counts: bool
    locked: bool
    measure: bool
    filters: list[str] = Field(max_length=50)


def own(db, uid):
    db.execute(insert(Portrait).values(user_id=uid).on_conflict_do_nothing())
    return db.get(Portrait, uid, with_for_update=True)


@router.get("/studio")
def studio(db: DB, me: Me):
    p = db.get(Portrait, me.id)
    rows = db.scalars(
        select(Post)
        .where(Post.author == me.id, visible(me.id))
        .order_by(Post.created_at.desc())
        .limit(120)
    ).all()
    photos = set(
        db.scalars(
            select(Attachment.post_id).where(
                Attachment.post_id.in_([r.id for r in rows])
            )
        )
    )
    return dict(
        data=p.data if p else {},
        controls=values(p, "hide_counts locked measure filters")
        if p
        else dict(hide_counts=False, locked=False, measure=True, filters=[]),
        posts=[
            dict(id=r.id, body=r.body[:60], date=r.created_at, photo=r.id in photos)
            for r in rows
        ],
        stories=[
            dict(id=s.id, caption=s.caption, photo=bool(s.object_key))
            for s in db.scalars(
                select(Story).where(
                    Story.author == me.id,
                    Story.expires > now(),
                    Story.source_id.is_(None),
                    Story.circle_id.is_(None),
                )
            )
        ],
    )


@router.put("/studio")
def customize(data: Intro, db: DB, me: Me):
    ids = set(data.featured + [i for a in data.albums for i in a.posts])
    if ids - set(
        db.scalars(
            select(Post.id).where(
                Post.author == me.id, Post.id.in_(ids), Post.deleted_at.is_(None)
            )
        )
    ):
        fail("Choose your own posts.", 400)
    p = own(db, me.id)
    p.data = {
        **data.model_dump(mode="json"),
        "highlights": p.data.get("highlights", []),
    }
    db.commit()


@router.put("/studio/privacy")
def privacy(data: Controls, db: DB, me: Me):
    p = own(db, me.id)
    p.hide_counts, p.locked, p.measure = data.hide_counts, data.locked, data.measure
    p.filters = [s.strip()[:60] for s in data.filters if s.strip()]
    if not p.measure:
        db.execute(delete(Attention).where(Attention.user_id == me.id))
    db.commit()


@router.post("/studio/highlights/{sid}")
def highlight(sid: UUID, me: Me, db: DB, req: Request):
    from io import BytesIO

    from fastapi import UploadFile

    from .media import serve_image, store_upload

    s = db.get(Story, sid)
    if (
        not s
        or s.author != me.id
        or s.source_id
        or s.circle_id
        or (s.expires <= now() and not s.archive)
    ):
        fail()
    asset = None
    if s.object_key:
        raw = serve_image(s.object_key, s.provider_url).body
        asset = str(store_upload(UploadFile(BytesIO(raw)), req, db, me.id, me.id)["id"])
    p = own(db, me.id)
    saved = p.data.get("highlights", [])
    if len(saved) >= 12 or any(h["id"] == str(sid) for h in saved):
        fail("Already featured or highlights full.", 409)
    p.data = {
        **p.data,
        "highlights": [
            dict(id=str(sid), image=asset, caption=s.caption, audience=s.audience),
            *saved,
        ],
    }
    db.commit()


@router.delete("/studio/highlights/{sid}")
def unhighlight(sid: UUID, me: Me, db: DB):
    p = own(db, me.id)
    p.data = {
        **p.data,
        "highlights": [h for h in p.data.get("highlights", []) if h["id"] != str(sid)],
    }
    db.commit()


def extras(db, me, uid):
    p = db.get(Portrait, uid)
    if not p or not db.scalar(
        select(Privacy.user_id).where(
            Privacy.user_id == uid, allowed(me, uid, Privacy.visibility)
        )
    ):
        return {}
    friend = db.get(Friendship, tuple(sorted([me, uid])))
    return {
        **p.data,
        "highlights": [
            h
            for h in p.data.get("highlights", [])
            if uid == me
            or h["audience"] == "public"
            or friend
            and h["audience"] == "friends"
        ],
    }


@router.get("/showcase/{username}")
def showcase(username: str, db: DB, me: Me):
    uid = find(db, me, username).id
    data = extras(db, me.id, uid)
    ids = set(
        data.get("featured", [])
        + [v for a in data.get("albums", []) for v in a["posts"]]
    )
    items = {
        str(p.id): dict(body=p.body[:120], images=[])
        for p in db.scalars(
            select(Post).where(
                Post.id.in_([UUID(i) for i in ids]), Post.author == uid, visible(me.id)
            )
        )
    }
    for row in db.scalars(
        select(Attachment)
        .where(Attachment.post_id.in_([UUID(i) for i in items]))
        .order_by(Attachment.position)
    ):
        items[str(row.post_id)]["images"].append(row.asset_id)
    if data:
        data["featured"] = [v for v in data.get("featured", []) if v in items]
        data["albums"] = [
            dict(title=a["title"], posts=[v for v in a["posts"] if v in items])
            for a in data.get("albums", [])
            if any(v in items for v in a["posts"])
        ]
    mutual = []
    if uid != me.id and db.scalar(
        select(Privacy.user_id).where(
            Privacy.user_id == uid, allowed(me.id, uid, Privacy.friends)
        )
    ):
        mutual = list(
            db.scalars(
                select(User.username)
                .join(Privacy)
                .where(
                    friends(me.id, User.id),
                    friends(uid, User.id),
                    User.status == "active",
                    ~blocked(me.id, User.id),
                    allowed(me.id, User.id, Privacy.friends),
                )
                .limit(20)
            )
        )
    return dict(
        data=data,
        items=items,
        mutual=mutual,
        restricted=bool(db.get(Limited, (me.id, uid))),
    )


@router.put("/limit/{username}")
def restrict(username: str, on: bool, db: DB, me: Me):
    uid = find(db, me, username).id
    if uid == me.id:
        fail()
    if on:
        db.execute(
            insert(Limited).values(source=me.id, target=uid).on_conflict_do_nothing()
        )
    else:
        db.execute(
            delete(Limited).where(Limited.source == me.id, Limited.target == uid)
        )
    db.commit()


def age(b):
    d = date.today()
    return d.year - b.year - ((d.month, d.day) < (b.month, b.day))


@router.get("/family")
def family(db: DB, me: Me):
    teen = age(db.get(Profile, me.id).birthday) < 18
    links = []
    for s in db.scalars(
        select(Supervision).where(
            or_(Supervision.child == me.id, Supervision.adult == me.id),
            ~blocked(Supervision.child, Supervision.adult),
            active(Supervision.child),
            active(Supervision.adult),
        )
    ):
        if age(db.get(Profile, s.child).birthday) >= 18:
            continue
        pulse = db.get(Daily, (s.child, now().date()))
        links.append(
            dict(
                name=db.get(User, s.adult if teen else s.child).username,
                accepted=s.accepted,
                minutes=s.minutes,
                usage=pulse.pulses if pulse and s.accepted else 0,
            )
        )
    return dict(teen=teen, links=links)


@router.put("/family/{username}")
def supervise(
    username: str,
    action: Literal["invite", "accept", "end", "limit"],
    db: DB,
    me: Me,
    minutes: int = 60,
):
    uid = find(db, me, username).id
    teen = age(db.get(Profile, me.id).birthday) < 18
    child, adult = (me.id, uid) if teen else (uid, me.id)
    if (
        age(db.get(Profile, child).birthday) >= 18
        or age(db.get(Profile, adult).birthday) < 18
    ):
        fail()
    s = db.get(Supervision, child, with_for_update=True)
    if (
        teen
        and action == "invite"
        and not s
        and db.scalar(select(friends(child, adult)))
    ):
        db.add(Supervision(child=child, adult=adult))
    elif not s or s.adult != adult:
        fail()
    elif action == "end":
        db.delete(s)
    elif action == "accept" and not teen:
        s.accepted = True
    elif action == "limit" and not teen and s.accepted and 5 <= minutes <= 480:
        s.minutes = minutes
    else:
        fail()
    db.commit()


@router.post("/export")
def export(data: Confirm, req: Request, db: DB, me: Me):
    confirm(db, me, data.password, req)
    uid = me.id
    result = {}
    for model, column, keys in [
        (User, User.id, "id username created_at"),
        (Identity, Identity.user_id, "email verified"),
        (
            Profile,
            Profile.user_id,
            "first_name last_name birthday mobile gender bio location website avatar cover",
        ),
        (Privacy, Privacy.user_id, "audience requests friends visibility discoverable"),
        (Portrait, Portrait.user_id, "data filters locked measure hide_counts"),
        (FeedPreferences, FeedPreferences.user_id, "topics mix"),
        (Post, Post.author, "id body audience created_at deleted_at"),
        (Comment, Comment.author, "post_id body created_at"),
        (Reaction, Reaction.user_id, "post_id kind"),
        (Saved, Saved.user_id, "post_id"),
        (Follow, Follow.source, "target"),
        (Message, Message.source, "body target created_at"),
        (Letter, Letter.source, "room envelope created_at"),
        (Story, Story.author, "caption created_at"),
        (Board, Board.owner, "kind title details"),
        (Attention, Attention.user_id, "post_id dwell slides"),
        (LoginSession, LoginSession.user_id, "device expires"),
    ]:
        q = select(model).where(column == uid)
        if model is Letter:
            q = q.where(or_(Letter.expires == None, Letter.expires > now()))
        if model is Post:
            q = q.where(Post.deleted_at == None)
        if model is Story:
            q = q.where(Story.expires > now())
        result[model.__tablename__] = [values(r, keys) for r in db.scalars(q)]
    return result
