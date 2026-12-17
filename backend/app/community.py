from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Query
from pydantic import BaseModel, Field, HttpUrl, TypeAdapter, field_validator
from sqlalchemy import delete, or_, select, update

from .access import allowed, blocked, count, friends, joint, pair, visible
from .auth import Input, Names, save_unique
from .config import settings
from .models import (
    Attachment,
    Block,
    Circle,
    CircleMember,
    Collaboration,
    FeedFeedback,
    FeedPreferences,
    Follow,
    Friendship,
    Identity,
    Invitation,
    Limited,
    Notification,
    Participant,
    Post,
    Preferences,
    Privacy,
    Profile,
    Room,
    User,
)
from .profile_media import change_photo
from .providers import send
from .push import deliver
from .realtime import changed
from .security import DB, Me, fail

router = APIRouter()


class Person(BaseModel):
    id: UUID
    username: str
    name: str
    avatar: UUID | None
    verified: bool
    official: bool = False


def person(u, p):
    return Person(
        id=u.id,
        username=u.username,
        name=f"{p.first_name} {p.last_name}".strip(),
        official=u.official,
        avatar=p.avatar,
        verified=u.blue_badge,
    )


def people(db, ids):
    return {
        u.id: person(u, p)
        for u, p in db.execute(
            select(User, Profile).join(Profile).where(User.id.in_(ids))
        )
    }


def notify(db, tasks, uid, actor, kind, post_id=None):
    if uid == actor:
        return
    prefs = db.get(Preferences, uid)
    if prefs.in_app:
        db.add(Notification(user_id=uid, actor=actor, kind=kind, post_id=post_id))
        tasks.add_task(changed, uid)
        tasks.add_task(deliver, uid, "activity")
    if prefs.email and settings.mail:
        tasks.add_task(
            send,
            db.get(Identity, uid).email,
            "New activity on OpenBook",
            "Review new activity at " + settings.frontend_origin + "/notifications",
        )


def find(db, me, username):
    other = db.scalar(
        select(User).where(
            User.status == "active", User.username == username, ~blocked(me.id, User.id)
        )
    )
    if not other:
        fail()
    return other


def values(row, keys):
    return {k: getattr(row, k) for k in keys.split()}


class Rules(Input):
    audience: Literal["public", "friends", "private"]
    visibility: Literal["public", "friends", "private"]
    requests: Literal["public", "private"]
    friends: Literal["public", "friends", "private"]
    discoverable: bool
    in_app: bool
    email: bool


@router.get("/me")
def account(db: DB, me: Me):
    p = db.get(Profile, me.id)
    prefs = db.get(FeedPreferences, me.id)
    return {
        "setup_pending": p.setup_pending,
        "has_interests": bool(prefs and prefs.topics),
        "person": person(me, p),
        "role": me.role,
        "staff_role": me.staff_role,
        "status": me.status,
        "email": db.get(Identity, me.id).email,
        "details": values(
            p,
            "first_name last_name bio location website birthday avatar cover profile_theme accent",
        ),
        "privacy": values(
            db.get(Privacy, me.id), "audience visibility friends requests discoverable"
        )
        | values(db.get(Preferences, me.id), "in_app email"),
        "media": settings.media,
        "imgbb": bool(settings.imgbb_api_key),
        "mail": settings.mail,
    }


@router.put("/settings")
def settings_update(data: Rules, db: DB, me: Me):
    if data.email and not settings.mail:
        fail("Email provider unavailable.", 503)
    for key, value in data.model_dump().items():
        setattr(
            db.get(Preferences if key in ("email", "in_app") else Privacy, me.id),
            key,
            value,
        )
    db.commit()


class ProfileDetails(Input):
    bio: str = Field("", max_length=300)
    location: str = Field("", max_length=100)
    website: str = Field("", max_length=500)

    @field_validator("website")
    @classmethod
    def web(cls, v):
        if v:
            TypeAdapter(HttpUrl).validate_python(v)
        return v


