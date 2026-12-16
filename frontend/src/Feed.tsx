import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Bookmark,
  Ellipsis,
  Pencil,
  Trash2,
  MessageCircle,
  Share2,
  Globe,
  LockKeyhole,
  Users,
} from "lucide-react";
import { Reactions, Totals } from "./Reactions";
import { Discussion, type Reply } from "./Discussion";
import type { Layout } from "./Photos";
import { Composer } from "./Composer";
import { PostGallery } from "./PostGallery";
import { ShareMenu } from "./ShareMenu";
import { Sheet } from "./Stories";

import { Why, useFeedFeedback, type Choice } from "./FeedControls";
import { api } from "./api";
import {
  type Person,
  useMe,
  useAction,
  By,
  when,
  Report,
  State,
} from "./common";

export { Composer };
export type Post = {
  can_comment?: boolean;
  ai_label?: boolean;
  sponsored?: boolean;
  circle?: boolean;
  collaborators?: Person[];
  photo_kind?: "avatar" | "cover" | null;
  photo_likes?: Record<string, { count: number; liked: boolean }>;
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

function Content({
  post: p,
  linked = false,
  options,
}: {
  post: Post;
  linked?: boolean;
  options?: () => void;
}) {
  return (
    <>
      <div className="row">
        <By
          user={p.author}
          sub={
            (p.sponsored
              ? "Sponsored · "
              : p.author.official
                ? "Official · "
                : "") + when(p.created_at)
          }
          activity={
            p.photo_kind === "avatar"
              ? "updated their profile picture"
              : p.photo_kind === "cover"
                ? "updated their cover photo"
                : undefined
          }
        />
        <span className="aud">
          {p.audience === "public" ? (
            <Globe />
          ) : p.audience === "private" ? (
            <LockKeyhole />
          ) : (
            <Users />
          )}
          {p.circle ? "Circle" : p.audience}
        </span>
        {options && (
          <button
            className="postOptions"
            aria-label="Post options"
            aria-haspopup="dialog"
            onClick={options}
          >
            <Ellipsis />
          </button>
        )}
      </div>
      {!!p.collaborators?.length && (
        <div className="jointBy">
          With{" "}
          {p.collaborators.map((u) => (
            <Link key={u.id} to={"/u/" + u.username}>
              @{u.username}
            </Link>
          ))}
        </div>
      )}
      {p.ai_label && (
        <small className="aiDisclosure">Created or edited with AI</small>
      )}
      {p.body && <p className="bodyText">{p.body}</p>}
      {p.images.length > 0 && <PostGallery posts={[p]} linked={linked} />}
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
  linked,
}: {
  linked: boolean;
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
      {mode === "options" && (
        <Sheet title="Post options" close={() => set("")}>
          <div className="photoChoices">
            <button
              onClick={() => {
                set("");
                run(path + "/save");
              }}
            >
              <Bookmark />
              {p.saved ? "Unsave post" : "Save post"}
            </button>
            <button onClick={() => set("share")}>
              <Share2 />
              Share post
            </button>
            {p.collaborators?.some((u) => u.id === me.person.id) && (
              <Link to="/open/collab">Manage collaboration</Link>
            )}
            {p.author.id === me.person.id ? (
              <>
                <button onClick={() => set("edit")}>
                  <Pencil />
                  Edit post
                </button>
                <button
                  className="danger"
                  disabled={pending}
                  onClick={() => {
                    if (
                      confirm(
                        p.photo_kind
                          ? "Delete this update and its discussion? If this photo is still on your profile, it will be removed too."
                          : "Delete this post?",
                      )
                    ) {
                      set("");
                      run(path, "DELETE");
                    }
                  }}
                >
                  <Trash2 />
                  Delete post
                </button>
              </>
            ) : (
              <Report path={"post/" + p.id} />
            )}
            <div
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("button")) set("");
              }}
            >
              <Why post={p} feedback={feedback} />
            </div>
          </div>
        </Sheet>
      )}
      {mode === "edit" ? (
        <Composer edit={p} close={() => set("")} />
      ) : (
        <Content post={p} linked={linked} options={() => set("options")} />
      )}
      <div className="row meta wrap">
        <Totals counts={p.counts} />
        <button onClick={() => toggle(true)}>
          {p.comments} {p.comments === 1 ? "comment" : "comments"}
        </button>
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
        <button onClick={() => set("share")}>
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
      {mode === "share" && <ShareMenu post={p} close={() => set("")} />}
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
          <PostGallery
            posts={data.pages.flatMap((page) => page.items)}
            profile
            own={mine}
          />
        </section>
      ) : (
        data.pages.map((page) =>
          page.items.map((p) => (
            <Card linked={!!item} key={p.id} post={p} feedback={feedback} />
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
