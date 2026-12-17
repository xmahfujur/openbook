from datetime import date, timedelta
from typing import Annotated, Literal
from uuid import UUID

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, BackgroundTasks, Request, Response
from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
    field_validator,
)
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from .cleanup import clean
from .config import settings
from .interests import VOCABULARY
from .models import (
    Asset,
    Audit,
    ChatKey,
    Credential,
    Event,
    FeedPreferences,
    Identity,
    LoginSession,
    Preferences,
    Privacy,
    Profile,
    Reel,
    Reset,
    Story,
    User,
    Verification,
)
from .providers import send
from .security import (
    COOKIE,
    DB,
    Me,
    cookie,
    csrf,
    digest,
    enabled,
    fail,
    limit,
    now,
    token,
)

router = APIRouter(prefix="/auth")
hasher = PasswordHasher(memory_cost=32768, time_cost=3, parallelism=1)
dummy = hasher.hash(token())


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


Name = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=50, pattern=r"^[^\x00-\x1f<>]+$"
    ),
]
Handle = Annotated[
    str, StringConstraints(strip_whitespace=True, pattern="^[a-z0-9_]{3,30}$")
]


class Names(Input):
    first_name: Name
    last_name: Name
    username: Handle


class NewPassword(Input):
    password: str = Field(min_length=12, max_length=128)

    @field_validator("password")
    @classmethod
    def strong(cls, v):
        if not (
            any(c.islower() for c in v)
            and any(c.isupper() for c in v)
            and any(c.isdigit() for c in v)
            and any(not c.isalnum() and not c.isspace() for c in v)
        ):
            raise ValueError(
                "Include upper and lowercase letters, a number and a symbol."
            )
        return v


class Email(Input):
    email: EmailStr

    @field_validator("email")
    @classmethod
    def normalize(cls, v):
        return v.lower()


class Registration(Names, NewPassword, Email):
    mobile: str | None = Field(None, pattern=r"^\+[1-9][0-9]{7,14}$")
    gender: Literal["Woman", "Man", "Non-binary", "Prefer not to say"] | None = None
    birthday: date
    terms: Literal[True]
    # Older clients can finish topic selection at first sign-in.
    topics: list[str] = Field(default_factory=list, max_length=len(VOCABULARY))

    @field_validator("topics")
    @classmethod
    def known_topics(cls, topics):
        if set(topics) - VOCABULARY.keys():
            raise ValueError("Choose a listed interest.")
        return sorted(set(topics))

    @field_validator("birthday", mode="before")
    @classmethod
    def age(cls, v):
        if not isinstance(v, str) or len(v) != 10:
            raise ValueError("Enter a valid date of birth.")
        born = date.fromisoformat(v)
        today = date.today()
        age = (
            today.year - born.year - ((today.month, today.day) < (born.month, born.day))
        )
        if age < settings.min_age or age > 120:
            raise ValueError(
                f"Enter a valid birthday. Minimum age is {settings.min_age}."
            )
        return born


class Delivery(BaseModel):
    message: str
    preview: str | None = None


ChatPublic = Annotated[str, Field(pattern=r"^[A-Za-z0-9+/]{43}=$")]


class Login(Input):
    chat_device: ChatPublic | None = None
    identifier: str = Field(min_length=1, max_length=254)
    password: str = Field(max_length=128)
    code: str = Field("", max_length=64)
    remember: bool = False
    reactivate: bool = False


class Link(Input):
    token: str = Field(min_length=32, max_length=100)


class NewAccess(NewPassword, Link):
    pass


class Change(NewPassword):
    current: str = Field(max_length=128)


class Confirm(Input):
    password: str = Field(max_length=128)


class ChangeEmail(Email, Confirm):
    pass


def check(password, cred):
    try:
        return (
            hasher.verify(cred.password_hash if cred else dummy, password)
            and cred is not None
        )
    except VerificationError:
        return False


def confirm(db, me, password, req):
    limit(db, req, "confirm", str(me.id), 8)
    db.get(User, me.id, with_for_update=True)
    if not db.get(LoginSession, req.state.sid):
        fail("Sign in to continue.", 401)
    if not check(password, db.get(Credential, me.id)):
        fail("Incorrect password.", 400)


def issue(db, user_id, email, reset=False):
    model = Reset if reset else Verification
    db.execute(delete(model).where(model.user_id == user_id))
    raw = token()
    path = "reset" if reset else "verify"
    db.add(
        model(
            user_id=user_id,
            digest=digest(raw),
            expires=now() + timedelta(minutes=30 if reset else 1440),
            **({} if reset else {"email": email}),
        )
    )
    return f"{settings.frontend_origin}/{path}#token={raw}"