class Edit(Names, ProfileDetails):
    avatar: UUID | None = None
    cover: UUID | None = None


@router.put("/profile/setup")
def complete_setup(data: ProfileDetails, db: DB, me: Me):
    profile = db.get(Profile, me.id, with_for_update=True)
    if profile.setup_pending:
        for k, v in data.model_dump(exclude_unset=True).items():
            setattr(profile, k, v)
        profile.setup_pending = False
        db.commit()


@router.put("/profile")
def edit(data: Edit, db: DB, me: Me):
    p = db.get(Profile, me.id, with_for_update=True)
    for kind in ("avatar", "cover"):
        if kind in data.model_fields_set:
            change_photo(db, p, kind, getattr(data, kind))
    me.username = data.username
    for k, v in data.model_dump(
        exclude={"username", "avatar", "cover"}, exclude_unset=True
    ).items():
        setattr(p, k, v)
    save_unique(db)


class ProfileStyle(Input):
    profile_theme: Literal["classic", "aurora", "dots", "stripes"]
    accent: Literal["blue", "violet", "teal", "rose", "amber", "indigo"]


@router.put("/profile/style")
def style(data: ProfileStyle, db: DB, me: Me):
    p = db.get(Profile, me.id, with_for_update=True)
    p.profile_theme = data.profile_theme
    p.accent = data.accent
    db.commit()


class Photo(Input):
    image: UUID | None
    audience: Literal["public", "friends", "private"] | None = None


@router.put("/profile/photos/{kind}")
def profile_photo(kind: Literal["avatar", "cover"], data: Photo, db: DB, me: Me):
    profile = db.get(Profile, me.id, with_for_update=True)
    change_photo(db, profile, kind, data.image, data.audience)
    db.commit()


@router.get("/profile/{username}")
def profile(username: str, db: DB, me: Me):
    other = find(db, me, username)
    uid = other.id
    p = db.get(Profile, uid)
    rules = db.get(Privacy, uid)
    friend = bool(db.get(Friendship, tuple(sorted([me.id, uid]))))

    from .models import Portrait

    extra = db.get(Portrait, uid)

    def can(level):
        if extra and extra.locked and not friend and me.id != uid:
            return False
        return uid == me.id or level == "public" or level == "friends" and friend

    relation = (
        "friends"
        if friend
        else "received"
        if db.get(Invitation, (uid, me.id))
        else "sent"
        if db.get(Invitation, (me.id, uid))
        else "none"
    )
    result = {
        "person": person(other, p),
        "relation": relation,
        "following": bool(db.get(Follow, (me.id, uid))),
        "canRequest": can(rules.requests),
        "showFriends": can(rules.friends),
        "restricted": not can(rules.visibility),
    }
    if can(rules.visibility):
        result.update(
            values(p, "bio location website cover profile_theme accent"),
            joined=other.created_at,
            followers=count(db, Follow, Follow.target == uid),
            posts=count(
                db,
                Post,
                or_(Post.author == uid, joint(uid)),
                ~Post.profile_only,
                visible(me.id),
            ),
        )
    if can(rules.friends):
        result["friends"] = count(
            db, Friendship, or_(Friendship.source == uid, Friendship.target == uid)
        )
    return result


def account_match(term):
    handle = User.username.contains(term.removeprefix("@").lower(), autoescape=True)
    if term.startswith("@"):
        return handle
    full_name = Profile.first_name + " " + Profile.last_name
    return or_(handle, full_name.icontains(term, autoescape=True))


