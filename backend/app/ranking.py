"""Bounded recommendation windows with signed, viewer-specific pagination."""

import base64
import hmac
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import case, func, literal, select, tuple_, union_all

from .access import active, blocked, friends, visible
from .interests import Interests, diversify, features, score
from .models import (
    Attachment,
    Attention,
    Portrait,
    Comment,
    CommentLike,
    FeedFeedback,
    FeedPreferences,
    Follow,
    Post,
    Reaction,
    Saved,
    User,
)
from .security import digest, fail, now

WINDOW = 60
PAGE = 10
# Append only. The index is part of the cursor format.
REASONS = (
    "recent",
    "popular",
    "author",
    "interest",
    "format",
    "network",
    "chosen",
    "own",
    "less",
    "more",
    "mood",
    "mix",
)


def history(db, me, stamp, prefs):
    cutoff = stamp - timedelta(days=120)
    if prefs and prefs.learn_after:
        cutoff = max(cutoff, prefs.learn_after)

    def signals(pid, actor, time, weight):
        return (
            select(pid.label("pid"), time.label("at"), weight.label("weight"))
            .where(actor == me, time >= cutoff, pid.is_not(None))
            .order_by(time.desc())
            .limit(80)
        )

    recent = union_all(
        signals(
            Reaction.post_id,
            Reaction.user_id,
            Reaction.updated_at,
            case(
                (Reaction.kind == "love", 2.5),
                (Reaction.kind == "sad", 0.25),
                else_=1.5,
            ),
        ),
        signals(Saved.post_id, Saved.user_id, Saved.created_at, literal(3.5)),
        signals(
            Comment.post_id,
            Comment.author,
            Comment.created_at,
            case(
                (
                    select(CommentLike.comment_id)
                    .where(
                        CommentLike.comment_id == Comment.id,
                        CommentLike.user_id != me,
                        active(CommentLike.user_id),
                        ~blocked(me, CommentLike.user_id),
                    )
                    .exists(),
                    3.0,
                ),
                (Comment.parent.is_not(None), 2.5),
                (func.length(func.trim(Comment.body)) >= 35, 2.0),
                else_=1.0,
            ),
        ),
        signals(
            Attention.post_id,
            Attention.user_id,
            Attention.updated_at,
            case(
                (Attention.slides >= 2, 1.3),
                (Attention.dwell >= 15, 0.7),
                (Attention.dwell <= 2, -0.25),
                else_=0.0,
            ),
        ).where(
            (Attention.slides >= 2) | (Attention.dwell >= 15) | (Attention.dwell <= 2),
            ~select(Portrait.user_id)
            .where(Portrait.user_id == me, ~Portrait.measure)
            .exists(),
        ),
        signals(Post.original, Post.author, Post.created_at, literal(3.0)).where(
            Post.deleted_at.is_(None)
        ),
        signals(
            FeedFeedback.post_id,
            FeedFeedback.user_id,
            FeedFeedback.updated_at,
            case((FeedFeedback.choice == "less", -8.0), else_=6.0),
        ),
    ).subquery()
    # Only visible posts can contribute. Repeated comments are one signal per post.
    return db.execute(
        select(Post, recent.c.at, recent.c.weight)
        .join(recent, Post.id == recent.c.pid)
        .where(Post.author != me, visible(me))
    ).all()


def content_map(db, me, posts):
    originals = {p.original for p in posts.values() if p.original}
    sources = (
        {
            p.id: p
            for p in db.scalars(select(Post).where(Post.id.in_(originals), visible(me)))
        }
        if originals
        else {}
    )
    photos = set(
        db.scalars(
            select(Attachment.post_id).where(
                Attachment.post_id.in_(set(posts) | originals)
            )
        )
    )
    result = {}
    for pid, post in posts.items():
        source = sources.get(post.original)
        text = post.body + (" " + source.body if source else "")
        result[pid] = features(
            text, pid in photos or bool(source and source.id in photos)
        )
    return result


def audience_activity(db, me, ids):
    # Count distinct people, not number of comments. Saves remain private.
    participants = union_all(
        select(Reaction.post_id.label("pid"), Reaction.user_id.label("actor")).where(
            Reaction.post_id.in_(ids)
        ),
        select(Comment.post_id, Comment.author).where(Comment.post_id.in_(ids)),
    ).subquery()
    actor = participants.c.actor
    return dict(
        db.execute(
            select(participants.c.pid, func.count(func.distinct(actor)))
            .join(Post, Post.id == participants.c.pid)
            .where(
                actor != me, actor != Post.author, active(actor), ~blocked(me, actor)
            )
            .group_by(participants.c.pid)
        ).all()
    )


