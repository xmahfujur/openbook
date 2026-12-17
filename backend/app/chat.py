"""Authenticated delivery of opaque OpenMessage envelopes.

The legacy Message table is deliberately separate. No plaintext preview is
created here. Requests grant no ability to send until explicitly accepted.
"""

import hashlib
import hmac
import time
from base64 import b64encode
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, BackgroundTasks, Request
from pydantic import Field
from sqlalchemy import and_, delete, func, or_, select, tuple_, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import aliased, defer

from .access import active, blocked, friends
from .auth import ChatPublic, Input, confirm
from .community import people
from .config import settings
from .models import (
    Block,
    ChatKey,
    Letter,
    LoginSession,
    Participant,
    Privacy,
    Room,
    User,
)
from .push import deliver
from .realtime import changed, emit, listeners
from .security import DB, Me, enabled, fail, limit, now

router = APIRouter(prefix="/chat")
Public = ChatPublic
Box = Annotated[str, Field(pattern=r"^[A-Za-z0-9+/]{96}$")]
Payload = Annotated[
    str, Field(min_length=56, max_length=48000, pattern=r"^[A-Za-z0-9+/]+=*$")
]


class Enroll(Input):
    account: UUID | None = None
    public: Public
    password: str | None = Field(None, max_length=128)


@router.get("/identity")
def identity(db: DB, me: Me):
    return {"public": db.scalar(select(ChatKey.public).where(ChatKey.user_id == me.id))}


@router.put("/identity")
def enroll(data: Enroll, req: Request, db: DB, me: Me, tasks: BackgroundTasks):
    if data.account and data.account != me.id:
        fail("Account changed.", 409)
    if data.password:
        confirm(db, me, data.password, req)
        current = db.get(ChatKey, me.id, with_for_update=True)
        if current and current.public != data.public:
            current.previous = list(
                dict.fromkeys([*(current.previous or []), current.public])
            )
            current.public = data.public
            current.backup = None
            db.execute(
                update(LoginSession)
                .where(LoginSession.user_id == me.id)
                .values(chat_packet=None)
            )
            tasks.add_task(emit, [me.id], {"kind": "key-sync"})
    else:
        db.execute(
            insert(ChatKey)
            .values(user_id=me.id, public=data.public)
            .on_conflict_do_nothing()
        )
    db.commit()
    return identity(db, me)


Packet = Annotated[str, Field(pattern=r"^[A-Za-z0-9+/]{139}=$")]


class Sync(Input):
    account: UUID
    public: Public
    packets: dict[Public, Packet] = Field(default_factory=dict, max_length=32)
    archive: dict[Public, Packet] = Field(default_factory=dict, max_length=32)
    backup: str | None = Field(None, pattern=r"^[A-Za-z0-9+/]{80}$")


def devices(uid):
    return select(LoginSession).where(
        LoginSession.user_id == uid,
        LoginSession.expires > now(),
        LoginSession.chat_device.is_not(None),
    )


@router.get("/sync")
def sync(req: Request, db: DB, me: Me):
    key = db.get(ChatKey, me.id)
    sessions = db.scalars(devices(me.id)).all()
    own = next((s for s in sessions if s.id == req.state.sid), None)
    return dict(
        account=me.id,
        public=key.public if key else None,
        previous=(key.previous or []) if key else [],
        archive=(key.archive or {}) if key else {},
        backup=key.backup if key else None,
        device=own.chat_device if own else None,
        packet=own.chat_packet if own else None,
        pending=[s.chat_device for s in sessions if not s.chat_packet][:32],
    )


@router.put("/sync")
def provision(data: Sync, req: Request, db: DB, me: Me, tasks: BackgroundTasks):
    # A device key can only be bound during a successful login, never via this API.
    if data.account != me.id:
        fail("Account changed.", 409)
    limit(db, req, "chat.sync", str(me.id), 90)
    key = db.get(ChatKey, me.id, with_for_update=True)
    if not key or key.public != data.public:
        fail("Chat identity changed.", 409)
    sessions = db.scalars(devices(me.id).with_for_update()).all()
    if not any(s.id == req.state.sid for s in sessions) and not db.scalar(
        select(LoginSession.id)
        .where(
            LoginSession.id == req.state.sid,
            LoginSession.user_id == me.id,
            LoginSession.expires > now(),
        )
        .with_for_update()
    ):
        fail("Sign in to continue.", 401)
    for s in sessions:
        if not s.chat_packet and s.chat_device in data.packets:
            s.chat_packet = data.packets[s.chat_device]
    if data.backup and not key.backup:
        key.backup = data.backup
    if data.archive:
        if not set(data.archive).issubset(key.previous or []):
            fail("Unknown historical key.", 409)
        key.archive = {
            **(key.archive or {}),
            **{p: {"to": key.public, "packet": v} for p, v in data.archive.items()},
        }
    if db.is_modified(key) or any(db.is_modified(s) for s in sessions):
        tasks.add_task(emit, [me.id], {"kind": "key-sync"})
    db.commit()
    return {"ok": True}


