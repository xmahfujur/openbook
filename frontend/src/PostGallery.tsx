import { tr } from "./translate";
import { useLove } from "./Love";
import { useDevice } from "./device";
import { useState, useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Share2,
  ThumbsUp,
  X,
  ZoomIn,
  ZoomOut,
  Ellipsis,
  Camera,
  Image,
} from "lucide-react";
import { Gallery, type ViewerProps } from "./Photos";
import { By, media, when, useAction } from "./common";
import { CommentDialog } from "./Discussion";
import { ShareMenu } from "./ShareMenu";
import type { Post } from "./Feed";

export function PostGallery({
  posts,
  profile = false,
  own = false,
  linked = false,
}: {
  posts: Post[];
  profile?: boolean;
  own?: boolean;
  linked?: boolean;
}) {
  const { search } = useLocation();
  const ids = posts.flatMap((p) => p.images);
  const initial = linked
    ? ids.indexOf(new URLSearchParams(search).get("photo") || "")
    : -1;
  return (
    <Gallery
      posts={posts}
      ids={ids}
      layout={profile ? undefined : posts[0].layout || "collage"}
      own={own}
      initial={initial < 0 ? undefined : initial}
      alt={
        profile
          ? tr("Posted photo")
          : tr("Image posted by ") + posts[0].author.name
      }
      renderViewer={(props) => <PostViewer {...props} posts={posts} />}
    />
  );
}

