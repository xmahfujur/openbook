from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks
from pydantic import AwareDatetime, Field
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert

from .access import blocked, friends, visible
from .auth import Input
from .community import notify
from .discussion import comment_rows
from .feed import Page, discussion, timeline
from .interests import VOCABULARY
from .models import (
    Asset,
    Attachment,
    Circle,
    Collaboration,
    Comment,
    CommentLike,
    Event,
    FeedFeedback,
    FeedPreferences,
    PhotoLike,
    Post,
    Reaction,
    Report,
    Saved,
    User,
)
from .profile_media import delete_post
from .security import DB, Me, enabled, fail, now

router = APIRouter()


class EditPost(Input):
    layout: Literal["collage", "carousel"] | None = None
    body: str = Field(max_length=5000)
    audience: Literal["public", "friends", "private"]
    images: list[UUID] | None = Field(None, max_length=6)


class Publish(EditPost):
    audience: Literal["public", "friends", "private"] = "public"
    circle_id: UUID | None = None
    collaborators: list[UUID] = Field(default_factory=list, max_length=5)
    comment_scope: Literal["everyone", "friends", "off"] = "everyone"
    ai_label: bool = False
    publish_at: AwareDatetime | None = None
    images: list[UUID] = Field(default_factory=list, max_length=6)
    original: UUID | None = None


class Reply(Input):
    body: str = Field(min_length=1, max_length=1500)
    image: UUID | None = None
    parent: UUID | None = None


def readable(db, me, pid):
    post = db.scalar(
        select(Post).where(Post.id == pid, visible(me.id)).with_for_update()
    )
    if not post:
        fail()
    return post


@router.get("/feed")
def feed(
    db: DB,
    me: Me,
    kind: Literal["home", "friends", "public", "saved"] = "home",
    order: Literal["ranked", "latest"] = "ranked",
    author: UUID | None = None,
    cursor: str | None = None,
    item: UUID | None = None,
    photos: bool = False,
    photo: UUID | None = None,
) -> Page:
    return timeline(db, me.id, kind, author, cursor, item, photos, order, photo)


class InterestsInput(Input):
    topics: list[str] = Field(max_length=len(VOCABULARY))


@router.get("/feed/preferences")
def feed_preferences(db: DB, me: Me):
    prefs = db.get(FeedPreferences, me.id)
    return {"options": list(VOCABULARY), "topics": prefs.topics if prefs else []}


@router.put("/feed/preferences")
def tune(data: InterestsInput, db: DB, me: Me):
    if set(data.topics) - VOCABULARY.keys():
        fail("Choose a listed interest.", 422)
    topics = sorted(set(data.topics))
    db.execute(
        insert(FeedPreferences)
        .values(user_id=me.id, topics=topics)
        .on_conflict_do_update(
            index_elements=["user_id"], set_={"topics": topics, "updated_at": now()}
        )
    )
    db.commit()


@router.post("/feed/reset")
def reset(db: DB, me: Me):
    stamp = now()
    db.execute(
        insert(FeedPreferences)
        .values(user_id=me.id, topics=[], learn_after=stamp)
        .on_conflict_do_update(
            index_elements=["user_id"],
            set_={"topics": [], "learn_after": stamp, "updated_at": stamp},
        )
    )
    db.execute(delete(FeedFeedback).where(FeedFeedback.user_id == me.id))
    db.commit()


class FeedbackInput(Input):
    choice: Literal["more", "less", "undo"]


@router.put("/posts/{pid}/feedback")
def feedback(pid: UUID, data: FeedbackInput, db: DB, me: Me):
    post = readable(db, me, pid)
    if post.author == me.id:
        fail("Choose another member's post.", 422)
    if data.choice == "undo":
        db.execute(
            delete(FeedFeedback).where(
                FeedFeedback.user_id == me.id, FeedFeedback.post_id == pid
            )
        )
    else:
        db.execute(
            insert(FeedFeedback)
            .values(user_id=me.id, post_id=pid, choice=data.choice)
            .on_conflict_do_update(
                index_elements=["user_id", "post_id"],
                set_={"choice": data.choice, "updated_at": now()},
            )
        )
    db.commit()


def validate_images(db, owner, ids, pid=None):
    if not ids:
        return
    assets = db.scalars(
        select(Asset.id)
        .where(Asset.id.in_(ids), Asset.owner == owner)
        .order_by(Asset.id)
        .with_for_update()
    ).all()
    used = select(Attachment.asset_id).where(Attachment.asset_id.in_(assets))
    if pid:
        used = used.where(Attachment.post_id != pid)
    if len(assets) != len(ids) or db.scalar(used):
        fail("Invalid or previously attached image.", 400)