def delivery(email, link, private=False):
    generic = "If this address is eligible, a link can be delivered. Check your inbox or try again later."
    if not settings.production and not settings.mail:
        return Delivery(
            message="Local preview only. No email was sent." if link else generic,
            preview=link,
        )
    if not settings.mail:
        return Delivery(message="Email service unavailable. Try again later.")
    if link:
        success = send(
            email,
            "Your OpenBook link",
            "Open this single-use link to continue:\n"
            + link
            + "\nIgnore this if you did not request it.",
        )
        if not private:
            return Delivery(
                message="Check your email for your verification link."
                if success
                else "Delivery failed. Request another verification link later."
            )
    return Delivery(message=generic)


def save_unique(db):
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        fail("That username or email is already in use.", 409)


@router.get("/bootstrap")
def bootstrap(req: Request, res: Response):
    return {
        "csrf": csrf(req, res),
        "minAge": settings.min_age,
        "topics": list(VOCABULARY),
        "media": settings.media,
        "reels": settings.remote_storage or not settings.production,
        "photoFallback": bool(settings.imgbb_api_key and settings.cloudinary_url),
        "mail": settings.mail,
        "session": bool(req.cookies.get(COOKIE)),
    }


@router.post("/register", status_code=201)
def register(data: Registration, req: Request, db: DB) -> Delivery:
    enabled(db, "registration")
    limit(db, req, "register", data.email, 6)
    if db.scalar(select(User.id).where(User.username == data.username)) or db.scalar(
        select(Identity.user_id).where(Identity.email == data.email)
    ):
        fail("That username or email is already in use.", 409)
    user = User(username=data.username)
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        fail("Username unavailable.", 409)
    uid = user.id
    db.add_all(
        [
            Identity(user_id=uid, email=data.email),
            FeedPreferences(user_id=uid, topics=data.topics),
            Profile(
                user_id=uid,
                setup_pending=True,
                **data.model_dump(
                    include={"first_name", "last_name", "mobile", "birthday", "gender"}
                ),
            ),
            Credential(user_id=uid, password_hash=hasher.hash(data.password)),
            Privacy(user_id=uid),
            Preferences(user_id=uid),
            Audit(event="terms.accepted", actor=uid),
        ]
    )
    link = issue(db, uid, data.email)
    save_unique(db)
    return delivery(data.email, link)


@router.post("/resend")
@router.post("/forgot")
def recover(data: Email, req: Request, db: DB, tasks: BackgroundTasks) -> Delivery:
    reset = req.url.path.endswith("/forgot")
    limit(db, req, "recovery", data.email, 4)
    user = db.scalar(
        select(User)
        .join(Identity)
        .where(
            Identity.email == data.email,
            User.status.in_(["active", "deactivated"] if reset else ["pending"]),
        )
        .with_for_update()
    )
    link = issue(db, user.id, data.email, reset) if user else None
    db.commit()
    if settings.mail:
        if link:
            tasks.add_task(delivery, data.email, link, True)
        return delivery(data.email, None, True)
    return delivery(data.email, link, True)


def consume(db, model, raw):
    value = digest(raw)
    uid = db.scalar(select(model.user_id).where(model.digest == value))
    if uid:
        db.get(User, uid, with_for_update=True)
    row = db.execute(
        delete(model)
        .where(model.digest == value, model.expires > now())
        .returning(model)
    ).scalar_one_or_none()
    if not row:
        fail("Invalid or expired link. Request a new one.", 400)
    return row


@router.post("/verify")
def verify(data: Link, db: DB):
    row = consume(db, Verification, data.token)
    user = db.get(User, row.user_id)
    identity = db.get(Identity, user.id)
    if user.status == "pending":
        user.status = "active"
    elif user.status != "active":
        fail("Account unavailable.", 400)
    identity.verified = True
    identity.email = row.email
    revoke_all(db, user.id)
    db.add(Audit(actor=user.id, event="email.verified"))
    save_unique(db)
    return {"message": "Email verified. You can now log in."}


def revoke_all(db, uid):
    for table in (LoginSession, Reset, Verification):
        db.execute(delete(table).where(table.user_id == uid))


def replace_password(db, uid, password):
    db.get(Credential, uid).password_hash = hasher.hash(password)
    revoke_all(db, uid)
    chat = db.get(ChatKey, uid, with_for_update=True)
    if chat:
        chat.backup = None
    db.add(Audit(actor=uid, event="password.changed"))
    db.commit()
    return {"message": "Password updated. Log in again."}


@router.post("/reset")
def reset(data: NewAccess, db: DB):
    return replace_password(db, consume(db, Reset, data.token).user_id, data.password)


@router.post("/login")
def login(data: Login, req: Request, res: Response, db: DB, tasks: BackgroundTasks):
    identifier = data.identifier.strip().lower()
    limit(db, req, "login.attempt", identifier, 10)
    user = db.scalar(
        select(User)
        .join(Identity)
        .where((Identity.email == identifier) | (User.username == identifier))
        .with_for_update()
    )
    cred = db.get(Credential, user.id) if user else None
    if not check(data.password, cred) or user.status == "suspended":
        fail("Invalid credentials or unavailable account.", 401)
    if user.status == "pending":
        fail("Verify your email before logging in.", 403)
    if user.status == "deactivated":
        if not data.reactivate:
            fail("Confirm reactivation to log in.", 409)
        user.status = "active"
    from .protection import factor

    factor(db, user.id, data.code)
    return start_session(db, user, req, res, tasks, data.remember, data.chat_device)


