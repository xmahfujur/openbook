"""OpenBook personal spaces and discovery."""

import math
import re
from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Query, Request
from pydantic import Field
from sqlalchemy import delete, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError

from .access import active, allowed, blocked, friends, visible
from .auth import Input, Name
from .community import people, values
from .interests import features
from .models import (
    Attachment,
    Circle,
    CircleMember,
    Collaboration,
    FeedPreferences,
    Post,
    Privacy,
    Profile,
    Question,
    User,
    Vault,
    VaultItem,
)
from .ranking import audience_activity
from .security import DB, Me, fail, limit, now

router = APIRouter(prefix="/spaces")


class Mix(Input):
    friends: int = Field(50, ge=0, le=100)
    creators: int = Field(50, ge=0, le=100)
    recommended: int = Field(50, ge=0, le=100)


class Tuning(Input):
    mix: Mix | None = None
    mood: (
        Literal["normal", "calm", "curious", "energized", "creative", "playful"] | None
    ) = None


@router.get("/preferences")
def preferences(db: DB, me: Me):
    p = db.get(FeedPreferences, me.id)
    mood = p and p.mood_until and p.mood_until > now()
    pending = db.scalar(
        select(func.count())
        .select_from(Collaboration)
        .join(Post, Post.id == Collaboration.post_id)
        .where(Collaboration.user_id == me.id, ~Collaboration.accepted, visible(me.id))
    )
    inbox = db.scalar(
        select(func.count())
        .select_from(Question)
        .where(
            Question.target == me.id,
            ~Question.muted,
            Question.answer.is_(None),
            active(Question.sender),
            ~blocked(me.id, Question.sender),
        )
    )
    return {
        "mix": p.mix if p and p.mix else Mix(),
        "mood": p.mood if mood else "normal",
        "until": p.mood_until if mood else None,
        "invites": pending,
        "inbox": inbox,
    }


@router.put("/preferences")
def tune(data: Tuning, db: DB, me: Me):
    changes = {}
    if data.mix:
        changes["mix"] = data.mix.model_dump()
    if data.mood:
        changes.update(
            mood=data.mood,
            mood_until=now() + timedelta(hours=24) if data.mood != "normal" else None,
        )
    if not changes:
        fail("Choose a setting.", 422)
    db.execute(
        insert(FeedPreferences)
        .values(user_id=me.id, **changes)
        .on_conflict_do_update(index_elements=["user_id"], set_=changes)
    )
    db.commit()


@router.get("/circles")
def circles(db: DB, me: Me):
    rows = db.scalars(
        select(Circle).where(Circle.owner == me.id).order_by(Circle.name)
    ).all()
    groups = {c.id: [] for c in rows}
    if groups:
        for cid, uid in db.execute(
            select(CircleMember.circle_id, CircleMember.user_id).where(
                CircleMember.circle_id.in_(groups.keys()),
                friends(me.id, CircleMember.user_id),
                active(CircleMember.user_id),
            )
        ):
            groups[cid].append(uid)
    return [{"id": row.id, "name": row.name, "members": groups[row.id]} for row in rows]


class CircleData(Input):
    id: UUID | None = None
    name: Name
    members: list[UUID] = Field(max_length=250)


def owned(db, uid, cid):
    row = db.scalar(
        select(Circle).where(Circle.id == cid, Circle.owner == uid).with_for_update()
    )
    if not row:
        fail()
    return row


@router.put("/circles")
def save_circle(data: CircleData, db: DB, me: Me):
    ids = set(data.members)
    if (
        ids
        and set(
            db.scalars(
                select(User.id).where(
                    User.id.in_(ids),
                    User.status == "active",
                    friends(me.id, User.id),
                    ~blocked(me.id, User.id),
                )
            )
        )
        != ids
    ):
        fail("Only current friends can join a circle.", 422)
    row = owned(db, me.id, data.id) if data.id else Circle(owner=me.id)
    row.name = data.name
    try:
        db.add(row)
        db.flush()
        db.execute(delete(CircleMember).where(CircleMember.circle_id == row.id))
        db.add_all([CircleMember(circle_id=row.id, user_id=uid) for uid in ids])
        db.commit()
    except IntegrityError:
        fail("Choose a different circle name.", 409)
    return {"id": row.id}


@router.delete("/circles/{cid}")
def remove_circle(cid: UUID, db: DB, me: Me):
    db.delete(owned(db, me.id, cid))
    db.commit()


@router.get("/collab")
def collab(db: DB, me: Me, offset: int = 0):
    pairs = db.execute(
        select(Collaboration, Post)
        .join(Post, Post.id == Collaboration.post_id)
        .where(
            or_(Post.author == me.id, Collaboration.user_id == me.id),
            Post.audience == "public",
            visible(me.id),
            friends(Post.author, Collaboration.user_id),
            active(Collaboration.user_id),
        )
        .order_by(Collaboration.accepted, Collaboration.created_at.desc())
        .offset(max(0, offset))
        .limit(30)
    ).all()
    users = people(db, {uid for c, p in pairs for uid in (p.author, c.user_id)})
    return [
        {
            "post": p.id,
            "guest": users[c.user_id],
            "author": users[p.author],
            "accepted": c.accepted,
            "body": p.body,
        }
        for c, p in pairs
    ]