@router.post("/posts", status_code=201)
def create(data: Publish, db: DB, me: Me):
    enabled(db, "posting")
    from .studio import moderate

    moderate(db, me, data.body, Post)
    if not (data.body.strip() or data.images or data.original):
        fail("Write a post or add an image.", 422)
    if data.original:
        source = readable(db, me, data.original)
        if source.original:
            fail("Share the original post.", 400)
    if data.publish_at and (data.publish_at <= now() or data.original):
        fail("Choose a future time for a new post.", 422)
    if data.circle_id:
        if (
            data.audience != "private"
            or data.original
            or not db.scalar(
                select(Circle)
                .where(Circle.owner == me.id, Circle.id == data.circle_id)
                .with_for_update()
            )
        ):
            fail("Select one of your own circles.", 422)
    guests = set(data.collaborators)
    if guests:
        if data.audience != "public" or data.original or data.publish_at:
            fail("Collaborations require an immediate public post.", 422)
        valid = db.scalars(
            select(User.id).where(
                User.id.in_(guests),
                User.status == "active",
                friends(me.id, User.id),
                ~blocked(me.id, User.id),
            )
        )
        if set(valid) != guests:
            fail("Invite current friends only.", 422)
    validate_images(db, me.id, data.images)
    post = Post(
        circle_id=data.circle_id,
        author=me.id,
        body=data.body.strip(),
        audience=data.audience,
        original=data.original,
        layout=data.layout or "collage",
        comment_scope=data.comment_scope,
        ai_label=data.ai_label,
    )
    if data.publish_at:
        post.created_at = data.publish_at
    db.add(post)
    db.flush()
    for uid in guests:
        db.add(Collaboration(post_id=post.id, user_id=uid))
    for i, aid in enumerate(data.images):
        db.add(Attachment(post_id=post.id, asset_id=aid, position=str(i)))
    db.add(Event(kind="post.created", payload={"post": str(post.id)}))
    db.commit()
    return {"id": post.id}


@router.get("/posts/scheduled")
def scheduled(db: DB, me: Me):
    rows = db.execute(
        select(Post.id, Post.created_at, Post.body, Post.audience)
        .where(
            Post.author == me.id,
            Post.deleted_at.is_(None),
            Post.created_at > func.now(),
        )
        .order_by(Post.created_at)
        .limit(50)
    )
    return [dict(row) for row in rows.mappings()]


@router.delete("/posts/scheduled/{pid}")
def cancel_scheduled(pid: UUID, db: DB, me: Me):
    post = db.scalar(
        select(Post)
        .where(Post.id == pid, Post.author == me.id, Post.deleted_at.is_(None))
        .with_for_update()
    )
    if not post or post.created_at <= now():
        fail("This post is no longer scheduled.", 404)
    delete_post(db, post)
    db.commit()


@router.patch("/posts/{pid}")
def edit(pid: UUID, data: EditPost, db: DB, me: Me):
    p = readable(db, me, pid)
    if me.id != p.author:
        fail()
    from .models import Board
    from .studio import moderate

    moderate(db, me, data.body)
    for campaign in db.scalars(
        select(Board).where(
            Board.kind == "ads", Board.post_id == pid, Board.state == "active"
        )
    ):
        campaign.state = "pending"
    if p.circle_id and data.audience != "private":
        fail("Circle posts cannot be widened.", 422)
    if data.audience != "public":
        db.execute(delete(Collaboration).where(Collaboration.post_id == pid))
    if p.photo_kind and data.images is not None:
        fail("Change this photo from your profile.", 422)
    if data.images is not None:
        validate_images(db, me.id, data.images, pid)
        # Keep likes when a photo changes position, drop them on detachment.
        db.execute(
            delete(PhotoLike).where(
                PhotoLike.post_id == pid, PhotoLike.asset_id.not_in(data.images)
            )
        )
        db.execute(delete(Attachment).where(Attachment.post_id == pid))
        for i, aid in enumerate(data.images):
            db.add(Attachment(post_id=pid, asset_id=aid, position=str(i)))
    if (
        not data.body.strip()
        and not p.original
        and not db.scalar(select(Attachment.asset_id).where(Attachment.post_id == pid))
    ):
        fail("Post cannot be empty.", 422)
    p.body = data.body.strip()
    p.audience = data.audience
    if data.layout:
        p.layout = data.layout
    db.commit()


@router.delete("/posts/{pid}")
def remove(pid: UUID, db: DB, me: Me):
    p = db.get(Post, pid)
    if not p or me.id != p.author:
        fail()
    delete_post(db, p)
    db.commit()


