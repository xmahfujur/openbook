"""Viewer-aware comment threads and bounded feed previews."""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import case, func, select

from .access import active, blocked, friends
from .community import Person, person
from .models import Comment, CommentLike, Profile, User


class CommentView(BaseModel):
    post_id: UUID
    id: UUID
    parent: UUID | None
    created_at: datetime
    author: Person
    body: str
    image: UUID | None
    replies: int
    likes: int
    liked: bool


def discussion(me):
    return active(Comment.author) & ~blocked(me, Comment.author)


def comment_rows(
    db, me, ids, *, preview=False, order="relevant", parent=None, offset=0
):
    # Rank lightweight IDs across the page before joining text and profiles.
    scoped = (
        select(
            Comment.id,
            Comment.author,
            Comment.post_id,
            Comment.parent,
            Comment.created_at,
        )
        .where(Comment.post_id.in_(ids), discussion(me))
        .cte("scoped")
    )
    c = scoped.c
    replies = (
        select(c.parent, func.count().label("n"))
        .where(c.parent.is_not(None))
        .group_by(c.parent)
        .subquery()
    )
    likes = (
        select(
            CommentLike.comment_id,
            func.count().label("n"),
            func.bool_or(CommentLike.user_id == me).label("mine"),
        )
        .where(
            CommentLike.comment_id.in_(select(c.id)),
            active(CommentLike.user_id),
            ~blocked(me, CommentLike.user_id),
        )
        .group_by(CommentLike.comment_id)
        .subquery()
    )
    reply_count = func.coalesce(replies.c.n, 0)
    like_count = func.coalesce(likes.c.n, 0)
    score = case((friends(me, c.author), 3), else_=0) + reply_count * 2 + like_count
    sort = [c.created_at.desc(), c.id.desc()]
    if order == "relevant":
        sort.insert(0, score.desc())
    # Re-root replies when their parent is hidden from this viewer.
    ancestors = scoped.alias()
    stmt = (
        select(
            c.id,
            ancestors.c.id.label("parent"),
            reply_count.label("replies"),
            like_count.label("likes"),
            func.coalesce(likes.c.mine, False).label("liked"),
            func.row_number()
            .over(partition_by=c.post_id, order_by=sort)
            .label("position"),
        )
        .select_from(scoped)
        .outerjoin(ancestors, ancestors.c.id == c.parent)
        .outerjoin(replies, replies.c.parent == c.id)
        .outerjoin(likes, likes.c.comment_id == c.id)
    )
    if order != "flat":
        stmt = stmt.where(ancestors.c.id == parent)
    ranked = stmt.subquery()
    r = ranked.c
    rows = (
        select(Comment, User, Profile, r.parent, r.replies, r.likes, r.liked)
        .join(ranked, r.id == Comment.id)
        .join(User, User.id == Comment.author)
        .join(Profile, Profile.user_id == User.id)
        .order_by(r.position)
    )
    if preview:
        rows = rows.where(r.position <= 2)
    else:
        rows = rows.offset(max(0, offset)).limit(30)
    return [
        CommentView(
            id=row.id,
            post_id=row.post_id,
            author=person(user, profile),
            parent=parent_id,
            body=row.body,
            image=row.image,
            created_at=row.created_at,
            replies=n,
            likes=count,
            liked=liked,
        )
        for row, user, profile, parent_id, n, count, liked in db.execute(rows)
    ]
