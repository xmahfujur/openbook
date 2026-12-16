from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.orm import aliased

from .models import Block, CircleMember, Collaboration, Friendship, Post, Privacy, User


def pair(edge, a, b):
    return or_(
        and_(edge.source == a, edge.target == b),
        and_(edge.source == b, edge.target == a),
    )


def blocked(a, b):
    return exists(
        select(1).select_from(Block).where(pair(Block, a, b)).correlate_except(Block)
    )


def friends(a, b):
    return exists(
        select(1)
        .select_from(Friendship)
        .where(pair(Friendship, a, b))
        .correlate_except(Friendship)
    )


def active(uid):
    u = aliased(User)
    return exists(select(1).select_from(u).where(u.id == uid, u.status == "active"))


def unlocked(me, uid):
    from .models import Portrait

    return or_(
        uid == me,
        friends(me, uid),
        ~exists(
            select(1)
            .select_from(Portrait)
            .where(Portrait.user_id == uid, Portrait.locked)
            .correlate_except(Portrait)
        ),
    )


def allowed(me, uid, level):
    return and_(
        unlocked(me, uid),
        or_(uid == me, level == "public", and_(level == "friends", friends(me, uid))),
    )


def joint(uid):
    return exists(
        select(1)
        .select_from(Collaboration)
        .where(
            Collaboration.post_id == Post.id,
            Collaboration.user_id == uid,
            Collaboration.accepted,
            Post.audience == "public",
            friends(Post.author, uid),
        )
        .correlate_except(Collaboration)
    )


def visible(me, p=Post, check_original=True):
    rule = and_(
        active(p.author),
        ~blocked(me, p.author),
        or_(
            allowed(me, p.author, p.audience),
            and_(
                p.circle_id.is_not(None),
                friends(me, p.author),
                exists(
                    select(1)
                    .select_from(CircleMember)
                    .where(
                        CircleMember.circle_id == p.circle_id,
                        CircleMember.user_id == me,
                    )
                    .correlate_except(CircleMember)
                ),
            ),
        ),
    )
    # A cover update must also respect the current profile visibility, even on reshares.
    rule = and_(
        rule,
        or_(
            p.photo_kind.is_distinct_from("cover"),
            exists(
                select(1)
                .select_from(Privacy)
                .where(
                    Privacy.user_id == p.author,
                    allowed(me, p.author, Privacy.visibility),
                )
                .correlate_except(Privacy)
            ),
        ),
    )
    if check_original:
        original = aliased(Post)
        rule = and_(
            rule,
            or_(
                p.original.is_(None),
                exists(
                    select(1)
                    .select_from(original)
                    .where(original.id == p.original, visible(me, original, False))
                ),
            ),
        )
    # Post.created_at is the publication instant, including for timed posts.
    return and_(p.deleted_at.is_(None), p.created_at <= func.now(), rule)


def count(db, table, *criteria):
    return db.scalar(select(func.count()).select_from(table).where(*criteria))
