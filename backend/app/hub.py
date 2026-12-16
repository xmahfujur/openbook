"""Member-managed communities, listings, campaigns and limited-size live broadcasts."""

from uuid import UUID
from datetime import timedelta
from typing import Literal
from fastapi import APIRouter, Request
from pydantic import Field, HttpUrl, AwareDatetime
from sqlalchemy import select, delete, func
from .access import active, blocked, friends, visible
from .auth import Input
from .community import find, values
from .models import (
    Board,
    Enrollment,
    Bulletin,
    BroadcastSignal,
    User,
    Asset,
    Post,
    Attention,
    Notice,
    Reaction,
    Comment,
)
from .security import DB, Me, limit, fail, enabled, now, available_to
from .studio import moderate

router = APIRouter(prefix="/hub")
Kind = Literal["groups", "pages", "market", "jobs", "events", "live", "ads"]


class New(Input):
    kind: Kind
    title: str = Field(min_length=2, max_length=100)
    details: str = Field("", max_length=1800)
    area: str = Field("", max_length=100)
    private: bool = False
    price: int | None = Field(None, ge=0, le=1000000000)
    link: HttpUrl | None = None
    starts: AwareDatetime | None = None
    image: UUID | None = None
    post_id: UUID | None = None


@router.post("")
def create(data: New, req: Request, me: Me, db: DB):
    available_to(db, data.kind, me)
    enabled(db, "posting")
    limit(db, req, "hub.create", str(me.id), 16)
    moderate(db, me, data.title + " " + data.details)
    if len(data.title.strip()) < 2:
        fail("Enter a title.", 400)
    if data.image and (
        data.private
        or not db.scalar(
            select(Asset.id).where(Asset.id == data.image, Asset.owner == me.id)
        )
    ):
        fail()
    if data.private and data.kind != "groups":
        fail()
    if data.kind == "market" and data.price is None:
        fail("Add a price.", 400)
    if data.kind in ("events", "ads") and (not data.starts or data.starts <= now()):
        fail("Choose a future date.", 400)
    if data.kind == "ads":
        if not data.link or not db.scalar(
            select(Post.id).where(
                Post.id == data.post_id,
                Post.author == me.id,
                Post.audience == "public",
                Post.original == None,
                visible(me.id),
            )
        ):
            fail("Choose your own public original post and add a destination.", 400)
        if db.scalar(
            select(Board.id).where(Board.post_id == data.post_id, Board.kind == "ads")
        ):
            fail("This post already has a campaign.", 409)
    elif data.post_id:
        fail()
    row = Board(
        owner=me.id,
        state="pending"
        if data.kind == "ads"
        else "offline"
        if data.kind == "live"
        else "active",
        **data.model_dump(exclude={"link"}),
        link=str(data.link) if data.link else None,
    )
    db.add(row)
    db.commit()
    return dict(id=row.id)


def permitted(uid):
    return (
        (Board.state == "active")
        & active(Board.owner)
        & ~blocked(uid, Board.owner)
        & ((Board.kind != "ads") | (Board.owner == uid))
        & ((Board.kind != "live") | (Board.updated_at > now() - timedelta(seconds=55)))
    )


def read(db, uid, bid, lock=False):
    stmt = select(Board).where(Board.id == bid, (Board.owner == uid) | permitted(uid))
    b = db.scalar(stmt.with_for_update() if lock else stmt)
    if not b:
        fail()
    available_to(db, b.kind, db.get(User, uid))
    return b


def membership(db, b, uid):
    if uid == b.owner:
        return "owner"
    r = db.get(Enrollment, (b.id, uid))
    return r.state if r else ""


def describe(db, b, uid):
    role = membership(db, b, uid)
    info = values(b, "id kind title private area created_at state")
    if not b.private or role in ("owner", "joined"):
        info.update(values(b, "link details image price starts post_id"))
    return dict(**info, role=role, owner=db.get(User, b.owner).username)


@router.get("")
def directory(
    kind: Kind,
    db: DB,
    me: Me,
    q: str = "",
    mine: bool = False,
    offset: int = 0,
    joined: bool = False,
):
    available_to(db, kind, me)
    stmt = select(Board).where(Board.kind == kind)
    if mine or kind == "ads":
        stmt = stmt.where(Board.owner == me.id)
    else:
        stmt = stmt.where(permitted(me.id))
        if joined:
            stmt = stmt.where(
                Board.id.in_(
                    select(Enrollment.board).where(Enrollment.user_id == me.id)
                )
            )
    if q.strip():
        stmt = stmt.where(
            func.lower(Board.title + " " + Board.area).contains(
                q.strip().lower()[:100], autoescape=True
            )
        )
    return [
        describe(db, b, me.id)
        for b in db.scalars(
            stmt.order_by(Board.created_at.desc()).limit(16).offset(max(0, offset))
        )
    ]


def metrics(db, uid):
    counts = db.execute(
        select(Post.id, Post.body, func.count(Attention.user_id))
        .outerjoin(Attention, Attention.post_id == Post.id)
        .where(Post.author == uid, Post.deleted_at == None, Post.created_at <= now())
        .group_by(Post.id)
        .order_by(Post.created_at.desc())
        .limit(30)
    ).all()
    ids = [k for k, _, _ in counts]

    def totals(model):
        return dict(
            db.execute(
                select(model.post_id, func.count())
                .where(model.post_id.in_(ids))
                .group_by(model.post_id)
            ).all()
        )

    likes = totals(Reaction)
    comments = totals(Comment)
    return [
        dict(
            id=i,
            body=text[:80],
            reach=n,
            reactions=likes.get(i, 0),
            comments=comments.get(i, 0),
        )
        for i, text, n in counts
    ]


