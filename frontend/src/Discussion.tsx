import { tr } from "./translate";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import {
  Send,
  ThumbsUp,
  X,
  CornerDownRight,
  MessageCircle,
} from "lucide-react";
import { api, cache } from "./api";
import {
  Avatar,
  Badge,
  State,
  useMe,
  useAction,
  when,
  type Person,
} from "./common";
import { Gallery, usePhotos } from "./Photos";
import { Sheet } from "./Stories";
import { Notice } from "./Auth";

export type Reply = {
  id: string;
  author: Person;
  body: string;
  image?: string;
  parent: string | null;
  created_at: string;
  replies: number;
  likes: number;
  liked: boolean;
};
type PostInfo = {
  can_comment?: boolean;
  id: string;
  author: Person;
  comments: number;
  previews?: Reply[];
};
type Controls = {
  can_comment?: boolean;
  path: string;
  reply: (comment: Reply) => void;
  sent?: string;
  initial?: string;
};
function elapsed(date: string) {
  const minutes = Math.floor((Date.now() - Date.parse(date)) / 60000);
  if (minutes < 1) return tr("Just now");
  if (minutes < 60) return minutes + "m";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h";
  return Math.floor(minutes / 1440) + "d";
}

function Comment({
  row,
  controls,
  preview = false,
  parent,
}: {
  row: Reply;
  controls: Controls;
  preview?: boolean;
  parent?: Reply;
}) {
  const me = useMe(),
    { run, pending, notice } = useAction();
  const [expanded, expand] = useState(row.id === controls.initial);
  const ref = useRef<HTMLDivElement>(null);
  const to = "/u/" + row.author.username;
  const path = "/comments/" + row.id;
  const recent = controls.sent === row.id;
  useEffect(() => {
    if (recent) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [recent]);
  function respond() {
    if (!preview) expand(true);
    controls.reply(row);
  }
  return (
    <div
      className={
        "commentNode" + (expanded && row.replies ? " hasChildren" : "")
      }
      ref={ref}
    >
      <div className="commentLine">
        <Link className="commentPortrait" aria-label={row.author.name} to={to}>
          <Avatar user={row.author} />
        </Link>
        <div className="commentText">
          <div className="commentBubble">
            <Link className="commentAuthor" to={to}>
              {row.author.name}
              <Badge user={row.author} />
            </Link>
            {(!row.image || row.body !== "📷 Photo") && (
              <p>
                {parent && (
                  <Link className="mention" to={"/u/" + parent.author.username}>
                    {parent.author.name}{" "}
                  </Link>
                )}
                {row.body}
              </p>
            )}
            {row.image && (
              <Gallery ids={[row.image]} alt={tr("Comment photo")} />
            )}
          </div>
          <div className="commentTools">
            <time dateTime={row.created_at} title={when(row.created_at)}>
              {elapsed(row.created_at)}
            </time>
            <button
              disabled={pending}
              aria-pressed={row.liked}
              onClick={() => run(path + "/like?liked=" + !row.liked, "PUT")}
            >
              {tr("Like")}
            </button>
            {controls.can_comment !== false && (
              <button onClick={respond}>{tr("Reply")}</button>
            )}
            {!preview && me.person.id === row.author.id && (
              <button
                disabled={pending}
                onClick={() => {
                  if (confirm(tr("Delete this comment and its replies?")))
                    run(path, "DELETE");
                }}
              >
                {tr("Delete")}
              </button>
            )}
            {row.likes > 0 && (
              <span className="likeTotal">
                <ThumbsUp fill="currentColor" />
                {row.likes}
              </span>
            )}
          </div>
          {notice}
        </div>
      </div>
      {!preview && row.replies > 0 && (
        <>
          <button
            className="expandThread"
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
          >
            <CornerDownRight />
            {expanded
              ? tr("Hide replies")
              : tr("View ") +
                row.replies +
                tr(row.replies === 1 ? " reply" : " replies")}
          </button>
          {expanded && (
            <Branch controls={controls} parent={row} order="newest" />
          )}
        </>
      )}
    </div>
  );
}

function Branch({
  parent,
  controls,
  order,
}: {
  parent?: Reply;
  controls: Controls;
  order: string;
}) {
  const url =
    controls.path + "?order=" + order + (parent ? "&parent=" + parent.id : "");
  const { data, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useInfiniteQuery({
      queryKey: [url],
      initialPageParam: 0,
      queryFn: ({ pageParam }) => api<Reply[]>(url + "&offset=" + pageParam),
      getNextPageParam: (rows, pages) =>
        rows.length === 30 ? pages.length * 30 : undefined,
    });
  if (!data) return <State error={error} />;
  const rows = data.pages.flat();
  return (
    <div className={parent ? "threadBranch" : "threadRoots"}>
      {!parent && !rows.length && (
        <div className="emptyComments">
          <MessageCircle />
          <strong>{tr("No comments yet")}</strong>
          {tr("Start the conversation.")}
        </div>
      )}
      {rows.map((row) => (
        <Comment key={row.id} row={row} parent={parent} controls={controls} />
      ))}
      {error && <State error={error} />}
      {hasNextPage && (
        <button disabled={isFetchingNextPage} onClick={() => fetchNextPage()}>
          {tr("View more")} {tr(parent ? "replies" : "comments")}
        </button>
      )}
    </div>
  );
}

export function CommentDialog({
  post,
  initial,
  children,
  close,
}: {
  post: PostInfo;
  initial?: Reply;
  children: ReactNode;
  close: () => void;
}) {
  const [order, sort] = useState("relevant"),
    [target, reply] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, report] = useState(""),
    [sent, setSent] = useState<string>();
  const input = useRef<HTMLTextAreaElement>(null);
  const photos = usePhotos();
  const me = useMe();
  const path = "/posts/" + post.id + "/comments";
  const locked = busy || photos.preparing;
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, [target]);
  return (
    <Sheet title={post.author.name + "’s post"} close={close} busy={locked}>
      <div className="discussionScroll">
        <div className="discussionPost">{children}</div>
        <div className="discussionHeading">
          <select
            aria-label={tr("Sort comments")}
            value={order}
            onChange={(e) => sort(e.target.value)}
          >
            <option value="relevant">{tr("Most relevant")}</option>
            <option value="newest">{tr("Newest first")}</option>
          </select>
          <span>
            {post.comments} {tr(post.comments === 1 ? "comment" : "comments")}
          </span>
        </div>
        <Branch
          order={order}
          controls={{
            path,
            sent,
            can_comment: post.can_comment,
            initial: initial?.id,
            reply: (r) => {
              if (!locked) {
                reply(r);
                input.current?.focus({ preventScroll: true });
              }
            },
          }}
        />
      </div>
      {post.can_comment === false ? (
        <p className="closedDiscussion">
          {tr("The author has limited who can comment.")}
        </p>
      ) : (
        <form
          className="writeComment"
          onSubmit={async (e) => {
            e.preventDefault();
            const body = input.current!.value.trim();
            if (locked || (!body && !photos.photos.length)) return;
            setBusy(true);
            report("");
            try {
              const [image] = await photos.upload();
              const result = await api<{ id: string }>(path, "POST", {
                body: body || "📷 Photo",
                image,
                parent: target?.id,
              });
              input.current!.value = "";
              photos.clear();
              if (!target) sort("newest");
              setSent(result.id);
              reply(undefined);
              await cache.invalidateQueries();
            } catch (err) {
              report((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {target && (
            <div className="replyTarget">
              <CornerDownRight />
              <span>
                {tr("Replying to")} <strong>{target.author.name}</strong>
              </span>
              <button
                type="button"
                aria-label={tr("Cancel reply")}
                disabled={busy}
                onClick={() => reply(undefined)}
              >
                <X />
              </button>
            </div>
          )}
          {photos.tray(locked)}
          <Notice text={error} />
          <div className="commentComposer">
            <Avatar user={me.person} />
            <div>
              <textarea
                ref={input}
                rows={1}
                readOnly={busy}
                placeholder={
                  target
                    ? tr("Reply to ") + target.author.name + "…"
                    : tr("Write a comment…")
                }
                maxLength={1500}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              {photos.pick(locked)}
              <button disabled={locked} aria-label={tr("Send comment")}>
                <Send />
              </button>
            </div>
          </div>
        </form>
      )}
    </Sheet>
  );
}

export function Discussion({
  post,
  open,
  toggle,
  children,
}: {
  post: PostInfo;
  open: Reply | true | null;
  toggle: (value: Reply | true | null) => void;
  children: ReactNode;
}) {
  return (
    <>
      {post.previews?.length ? (
        <div className="commentPreview">
          {post.comments > post.previews.length && (
            <button className="allComments" onClick={() => toggle(true)}>
              {tr("View all")} {post.comments} {tr("comments")}
            </button>
          )}
          {post.previews.map((row) => (
            <Comment
              key={row.id}
              row={row}
              preview
              controls={{
                path: "/posts/" + post.id + "/comments",
                can_comment: post.can_comment,
                reply: toggle,
              }}
            />
          ))}
        </div>
      ) : null}
      {open && (
        <CommentDialog
          post={post}
          initial={open === true ? undefined : open}
          close={() => toggle(null)}
        >
          {children}
        </CommentDialog>
      )}
    </>
  );
}
