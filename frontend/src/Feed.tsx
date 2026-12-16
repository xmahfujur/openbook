import { latest, useAttention } from "./Signals";
import { tr } from "./translate";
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
  campaign?: string;
  destination?: string;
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
              ? tr("Sponsored · ")
              : p.author.official
                ? tr("Official · ")
                : "") + when(p.created_at)
          }
          activity={
            p.photo_kind === "avatar"
              ? tr("updated their profile picture")
              : p.photo_kind === "cover"
                ? tr("updated their cover photo")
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
          {p.circle ? tr("Circle") : tr(p.audience || "")}
        </span>
        {options && (
          <button
            className="postOptions"
            aria-label={tr("Post options")}
            aria-haspopup="dialog"
            onClick={options}
          >
            <Ellipsis />
          </button>
        )}
      </div>
      {!!p.collaborators?.length && (
        <div className="jointBy">
          {tr("With")}{" "}
          {p.collaborators.map((u) => (
            <Link key={u.id} to={"/u/" + u.username}>
              @{u.username}
            </Link>
          ))}
        </div>
      )}
      {p.ai_label && (
        <small className="aiDisclosure">
          {tr("Created or edited with AI")}
        </small>
      )}
      {p.body && <p className="bodyText">{p.body}</p>}
      {p.images.length > 0 && <PostGallery posts={[p]} linked={linked} />}
      {p.original && (
        <div className="original">
          <Content post={p.original} />
          <Link to={"/post/" + p.original.id}>{tr("View original")}</Link>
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
  const { ref, cta } = useAttention(p);
  const path = "/posts/" + p.id;
  return (
    <article ref={ref} className="panel postCard" data-post={p.id}>
      {mode === "options" && (
        <Sheet title={tr("Post options")} close={() => set("")}>
          <div className="photoChoices">
            <button
              onClick={() => {
                set("");
                run(path + "/save");
              }}
            >
              <Bookmark />
              {p.saved ? tr("Unsave post") : tr("Save post")}
            </button>
            <button onClick={() => set("share")}>
              <Share2 />
              {tr("Share post")}
            </button>
            {p.collaborators?.some((u) => u.id === me.person.id) && (
              <Link to="/open/collab">{tr("Manage collaboration")}</Link>
            )}
            {p.author.id === me.person.id ? (
              <>
                <button onClick={() => set("edit")}>
                  <Pencil />
                  {tr("Edit post")}
                </button>
                <button
                  className="danger"
                  disabled={pending}
                  onClick={() => {
                    if (
                      confirm(
                        p.photo_kind
                          ? tr(
                              "Delete this update and its discussion? If this photo is still on your profile, it will be removed too.",
                            )
                          : tr("Delete this post?"),
                      )
                    ) {
                      set("");
                      run(path, "DELETE");
                    }
                  }}
                >
                  <Trash2 />
                  {tr("Delete post")}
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
      {cta}
      <div className="row meta wrap">
        <Totals counts={p.counts} />
        <button onClick={() => toggle(true)}>
          {p.comments} {tr(p.comments === 1 ? "comment" : "comments")}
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
          <span>{tr("Comment")}</span>
        </button>
        <button onClick={() => set("share")}>
          <Share2 />
          <span>{tr("Share")}</span>
        </button>
        <button
          aria-label={p.saved ? tr("Unsave") : tr("Save")}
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
  const uid = useMe().person.id;
  const mine = uid === author;
  const feedback = useFeedFeedback();
  const timeline = !author && !item && !photosOnly && kind !== "saved";
  const path =
    "/feed?kind=" +
    kind +
    (timeline && latest(uid) ? "&order=latest" : "") +
    (author ? "&author=" + author : "") +
    (photosOnly ? "&photos=true" : "") +
    (item ? "&item=" + item : "");
  const { data, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useInfiniteQuery({
      queryKey: [path],
      staleTime: 12000,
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
            {home
              ? tr("Your feed")
              : kind === "saved"
                ? tr("Saved posts")
                : tr("Discover")}
          </h3>
          {kind !== "saved" && (
            <Link to={home ? "/discover" : "/feed"}>
              {home ? tr("Explore public posts") : tr("Back to your feed")}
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
              ? tr("Your feed starts here")
              : photosOnly
                ? tr("No photos yet")
                : tr("No posts yet")}
          </h4>
          {home && (
            <p>
              {tr("Share your first update or")}{" "}
              <Link to="/friends/discover">{tr("find people")}</Link>{" "}
              {tr("to follow.")}
            </p>
          )}
        </div>
      ) : photosOnly ? (
        <section className="panel profileGallery">
          <h4>{tr("Photos from posts")}</h4>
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
          {tr("Load more")}
        </button>
      )}
    </>
  );
}
