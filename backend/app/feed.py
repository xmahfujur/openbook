"""Cursor selection and bounded, batched hydration of the read model."""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import func, or_, select, tuple_

from .access import active, blocked, friends, joint, visible
from .community import Person, people
from .discussion import CommentView, comment_rows, discussion
from .models import (
    Attachment,
    Portrait,
    Limited,
    Board,
    Collaboration,
    Comment,
    FeaturePause,
    FeedFeedback,
    FeedPreferences,
    Follow,
    PhotoLike,
    Post,
    Reaction,
    Saved,
    User,
)
from .ranking import ranked_page
from .security import fail, released


class PhotoTotal(BaseModel):
    count: int
    liked: bool


class Story(BaseModel):
    id: UUID
    author: Person
    created_at: datetime
    audience: str
    body: str
    photo_kind: str | None
    images: list[UUID]
    photo_likes: dict[UUID, PhotoTotal]
    layout: str
    previews: list[CommentView]
    counts: dict[str, int]
    reaction: str | None
    saved: bool
    comments: int
    can_comment: bool
    ai_label: bool
    sponsored: bool
    circle: bool
    collaborators: list[Person]
    original: "Story|None" = None
    reason: str | None = None
    feedback: str | None = None
    campaign: UUID | None = None
    destination: str | None = None


class Page(BaseModel):
    items: list[Story]
    cursor: str | None