def pair_id(a, b):
    return ":".join(sorted([str(a), str(b)]))


def roster(db, rid):
    return list(db.scalars(select(Participant.user_id).where(Participant.room == rid)))


def access(db, uid, rid, write=False, pending=False):
    q = (
        select(Room)
        .join(Participant, Participant.room == Room.id)
        .where(Room.id == rid, Participant.user_id == uid)
    )
    if write:
        enabled(db, "messaging")
        q = q.with_for_update(of=Room)
    room = db.scalar(q)
    if not room or room.state == "ignored" or (room.state == "pending" and not pending):
        fail("Conversation unavailable.")
    ids = roster(db, rid)
    if room.direct and len(ids) != 2:
        fail()
    others = [x for x in ids if x != uid]
    if room.state == "friends" and not db.scalar(select(friends(uid, others[0]))):
        fail()
    if db.scalar(
        select(User.id).where(
            User.id.in_(others), or_(User.status != "active", blocked(uid, User.id))
        )
    ):
        fail("Conversation unavailable.")
    return room, ids


def live():
    return or_(Letter.expires.is_(None), Letter.expires > now())


def counts(uid):
    other = aliased(Participant)
    unavailable = (
        select(other.room)
        .where(
            other.room == Room.id,
            other.user_id != uid,
            or_(
                ~active(other.user_id),
                blocked(uid, other.user_id),
                and_(Room.state == "friends", ~friends(uid, other.user_id)),
            ),
        )
        .correlate(Room)
        .exists()
    )
    return (
        select(Participant.room, func.count(Letter.id).label("total"))
        .join(Room, Room.id == Participant.room)
        .outerjoin(
            Letter,
            and_(
                Letter.room == Participant.room,
                Letter.source != uid,
                live(),
                or_(Participant.seen.is_(None), Letter.created_at > Participant.seen),
            ),
        )
        .where(Participant.user_id == uid, ~unavailable, Room.state != "ignored")
        .group_by(Participant.room)
    )


def unread(db, uid):
    rows = counts(uid).subquery()
    total = db.scalar(select(func.sum(rows.c.total))) or 0
    requests = db.scalar(
        select(func.count())
        .select_from(rows)
        .join(Room, Room.id == rows.c.room)
        .where(Room.state == "pending", Room.initiator != uid)
    )
    return int(total) + requests


def clean_expired(db):
    db.execute(delete(Letter).where(Letter.expires <= now()))
    db.commit()


def summary(db, uid, only=None):
    q = (
        select(Room, Participant)
        .join(Participant, Room.id == Participant.room)
        .where(Participant.user_id == uid, Room.state != "ignored")
    )
    if only:
        q = q.where(Room.id == only)
    pairs = db.execute(q).all()
    if not pairs:
        return []
    members = {r.id: [] for r, _ in pairs}
    keys = {}
    previous = {}
    for rid, mid, public, prior in db.execute(
        select(Participant.room, Participant.user_id, ChatKey.public, ChatKey.previous)
        .outerjoin(ChatKey, ChatKey.user_id == Participant.user_id)
        .where(Participant.room.in_(members.keys()))
    ):
        members[rid].append(mid)
        keys[mid] = public
        previous[mid] = prior or []
    persons = people(db, keys.keys())
    totals = dict(db.execute(counts(uid)).all())
    latest = {
        row.room: row
        for row in db.execute(
            select(
                Letter.room,
                Letter.id,
                Letter.source,
                Letter.created_at,
                Letter.expires,
                Letter.envelope,
            )
            .where(Letter.room.in_(members.keys()), live())
            .distinct(Letter.room)
            .order_by(Letter.room, Letter.created_at.desc(), Letter.id.desc())
        )
    }
    result = []
    for r, m in pairs:
        if r.id not in totals or (r.direct and len(members[r.id]) != 2):
            continue
        users = [
            dict(
                persons[x].model_dump(),
                public=keys[x],
                previous=previous[x],
                online=(r.state != "pending" and bool(listeners.get(x))),
            )
            for x in members[r.id]
        ]
        last = latest.get(r.id) if r.state != "pending" else None
        result.append(
            dict(
                id=r.id,
                title=r.title,
                users=users,
                state=r.state,
                initiator=r.initiator,
                lifetime=r.lifetime,
                theme=m.theme,
                wallpaper=m.wallpaper,
                pinned=m.pinned,
                unread=totals[r.id],
                latest=last.created_at if last else None,
                preview=dict(
                    id=last.id,
                    source=last.source,
                    expires=last.expires,
                    # Previews need only this reader's wrapped key and the
                    # sender's public key. Never include an attachment here.
                    envelope={
                        "cipher": last.envelope["cipher"],
                        "keys": {str(uid): last.envelope["keys"].get(str(uid))},
                        "recipients": {
                            str(x): last.envelope["recipients"].get(str(x))
                            for x in {uid, last.source}
                        },
                    },
                )
                if last
                else None,
            )
        )
    return result