def rank(db, me, kind, rows):
    stamp = now()
    prefs = db.get(FeedPreferences, me)
    profile = Interests(set(prefs.topics) if prefs else set())
    actions = history(db, me, stamp, prefs)
    posts = {p.id: p for p, _, _ in actions}
    posts.update({p.id: p for p, _ in rows})
    content = content_map(db, me, posts)
    weights = {}
    for post, at, weight in actions:
        # Direct feedback takes priority over inferred interest on the same post.
        group = weights.setdefault(post.id, {})
        weight = float(weight)
        decayed = weight * 2 ** (
            -max(0, (stamp - at).total_seconds())
            / (86400 * (60 if abs(weight) >= 6 else 21))
        )
        if weight not in group or abs(decayed) > abs(group[weight]):
            group[weight] = decayed
    for pid, group in weights.items():
        value = group.get(-8) or group.get(6) or min(4, sum(group.values()))
        profile.learn(posts[pid], content[pid], value)

    # A duplicate must not get a perfect lexical match to the already viewed copy.
    def signature_of(p):
        body = " ".join(p.body.casefold().split())
        if not p.original and not content[p.id].photo and len(body) >= 28:
            return ("caption", body)
        return ("share", p.original or p.id)

    known = {signature_of(posts[pid]) for pid in profile.engaged}
    profile.engaged.update(p.id for p, _ in rows if signature_of(p) in known)
    ids = [p.id for p, _ in rows]
    feedback = choices(db, me, ids)
    popular = audience_activity(db, me, ids)
    public = kind == "public"
    candidates = [
        score(
            post,
            content[post.id],
            profile,
            public,
            max(0, (stamp - post.created_at).total_seconds() / 3600),
            related,
            popular.get(post.id, 0),
            feedback.get(post.id),
            post.author == me,
        )
        for post, related in rows
    ]
    if prefs and (prefs.mix or prefs.mood):
        friends_set = set(
            db.scalars(
                select(User.id).where(
                    User.id.in_({p.author for p, _ in rows}), friends(me, User.id)
                )
            )
        )
        related_by_id = {p.id: related for p, related in rows}
        moods = {
            "calm": {"Nature", "Books", "Photography"},
            "curious": {"Technology", "Science", "Education"},
            "energized": {"Sports", "Fitness", "Travel"},
            "creative": {"Music", "Art & design", "Photography", "Fashion"},
            "playful": {"Gaming", "Movies & TV", "Music", "Food"},
        }
        for c in candidates:
            if c.reason in ("own", "less"):
                continue
            if kind == "home" and prefs.mix:
                key = (
                    "friends"
                    if c.post.author in friends_set
                    else "creators"
                    if related_by_id[c.post.id]
                    else "recommended"
                )
                boost = (prefs.mix[key] - 50) / 10
                c.score += boost
                if boost >= 2:
                    c.reason = "mix"
            if (
                prefs.mood_until
                and prefs.mood_until > stamp
                and moods.get(prefs.mood, set()) & c.content.topics
            ):
                c.score += 6
                c.reason = "mood"
    # Suppress reuploads within this window, leaving all items accessible in Latest.
    unique = []
    seen = set()
    for c in diversify(candidates, public):
        p = c.post
        key = signature_of(p)
        if key in seen and p.author != me:
            continue
        seen.add(key)
        unique.append(c)
    return unique, feedback


def choices(db, me, ids):
    return dict(
        db.execute(
            select(FeedFeedback.post_id, FeedFeedback.choice).where(
                FeedFeedback.user_id == me, FeedFeedback.post_id.in_(ids)
            )
        ).all()
    )


def signature(me, kind, payload):
    return digest(f"feed-v1:{me}:{kind}:{payload}")[:32]


def encode(me, kind, boundary, rest):
    # Fixed-size UUID + reason records keep the URL under 1.5 KB.
    data = b"".join(pid.bytes + bytes([REASONS.index(reason)]) for pid, reason in rest)
    payload = boundary + "~" + base64.urlsafe_b64encode(data).decode()
    return payload + "~" + signature(me, kind, payload)


def decode(me, kind, cursor):
    if not cursor:
        return "", []
    try:
        if len(cursor) > 1600 or not cursor.isascii():
            raise ValueError
        payload, mac = cursor.rsplit("~", 1)
        if not hmac.compare_digest(mac, signature(me, kind, payload)):
            raise ValueError
        boundary, records = payload.split("~")
        data = base64.urlsafe_b64decode(records)
        return boundary, [
            (UUID(bytes=data[i : i + 16]), REASONS[data[i + 16]])
            for i in range(0, len(data), 17)
        ]
    except (ValueError, IndexError):
        fail("Invalid feed cursor. Refresh your feed.", 400)


def ranked_page(db, me, kind, stmt, cursor):
    boundary, rest = decode(me, kind, cursor)
    rows = []
    reasons = {}
    feedback = {}
    if rest:
        # The cursor is an ordering hint only. Recheck blocks, audiences, friendships,
        # shares and deletions on every page, including after a process restart.
        available = {
            p.id: p
            for p in db.scalars(stmt.where(Post.id.in_([pid for pid, _ in rest])))
        }
        rest = [entry for entry in rest if entry[0] in available]
        rows = [available[pid] for pid, _ in rest[:PAGE]]
        reasons.update(rest[:PAGE])
        rest = rest[PAGE:]
        if rows:
            feedback.update(choices(db, me, reasons))
    if len(rows) < PAGE and (not cursor or boundary):
        if boundary:
            stamp, uid = boundary.split("|")
            stmt = stmt.where(
                tuple_(Post.created_at, Post.id)
                < (datetime.fromisoformat(stamp), UUID(uid))
            )
        related = (
            friends(me, Post.author)
            | select(Follow.source)
            .where(Follow.source == me, Follow.target == Post.author)
            .exists()
        )
        batch = db.execute(
            stmt.add_columns(related)
            .order_by(Post.created_at.desc(), Post.id.desc())
            .limit(WINDOW + 1)
        ).all()
        boundary = ""
        if len(batch) > WINDOW:
            batch = batch[:WINDOW]
            oldest = batch[-1][0]
            boundary = oldest.created_at.isoformat() + "|" + str(oldest.id)
        if batch:
            ranked, signals = rank(db, me, kind, batch)
            feedback.update(signals)
            take = PAGE - len(rows)
            rows.extend(entry.post for entry in ranked[:take])
            reasons.update((entry.post.id, entry.reason) for entry in ranked[:take])
            rest = [(entry.post.id, entry.reason) for entry in ranked[take:]]
    token = encode(me, kind, boundary, rest) if rest or boundary else None
    return rows, token, reasons, feedback