class Decision(Input):
    action: Literal["accept", "leave", "edit"]
    body: str = Field("", max_length=5000)


@router.put("/collab/{pid}/{uid}")
def decide(pid: UUID, uid: UUID, data: Decision, db: DB, me: Me):
    p = db.scalar(
        select(Post)
        .where(Post.id == pid, visible(me.id), Post.audience == "public")
        .with_for_update()
    )
    row = db.get(Collaboration, (pid, uid), with_for_update=True)
    if not p or not row or me.id not in (p.author, uid):
        fail()
    if data.action == "leave":
        db.delete(row)
    else:
        if me.id != uid or not db.scalar(select(friends(me.id, p.author))):
            fail()
        if data.action == "accept":
            row.accepted = True
        elif row.accepted:
            if not data.body.strip() and not db.scalar(
                select(Attachment.asset_id).where(Attachment.post_id == pid)
            ):
                fail("Enter a caption.", 422)
            p.body = data.body.strip()
        else:
            fail()
    db.commit()


class Toggle(Input):
    enabled: bool


@router.put("/anonymous")
def toggle(data: Toggle, db: DB, me: Me):
    db.get(Profile, me.id).questions = data.enabled
    db.commit()


def can_ask(db, uid, target):
    return db.scalar(
        select(Profile.questions)
        .join(Privacy, Privacy.user_id == Profile.user_id)
        .where(
            Profile.user_id == target,
            active(target),
            ~blocked(uid, target),
            allowed(uid, target, Privacy.visibility),
            ~select(Question.id)
            .where(Question.sender == uid, Question.target == target, Question.muted)
            .exists(),
        )
    )


@router.get("/questions/{uid}")
def questions(uid: UUID, db: DB, me: Me, offset: int = 0):
    own = uid == me.id
    accepts = bool(can_ask(db, me.id, uid))
    if not accepts and not own:
        return {"enabled": False, "items": []}
    stmt = select(Question).where(
        Question.target == uid,
        ~Question.muted,
        active(Question.sender),
        ~blocked(uid, Question.sender),
    )
    if not own:
        stmt = stmt.where(Question.answer.is_not(None))
    rows = db.scalars(
        stmt.order_by(Question.answer.is_not(None), Question.created_at.desc())
        .offset(max(offset, 0))
        .limit(20)
    )
    return {"enabled": accepts, "items": [values(q, "id body answer") for q in rows]}


class Ask(Input):
    body: str = Field(min_length=1, max_length=350)


@router.post("/questions/{uid}")
def ask(uid: UUID, data: Ask, req: Request, db: DB, me: Me):
    limit(db, req, "anonymous.ask", str(me.id), 12)
    if not data.body.strip() or me.id == uid or not can_ask(db, me.id, uid):
        fail("Questions are unavailable.", 403)
    db.add(Question(sender=me.id, target=uid, body=data.body.strip()))
    db.commit()


class Review(Input):
    action: Literal["answer", "remove", "mute"]
    answer: str = Field("", max_length=1200)


@router.put("/review/{qid}")
def moderate(qid: UUID, data: Review, db: DB, me: Me):
    q = db.scalar(
        select(Question)
        .where(Question.id == qid, Question.target == me.id, ~Question.muted)
        .with_for_update()
    )
    if not q:
        fail()
    if data.action == "remove":
        db.delete(q)
    elif data.action == "mute":
        db.execute(
            delete(Question).where(
                Question.target == me.id,
                Question.sender == q.sender,
                Question.id != qid,
            )
        )
        q.muted = True
        q.body = ""
        q.answer = None
    else:
        if not data.answer.strip():
            fail("Enter an answer.", 422)
        q.answer = data.answer.strip()
    db.commit()


def summaries(db, me, rows):
    ids = [p.id for p in rows]
    thumbnails = {}
    if ids:
        for pid, aid in db.execute(
            select(Attachment.post_id, Attachment.asset_id).where(
                Attachment.post_id.in_(ids), Attachment.position == "0"
            )
        ):
            thumbnails[pid] = aid
    authors = people(db, {p.author for p in rows})
    return [
        {
            "id": p.id,
            "author": authors[p.author],
            "created_at": p.created_at,
            "body": p.body[:250],
            "photo": thumbnails.get(p.id),
        }
        for p in rows
    ]


