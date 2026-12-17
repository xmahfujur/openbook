from uuid import uuid4

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Index,
    Integer,
    String,
    Text,
    Uuid,
    func,
    literal_column,
)
from sqlalchemy import CheckConstraint as Check
from sqlalchemy import Column as C
from sqlalchemy import ForeignKey as FK
from sqlalchemy import UniqueConstraint as Unique
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    created_at = C(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = C(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


def key():
    return C(Uuid, primary_key=True, default=uuid4)


def ref(table="users", pk=False, optional=False):
    return C(
        Uuid,
        FK(table + ".id", ondelete="SET NULL" if optional else "CASCADE"),
        primary_key=pk,
        nullable=optional,
    )


def value(default):
    return C(String(32), default=default, nullable=False)


def flag(default=True):
    return C(Boolean, default=default, nullable=False)


def choices(column, values="public friends private"):
    return Check(column + " IN (" + ",".join(repr(v) for v in values.split()) + ")")


class User(Base):
    __tablename__ = "users"
    id = key()
    username = C(String(30), unique=True, nullable=False)
    status = value("pending")
    role = value("member")
    blue_badge = C(Boolean, server_default="false", nullable=False)
    official = C(Boolean, server_default="false", nullable=False)
    staff_role = C(String(16))
    __table_args__ = (
        choices("status", "pending active suspended deactivated"),
        choices("role", "member admin"),
        choices("staff_role", "manager moderator publisher developer"),
        Check("NOT official OR (staff_role IS NULL AND role = 'member')"),
        Check("username ~ '^[a-z0-9_]{3,30}$'"),
    )


class FeaturePause(Base):
    __tablename__ = "feature_pauses"
    feature = C(String(24), primary_key=True)
    actor = ref(optional=True)


class Profile(Base):
    __tablename__ = "user_profiles"
    user_id = ref(pk=True)
    first_name = C(String(50), nullable=False)
    last_name = C(String(50), nullable=False)
    birthday = C(Date, nullable=False)
    setup_pending = C(Boolean, server_default="false", nullable=False)
    questions = C(Boolean, server_default="false", nullable=False)
    gender = C(String(40))
    mobile = C(String(16))
    bio = C(String(300), default="")
    location = C(String(100), default="")
    profile_theme = C(String(12), server_default="classic", nullable=False)
    accent = C(String(12), server_default="blue", nullable=False)
    website = C(String(500), default="")
    avatar = ref("media_assets", optional=True)
    cover = ref("media_assets", optional=True)


class Identity(Base):
    __tablename__ = "auth_identities"
    user_id = ref(pk=True)
    email = C(String(254), nullable=False, unique=True)
    verified = flag(False)
    __table_args__ = (Check("email = lower(email)"),)


class Credential(Base):
    __tablename__ = "user_credentials"
    user_id = ref(pk=True)
    password_hash = C(Text, nullable=False)


class Token:
    id = key()
    digest = C(String(64), nullable=False, unique=True)
    user_id = ref()
    expires = C(DateTime(timezone=True), nullable=False, index=True)


class LoginSession(Token, Base):
    chat_device = C(String(44))
    chat_packet = C(String(140))
    __tablename__ = "user_sessions"
    device = C(String(180), nullable=False)
    __table_args__ = (Index(None, "user_id"),)


class PushDevice(Base):
    __tablename__ = "push_devices"
    session_id = ref("user_sessions", pk=True)
    endpoint = C(String(2048), unique=True, nullable=False)
    keys = C(JSONB, nullable=False)


class Verification(Token, Base):
    __tablename__ = "email_verification_tokens"
    email = C(String(254), nullable=False)
    __table_args__ = (Unique("user_id"),)


class Reset(Token, Base):
    __tablename__ = "password_reset_tokens"
    __table_args__ = (Unique("user_id"),)


class Privacy(Base):
    __tablename__ = "user_privacy_settings"
    user_id = ref(pk=True)
    audience = value("public")
    requests = value("public")
    friends = value("friends")
    discoverable = flag()
    visibility = value("public")
    __table_args__ = (
        choices("audience"),
        choices("requests", "public private"),
        choices("friends"),
        choices("visibility"),
    )


class Preferences(Base):
    __tablename__ = "user_notification_preferences"
    user_id = ref(pk=True)
    in_app = flag()
    email = flag(False)


class Message(Base):
    __tablename__ = "messages"
    id = key()
    source = ref()
    target = ref()
    body = C(String(2000), nullable=False)
    image = ref("media_assets", optional=True)
    read_at = C(DateTime(timezone=True))
    __table_args__ = (
        Check("source <> target"),
        Check("length(trim(body)) > 0"),
        Index("ix_message_pair", "source", "target", "created_at", "id"),
        Index("ix_message_inbox", "target", "source", "read_at"),
        Index("ix_message_image", "image", postgresql_where=image.is_not(None)),
    )


class Edge:
    source = ref(pk=True)
    target = ref(pk=True)


class Invitation(Edge, Base):
    __tablename__ = "friend_requests"
    __table_args__ = (
        Check("source <> target"),
        Index(
            "ix_pending_pair",
            func.least(literal_column("source"), literal_column("target")),
            func.greatest(literal_column("source"), literal_column("target")),
            unique=True,
        ),
        Index(None, "target"),
    )


class Friendship(Edge, Base):
    __tablename__ = "friendships"
    __table_args__ = (Check("source < target"), Index(None, "target"))


class Follow(Edge, Base):
    __tablename__ = "user_follows"
    __table_args__ = (Check("source <> target"), Index(None, "target"))


class Block(Edge, Base):
    __tablename__ = "user_blocks"
    __table_args__ = (Check("source <> target"), Index(None, "target"))


class Circle(Base):
    __tablename__ = "circles"
    id = key()
    owner = ref()
    name = C(String(50), nullable=False)
    __table_args__ = (Unique("owner", "name"),)


class CircleMember(Base):
    __tablename__ = "circle_members"
    circle_id = ref("circles", pk=True)
    user_id = ref(pk=True)


class Collaboration(Base):
    __tablename__ = "collaborations"
    post_id = ref("posts", pk=True)
    user_id = ref(pk=True)
    accepted = flag(False)
    __table_args__ = (Index(None, "user_id"),)


class Question(Base):
    __tablename__ = "anonymous_questions"
    id = key()
    sender = ref()
    target = ref()
    body = C(String(350), nullable=False)
    answer = C(String(1200))
    muted = flag(False)
    __table_args__ = (Index(None, "target", "created_at"),)


class Vault(Base):
    __tablename__ = "vaults"
    user_id = ref(pk=True)
    salt = C(String(32), nullable=False)
    proof = C(String(160), nullable=False)


class VaultItem(Base):
    __tablename__ = "vault_items"
    id = key()
    owner = ref()
    ciphertext = C(Text, nullable=False)
    __table_args__ = (Index(None, "owner", "created_at"),)


class Post(Base):
    __tablename__ = "posts"
    id = key()
    author = ref()
    body = C(String(5000), nullable=False)
    photo_kind = C(String(10))
    circle_id = ref("circles", optional=True)
    profile_only = C(Boolean, server_default="false", nullable=False)
    comment_scope = C(String(12), server_default="everyone", nullable=False)
    ai_label = C(Boolean, server_default="false", nullable=False)
    sponsor_until = C(DateTime(timezone=True))
    sponsor_paused = C(Boolean, server_default="false", nullable=False)
    layout = C(String(16), server_default="collage", nullable=False)
    audience = value("public")
    original = ref("posts")
    original.nullable = True
    deleted_at = C(DateTime(timezone=True))
    __table_args__ = (
        choices("audience"),
        choices("layout", "collage carousel"),
        choices("comment_scope", "everyone friends off"),
        Index(
            "ix_sponsorship",
            "sponsor_until",
            postgresql_where=sponsor_until.is_not(None),
        ),
        Index("ix_timeline", "created_at", "id"),
        Index("ix_author_posts", "author", "created_at", "id"),
        Index(None, "original"),
        Check("original IS NULL OR original <> id"),
    )


class Reel(Base):
    __tablename__ = "reels"
    id = key()
    author = ref()
    audience = value("public")
    caption = C(String(500), nullable=False)
    object_key = C(String(120), unique=True, nullable=False)
    soundtrack = C(String(40), nullable=False)
    subtitles = C(JSONB, nullable=False)
    __table_args__ = (
        choices("audience"),
        Index("ix_reels_recent", "created_at", "id"),
        Index(None, "author"),
    )


class ReelLike(Base):
    __tablename__ = "reel_likes"
    reel_id = ref("reels", pk=True)
    viewer = ref(pk=True)


class Story(Base):
    __tablename__ = "stories"
    id = key()
    author = ref()
    audience = value("public")
    caption = C(String(280), nullable=False)
    color = value("ocean")
    circle_id = ref("circles", optional=True)
    source_id = C(Uuid, FK("stories.id", ondelete="CASCADE"), index=True)
    archive = C(Boolean, nullable=False, server_default="false")
    allow_repost = C(Boolean, nullable=False, server_default="false")
    sticker = C(JSONB)
    delete_url = C(Text)
    object_key = C(String(120))
    provider_url = C(Text)
    expires = C(DateTime(timezone=True), nullable=False, index=True)
    __table_args__ = (
        choices("audience"),
        choices("color", "ocean sunset forest midnight berry"),
        Check("length(trim(caption)) > 0 OR object_key IS NOT NULL"),
        Index("ix_story_author_expiry", "author", "expires"),
    )


class StoryView(Base):
    __tablename__ = "story_views"
    story_id = ref("stories", pk=True)
    answer = C(String(180))
    viewer = ref(pk=True)
    liked = flag(False)
    __table_args__ = (Index(None, "viewer"),)


class Asset(Base):
    __tablename__ = "media_assets"
    id = key()
    owner = ref()
    object_key = C(String(120), unique=True, nullable=False)
    provider_url = C(Text)
    delete_url = C(Text)
    __table_args__ = (Index(None, "owner"),)


class Attachment(Base):
    __tablename__ = "post_media"
    post_id = ref("posts", pk=True)
    asset_id = ref("media_assets", pk=True)
    position = C(String(1), nullable=False)
    __table_args__ = (Unique("post_id", "position"), Unique("asset_id"))


class Comment(Base):
    __tablename__ = "comments"
    id = key()
    author = ref()
    post_id = ref("posts")
    parent = ref("comments")
    parent.nullable = True
    body = C(String(1500), nullable=False)
    image = ref("media_assets", optional=True)
    __table_args__ = (
        Index("ix_discussion", "post_id", "created_at"),
        Index("ix_comment_history", "author", "created_at"),
        Index("ix_comment_image", "image", postgresql_where=image.is_not(None)),
        Index(None, "parent"),
        Check("length(trim(body))>0"),
    )


class PhotoLike(Base):
    __tablename__ = "photo_likes"
    post_id = ref("posts", pk=True)
    asset_id = ref("media_assets", pk=True)
    user_id = ref(pk=True)


class CommentLike(Base):
    __tablename__ = "comment_likes"
    comment_id = ref("comments", pk=True)
    user_id = ref(pk=True)


class Reaction(Base):
    __tablename__ = "reactions"
    post_id = ref("posts", pk=True)
    user_id = ref(pk=True)
    kind = value("like")
    __table_args__ = (
        choices("kind", "like love laugh wow sad"),
        Index("ix_reaction_history", "user_id", "updated_at"),
    )


class Saved(Base):
    __tablename__ = "saved_posts"
    user_id = ref(pk=True)
    post_id = ref("posts", pk=True)
    __table_args__ = (Index("ix_save_history", "user_id", "created_at"),)


class FeedPreferences(Base):
    __tablename__ = "feed_preferences"
    user_id = ref(pk=True)
    topics = C(JSONB, nullable=False, default=list)
    learn_after = C(DateTime(timezone=True))
    mix = C(JSONB)
    mood = C(String(20))
    mood_until = C(DateTime(timezone=True))


class FeedFeedback(Base):
    __tablename__ = "feed_feedback"
    user_id = ref(pk=True)
    post_id = ref("posts", pk=True)
    choice = value("more")
    __table_args__ = (
        choices("choice", "more less"),
        Index("ix_feedback_history", "user_id", "updated_at"),
        Index("ix_feedback_post", "post_id"),
    )


class Notification(Base):
    __tablename__ = "notifications"
    id = key()
    user_id = ref()
    actor = ref()
    kind = C(String(32), nullable=False)
    post_id = ref("posts")
    post_id.nullable = True
    read = flag(False)
    __table_args__ = (Index("ix_inbox", "user_id", "created_at"),)


class Report(Base):
    __tablename__ = "reports"
    id = key()
    reporter = ref()
    subject = ref()
    post_id = ref("posts")
    post_id.nullable = True
    reason = C(String(500), nullable=False)
    resolved = flag(False)


class Moderation(Base):
    __tablename__ = "moderation_actions"
    id = key()
    admin = ref(optional=True)
    subject = ref(optional=True)
    action = C(String(40), nullable=False)
    post_id = ref("posts", optional=True)


class Audit(Base):
    __tablename__ = "audit_logs"
    id = key()
    actor = ref(optional=True)
    event = C(String(64), nullable=False)
    fingerprint = C(String(64))
    __table_args__ = (Index("ix_attempt", "fingerprint", "event", "created_at"),)


class Event(Base):
    __tablename__ = "outbox_events"
    id = key()
    kind = C(String(64), nullable=False)
    payload = C(JSONB, nullable=False)
    processed = flag(False)


class ChatKey(Base):
    previous = C(JSONB)
    backup = C(String(80))
    archive = C(JSONB)
    __tablename__ = "chat_keys"
    user_id = ref(pk=True)
    public = C(String(44), nullable=False)


class Room(Base):
    __tablename__ = "chat_rooms"
    id = key()
    direct = C(String(74), unique=True)
    title = C(String(64))
    state = value("active")
    initiator = ref(optional=True)
    lifetime = C(Integer, nullable=False, default=0)


class Participant(Base):
    __tablename__ = "chat_members"
    room = ref("chat_rooms", pk=True)
    user_id = ref(pk=True)
    seen = C(DateTime(timezone=True))
    pinned = flag(False)
    theme = value("blue")
    wallpaper = value("plain")
    __table_args__ = (Index(None, "user_id"),)


class Letter(Base):
    __tablename__ = "chat_letters"
    id = key()
    room = ref("chat_rooms")
    source = ref()
    envelope = C(JSONB, nullable=False)
    attachment = C(Text)
    reply = ref("chat_letters", optional=True)
    expires = C(DateTime(timezone=True))
    edited = flag(False)
    reactions = C(JSONB, nullable=False, default=dict)
    __table_args__ = (
        Index("ix_letters_room", "room", "created_at", "id"),
        Index(None, "expires", postgresql_where=expires.is_not(None)),
    )


class Portrait(Base):
    __tablename__ = "portraits"
    user_id = ref(pk=True)
    data = C(JSONB, nullable=False, default=dict)
    locked = flag(False)
    hide_counts = flag(False)
    filters = C(JSONB, nullable=False, default=list)
    measure = flag()


class Attention(Base):
    __tablename__ = "post_attention"
    user_id = ref(pk=True)
    post_id = ref("posts", pk=True)
    dwell = C(Integer, nullable=False, default=0)
    slides = C(Integer, nullable=False, default=0)
    clicks = flag(False)
    campaign = C(Uuid)
    __table_args__ = (Index(None, "post_id"),)


class Daily(Base):
    __tablename__ = "daily_activity"
    user_id = ref(pk=True)
    day = C(Date, primary_key=True)
    pulses = C(Integer, nullable=False, default=1)


class Protection(Base):
    __tablename__ = "protection"
    user_id = ref(pk=True)
    secret = C(Text)
    pending = C(Text)
    last_step = C(Integer)
    codes = C(JSONB, default=list, nullable=False)


class WebKey(Base):
    __tablename__ = "web_keys"
    id = C(Text, primary_key=True)
    user_id = ref()
    material = C(Text, nullable=False)
    counter = C(Integer, nullable=False)
    device = C(String(180), nullable=False)


class Ceremony(Base):
    __tablename__ = "ceremonies"
    id = C(String(64), primary_key=True)
    user_id = ref(optional=True)
    purpose = value("login")
    challenge = C(Text, nullable=False)
    expires = C(DateTime(timezone=True), nullable=False)


class Limited(Base):
    __tablename__ = "limited_accounts"
    source = ref(pk=True)
    target = ref(pk=True)


class Supervision(Base):
    __tablename__ = "supervision"
    child = ref(pk=True)
    adult = ref()
    accepted = flag(False)
    minutes = C(Integer, nullable=False, default=60)


class Board(Base):
    __tablename__ = "boards"
    id = key()
    owner = ref()
    kind = value("groups")
    title = C(String(100), nullable=False)
    details = C(Text, nullable=False)
    area = C(String(100), nullable=False)
    link = C(Text)
    image = ref("media_assets", optional=True)
    private = flag(False)
    starts = C(DateTime(timezone=True))
    price = C(Integer)
    state = value("active")
    post_id = ref("posts")
    post_id.nullable = True
    __table_args__ = (
        Index(None, "kind", "state", "created_at"),
        Index(None, "owner"),
    )


class Enrollment(Base):
    __tablename__ = "board_members"
    board = ref("boards", pk=True)
    user_id = ref(pk=True)
    state = value("joined")


class Bulletin(Base):
    __tablename__ = "board_posts"
    id = key()
    board = ref("boards")
    author = ref()
    body = C(Text, nullable=False)
    __table_args__ = (Index(None, "board", "created_at"),)


class BroadcastSignal(Base):
    __tablename__ = "stream_signals"
    id = key()
    board = ref("boards")
    source = ref()
    target = ref()
    data = C(JSONB, nullable=False)


class Notice(Base):
    __tablename__ = "member_notices"
    id = key()
    actor = ref(optional=True)
    recipient = ref(optional=True)
    kind = value("warning")
    body = C(Text, nullable=False)
    appeal = C(Text)
    decision = C(Text)
    active = flag()


class Rollout(Base):
    __tablename__ = "rollouts"
    feature = C(String(24), primary_key=True)
    percent = C(Integer, nullable=False)