@router.get("/search/photos")
def photo_search(db: DB, me: Me, q: str = Query("", max_length=100), offset: int = 0):
    """One thumbnail per discoverable public post, using the post's read rules."""
    more = Attachment.__table__.alias("more_photos")
    multiple = (
        select(more.c.asset_id)
        .where(more.c.post_id == Post.id, more.c.position != "0")
        .exists()
    )
    stmt = (
        select(Post.id, Attachment.asset_id, User.username, multiple)
        .select_from(Post)
        .join(Attachment, Attachment.post_id == Post.id)
        .join(User, User.id == Post.author)
        .join(Privacy, Privacy.user_id == Post.author)
        .join(Profile, Profile.user_id == Post.author)
        .where(
            Attachment.position == "0",
            Post.audience == "public",
            ~Post.profile_only,
            visible(me.id),
            Privacy.discoverable,
            ~Post.author.in_(select(Limited.target).where(Limited.source == me.id)),
            ~Post.id.in_(
                select(FeedFeedback.post_id).where(
                    FeedFeedback.user_id == me.id, FeedFeedback.choice == "less"
                )
            ),
        )
    )
    term = q.strip()
    if term:
        stmt = stmt.where(
            or_(Post.body.icontains(term, autoescape=True), account_match(term))
        )
    rows = db.execute(
        stmt.order_by(Post.created_at.desc(), Post.id.desc())
        .offset(max(0, offset))
        .limit(24)
    )
    return [
        {"id": pid, "image": aid, "username": username, "multiple": multi}
        for pid, aid, username, multi in rows
    ]


@router.get("/people/{kind}")
def directory(
    kind: Literal["discover", "friends", "received", "sent", "blocked", "following"],
    db: DB,
    me: Me,
    q: str = "",
    username: str = "",
    offset: int = 0,
) -> list[Person]:
    stmt = select(User, Profile).join(Profile).where(User.status == "active")
    if kind == "blocked":
        stmt = stmt.join(Block, Block.target == User.id).where(Block.source == me.id)
    else:
        stmt = stmt.where(~blocked(me.id, User.id))
        if kind == "friends":
            other = find(db, me, username) if username else me
            if not db.scalar(
                select(allowed(me.id, other.id, Privacy.friends)).where(
                    Privacy.user_id == other.id
                )
            ):
                fail()
            stmt = stmt.where(friends(other.id, User.id))
        elif kind == "discover":
            stmt = stmt.join(Privacy).where(User.id != me.id, Privacy.discoverable)
            term = q.strip()[:100]
            if term:
                handle = term.removeprefix("@").lower()
                stmt = stmt.where(account_match(term)).order_by(
                    (User.username == handle).desc(),
                    User.username.startswith(handle, autoescape=True).desc(),
                )
            else:
                stmt = stmt.where(
                    ~friends(me.id, User.id),
                    ~select(Invitation)
                    .where(pair(Invitation, me.id, User.id))
                    .exists(),
                )
        else:
            edge = Follow if kind == "following" else Invitation
            stmt = stmt.join(
                edge,
                edge.source == User.id
                if kind == "received"
                else edge.target == User.id,
            ).where((edge.target if kind == "received" else edge.source) == me.id)
    return [
        person(u, p)
        for u, p in db.execute(
            stmt.order_by(User.username).offset(max(0, offset)).limit(40)
        )
    ]


