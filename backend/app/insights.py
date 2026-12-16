from uuid import UUID
from datetime import timedelta
from fastapi import APIRouter
from pydantic import Field
from sqlalchemy import select, func, or_, delete
from sqlalchemy.dialects.postgresql import insert
from .models import (
    Daily,
    Profile,
    Notice,
    Board,
    User,
    Attention,
    Audit,
    Supervision,
    Protection,
    Post,
)
from .auth import Input
from .access import blocked
from .security import DB, Me, Staff, Moderator, Publisher, now, fail
from .community import values
from .studio import age

router = APIRouter()


@router.post("/pulse")
def pulse(me: Me, db: DB):
    today = now().date()
    db.execute(
        insert(Daily)
        .values(user_id=me.id, day=today)
        .on_conflict_do_update(
            index_elements=["user_id", "day"],
            set_=dict(pulses=Daily.pulses + 1, updated_at=now()),
            where=Daily.updated_at < now() - timedelta(seconds=50),
        )
    )
    db.execute(delete(Daily).where(Daily.day < today - timedelta(days=70)))
    db.commit()
    guardian = db.get(Supervision, me.id)
    remind = (
        guardian
        and guardian.accepted
        and age(db.get(Profile, me.id).birthday) < 18
        and db.get(Daily, (me.id, today)).pulses >= guardian.minutes
        and not db.scalar(select(blocked(me.id, guardian.adult)))
    )
    notices = [
        values(r, "id body kind appeal decision created_at")
        for r in db.scalars(
            select(Notice)
            .where(
                Notice.active,
                or_(Notice.recipient == me.id, Notice.kind == "announcement"),
            )
            .order_by(Notice.created_at.desc())
            .limit(20)
        )
    ]
    return dict(remind=bool(remind), notices=notices)


class Text(Input):
    text: str = Field(min_length=2, max_length=700)


@router.put("/notices/{nid}")
def appeal(nid: UUID, data: Text, me: Me, db: DB):
    n = db.get(Notice, nid, with_for_update=True)
    if not n or n.recipient != me.id:
        fail()
    if data.text == "dismiss":
        n.active = False
    elif n.kind in ("warning", "spam") and not n.appeal:
        n.appeal = data.text
    else:
        fail()
    db.commit()


@router.get("/office/insights")
def insights(me: Staff, db: DB):
    today = now().date()
    month = today - timedelta(days=29)
    mau = select(Daily.user_id).where(Daily.day >= month).distinct()
    week = select(Daily.user_id).where(Daily.day >= today - timedelta(days=6))
    past = (
        select(Daily.user_id)
        .where(Daily.day.between(today - timedelta(days=13), today - timedelta(days=7)))
        .distinct()
        .subquery()
    )
    cohort, retained = db.execute(
        select(
            func.count(past.c.user_id), func.count().filter(past.c.user_id.in_(week))
        )
    ).one()
    places = [
        dict(area=a, total=n)
        for a, n in db.execute(
            select(Profile.location, func.count())
            .where(Profile.user_id.in_(mau), Profile.location != "")
            .group_by(Profile.location)
            .having(func.count() >= 5)
            .order_by(func.count().desc())
            .limit(12)
        )
    ]
    ads = [
        dict(id=b.id, title=b.title, user=name, state=b.state, reach=n, clicks=c)
        for b, name, n, c in db.execute(
            select(
                Board,
                User.username,
                func.count(Attention.user_id),
                func.count().filter(Attention.clicks),
            )
            .join(User, Board.owner == User.id)
            .outerjoin(Attention, Attention.campaign == Board.id)
            .where(Board.kind == "ads")
            .group_by(Board.id, User.username)
            .order_by(Board.created_at.desc())
            .limit(60)
        )
    ]
    p = db.get(Protection, me.id)
    return dict(
        mfa=bool(p and p.secret),
        daily=db.scalar(select(func.count()).where(Daily.day == today)),
        monthly=db.scalar(select(func.count()).select_from(mau.subquery())),
        online=db.scalar(
            select(func.count(func.distinct(Daily.user_id))).where(
                Daily.updated_at >= now() - timedelta(seconds=95)
            )
        ),
        cohort=cohort,
        retained=retained,
        places=places,
        ads=ads,
        new=db.scalar(
            select(func.count()).where(
                User.created_at >= now() - timedelta(days=7),
                User.status == "active",
                ~User.official,
            )
        ),
    )