def timeline(
    db, me, kind, author, cursor, item, photos=False, order="ranked", photo=None
):
    stmt = select(Post).where(visible(me))
    if photo:
        stmt = stmt.where(
            Post.id.in_(select(Attachment.post_id).where(Attachment.asset_id == photo))
        )
        return hydrate(db, me, db.scalars(stmt).all(), None, {}, {})
    if not (photos or item or kind == "saved"):
        stmt = stmt.where(~Post.profile_only)
    if photos:
        stmt = stmt.where(
            select(Attachment.post_id).where(Attachment.post_id == Post.id).exists()
        )
    if item:
        stmt = stmt.where(Post.id == item)
    elif author:
        stmt = stmt.where(or_(Post.author == author, joint(author)))
    elif kind == "home":
        prefs = db.get(FeedPreferences, me)
        mix = (
            prefs.mix
            if prefs and prefs.mix and order == "ranked"
            else {"friends": 50, "creators": 50, "recommended": 0}
        )
        friend = friends(me, Post.author)
        followed = Post.author.in_(select(Follow.target).where(Follow.source == me))
        sources = [Post.author == me, joint(me)]
        if mix["friends"]:
            sources.append(friend)
        if mix["creators"]:
            sources.append(followed & ~friend)
        if mix["recommended"]:
            sources.append(
                (Post.audience == "public")
                & ~friend
                & ~followed
                & Post.sponsor_until.is_(None)
            )
        stmt = stmt.where(or_(*sources))
    elif kind == "friends":
        stmt = stmt.where(friends(me, Post.author))
    elif kind == "saved":
        stmt = stmt.where(Post.id.in_(select(Saved.post_id).where(Saved.user_id == me)))
    else:
        stmt = stmt.where(Post.audience == "public")
    if not (item or author or photos or kind == "saved"):
        stmt = stmt.where(
            ~Post.author.in_(select(Limited.target).where(Limited.source == me))
        )
    if order == "ranked" and not (item or author or photos or kind == "saved"):
        first = not cursor
        rows, cursor, reasons, feedback = ranked_page(db, me, kind, stmt, cursor)
        # Only non-followed official pages need an extra Home placement. Followed
        # posts are already candidates in the ranked cursor and must not repeat.
        if first and kind == "home" and not db.get(FeaturePause, "promotions"):
            promoted = db.scalar(
                select(Post)
                .join(User, User.id == Post.author)
                .where(
                    Post.sponsor_until > func.now(),
                    ~Post.sponsor_paused,
                    User.official,
                    ~Post.author.in_(
                        select(Limited.target).where(Limited.source == me)
                    ),
                    Post.audience == "public",
                    visible(me),
                    ~Post.author.in_(select(Follow.target).where(Follow.source == me)),
                    ~Post.id.in_(
                        select(FeedFeedback.post_id).where(
                            FeedFeedback.user_id == me, FeedFeedback.choice == "less"
                        )
                    ),
                )
                .order_by(func.random())
                .limit(1)
            )
            if promoted:
                rows.insert(2, promoted)
        page = hydrate(db, me, rows, cursor, reasons, feedback)
        if (
            first
            and kind == "home"
            and not db.get(FeaturePause, "promotions")
            and not db.get(FeaturePause, "ads")
            and released(db, "ads", me)
        ):
            ad = db.execute(
                select(Board, Post)
                .join(Post, Post.id == Board.post_id)
                .where(
                    Board.kind == "ads",
                    Board.owner != me,
                    Board.state == "active",
                    Board.starts > func.now(),
                    Post.author == Board.owner,
                    Post.audience == "public",
                    visible(me),
                    ~Post.author.in_(
                        select(Limited.target).where(Limited.source == me)
                    ),
                    ~Post.id.in_(
                        select(FeedFeedback.post_id).where(
                            FeedFeedback.user_id == me, FeedFeedback.choice == "less"
                        )
                    ),
                )
                .order_by(func.random())
                .limit(1)
            ).first()
            if ad:
                board, p = ad
                if (
                    not any(i.id == p.id for i in page.items)
                    and not db.scalar(
                        select(
                            friends(me, p.author)
                            | select(Follow.target)
                            .where(Follow.source == me, Follow.target == p.author)
                            .exists()
                        )
                    )
                    and not (
                        db.get(FeedPreferences, me)
                        and db.get(FeedPreferences, me).mix
                        and db.get(FeedPreferences, me).mix.get("recommended")
                    )
                ):
                    page.items.insert(3, hydrate(db, me, [p], None, {}, {}).items[0])
                for i in page.items:
                    if i.id == p.id:
                        i.reason = "sponsored"
                        i.campaign = board.id
                        i.sponsored = True
                        i.destination = board.link
        return page
    if cursor:
        try:
            stamp, uid = cursor.split("|")
            stamp = datetime.fromisoformat(stamp)
            if not stamp.tzinfo:
                raise ValueError
            stmt = stmt.where(
                tuple_(Post.created_at, Post.id) < tuple_(stamp, UUID(uid))
            )
        except ValueError:
            fail("Invalid cursor.", 400)
    rows = db.scalars(
        stmt.order_by(Post.created_at.desc(), Post.id.desc()).limit(11)
    ).all()
    if item and not rows:
        fail()
    cursor = None
    if len(rows) > 10:
        rows = rows[:10]
        cursor = rows[-1].created_at.isoformat() + "|" + str(rows[-1].id)
    return hydrate(db, me, rows, cursor, {}, {})


