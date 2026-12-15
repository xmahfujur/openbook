import { useState, type FormEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ImagePlus,
  Bookmark,
  MessageCircle,
  GalleryHorizontal,
  LayoutGrid,
  Share2,
  Send,
  Globe,
  LockKeyhole,
  Users,
} from "lucide-react";
import { Reactions, Totals } from "./Reactions";
import { Discussion, type Reply } from "./Discussion";
import { Gallery, usePhotos, type Layout } from "./Photos";
import { Why, useFeedFeedback, type Choice } from "./FeedControls";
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
  previews?: Reply[];
  layout?: Layout;
  reaction: string | null;
  audience: string;
  saved: boolean;
  created_at: string;
  original: Post | null;
  reason?: string | null;
  feedback?: Choice | null;
};
type Page = { items: Post[]; cursor: string | null };

export function Composer({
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
    [progress, setProgress] = useState(0);
  const photos = usePhotos(edit?.images, 6);
  const [layout, chooseLayout] = useState<Layout>(edit?.layout || "collage");
  async function post(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (photos.preparing || busy) return;
    const form = e.currentTarget,
      data = new FormData(form);
    const body = String(data.get("body")).trim(),
      audience = data.get("audience");
    if (!body && !photos.photos.length && !share && !edit?.original) {
      setError("Write something or attach an image.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const images = await photos.upload(setProgress);
      setProgress(0);
      const payload = {
        body,
        audience,
        images,
        layout: images.length > 1 ? layout : undefined,
      };
      if (edit) await api("/posts/" + edit.id, "PATCH", payload);
      else
        await api("/posts", "POST", {
          ...payload,
          original: share?.id,
        });
      form.reset();
      chooseLayout("collage");
      photos.clear();
      await cache.invalidateQueries();
      close?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setProgress(0);
    }
  }
  return (
    <form className="composer" onSubmit={post}>
      {share && <h4>Share {share.author.name}’s post</h4>}
      <div className="row start">
        <Avatar user={me.person} />
        <textarea
          name="body"
          readOnly={busy}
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
      {photos.tray(busy)}
      {photos.photos.length > 1 && (
        <div className="layoutChoice" role="group" aria-label="Photo layout">
          <button
            type="button"
            disabled={busy}
            aria-pressed={layout === "collage"}
            onClick={() => chooseLayout("collage")}
          >
            <LayoutGrid />
            Collage
          </button>
          <button
            type="button"
            disabled={busy}
            aria-pressed={layout === "carousel"}
            onClick={() => chooseLayout("carousel")}
          >
            <GalleryHorizontal />
            Carousel
          </button>
        </div>
      )}
      {progress > 0 && (
        <p role="status">
          Preparing photo {progress} of {photos.photos.length}…
        </p>
      )}
      <Notice text={error} />
      <div className="row wrap">
        {me.media ? (
          photos.pick(busy)
        ) : (
          <button type="button" onClick={() => setError(storageNote)}>
            <ImagePlus /> Photo
          </button>
        )}
        <Audience
          name="audience"
          value={edit?.audience || me.privacy.audience}
          label="Audience"
        />
        {close && (
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
        )}
        <button className="accent ml-auto" disabled={busy || photos.preparing}>
          {busy ? "Saving…" : edit ? "Save" : share ? "Share" : "Post"}
          <Send />
        </button>
      </div>
    </form>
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
        <Gallery
          layout={p.layout || "collage"}
          key={p.images.join()}
          ids={p.images}
          alt={"Image posted by " + p.author.name}
        />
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
function Card({
  post: p,
  feedback,
}: {
  post: Post;
  feedback: ReturnType<typeof useFeedFeedback>;
}) {
  const [comments, toggle] = useState<Reply | true | null>(null),
    [mode, set] = useState("");
  const me = useMe(),
    { run, notice, pending } = useAction();
  const path = "/posts/" + p.id;
  return (
    <article className="panel postCard">
      <Why post={p} feedback={feedback} />
      {mode === "edit" ? (
        <Composer edit={p} close={() => set("")} />
      ) : (
        <Content post={p} />
      )}
      <div className="row meta wrap">
        <Totals counts={p.counts} />
        <button onClick={() => toggle(true)}>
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
        <Reactions
          value={p.reaction}
          pending={pending}
          choose={(kind) => run(path + "/reaction/" + kind, "PUT")}
        />
        <button onClick={() => toggle(true)}>
          <MessageCircle />
          <span>Comment</span>
        </button>
        <button onClick={() => set(mode === "share" ? "" : "share")}>
          <Share2 />
          <span>Share</span>
        </button>
        <button
          aria-label={p.saved ? "Unsave" : "Save"}
          onClick={() => run(path + "/save")}
        >
          <Bookmark fill={p.saved ? "currentColor" : "none"} />
        </button>
      </div>
      {notice}
      {mode === "share" && (
        <Composer share={p.original || p} close={() => set("")} />
      )}
      <Discussion post={p} open={comments} toggle={toggle}>
        <Content post={p} />
      </Discussion>
    </article>
  );
}

export function Feed({
  kind = "home",
  author,
  item,
  photosOnly = false,
}: {
  kind?: string;
  author?: string;
  item?: string;
  photosOnly?: boolean;
}) {
  const mine = useMe().person.id === author;
  const feedback = useFeedFeedback();
  const timeline = !author && !item && !photosOnly && kind !== "saved";
  const path =
    "/feed?kind=" +
    kind +
    (author ? "&author=" + author : "") +
    (photosOnly ? "&photos=true" : "") +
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
      {(home || (mine && !photosOnly)) && (
        <div className={home ? "panel inlinePost" : "panel"}>
          <Composer />
        </div>
      )}
      {!author && !item && (
        <div className={timeline ? "row spread feedHeading" : "row spread"}>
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
      {feedback.notice}
      {!data ? (
        <State error={error} />
      ) : data.pages[0].items.length === 0 ? (
        <div className="panel empty">
          <h4>
            {home
              ? "Your feed starts here"
              : photosOnly
                ? "No photos yet"
                : "No posts yet"}
          </h4>
          {home && (
            <p>
              Share your first update or{" "}
              <Link to="/friends/discover">find people</Link> to follow.
            </p>
          )}
        </div>
      ) : photosOnly ? (
        <section className="panel profileGallery">
          <h4>Photos from posts</h4>
          <Gallery
            ids={data.pages.flatMap((page) =>
              page.items.flatMap((post) => post.images),
            )}
            alt="Posted photo"
            own={mine}
          />
        </section>
      ) : (
        data.pages.map((page) =>
          page.items.map((p) => (
            <Card key={p.id} post={p} feedback={feedback} />
          )),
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