@router.get("/rooms")
def rooms(db: DB, me: Me):
    clean_expired(db)
    return summary(db, me.id)


@router.post("/direct/{uid}")
def direct(
    uid: UUID,
    req: Request,
    db: DB,
    me: Me,
    tasks: BackgroundTasks,
    request: bool = False,
):
    enabled(db, "messaging")
    if request:
        limit(db, req, "chat.request", str(me.id), 12)
    users = db.scalars(
        select(User.id)
        .where(User.id.in_([me.id, uid]), User.status == "active", ~User.official)
        .order_by(User.id)
        .with_for_update()
    ).all()
    if len(users) != 2 or db.scalar(select(blocked(uid, me.id))):
        fail()
    room = db.scalar(
        select(Room).where(Room.direct == pair_id(me.id, uid)).with_for_update()
    )
    friend = db.scalar(select(friends(me.id, uid)))
    if not room:
        if not friend and (not request or db.get(Privacy, uid).requests != "public"):
            fail("Message requests are unavailable.", 403)
        room = Room(
            id=uuid4(),
            direct=pair_id(me.id, uid),
            initiator=me.id,
            state="friends" if friend else "pending",
        )
        db.add(room)
        db.flush()
        db.add_all([Participant(user_id=u, room=room.id) for u in users])
        tasks.add_task(changed, *users)
        if not friend:
            tasks.add_task(deliver, uid, "message")
    elif friend:
        room.state = "friends"
    elif room.state in ("friends", "ignored"):
        fail("Conversation unavailable.", 403)
    db.commit()
    result = summary(db, me.id, room.id)
    if not result:
        fail()
    return result[0]


class Group(Input):
    title: str = Field(min_length=1, max_length=64)
    members: list[UUID] = Field(min_length=2, max_length=15)


@router.post("/groups", status_code=201)
def group(data: Group, req: Request, db: DB, me: Me, tasks: BackgroundTasks):
    enabled(db, "messaging")
    limit(db, req, "chat.group", str(me.id), 15)
    ids = set(data.members) | {me.id}
    if (
        len(ids) != len(data.members) + 1
        or not data.title.strip()
        or "\x00" in data.title
    ):
        fail("Choose a group name and distinct friends.", 422)
    locked = db.scalars(
        select(User.id)
        .where(User.id.in_(ids), User.status == "active")
        .order_by(User.id)
        .with_for_update()
    ).all()
    if len(locked) != len(ids) or db.scalar(
        select(Block.source).where(Block.source.in_(ids), Block.target.in_(ids))
    ):
        fail()
    if db.scalar(
        select(User.id).where(User.id.in_(data.members), ~friends(me.id, User.id))
    ):
        fail("Choose current friends.", 403)
    room = Room(id=uuid4(), title=data.title.strip(), initiator=me.id)
    db.add(room)
    db.flush()
    db.add_all([Participant(room=room.id, user_id=u) for u in ids])
    db.commit()
    tasks.add_task(changed, *ids)
    return {"id": room.id}


@router.put("/{rid}/decision/{action}")
def decide(
    rid: UUID,
    action: Literal["accept", "ignore", "leave"],
    db: DB,
    me: Me,
    tasks: BackgroundTasks,
):
    r, ids = access(db, me.id, rid, True, True)
    if action == "leave" and not r.direct:
        if len(ids) == 1:
            db.delete(r)
        else:
            db.delete(db.get(Participant, (rid, me.id)))
    elif action != "leave" and r.state == "pending" and r.initiator != me.id:
        r.state = "active" if action == "accept" else "ignored"
    else:
        fail()
    db.commit()
    tasks.add_task(changed, *ids)