@router.get("/analytics")
def analytics(db: DB, me: Me):
    return metrics(db, me.id)


@router.get("/{bid}")
def detail(bid: UUID, db: DB, me: Me):
    b = read(db, me.id, bid)
    d = describe(db, b, me.id)
    if b.private and d["role"] not in ("owner", "joined"):
        return d
    d["entries"] = [
        dict(id=x.id, body=x.body, by=name, at=x.created_at)
        for x, name in db.execute(
            select(Bulletin, User.username)
            .join(User, User.id == Bulletin.author)
            .where(
                Bulletin.board == b.id,
                User.status == "active",
                ~blocked(me.id, User.id),
            )
            .order_by(Bulletin.created_at.desc())
            .limit(60)
        )
    ]
    if b.owner == me.id:
        d["members"] = [
            dict(name=n, state=s)
            for n, s in db.execute(
                select(User.username, Enrollment.state)
                .join(Enrollment, User.id == Enrollment.user_id)
                .where(
                    Enrollment.board == bid,
                    ~blocked(me.id, User.id),
                    User.status == "active",
                )
                .order_by(Enrollment.created_at.desc())
                .limit(150)
            )
        ]
        if b.kind == "ads":
            d["reach"], d["clicks"] = db.execute(
                select(func.count(), func.count().filter(Attention.clicks)).where(
                    Attention.campaign == bid
                )
            ).one()
    return d


class Action(Input):
    action: Literal[
        "join",
        "leave",
        "invite",
        "approve",
        "remove",
        "publish",
        "delete",
        "close",
        "pause",
        "resume",
    ]
    text: str = Field("", max_length=1500)
    name: str = Field("", max_length=30)


@router.post("/{bid}/action")
def action(bid: UUID, data: Action, req: Request, db: DB, me: Me):
    limit(db, req, "hub.action", str(me.id), 100)
    b = read(db, me.id, bid, True)
    a = data.action
    owner = b.owner == me.id
    if a == "close" and owner:
        db.delete(b)
    elif (
        owner
        and b.kind == "ads"
        and a in ("pause", "resume")
        and b.state in ("active", "paused")
    ):
        b.state = "paused" if a == "pause" else "pending"
    elif b.kind == "ads" or b.state != "active":
        fail()
    elif a == "publish":
        enabled(db, "posting")
        if not data.text.strip() or not (
            owner or b.kind == "groups" and membership(db, b, me.id) == "joined"
        ):
            fail()
        moderate(db, me, data.text, Bulletin, b.owner)
        db.add(Bulletin(board=b.id, author=me.id, body=data.text.strip()))
    elif a == "delete":
        try:
            row = db.get(Bulletin, UUID(data.text))
        except ValueError:
            fail()
        if not row or row.board != bid or (not owner and row.author != me.id):
            fail()
        db.delete(row)
    elif a in ("join", "leave") and not owner:
        r = db.get(Enrollment, (bid, me.id))
        if a == "leave":
            if r:
                db.delete(r)
        elif not r:
            db.add(
                Enrollment(
                    board=bid, user_id=me.id, state="pending" if b.private else "joined"
                )
            )
        elif r.state == "invited":
            r.state = "joined"
    elif owner and a in ("invite", "approve", "remove"):
        u = find(db, me, data.name)
        r = db.get(Enrollment, (bid, u.id))
        if a == "remove" and r:
            db.delete(r)
        elif (
            a == "invite"
            and not r
            and b.kind == "events"
            and db.scalar(select(friends(me.id, u.id)))
        ):
            db.add(Enrollment(board=bid, user_id=u.id, state="invited"))
            db.add(
                Notice(
                    actor=me.id,
                    recipient=u.id,
                    kind="invite",
                    body="You are invited to " + b.title + " · " + str(b.id),
                )
            )
        elif a == "approve" and r and r.state == "pending":
            r.state = "joined"
        else:
            fail("Check the username or invitation.", 400)
    else:
        fail()
    db.commit()


class Packet(Input):
    to: str = Field("", max_length=30)
    kind: Literal["watch", "offer", "answer", "poll"]
    sdp: str = Field("", max_length=32000)


@router.post("/{bid}/stream")
def stream(bid: UUID, data: Packet, me: Me, db: DB, req: Request):
    b = read(db, me.id, bid)
    host = b.owner == me.id
    if b.kind != "live" or (not host and b.state != "active"):
        fail()
    if host:
        b.state = "active"
    if host and b.updated_at < now() - timedelta(seconds=12):
        b.updated_at = now()
    if data.kind != "poll":
        limit(db, req, "stream", str(me.id), 60)
        dst = find(db, me, data.to)
        if (
            host != (data.kind == "offer")
            or dst.id == me.id
            or (not host and dst.id != b.owner)
        ):
            fail()
        db.add(
            BroadcastSignal(
                board=bid,
                source=me.id,
                target=dst.id,
                data=dict(kind=data.kind, sdp=data.sdp),
            )
        )
    rows = (
        db.execute(
            delete(BroadcastSignal)
            .where(BroadcastSignal.board == bid, BroadcastSignal.target == me.id)
            .returning(BroadcastSignal)
        )
        .scalars()
        .all()
    )
    db.execute(
        delete(BroadcastSignal).where(
            BroadcastSignal.created_at < now() - timedelta(seconds=45)
        )
    )
    result = [
        dict(**x.data, by=db.get(User, x.source).username)
        for x in rows
        if x.created_at > now() - timedelta(seconds=45)
        and db.scalar(select(active(x.source) & ~blocked(me.id, x.source)))
    ]
    db.commit()
    return result