@router.get("/office/safety")
def safety(db: DB, me: Moderator):
    flags = [
        dict(name=n, total=c)
        for n, c in db.execute(
            select(User.username, func.count())
            .join(Notice, Notice.recipient == User.id)
            .where(
                Notice.kind == "spam", Notice.created_at >= now() - timedelta(days=7)
            )
            .group_by(User.username)
            .order_by(func.count().desc())
            .limit(25)
        )
    ]
    # Only flag a new numeric handle when spam signals are also present.
    suspected = [
        n
        for (n,) in db.execute(
            select(User.username)
            .where(
                User.status == "active",
                ~User.official,
                User.created_at >= now() - timedelta(days=7),
                User.username.op("~")("[0-9]{6,}$"),
                User.id.in_(select(Notice.recipient).where(Notice.kind == "spam")),
            )
            .limit(30)
        )
    ]
    rows = [
        dict(**values(r, "id body kind appeal decision active"), user=n)
        for r, n in db.execute(
            select(Notice, User.username)
            .outerjoin(User, User.id == Notice.recipient)
            .where(Notice.kind.in_(["warning", "spam", "announcement"]))
            .order_by(
                (Notice.appeal.is_not(None) & Notice.decision.is_(None)).desc(),
                Notice.updated_at.desc(),
            )
            .limit(60)
        )
    ]
    return dict(rows=rows, flags=flags, suspected=suspected)


class Issue(Text):
    name: str = Field("", max_length=30)


@router.post("/office/warnings")
def warning(data: Issue, me: Moderator, db: DB):
    u = db.scalar(select(User).where(User.username == data.name, ~User.official))
    if not u:
        fail()
    db.add(Notice(kind="warning", recipient=u.id, actor=me.id, body=data.text))
    db.commit()


@router.post("/office/announcements")
def announce(data: Text, me: Publisher, db: DB):
    db.add(Notice(kind="announcement", actor=me.id, body=data.text))
    db.commit()


@router.put("/office/notices/{nid}")
def resolve(nid: UUID, data: Text, me: Moderator, db: DB):
    n = db.get(Notice, nid, with_for_update=True)
    if not n:
        fail()
    if n.kind == "announcement":
        n.active = False
    elif n.appeal and not n.decision:
        n.decision = data.text
        n.active = True
    else:
        fail()
    db.add(Audit(actor=me.id, event="notice.review"))
    db.commit()


@router.get("/office/campaigns")
def campaigns(db: DB, me: Publisher):
    return [
        dict(
            id=b.id,
            title=b.title,
            user=name,
            state=b.state,
            body=body,
            link=b.link,
            post=b.post_id,
            until=b.starts,
        )
        for b, name, body in db.execute(
            select(Board, User.username, Post.body)
            .join(Post, Post.id == Board.post_id)
            .join(User, User.id == Board.owner)
            .where(
                Board.kind == "ads",
                Board.starts > now(),
                Post.deleted_at == None,
                Post.audience == "public",
            )
            .order_by(Board.created_at.desc())
            .limit(80)
        )
    ]


@router.put("/office/campaigns/{bid}")
def review(bid: UUID, approve: bool, me: Publisher, db: DB):
    b = db.get(Board, bid, with_for_update=True)
    if not b or b.kind != "ads" or b.owner == me.id:
        fail("Another publisher must review this campaign.", 403)
    b.state = "active" if approve else "declined"
    db.add(Audit(actor=me.id, event="campaign." + b.state))
    db.commit()