@router.post("/posts/{pid}/save")
def save(pid: UUID, db: DB, me: Me):
    readable(db, me, pid)
    row = db.get(Saved, (me.id, pid))
    if row:
        db.delete(row)
    else:
        db.add(Saved(user_id=me.id, post_id=pid))
    db.commit()


@router.put("/posts/{pid}/photos/{aid}/like")
def like_photo(pid: UUID, aid: UUID, liked: bool, db: DB, me: Me):
    readable(db, me, pid)
    if not db.get(Attachment, (pid, aid)):
        fail()
    if liked:
        db.execute(
            insert(PhotoLike)
            .values(post_id=pid, asset_id=aid, user_id=me.id)
            .on_conflict_do_nothing()
        )
    else:
        db.execute(
            delete(PhotoLike).where(
                PhotoLike.post_id == pid,
                PhotoLike.asset_id == aid,
                PhotoLike.user_id == me.id,
            )
        )
    db.commit()


@router.put("/posts/{pid}/reaction/{kind}")
def react(
    pid: UUID,
    kind: Literal["like", "love", "wow", "laugh", "sad", "none"],
    db: DB,
    me: Me,
    tasks: BackgroundTasks,
):
    p = readable(db, me, pid)
    row = db.get(Reaction, (pid, me.id))
    if kind == "none":
        if row:
            db.delete(row)
    elif row:
        row.kind = kind
    else:
        db.add(Reaction(user_id=me.id, post_id=pid, kind=kind))
        notify(db, tasks, p.author, me.id, "reacted to your post", pid)
    db.commit()


@router.get("/posts/{pid}/comments")
def comments(
    pid: UUID,
    db: DB,
    me: Me,
    offset: int = 0,
    order: Literal["flat", "relevant", "newest"] = "flat",
    parent: UUID | None = None,
):
    if not db.scalar(select(Post.id).where(Post.id == pid, visible(me.id))):
        fail()
    return comment_rows(db, me.id, [pid], order=order, parent=parent, offset=offset)


@router.put("/comments/{cid}/like")
def like_comment(cid: UUID, liked: bool, db: DB, me: Me):
    if not db.scalar(
        select(Comment.id)
        .join(Post, Post.id == Comment.post_id)
        .where(Comment.id == cid, discussion(me.id), visible(me.id))
    ):
        fail()
    if liked:
        db.execute(
            insert(CommentLike)
            .values(comment_id=cid, user_id=me.id)
            .on_conflict_do_nothing()
        )
    else:
        db.execute(
            delete(CommentLike).where(
                CommentLike.comment_id == cid, CommentLike.user_id == me.id
            )
        )
    db.commit()


@router.post("/posts/{pid}/comments")
def comment(pid: UUID, data: Reply, db: DB, me: Me, tasks: BackgroundTasks):
    p = readable(db, me, pid)
    enabled(db, "comments")
    from .studio import moderate

    moderate(db, me, data.body, Comment, p.author)
    if p.comment_scope == "off" or (
        p.comment_scope == "friends"
        and p.author != me.id
        and not db.scalar(select(friends(me.id, p.author)))
    ):
        fail("Comments are restricted on this post.", 403)
    if not data.body.strip():
        fail("Comment cannot be empty.", 422)
    if data.image and not db.scalar(
        select(Asset.id).where(Asset.id == data.image, Asset.owner == me.id)
    ):
        fail()
    if data.parent:
        parent = db.scalar(
            select(Comment).where(
                Comment.id == data.parent, Comment.post_id == pid, discussion(me.id)
            )
        )
        if not parent:
            fail()
        notify(db, tasks, parent.author, me.id, "replied to your comment", pid)
    else:
        notify(db, tasks, p.author, me.id, "commented on your post", pid)
    row = Comment(
        author=me.id,
        post_id=pid,
        parent=data.parent,
        body=data.body.strip(),
        image=data.image,
    )
    db.add(row)
    db.commit()
    return {"id": row.id}


@router.delete("/comments/{cid}")
def delete_comment(cid: UUID, db: DB, me: Me):
    row = db.get(Comment, cid)
    if not row or row.author != me.id:
        fail()
    db.delete(row)
    db.commit()


class Flag(Input):
    reason: str = Field(min_length=1, max_length=500)


@router.post("/reports/{kind}/{uid}")
def report(kind: Literal["user", "post"], uid: UUID, data: Flag, db: DB, me: Me):
    subject = (
        readable(db, me, uid).author
        if kind == "post"
        else db.scalar(
            select(User.id).where(
                User.id == uid, User.status == "active", ~blocked(me.id, uid)
            )
        )
    )
    if not subject or me.id == subject:
        fail()
    db.add(
        Report(
            reporter=me.id,
            subject=subject,
            post_id=uid if kind == "post" else None,
            reason=data.reason,
        )
    )
    db.commit()