def hydrate(db, me, rows, cursor, reasons, feedback):
    if not rows:
        return Page(items=[], cursor=None)
    refs = {r.original for r in rows if r.original}
    originals = (
        {
            r.id: r
            for r in db.scalars(select(Post).where(Post.id.in_(refs), visible(me)))
        }
        if refs
        else {}
    )
    posts = rows + list(originals.values())
    ids = {r.id for r in posts}
    coauthors = {pid: [] for pid in ids}
    for pid, uid in db.execute(
        select(Collaboration.post_id, Collaboration.user_id)
        .join(Post, Post.id == Collaboration.post_id)
        .where(
            Collaboration.post_id.in_(ids),
            Collaboration.accepted,
            Post.audience == "public",
            active(Collaboration.user_id),
            ~blocked(me, Collaboration.user_id),
            friends(Post.author, Collaboration.user_id),
        )
    ):
        coauthors[pid].append(uid)
    users = people(
        db,
        {r.author for r in posts}
        | {uid for group in coauthors.values() for uid in group},
    )
    images = {pid: [] for pid in ids}
    counts = {pid: {} for pid in ids}
    mine = {}
    for pid, aid in db.execute(
        select(Attachment.post_id, Attachment.asset_id)
        .where(Attachment.post_id.in_(ids))
        .order_by(Attachment.position)
    ):
        images[pid].append(aid)
    photo_likes = {pid: {} for pid in ids}
    if any(images.values()):
        for pid, aid, n, liked in db.execute(
            select(
                PhotoLike.post_id,
                PhotoLike.asset_id,
                func.count(),
                func.bool_or(PhotoLike.user_id == me),
            )
            .where(
                PhotoLike.post_id.in_(ids),
                active(PhotoLike.user_id),
                ~blocked(me, PhotoLike.user_id),
            )
            .group_by(PhotoLike.post_id, PhotoLike.asset_id)
        ):
            photo_likes[pid][aid] = PhotoTotal(count=n, liked=liked)
    for pid, kind, n, reacted in db.execute(
        select(
            Reaction.post_id,
            Reaction.kind,
            func.count(),
            func.bool_or(Reaction.user_id == me),
        )
        .where(
            Reaction.post_id.in_(ids),
            active(Reaction.user_id),
            ~blocked(me, Reaction.user_id),
        )
        .group_by(Reaction.post_id, Reaction.kind)
    ):
        counts[pid][kind] = n
        if reacted:
            mine[pid] = kind
    comments = dict(
        db.execute(
            select(Comment.post_id, func.count())
            .where(Comment.post_id.in_(ids), discussion(me))
            .group_by(Comment.post_id)
        ).all()
    )
    previews = {pid: [] for pid in ids}
    if comments:
        for comment in comment_rows(db, me, list(comments), preview=True):
            previews[comment.post_id].append(comment)
    saved = set(
        db.scalars(
            select(Saved.post_id).where(Saved.user_id == me, Saved.post_id.in_(ids))
        )
    )

    restricted = {
        r.author for r in posts if r.comment_scope == "friends" and r.author != me
    }
    permitted = {me}
    if restricted:
        permitted.update(
            db.scalars(
                select(User.id).where(User.id.in_(restricted), friends(me, User.id))
            )
        )

    hidden = set(
        db.scalars(
            select(Portrait.user_id).where(
                Portrait.user_id.in_(users.keys()),
                Portrait.hide_counts,
                Portrait.user_id != me,
            )
        )
    )

    def story(r):
        pid = r.id
        return Story(
            id=pid,
            author=users[r.author],
            created_at=r.created_at,
            audience=r.audience,
            body=r.body,
            photo_kind=r.photo_kind,
            images=images[pid],
            photo_likes={
                k: PhotoTotal(liked=v.liked, count=0)
                for k, v in photo_likes[pid].items()
            }
            if r.author in hidden
            else photo_likes[pid],
            previews=previews[pid],
            layout=r.layout,
            counts={} if r.author in hidden else counts[pid],
            reaction=mine.get(pid),
            saved=pid in saved,
            reason=reasons.get(pid),
            feedback=feedback.get(pid),
            comments=comments.get(pid, 0),
            can_comment=r.comment_scope == "everyone"
            or (r.comment_scope == "friends" and r.author in permitted),
            ai_label=r.ai_label,
            sponsored=r.sponsor_until is not None,
            circle=bool(r.circle_id),
            collaborators=[users[uid] for uid in coauthors[pid] if uid in users],
            original=story(originals[r.original]) if r.original else None,
        )

    return Page(
        items=[
            story(r)
            for r in rows
            if r.author in users
            and (
                not r.original
                or r.original in originals
                and originals[r.original].author in users
            )
        ],
        cursor=cursor,
    )