@router.post("/connections/{uid}/{action}")
def connect(
    uid: UUID,
    action: Literal[
        "request",
        "cancel",
        "accept",
        "reject",
        "remove",
        "follow",
        "unfollow",
        "block",
        "unblock",
    ],
    db: DB,
    me: Me,
    tasks: BackgroundTasks,
):
    if me.id == uid:
        fail("Choose another member.", 400)
    ids = sorted([me.id, uid])
    users = db.scalars(
        select(User).where(User.id.in_(ids)).order_by(User.id).with_for_update()
    ).all()
    if len(users) != 2:
        fail()

    def remove(edge, reverse=False):
        row = db.get(edge, (uid, me.id) if reverse else (me.id, uid))
        if not row:
            fail()
        db.delete(row)

    if action == "unblock":
        remove(Block)
    elif action == "block":
        if not db.get(Block, (me.id, uid)):
            db.add(Block(source=me.id, target=uid))
        for edge in (Follow, Invitation, Friendship):
            db.execute(delete(edge).where(pair(edge, me.id, uid)))
        db.execute(
            delete(Notification).where(
                Notification.actor.in_(ids), Notification.user_id.in_(ids)
            )
        )
    else:
        if db.scalar(select(blocked(me.id, uid))) or any(
            u.status != "active" for u in users
        ):
            fail()
        friend = db.get(Friendship, tuple(ids))
        if action == "request":
            if db.get(Privacy, uid).requests != "public":
                fail("Requests disabled.", 403)
            if friend or db.scalar(
                select(Invitation).where(pair(Invitation, me.id, uid))
            ):
                fail("Already connected or pending.", 409)
            db.add(Invitation(source=me.id, target=uid))
            notify(db, tasks, uid, me.id, "sent you a friend request")
        if action == "cancel":
            remove(Invitation)
        if action in ("reject", "accept"):
            remove(Invitation, True)
            if action == "accept":
                db.add(Friendship(source=ids[0], target=ids[1]))
                notify(db, tasks, uid, me.id, "accepted your friend request")
        if action == "remove":
            if not friend:
                fail()
            db.delete(friend)
        if action == "follow" and not db.get(Follow, (me.id, uid)):
            db.add(Follow(source=me.id, target=uid))
            notify(db, tasks, uid, me.id, "followed you")
        if action == "unfollow":
            remove(Follow)
    if action in ("accept", "remove", "block"):
        direct = db.scalar(
            select(Room).where(Room.direct == ":".join(map(str, ids))).with_for_update()
        )
        if direct:
            direct.state = "friends"
    if action == "block":
        # Leave shared groups before the block takes effect. No future group keys are shared.
        shared = list(
            db.scalars(
                select(Participant.room)
                .join(Room, Room.id == Participant.room)
                .where(Participant.user_id == uid, Room.direct.is_(None))
                .with_for_update(of=Room)
            )
        )
        if shared:
            db.execute(
                delete(Participant).where(
                    Participant.user_id == me.id, Participant.room.in_(shared)
                )
            )
    if action in ("remove", "block"):
        for owner, member in [(me.id, uid), (uid, me.id)]:
            db.execute(
                delete(CircleMember).where(
                    CircleMember.user_id == member,
                    CircleMember.circle_id.in_(
                        select(Circle.id).where(Circle.owner == owner)
                    ),
                )
            )
            db.execute(
                delete(Collaboration).where(
                    Collaboration.user_id == member,
                    Collaboration.post_id.in_(
                        select(Post.id).where(Post.author == owner)
                    ),
                )
            )
    db.commit()
    if action in ("accept", "remove", "block"):
        tasks.add_task(changed, me.id, uid)


def inbox(me):
    return (
        select(Notification, User, Profile)
        .join(User, User.id == Notification.actor)
        .join(Profile, Profile.user_id == User.id)
        .where(
            Notification.user_id == me.id,
            User.status == "active",
            ~blocked(me.id, User.id),
            or_(
                Notification.post_id.is_(None),
                Notification.post_id.in_(select(Post.id).where(visible(me.id))),
            ),
        )
    )


@router.get("/notifications/unread")
def unread(db: DB, me: Me) -> int:
    return count(db, inbox(me).where(~Notification.read).subquery())


@router.get("/notifications")
def notifications(db: DB, me: Me, offset: int = 0):
    stmt = inbox(me)
    return [
        dict(actor=person(u, p), **values(n, "id kind post_id read created_at"))
        for n, u, p in db.execute(
            stmt.order_by(Notification.created_at.desc())
            .offset(max(offset, 0))
            .limit(40)
        )
    ]


@router.post("/notifications/read")
def read(db: DB, me: Me, tasks: BackgroundTasks, item: UUID | None = None):
    stmt = update(Notification).where(Notification.user_id == me.id)
    if item:
        stmt = stmt.where(Notification.id == item)
    db.execute(stmt.values(read=True))
    db.commit()
    tasks.add_task(changed, me.id)
