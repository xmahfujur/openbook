import { useState, type FormEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ImagePlus,
  Bookmark,
  MessageCircle,
  Share2,
  ThumbsUp,
  Send,
  Globe,
  LockKeyhole,
  Users,
} from "lucide-react";
import { api, cache } from "./api";
import { Notice } from "./Auth";
import {
  type Person,
  useMe,
  useAction,
  Avatar,
  By,
  Audience,
  when,
  media,
  formats,
  upload,
  Report,
  State,
  storageNote,
} from "./common";

type Post = {
  id: string;
  body: string;
  author: Person;
  images: string[];
  counts: Record<string, number>;
  comments: number;
  reaction: string | null;
  audience: string;
  saved: boolean;
  created_at: string;
  original: Post | null;
};
type Reply = {
  id: string;
  author: Person;
  body: string;
  parent: string | null;
  created_at: string;
};
type Page = { items: Post[]; cursor: string | null };
const emojis: Record<string, string> = {
  like: "👍",
  love: "❤️",
  laugh: "😄",
  wow: "😮",
  sad: "😢",
};

function Composer({
  edit,
  share,
  close,
}: {
  edit?: Post;
  share?: Post;
  close?: () => void;
}) {
  const me = useMe();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [files, select] = useState<File[]>([]);
  async function post(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      data = new FormData(form);
    const body = String(data.get("body")).trim(),
      audience = data.get("audience");
    if (
      !body &&
      !files.length &&
      !share &&
      !edit?.images.length &&
      !edit?.original
    ) {
      setError("Write something or attach an image.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const images = [];
      for (const file of files) images.push(await upload(file));
      if (edit) await api("/posts/" + edit.id, "PATCH", { body, audience });
      else
        await api("/posts", "POST", {
          body,
          audience,
          images,
          original: share?.id,
        });
      form.reset();
      select([]);
      await cache.invalidateQueries();
      close?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="composer" onSubmit={post}>
      {share && <h4>Share {share.author.name}’s post</h4>}
      <div className="row start">
        <Avatar user={me.person} />
        <textarea
          name="body"
          rows={2}
          placeholder={
            share
              ? "Add a thought…"
              : "What’s on your mind, " + me.details.first_name + "?"
          }
          defaultValue={edit?.body}
          maxLength={5000}
        />
      </div>
      {files.length > 0 && <p>{files.map((f) => f.name).join(", ")}</p>}
      <Notice text={error} />
      <div className="row wrap">
        {!edit &&
          (me.media ? (
            <label className="pick">
              <ImagePlus /> Photo
              <input
                type="file"
                accept={formats}
                multiple
                onChange={(e) => {
                  const chosen = Array.from(e.target.files || []);
                  if (chosen.length > 6) {
                    setError("Select up to six images.");
                    e.target.value = "";
                    select([]);
                  } else {
                    select(chosen);
                    setError("");
                  }
                }}
              />
            </label>
          ) : (
            <button type="button" onClick={() => setError(storageNote)}>
              <ImagePlus /> Photo
            </button>
          ))}
        <Audience
          name="audience"
          value={edit?.audience || me.privacy.audience}
          label="Audience"
        />
        {close && (
          <button type="button" onClick={close}>
            Cancel
          </button>
        )}
        <button className="accent ml-auto" disabled={busy}>
          {busy ? "Saving…" : edit ? "Save" : share ? "Share" : "Post"}
          <Send />
        </button>
      </div>
    </form>
  );
}

function Comments({ post }: { post: Post }) {
  const me = useMe();
  const path = "/posts/" + post.id + "/comments";
  const [reply, set] = useState<Reply>();
  const { run, pending, notice } = useAction();
  const { data, error, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: [path],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api<Reply[]>(path + "?offset=" + pageParam),
    getNextPageParam: (last, all) =>
      last.length === 30 ? all.length * 30 : undefined,
  });
  const rows = data?.pages.flat() || [];
  return (
    <section className="discussion">
      {reply && (
        <button onClick={() => set(undefined)}>
          Replying to {reply.author.name} ×
        </button>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          run(
            path,
            "POST",
            { body: new FormData(form).get("body"), parent: reply?.id },
            () => {
              form.reset();
              set(undefined);
            },
          );
        }}
      >
        <input
          name="body"
          required
          placeholder="Write a comment…"
          maxLength={1500}
        />
        <button aria-label="Send comment" disabled={pending}>
          <Send />
        </button>
      </form>
      {notice}
      {!data && <State error={error} />}
      {rows.map((r) => (
        <div className={"reply " + (r.parent ? "nested" : "")} key={r.id}>
          <By user={r.author} sub={when(r.created_at)} />
          {r.parent && (
            <small>
              Reply to{" "}
              {rows.find((c) => c.id === r.parent)?.author.name ||
                "an earlier comment"}
            </small>
          )}
          <p>{r.body}</p>
          <button onClick={() => set(r)}>Reply</button>
          {me.person.id === r.author.id && (
            <button
              onClick={() => {
                if (confirm("Delete this comment and its replies?"))
                  run("/comments/" + r.id, "DELETE");
              }}
            >
              Delete
            </button>
          )}
        </div>
      ))}
      {hasNextPage && (
        <button onClick={() => fetchNextPage()}>Older comments</button>
      )}
    </section>
  );
}
function Content({ post: p }: { post: Post }) {
  return (
    <>
      <div className="row">
        <By user={p.author} sub={when(p.created_at)} />
        <span className="aud">
          {p.audience === "public" ? (
            <Globe />
          ) : p.audience === "private" ? (
            <LockKeyhole />
          ) : (
            <Users />
          )}
          {p.audience}
        </span>
      </div>
      {p.body && <p className="bodyText">{p.body}</p>}
      {p.images.length > 0 && (
        <div className={"photos " + (p.images.length > 1 ? "many" : "")}>
          {p.images.map((id) => (
            <img
              key={id}
              crossOrigin="use-credentials"
              loading="lazy"
              src={media(id)}
              alt={"Image posted by " + p.author.name}
            />
          ))}
        </div>
      )}
      {p.original && (
        <div className="original">
          <Content post={p.original} />
          <Link to={"/post/" + p.original.id}>View original</Link>
        </div>
      )}
    </>
  );
}
function Card({ post: p }: { post: Post }) {
  const [comments, toggle] = useState(false),
    [mode, set] = useState("");
  const me = useMe(),
    { run, notice } = useAction();
  const path = "/posts/" + p.id;
  return (
    <article className="panel">
      {mode === "edit" ? (
        <Composer edit={p} close={() => set("")} />
      ) : (
        <Content post={p} />
      )}
      <div className="row meta wrap">
        {Object.entries(p.counts).map(([k, n]) => (
          <span key={k}>
            {emojis[k]} {n}
          </span>
        ))}
        <button onClick={() => toggle(!comments)}>
          {p.comments} {p.comments === 1 ? "comment" : "comments"}
        </button>
        <div className="ml-auto">
          {p.author.id === me.person.id ? (
            <>
              <button onClick={() => set("edit")}>Edit</button>
              <button
                onClick={() => {
                  if (confirm("Delete this post?")) run(path, "DELETE");
                }}
              >
                Delete
              </button>
            </>
          ) : (
            <Report path={"post/" + p.id} />
          )}
        </div>
      </div>
      <div className="actions">
        <button
          className={p.reaction ? "selected" : ""}
          onClick={() => set(mode === "react" ? "" : "react")}
        >
          {p.reaction ? emojis[p.reaction] : <ThumbsUp />}{" "}
          {p.reaction || "Like"}
        </button>
        <button onClick={() => toggle(!comments)}>
          <MessageCircle />
          Comment
        </button>
        <button onClick={() => set(mode === "share" ? "" : "share")}>
          <Share2 />
          Share
        </button>
        <button
          aria-label={p.saved ? "Unsave" : "Save"}
          onClick={() => run(path + "/save")}
        >
          <Bookmark fill={p.saved ? "currentColor" : "none"} />
        </button>
      </div>
      {notice}
      {mode === "react" && (
        <div className="row wrap">
          {Object.entries(emojis).map(([kind, emoji]) => (
            <button
              key={kind}
              className={"emoji " + (kind === p.reaction ? "selected" : "")}
              title={kind === p.reaction ? "Remove reaction" : kind}
              onClick={() =>
                run(
                  path + "/reaction/" + (kind === p.reaction ? "none" : kind),
                  "PUT",
                  undefined,
                  () => set(""),
                )
              }
            >
              {emoji}
            </button>
          ))}
          {p.reaction && (
            <button
              onClick={() =>
                run(path + "/reaction/none", "PUT", undefined, () => set(""))
              }
            >
              Remove
            </button>
          )}
        </div>
      )}
      {mode === "share" && (
        <Composer share={p.original || p} close={() => set("")} />
      )}
      {comments && <Comments post={p} />}
    </article>
  );
}

export function Feed({
  kind = "home",
  author,
  item,
}: {
  kind?: string;
  author?: string;
  item?: string;
}) {
  const path =
    "/feed?kind=" +
    kind +
    (author ? "&author=" + author : "") +
    (item ? "&item=" + item : "");
  const { data, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useInfiniteQuery({
      queryKey: [path],
      initialPageParam: "",
      queryFn: ({ pageParam }) =>
        api<Page>(
          path + (pageParam ? "&cursor=" + encodeURIComponent(pageParam) : ""),
        ),
      getNextPageParam: (last) => last.cursor,
    });
  const home = !author && !item && kind === "home";
  return (
    <>
      {home && (
        <div className="panel">
          <Composer />
        </div>
      )}
      {!author && !item && (
        <div className="row spread">
          <h3>
            {home ? "Your feed" : kind === "saved" ? "Saved posts" : "Discover"}
          </h3>
          {kind !== "saved" && (
            <Link to={home ? "/discover" : "/feed"}>
              {home ? "Explore public posts" : "Back to your feed"}
            </Link>
          )}
        </div>
      )}
      {!data ? (
        <State error={error} />
      ) : data.pages[0].items.length === 0 ? (
        <div className="panel empty">
          <h4>{home ? "Your feed starts here" : "No posts yet"}</h4>
          {home && (
            <p>
              Share your first update or{" "}
              <Link to="/friends/discover">find people</Link> to follow.
            </p>
          )}
        </div>
      ) : (
        data.pages.map((page) =>
          page.items.map((p) => <Card key={p.id} post={p} />),
        )
      )}
      {hasNextPage && (
        <button
          className="panel"
          disabled={isFetchingNextPage}
          onClick={() => fetchNextPage()}
        >
          Load more
        </button>
      )}
    </>
  );
}