export function PostViewer({
  profileOptions,
  status,
  ids,
  index,
  posts,
  close,
  usePhoto,
}: ViewerProps & {
  posts: Post[];
  profileOptions?: () => void;
  status?: string;
}) {
  const love = useLove(posts);
  const saving = useDevice("saver") === "on";
  const [selected, select] = useState(ids[index]);
  const [panel, setPanel] = useState<"share" | "comments" | "reuse" | null>(
    null,
  );
  const [zoom, setZoom] = useState(false),
    [caption, expand] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const [broken, report] = useState("");
  const start = useRef<{ x: number; y: number } | null>(null);
  const { run, pending, notice } = useAction();
  const at = ids.indexOf(selected);
  const post = posts.find((p) => p.images.includes(selected));
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (!post) close();
  }, [post, close]);
  useEffect(() => {
    const el = stage.current;
    if (el && zoom) {
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
      el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
    }
  }, [zoom]);
  function move(delta: number) {
    select(ids[(at + delta + ids.length) % ids.length]);
    setZoom(false);
    expand(false);
    setPanel(null);
  }
  const stats = post?.photo_kind
    ? {
        count: Object.values(post.counts).reduce((total, n) => total + n, 0),
        liked: !!post.reaction,
      }
    : post?.photo_likes?.[selected] || { count: 0, liked: false };
  return (
    <>
      <dialog
        ref={dialog}
        className="postViewer"
        aria-label={tr("Post photos")}
        onCancel={(e) => {
          e.preventDefault();
          if (panel) setPanel(null);
          else if (zoom) setZoom(false);
          else close();
        }}
        onKeyDown={(e) => {
          if (zoom || panel) return;
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            move(e.key === "ArrowRight" ? 1 : -1);
          }
        }}
      >
        {post && (
          <>
            <div className="viewerTop">
              <button aria-label={tr("Close photo")} onClick={close}>
                <X />
              </button>
              <By
                user={post.author}
                sub={
                  post.created_at
                    ? (post.sponsored ? tr("Sponsored · ") : "") +
                      when(post.created_at)
                    : status
                }
              />
              <span className="viewerIndex" aria-live="polite">
                {at + 1} / {ids.length}
              </span>
              <button
                aria-label={zoom ? tr("Zoom out") : tr("Zoom in")}
                onClick={() => setZoom(!zoom)}
              >
                {zoom ? <ZoomOut /> : <ZoomIn />}
              </button>
              {profileOptions && (
                <button
                  aria-label={tr("Photo options")}
                  onClick={profileOptions}
                >
                  <Ellipsis />
                </button>
              )}
              {usePhoto && (
                <button
                  aria-label={tr("Photo options")}
                  aria-expanded={panel === "reuse"}
                  onClick={() => setPanel(panel === "reuse" ? null : "reuse")}
                >
                  <Ellipsis />
                </button>
              )}
              {usePhoto && panel === "reuse" && (
                <div className="viewerReuse">
                  <button onClick={() => usePhoto(selected, "avatar")}>
                    <Camera />
                    {tr("Use as profile picture")}
                  </button>
                  <button onClick={() => usePhoto(selected, "cover")}>
                    <Image />
                    {tr("Use as cover")}
                  </button>
                </div>
              )}
            </div>
            <div className="viewerFrame">
              {love.heart(selected)}
              {!saving && broken !== selected && (
                <img
                  className="photoGlow"
                  alt=""
                  crossOrigin="use-credentials"
                  src={media(selected)}
                />
              )}
              <div
                className={"viewerCanvas" + (zoom ? " magnified" : "")}
                ref={stage}
                onDoubleClick={() => {
                  if (zoom) setZoom(false);
                }}
                onPointerDown={(e) => {
                  if (!zoom || e.pointerType !== "mouse" || e.button !== 0)
                    return;
                  const el = e.currentTarget;
                  el.setPointerCapture(e.pointerId);
                  drag.current = {
                    x: e.clientX,
                    y: e.clientY,
                    left: el.scrollLeft,
                    top: el.scrollTop,
                  };
                }}
                onPointerMove={(e) => {
                  if (!drag.current) return;
                  e.currentTarget.scrollLeft =
                    drag.current.left + drag.current.x - e.clientX;
                  e.currentTarget.scrollTop =
                    drag.current.top + drag.current.y - e.clientY;
                }}
                onLostPointerCapture={() => {
                  drag.current = null;
                }}
                onTouchStart={(e) => {
                  const t = e.touches[0];
                  start.current =
                    !zoom && e.touches.length === 1
                      ? { x: t.clientX, y: t.clientY }
                      : null;
                }}
                onTouchCancel={() => {
                  start.current = null;
                }}
                onTouchEnd={(e) => {
                  const point = start.current;
                  start.current = null;
                  if (!point || zoom || e.touches.length || ids.length === 1)
                    return;
                  const t = e.changedTouches[0],
                    dx = t.clientX - point.x,
                    dy = t.clientY - point.y;
                  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5)
                    move(dx < 0 ? 1 : -1);
                }}
                onClick={(e) => {
                  if (panel === "reuse") setPanel(null);
                  else if (!zoom && broken !== selected)
                    love.activate(e, selected);
                }}
              >
                {broken === selected ? (
                  <div className="photoUnavailable" role="alert">
                    {tr("Photo couldn’t load.")}
                    <button onClick={() => report("")}>{tr("Retry")}</button>
                  </div>
                ) : (
                  <img
                    key={selected}
                    onError={() => report(selected)}
                    draggable="false"
                    crossOrigin="use-credentials"
                    src={media(selected)}
                    alt={
                      tr("Photo ") +
                      (at + 1) +
                      " of " +
                      ids.length +
                      " by " +
                      post.author.name
                    }
                  />
                )}
              </div>
              {ids.length > 1 && !zoom && (
                <>
                  <button
                    className="viewerPrevious"
                    aria-label={tr("Previous photo")}
                    onClick={() => move(-1)}
                  >
                    <ChevronLeft />
                  </button>
                  <button
                    className="viewerNext"
                    aria-label={tr("Next photo")}
                    onClick={() => move(1)}
                  >
                    <ChevronRight />
                  </button>
                </>
              )}
            </div>
            <div className="viewerBottom">
              {!saving && ids.length > 1 && ids.length <= 6 && (
                <div className="photoFilm">
                  {ids.map((id, i) => (
                    <button
                      aria-label={tr("Show photo ") + (i + 1)}
                      key={id}
                      aria-pressed={i === at}
                      onClick={() => move(i - at)}
                    >
                      <img
                        src={media(id)}
                        alt=""
                        crossOrigin="use-credentials"
                      />
                    </button>
                  ))}
                </div>
              )}
              {post.body && (
                <button
                  className="viewerCaption"
                  aria-expanded={caption}
                  onClick={() => expand(!caption)}
                >
                  <span>{post.body}</span>
                </button>
              )}
              {love.notice}
              {notice}
              {post.id ? (
                <div className="viewerActions">
                  <button
                    aria-label={
                      stats.liked ? tr("Unlike photo") : tr("Like photo")
                    }
                    aria-pressed={stats.liked}
                    disabled={pending}
                    onClick={() =>
                      post.photo_kind
                        ? run(
                            "/posts/" +
                              post.id +
                              "/reaction/" +
                              (stats.liked ? "none" : "like"),
                            "PUT",
                          )
                        : run(
                            "/posts/" +
                              post.id +
                              "/photos/" +
                              selected +
                              "/like?liked=" +
                              !stats.liked,
                            "PUT",
                          )
                    }
                  >
                    <ThumbsUp fill={stats.liked ? "currentColor" : "none"} />
                    {stats.liked ? tr("Liked") : tr("Like")}
                    {stats.count > 0 && <span>{stats.count}</span>}
                  </button>
                  <button onClick={() => setPanel("comments")}>
                    <MessageCircle />
                    {tr("Comment")}
                    {post.comments > 0 && <span>{post.comments}</span>}
                  </button>
                  <button onClick={() => setPanel("share")}>
                    <Share2 />
                    {tr("Share")}
                  </button>
                </div>
              ) : null}
            </div>
          </>
        )}
      </dialog>
      {post && panel === "comments" && (
        <CommentDialog post={post} close={() => setPanel(null)}>
          <By user={post.author} sub="Comments on this post" />
          {post.body && <p className="bodyText">{post.body}</p>}
        </CommentDialog>
      )}
      {post && panel === "share" && (
        <ShareMenu post={post} photo={selected} close={() => setPanel(null)} />
      )}
    </>
  );
}