class Style(Input):
    pinned: bool
    theme: Literal["blue", "violet", "jade", "rose", "amber"]
    wallpaper: Literal["plain", "dots", "waves", "night"]
    lifetime: Literal[0, 60, 3600, 86400, 604800]


@router.put("/{rid}/settings")
def customize(rid: UUID, data: Style, db: DB, me: Me, tasks: BackgroundTasks):
    r, ids = access(db, me.id, rid, True)
    m = db.get(Participant, (rid, me.id))
    m.pinned, m.theme, m.wallpaper = data.pinned, data.theme, data.wallpaper
    r.lifetime = data.lifetime
    db.commit()
    tasks.add_task(changed, *ids)


class Envelope(Input):
    keys: dict[UUID, Box] = Field(min_length=1, max_length=16)
    recipients: dict[UUID, Public] = Field(min_length=1, max_length=16)
    cipher: Payload


def validate(db, ids, box):
    keys = dict(
        db.execute(
            select(ChatKey.user_id, ChatKey.public).where(ChatKey.user_id.in_(ids))
        ).all()
    )
    if set(box.keys) != set(ids) or keys != box.recipients or set(keys) != set(ids):
        fail("Conversation keys changed. Refresh and verify members.", 409)


class Send(Input):
    id: UUID
    envelope: Envelope
    reply: UUID | None = None
    attachment: str | None = Field(
        None, min_length=56, max_length=5600000, pattern=r"^[A-Za-z0-9+/]+=*$"
    )


def find(db, rid, mid, lock=False):
    q = (
        select(Letter)
        .options(defer(Letter.attachment))
        .where(Letter.id == mid, Letter.room == rid, live())
    )
    row = db.scalar(q.with_for_update() if lock else q)
    if not row:
        fail()
    return row


@router.post("/{rid}/letters", status_code=201)
def send(rid: UUID, data: Send, req: Request, db: DB, me: Me, tasks: BackgroundTasks):
    limit(db, req, "chat.send", str(me.id), 450)
    if data.attachment:
        limit(db, req, "chat.upload", str(me.id), 30)
    r, ids = access(db, me.id, rid, True)
    validate(db, ids, data.envelope)
    if data.reply:
        find(db, rid, data.reply)
    if data.attachment:
        used = (
            db.scalar(
                select(func.sum(func.octet_length(Letter.attachment))).where(
                    Letter.source == me.id, live()
                )
            )
            or 0
        )
        if used + len(data.attachment) > 64000000:
            fail("Attachment storage is full. Unsend older files first.", 409)
    stamp = now()
    expires = stamp + timedelta(seconds=r.lifetime) if r.lifetime else None
    created = db.scalar(
        insert(Letter)
        .values(
            id=data.id,
            room=rid,
            source=me.id,
            envelope=data.envelope.model_dump(mode="json"),
            attachment=data.attachment,
            reply=data.reply,
            created_at=stamp,
            expires=expires,
        )
        .on_conflict_do_nothing()
        .returning(Letter.id)
    )
    if not created:
        fail("Duplicate message.", 409)
    db.commit()
    tasks.add_task(changed, *ids)
    for u in ids:
        if u != me.id:
            tasks.add_task(deliver, u, "message")
    return {"id": created}


@router.get("/{rid}/letters")
def history(rid: UUID, db: DB, me: Me, before: UUID | None = None):
    r, ids = access(db, me.id, rid)
    stmt = (
        select(Letter)
        .options(defer(Letter.attachment))
        .where(Letter.room == rid, live())
    )
    if before:
        pivot = db.get(Letter, before, options=[defer(Letter.attachment)])
        if not pivot or pivot.room != rid:
            fail("History changed. Refresh the conversation.", 409)
        stmt = stmt.where(
            tuple_(Letter.created_at, Letter.id) < (pivot.created_at, pivot.id)
        )
    rows = db.scalars(
        stmt.order_by(Letter.created_at.desc(), Letter.id.desc()).limit(41)
    ).all()
    receipt = (
        db.scalar(
            select(func.max(Participant.seen)).where(
                Participant.room == rid, Participant.user_id != me.id
            )
        )
        if r.direct
        else None
    )
    return dict(
        items=[
            {
                "id": v.id,
                "source": v.source,
                "envelope": v.envelope,
                "reply": v.reply,
                "created_at": v.created_at,
                "expires": v.expires,
                "edited": v.edited,
                "reactions": v.reactions,
            }
            for v in rows[:40][::-1]
        ],
        before=rows[39].id if len(rows) > 40 else None,
        seen=receipt,
    )