def start_session(db, user, req, res, tasks, remember, chat_device=None):
    device = req.headers.get("user-agent", "Unknown")[:180]
    previous = db.scalar(
        select(Audit.id).where(Audit.actor == user.id, Audit.event == "login.success")
    )
    known = db.scalar(
        select(LoginSession.id).where(
            LoginSession.user_id == user.id,
            LoginSession.device == device,
            LoginSession.expires > now(),
        )
    )
    if previous and not known:
        from .models import Notice

        warning = (
            "Sign-in from a new browser or expired session. Review active sessions if this wasn't you. "
            + device
        )
        db.add(Notice(kind="login", recipient=user.id, body=warning))
        if settings.mail:
            tasks.add_task(
                send, db.get(Identity, user.id).email, "New OpenBook sign-in", warning
            )
    raw = token()
    age = 2592000 if remember else 43200
    db.execute(
        delete(LoginSession).where(
            (LoginSession.digest == digest(req.cookies.get(COOKIE, "")))
            | (LoginSession.expires < now())
        )
    )
    db.add(
        LoginSession(
            chat_device=chat_device,
            user_id=user.id,
            digest=digest(raw),
            expires=now() + timedelta(seconds=age),
            device=req.headers.get("user-agent", "Unknown")[:180],
        )
    )
    db.add(Audit(actor=user.id, event="login.success"))
    db.commit()
    cookie(res, COOKIE, raw, age if remember else None)
    if chat_device:
        from .realtime import emit

        tasks.add_task(emit, [user.id], {"kind": "key-sync"})
        return {"username": user.username, "account": user.id}
    return {"username": user.username}


@router.get("/sessions")
def sessions(req: Request, db: DB, me: Me):
    return [
        {
            "id": s.id,
            "device": s.device,
            "current": s.id == req.state.sid,
            "expires": s.expires,
        }
        for s in db.scalars(
            select(LoginSession).where(
                LoginSession.user_id == me.id, LoginSession.expires > now()
            )
        )
    ]


@router.delete("/sessions/{sid}")
def revoke(sid: UUID, db: DB, me: Me):
    db.execute(
        delete(LoginSession).where(
            LoginSession.id == sid, LoginSession.user_id == me.id
        )
    )
    db.commit()


@router.post("/logout")
def logout(req: Request, res: Response, db: DB):
    db.execute(
        delete(LoginSession).where(
            LoginSession.digest == digest(req.cookies.get(COOKIE, ""))
        )
    )
    db.commit()
    cookie(res, COOKIE, "", 0)


@router.post("/password")
def change(data: Change, req: Request, db: DB, me: Me):
    confirm(db, me, data.current, req)
    return replace_password(db, me.id, data.password)


@router.post("/email")
def email_change(data: ChangeEmail, req: Request, db: DB, me: Me) -> Delivery:
    confirm(db, me, data.password, req)
    if db.scalar(select(Identity.user_id).where(Identity.email == data.email)):
        fail("Email unavailable.", 409)
    link = issue(db, me.id, data.email)
    db.commit()
    return delivery(data.email, link)


@router.post("/account/{action}")
def close(
    action: Literal["deactivate", "delete"],
    tasks: BackgroundTasks,
    data: Confirm,
    req: Request,
    res: Response,
    db: DB,
    me: Me,
):
    confirm(db, me, data.password, req)
    revoke_all(db, me.id)
    if action == "deactivate":
        me.status = "deactivated"
    else:
        for asset in db.scalars(select(Asset).where(Asset.owner == me.id)):
            if asset.provider_url:
                # ImgBB returns a manual removal page, not a deletion API.
                db.add(Event(kind="imgbb.remove", payload={"url": asset.delete_url}))
            else:
                db.add(Event(kind="storage.delete", payload={"key": asset.object_key}))
        for key in db.scalars(
            select(Story.object_key).where(
                Story.author == me.id,
                Story.object_key.is_not(None),
                Story.provider_url.is_(None),
            )
        ):
            db.add(Event(kind="storage.delete", payload={"key": key}))
        for url in db.scalars(
            select(Story.delete_url).where(
                Story.author == me.id, Story.archive, Story.delete_url.is_not(None)
            )
        ):
            db.add(Event(kind="imgbb.remove", payload={"url": url}))
        for key in db.scalars(select(Reel.object_key).where(Reel.author == me.id)):
            db.add(Event(kind="storage.delete", payload={"key": key}))
        db.delete(me)
        if settings.remote_storage:
            tasks.add_task(clean)
    db.commit()
    cookie(res, COOKIE, "", 0)
