from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select, true, tuple_, update

from .access import blocked, friends, pair
from .auth import Input
from .chat import unread
from .community import Person, person
from .models import Asset, ChatKey, Message, Profile, User
from .push import deliver
from .realtime import changed
from .security import DB, Me, enabled, fail, limit, now

router = APIRouter(prefix="/messages")
PAGE = 40


class Draft(Input):
    image: UUID | None = None
    body: str = Field(min_length=1, max_length=2000)

    @field_validator("body")
    @classmethod
    def clean(cls, body):
        if not body.strip() or "\x00" in body:
            raise ValueError("Enter a message.")
        return body.strip()


class Item(BaseModel):
    id: UUID
    image: UUID | None
    source: UUID
    body: str
    created_at: datetime
    read_at: datetime | None


class Conversation(BaseModel):
    friend: Person
    preview: str | None
    sent: bool
    latest: datetime | None
    unread: int


def contacts(me):
    return (
        select(User, Profile)
        .join(Profile, Profile.user_id == User.id)
        .where(
            User.status == "active",
            friends(me, User.id),
            ~blocked(me, User.id),
        )
    )


def contact(db, me, uid, *, writing=False):
    if writing:
        # Serialize sends and receipts with friendship removal and blocking.
        ids = db.scalars(
            select(User.id)
            .where(User.id.in_([me, uid]), User.status == "active")
            .order_by(User.id)
            .with_for_update()
        ).all()
        if len(ids) != 2:
            fail("This conversation is unavailable.")
    row = db.execute(contacts(me).where(User.id == uid)).first()
    if not row:
        fail("This conversation is unavailable.")
    return person(*row)


@router.get("/unread")
def unread_total(db: DB, me: Me) -> int:
    return unread(db, me.id) + db.scalar(
        select(func.count())
        .select_from(Message)
        .join(User, User.id == Message.source)
        .where(
            Message.target == me.id,
            Message.read_at.is_(None),
            User.status == "active",
            friends(me.id, User.id),
            ~blocked(me.id, User.id),
        )
    )


@router.get("")
def inbox(db: DB, me: Me) -> list[Conversation]:
    last = (
        select(
            Message.source,
            func.left(Message.body, 100).label("preview"),
            Message.created_at,
        )
        .where(pair(Message, me.id, User.id))
        .order_by(Message.created_at.desc(), Message.id.desc())
        .limit(1)
        .correlate(User)
        .lateral()
    )
    unread = (
        select(func.count())
        .select_from(Message)
        .where(
            Message.target == me.id,
            Message.source == User.id,
            Message.read_at.is_(None),
        )
        .correlate(User)
        .scalar_subquery()
    )
    rows = db.execute(
        contacts(me.id)
        .add_columns(last.c.source, last.c.preview, last.c.created_at, unread)
        .outerjoin(last, true())
        .order_by(
            last.c.created_at.desc().nulls_last(), Profile.first_name, User.username
        )
    )
    return [
        Conversation(
            friend=person(u, p),
            preview=preview,
            sent=sender == me.id,
            latest=latest,
            unread=count,
        )
        for u, p, sender, preview, latest, count in rows
    ]


class History(BaseModel):
    friend: Person
    items: list[Item]
    before: UUID | None


def position(db, me, uid, mid):
    row = db.execute(
        select(Message.created_at, Message.id).where(
            pair(Message, me, uid), Message.id == mid
        )
    ).first()
    if not row:
        fail()
    return tuple(row)


@router.get("/{uid}")
def history(uid: UUID, db: DB, me: Me, before: UUID | None = None) -> History:
    friend = contact(db, me.id, uid)
    stmt = select(Message).where(pair(Message, me.id, uid))
    if before:
        stmt = stmt.where(
            tuple_(Message.created_at, Message.id) < position(db, me.id, uid, before)
        )
    rows = db.scalars(
        stmt.order_by(Message.created_at.desc(), Message.id.desc()).limit(PAGE + 1)
    ).all()
    return {
        "friend": friend,
        "items": rows[:PAGE][::-1],
        "before": rows[PAGE - 1].id if len(rows) > PAGE else None,
    }


@router.post("/{uid}", status_code=201)
def send(
    uid: UUID, draft: Draft, req: Request, db: DB, me: Me, tasks: BackgroundTasks
) -> Item:
    enabled(db, "messaging")
    limit(db, req, "message", str(me.id), 450)
    contact(db, me.id, uid, writing=True)
    if db.scalar(select(ChatKey.user_id).where(ChatKey.user_id.in_([me.id, uid]))):
        fail("Update OpenBook to send encrypted messages.", 409)
    if draft.image and not db.scalar(
        select(Asset.id).where(Asset.id == draft.image, Asset.owner == me.id)
    ):
        fail()
    message = Message(
        source=me.id, target=uid, body=draft.body, image=draft.image, created_at=now()
    )
    db.add(message)
    db.commit()
    tasks.add_task(changed, me.id, uid)
    tasks.add_task(deliver, uid, "message")
    return message


class Receipt(Input):
    through: UUID


@router.post("/{uid}/read")
def read(uid: UUID, receipt: Receipt, db: DB, me: Me, tasks: BackgroundTasks):
    contact(db, me.id, uid, writing=True)
    result = db.execute(
        update(Message)
        .where(
            Message.source == uid,
            Message.target == me.id,
            Message.read_at.is_(None),
            tuple_(Message.created_at, Message.id)
            <= position(db, me.id, uid, receipt.through),
        )
        .values(read_at=now())
    )
    db.commit()
    if result.rowcount:
        tasks.add_task(changed, me.id, uid)
    return {"read": result.rowcount}