@router.put("/{rid}/read/{mid}")
def mark(rid: UUID, mid: UUID, db: DB, me: Me, tasks: BackgroundTasks):
    _, ids = access(db, me.id, rid)
    row = find(db, rid, mid)
    touched = db.execute(
        update(Participant)
        .where(
            Participant.room == rid,
            Participant.user_id == me.id,
            or_(Participant.seen.is_(None), Participant.seen < row.created_at),
        )
        .values(seen=row.created_at)
    )
    db.commit()
    if touched.rowcount:
        tasks.add_task(changed, *ids)


@router.get("/{rid}/file/{mid}")
def file(rid: UUID, mid: UUID, db: DB, me: Me):
    access(db, me.id, rid)
    blob = db.scalar(
        select(Letter.attachment).where(Letter.room == rid, Letter.id == mid, live())
    )
    if not blob:
        fail()
    return blob


@router.patch("/{rid}/letters/{mid}")
def edit(rid: UUID, mid: UUID, data: Envelope, db: DB, me: Me, tasks: BackgroundTasks):
    _, ids = access(db, me.id, rid, True)
    row = find(db, rid, mid, True)
    if row.source != me.id:
        fail()
    validate(db, ids, data)
    row.envelope = data.model_dump(mode="json")
    row.edited = True
    db.commit()
    tasks.add_task(changed, *ids)


@router.delete("/{rid}/letters/{mid}")
def unsend(rid: UUID, mid: UUID, db: DB, me: Me, tasks: BackgroundTasks):
    _, ids = access(db, me.id, rid, True)
    row = find(db, rid, mid, True)
    if row.source != me.id:
        fail()
    db.delete(row)
    db.commit()
    tasks.add_task(changed, *ids)


@router.put("/{rid}/letters/{mid}/react/{kind}")
def react(
    rid: UUID,
    mid: UUID,
    kind: Literal["like", "love", "laugh", "wow", "sad", "none"],
    db: DB,
    me: Me,
    tasks: BackgroundTasks,
):
    _, ids = access(db, me.id, rid, True)
    row = find(db, rid, mid, True)
    current = dict(row.reactions)
    if kind == "none":
        current.pop(str(me.id), None)
    else:
        current[str(me.id)] = kind
    row.reactions = current
    db.commit()
    tasks.add_task(changed, *ids)


@router.get("/ice")
def ice(me: Me):
    servers = []
    if settings.chat_stun_url:
        servers.append({"urls": settings.chat_stun_url})
    if settings.chat_turn_url and settings.chat_turn_secret:
        username = f"{int(time.time()) + 3600}:{me.id}"
        auth = hmac.new(
            settings.chat_turn_secret.encode(), username.encode(), hashlib.sha1
        ).digest()
        servers.append(
            {
                "urls": settings.chat_turn_url,
                "username": username,
                "credential": b64encode(auth).decode(),
            }
        )
    return servers


class Signal(Input):
    kind: Literal["typing", "offer", "answer", "end", "decline"]
    session: UUID | None = None
    envelope: Envelope | None = None


@router.post("/{rid}/signal")
def signal(
    rid: UUID, data: Signal, req: Request, db: DB, me: Me, tasks: BackgroundTasks
):
    limit(
        db,
        req,
        "chat.typing" if data.kind == "typing" else "chat.call",
        str(me.id),
        375 if data.kind == "typing" else 80,
    )
    room, ids = access(db, me.id, rid)
    enabled(db, "messaging")
    packet = {"kind": data.kind, "room": str(rid), "source": str(me.id)}
    if data.kind != "typing":
        if not room.direct or not data.session:
            fail()
        packet["session"] = str(data.session)
        if data.kind in ("offer", "answer"):
            if not data.envelope:
                fail()
            validate(db, ids, data.envelope)
            packet["envelope"] = data.envelope.model_dump(mode="json")
        if data.kind == "offer" and not any(
            listeners.get(u) for u in ids if u != me.id
        ):
            fail("They’re offline. Try again when they’re online.", 409)
    tasks.add_task(emit, [u for u in ids if u != me.id], packet)