@router.get("/memories")
def memories(
    db: DB,
    me: Me,
    year: int | None = Query(None, ge=1, le=9998),
    month: int | None = Query(None, ge=1, le=12),
    offset: int = 0,
):
    base = (Post.author == me.id, visible(me.id), ~Post.profile_only)
    if not year:
        key = func.to_char(func.timezone("UTC", Post.created_at), "YYYY-MM")
        return [
            {"period": k, "total": n}
            for k, n in db.execute(
                select(key, func.count())
                .where(*base)
                .group_by(key)
                .order_by(key.desc())
            )
        ]
    start = datetime(year, month or 1, 1, tzinfo=UTC)
    end = (
        datetime(year + 1, 1, 1, tzinfo=UTC)
        if not month or month == 12
        else datetime(year, month + 1, 1, tzinfo=UTC)
    )
    return summaries(
        db,
        me.id,
        db.scalars(
            select(Post)
            .where(*base, Post.created_at >= start, Post.created_at < end)
            .order_by(Post.created_at.desc(), Post.id)
            .offset(max(0, offset))
            .limit(24)
        ).all(),
    )


@router.get("/pulse")
def pulse(
    db: DB,
    me: Me,
    local: bool = False,
    photos: bool = False,
    topic: str = Query("", max_length=50),
):
    stamp = now()
    stmt = select(Post).where(
        Post.audience == "public",
        visible(me.id),
        ~Post.profile_only,
        Post.sponsor_until.is_(None),
        Post.created_at >= stamp - timedelta(days=7),
    )
    place = db.get(Profile, me.id).location or ""

    def area(location):
        pieces = [s.strip().casefold() for s in location.split(",") if s.strip()]
        return pieces[-2] if len(pieces) >= 2 else pieces[0] if pieces else ""

    if photos:
        stmt = stmt.where(
            select(Attachment.asset_id).where(Attachment.post_id == Post.id).exists()
        )
    if local:
        if not area(place):
            return {"location": False, "items": [], "topics": []}
        stmt = (
            stmt.join(Profile, Profile.user_id == Post.author)
            .join(Privacy, Privacy.user_id == Post.author)
            .where(
                allowed(me.id, Post.author, Privacy.visibility),
                func.lower(Profile.location).contains(area(place), autoescape=True),
            )
        )
        pairs = db.execute(
            stmt.add_columns(Profile.location)
            .order_by(Post.created_at.desc())
            .limit(300)
        )
        rows = [p for p, loc in pairs if area(loc) == area(place)]
    else:
        rows = db.scalars(stmt.order_by(Post.created_at.desc()).limit(300)).all()
    activity = audience_activity(db, me.id, [p.id for p in rows]) if rows else {}
    tags = Counter()
    ranked = []
    for p in rows:
        labels = set(features(p.body, False).topics)
        labels.update(
            t.casefold() for t in re.findall(r"(?<!\w)#[^\s#.,!?/]{1,36}", p.body)[:10]
        )
        tags.update(sorted(labels))
        if topic and topic not in labels:
            continue
        age = (stamp - p.created_at).total_seconds() / 3600
        score = (1 + math.log1p(activity.get(p.id, 0)) * 3) / (1 + age / 36)
        ranked.append((score, p))
    ranked.sort(key=lambda pair: pair[0], reverse=True)
    return {
        "location": bool(area(place)),
        "topics": tags.most_common(10),
        "items": summaries(db, me.id, [p for _, p in ranked[:30]]),
    }


class VaultSetup(Input):
    salt: str = Field(min_length=24, max_length=24, pattern=r"^[a-zA-Z0-9+/]+=*$")
    proof: str = Field(min_length=44, max_length=160, pattern=r"^[a-zA-Z0-9+/]+=*$")


class Sealed(Input):
    ciphertext: str = Field(
        min_length=44, max_length=1800000, pattern=r"^[a-zA-Z0-9+/]+=*$"
    )


@router.get("/vault")
def vault(db: DB, me: Me):
    key = db.get(Vault, me.id)
    return values(key, "salt proof") if key else None


@router.post("/vault")
def setup(data: VaultSetup, db: DB, me: Me):
    if not db.scalar(
        insert(Vault)
        .values(user_id=me.id, **data.model_dump())
        .on_conflict_do_nothing()
        .returning(Vault.user_id)
    ):
        fail("Vault already exists. Refresh to unlock it.", 409)
    db.commit()


@router.get("/vault/items")
def items(db: DB, me: Me, offset: int = 0):
    rows = db.scalars(
        select(VaultItem)
        .where(VaultItem.owner == me.id)
        .order_by(VaultItem.created_at.desc())
        .offset(max(0, offset))
        .limit(5)
    )
    return [values(r, "id ciphertext created_at") for r in rows]


@router.post("/vault/items")
def stash(data: Sealed, db: DB, me: Me):
    if not db.get(Vault, me.id, with_for_update=True):
        fail()
    used = db.scalar(
        select(
            func.coalesce(func.sum(func.octet_length(VaultItem.ciphertext)), 0)
        ).where(VaultItem.owner == me.id)
    )
    if used + len(data.ciphertext) > 50_000_000:
        fail("Your 50 MB vault is full.", 409)
    db.add(VaultItem(owner=me.id, ciphertext=data.ciphertext))
    db.commit()


@router.delete("/vault/items/{uid}")
def erase(uid: UUID, db: DB, me: Me):
    if not db.scalar(
        delete(VaultItem)
        .where(VaultItem.id == uid, VaultItem.owner == me.id)
        .returning(VaultItem.id)
    ):
        fail()
    db.commit()
