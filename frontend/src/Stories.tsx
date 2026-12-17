import { tr } from "./translate";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useSwipe, SheetGrip } from "./Experience";
import { useDevice } from "./device";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Repeat2,
  Star,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  Eye,
  Heart,
  Pause,
  Play,
  Plus,
  Trash2,
  UserRoundPlus,
  X,
} from "lucide-react";
import { api, base } from "./api";
import { Avatar, Badge, type Person, useData, useMe, when } from "./common";

import { CreateContext } from "./createContext";

type Story = {
  sticker?: { kind: string; title: string; options: string[]; ends: string };
  votes?: Record<string, number>;
  answer?: string;
  original?: Person;
  can_repost?: boolean;
  id: string;
  author: Person;
  caption: string;
  color: string;
  photo: boolean;
  created_at: string;
  expires: string;
  seen: boolean;
  liked: boolean;
  audience: string;
};
const storyQueries = {
  predicate: ({ queryKey: [path] }: { queryKey: readonly unknown[] }) =>
    typeof path === "string" && path.startsWith("/stories?"),
};

export function Sheet({
  children,
  title,
  close,
  viewer = false,
  customHeader = false,
  busy = false,
}: {
  children: ReactNode;
  title: string;
  close: () => void;
  viewer?: boolean;
  customHeader?: boolean;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className={viewer ? "storyViewer" : "createSheet"}
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        // A file picker also emits cancel when dismissed. Keep the draft open.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) close();
      }}
    >
      {!viewer && !customHeader && <SheetGrip close={close} busy={busy} />}
      <div className={viewer ? "stage" : "sheetBody"}>
        {!viewer && !customHeader && (
          <div className="sheetTitle">
            <h3>{title}</h3>
            <button disabled={busy} onClick={close} aria-label={tr("Close")}>
              <X />
            </button>
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
}

function Viewers({ id }: { id: string }) {
  const [offset, set] = useState(0);
  const { data, error } = useData<
    { person: Person; liked: boolean; answer?: string }[]
  >("/stories/" + id + "/viewers?offset=" + offset);
  return (
    <div className="viewList">
      <strong>{tr("Viewed by")}</strong>
      {!data
        ? error?.message || tr("Loading…")
        : data.length === 0
          ? offset
            ? tr("No more views.")
            : tr("No views yet.")
          : data.map(({ person, liked, answer }) => (
              <div key={person.id} className="row">
                <Avatar user={person} />
                {person.name}
                <Badge user={person} />
                {answer && <small className="replySticker">{answer}</small>}
                {liked && (
                  <Heart
                    aria-label={tr("Liked")}
                    fill="#fc416e"
                    color="#fc416e"
                  />
                )}
              </div>
            ))}
      <div className="row">
        {offset > 0 && (
          <button onClick={() => set(offset - 50)}>{tr("Previous")}</button>
        )}
        {data?.length === 50 && (
          <button onClick={() => set(offset + 50)}>{tr("More")}</button>
        )}
      </div>
    </div>
  );
}

function Countdown({ ends }: { ends: string }) {
  const [time, tick] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const seconds = Math.ceil((Date.parse(ends) - time) / 1000);
  return (
    <strong>
      {seconds <= 0
        ? "It’s time!"
        : [
            Math.floor(seconds / 3600),
            Math.floor(seconds / 60) % 60,
            seconds % 60,
          ]
            .map((n) => String(n).padStart(2, "0"))
            .join(":")}
    </strong>
  );
}

function ArchiveList({ close }: { close: () => void }) {
  const [offset, page] = useState(0),
    [notice, report] = useState(""),
    [busy, lock] = useState(false);
  const client = useQueryClient();
  const { data, error, refetch } = useData<Story[]>(
    "/stories/archive?offset=" + offset,
  );
  async function act(item: Story, remove: boolean) {
    if (
      !confirm(
        remove
          ? "Delete this archived story?"
          : "Add this story to profile highlights for its original audience?",
      )
    )
      return;
    lock(true);
    report("");
    try {
      await api(
        (remove ? "/stories/" : "/studio/highlights/") + item.id,
        remove ? "DELETE" : "POST",
      );
      if (remove) await refetch();
      else {
        report("Added to your profile highlights.");
        void client.invalidateQueries();
      }
    } catch (e) {
      report((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <Sheet title={tr("Story archive")} close={close} busy={busy}>
      <div className="archiveShelf">
        <p>
          Only you can see this archive. Choose “Save to my private story
          archive” when sharing to keep a story after 24 hours.
        </p>
        <small role="status">{notice || error?.message}</small>
        {data?.length === 0 && <p>No archived stories here yet.</p>}
        {data?.map((item) => (
          <article key={item.id}>
            {item.photo && (
              <img
                loading="lazy"
                src={base + "/stories/" + item.id + "/photo"}
                alt="Archived story"
              />
            )}
            <div>
              <small>
                {when(item.created_at)} · {item.audience}
              </small>
              <p>{item.caption}</p>
              <div className="row">
                {["public", "friends"].includes(item.audience) && (
                  <button disabled={busy} onClick={() => act(item, false)}>
                    <Star /> Highlight
                  </button>
                )}
                <button
                  aria-label="Delete archived story"
                  disabled={busy}
                  onClick={() => act(item, true)}
                >
                  <Trash2 />
                </button>
              </div>
            </div>
          </article>
        ))}
        {offset > 0 && (
          <button onClick={() => page(offset - 30)}>Previous</button>
        )}
        {data?.length === 30 && (
          <button onClick={() => page(offset + 30)}>More</button>
        )}
      </div>
    </Sheet>
  );
}

function Slide({
  item,
  sequence,
  step,
  close,
}: {
  item: Story;
  sequence: Story[];
  step: (direction: number) => void;
  close: () => void;
}) {
  const me = useMe(),
    client = useQueryClient(),
    mine = item.author.id === me.person.id;
  const path = "/stories/" + item.id;
  const [ready, show] = useState(!item.photo),
    [failed, fail] = useState(false),
    [paused, pause] = useState(
      () =>
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
        false,
    ),
    [hidden, hide] = useState(document.hidden),
    [liked, like] = useState(item.liked),
    [viewers, toggle] = useState(false),
    [busy, wait] = useState(false),
    [error, report] = useState("");
  const [reply, write] = useState(item.answer || ""),
    [notice, notify] = useState("");
  const sticker = item.sticker;
  async function interact(answer?: string) {
    if (!answer && !confirm("Repost publicly until the original expires?"))
      return;
    pause(true);
    wait(true);
    report("");
    try {
      await api(
        path + (answer ? "/view" : "/repost"),
        answer ? "PUT" : "POST",
        answer ? { answer } : undefined,
      );
      notify(answer ? "Response saved" : "Reposted");
      await client.invalidateQueries(storyQueries);
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const swipe = useSwipe(step, viewers || busy);
  const index = sequence.findIndex((s) => s.id === item.id);
  const stopped = paused || hidden || !ready || busy || viewers || !!error;
  useEffect(() => {
    const change = () => hide(document.hidden);
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);
  useEffect(() => {
    if (!ready || mine || hidden || item.seen) return;
    let active = true;
    void api(path + "/view", "PUT", {})
      .then(() => {
        client.setQueriesData<Story[]>(storyQueries, (rows) =>
          rows?.map((s) => (s.id === item.id ? { ...s, seen: true } : s)),
        );
      })
      .catch((e) => {
        if (active) {
          report(e.message);
          fail(true);
        }
      });
    return () => {
      active = false;
    };
  }, [client, ready, hidden, mine, path, item.id, item.seen]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (viewers || e.target instanceof HTMLInputElement) return;
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, viewers]);
  async function act() {
    if (mine && !confirm(tr("Delete this story?"))) return;
    wait(true);
    report("");
    try {
      if (mine) {
        await api(path, "DELETE");
        client.setQueriesData<Story[]>(storyQueries, (rows) =>
          rows?.filter((s) => s.id !== item.id),
        );
        close();
      } else {
        await api(path + "/view", "PUT", { liked: !liked });
        like(!liked);
        client.setQueriesData<Story[]>(storyQueries, (rows) =>
          rows?.map((s) =>
            s.id === item.id ? { ...s, liked: !liked, seen: true } : s,
          ),
        );
      }
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className={"slide tone " + item.color} {...swipe}>
      {!failed && item.photo && (
        <img
          className="storyPhoto"
          src={base + path + "/photo"}
          crossOrigin="use-credentials"
          alt={tr("Story by ") + item.author.name}
          onLoad={() => show(true)}
          onError={() => {
            fail(true);
            report(tr("Photo unavailable."));
          }}
        />
      )}
      <div className="segments">
        {sequence.map((s, i) => (
          <span key={s.id}>
            {i <= index && (
              <i
                className={i === index ? "countdown" : ""}
                style={{ animationPlayState: stopped ? "paused" : "running" }}
                onAnimationEnd={() => {
                  if (!stopped) step(1);
                }}
              />
            )}
          </span>
        ))}
      </div>
      <div className="storyHead">
        <Link to={"/u/" + item.author.username} onClick={close}>
          <Avatar user={item.author} />
          <span>
            {mine ? tr("Your story") : item.author.name}
            {!mine && <Badge user={item.author} />}
            {item.original && (
              <small>Reposted from @{item.original.username}</small>
            )}
            <small>
              {when(item.created_at)} ·{" "}
              {item.audience === "private" ? tr("Only me") : tr(item.audience)}
            </small>
          </span>
        </Link>
        <button
          aria-label={paused ? tr("Play") : tr("Pause")}
          onClick={() => pause(!paused)}
        >
          {paused ? <Play /> : <Pause />}
        </button>
        <button aria-label={tr("Close story")} onClick={close}>
          <X />
        </button>
      </div>
      {!failed && (
        <div
          className={
            "storyText" +
            (sticker ? " withSticker" : item.photo ? " caption" : "")
          }
          onClick={() => pause(!paused)}
        >
          {ready
            ? item.caption !== sticker?.title && item.caption
            : tr("Loading photo…")}
          {ready && sticker && (
            <div
              className="stickerCard"
              onClick={(e) => {
                e.stopPropagation();
                pause(true);
              }}
            >
              <strong>{sticker.title}</strong>
              {sticker.kind === "countdown" ? (
                <Countdown ends={sticker.ends} />
              ) : sticker.kind === "question" ? (
                mine ? (
                  <small>See replies in Viewers</small>
                ) : (
                  <>
                    <input
                      aria-label="Your answer"
                      placeholder="Write a private reply…"
                      maxLength={180}
                      value={reply}
                      onFocus={() => pause(true)}
                      onChange={(e) => write(e.target.value)}
                    />
                    <button
                      disabled={busy || !reply.trim()}
                      onClick={() => interact(reply.trim())}
                    >
                      Send to author
                    </button>
                  </>
                )
              ) : (
                <div
                  className={sticker.kind === "reaction" ? "stickerEmojis" : ""}
                >
                  {(sticker.kind === "reaction"
                    ? ["🔥", "❤️", "👏", "😂"]
                    : sticker.options
                  ).map((o) => (
                    <button
                      key={o}
                      disabled={mine || busy}
                      aria-pressed={item.answer === o}
                      onClick={() => interact(o)}
                    >
                      {o}
                      {sticker.kind === "poll" && (mine || item.answer)
                        ? " · " + (item.votes?.[o] || 0)
                        : ""}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <div className="stepZones">
        <button aria-label={tr("Previous story")} onClick={() => step(-1)}>
          <ChevronLeft />
        </button>
        <button aria-label={tr("Next story")} onClick={() => step(1)}>
          <ChevronRight />
        </button>
      </div>
      {viewers && <Viewers id={item.id} />}
      <div className="storyFoot">
        {error && <span role="alert">{error}</span>}
        {mine ? (
          <>
            <button aria-expanded={viewers} onClick={() => toggle(!viewers)}>
              <Eye />
              {tr("Viewers")}
            </button>
            <button
              aria-label={tr("Delete story")}
              disabled={busy}
              onClick={act}
            >
              <Trash2 />
            </button>
          </>
        ) : (
          <>
            {!error && <span>{notice || tr("Author can see your view")}</span>}
            {item.can_repost && notice !== "Reposted" && (
              <button
                disabled={busy}
                aria-label="Repost story"
                onClick={() => interact()}
              >
                <Repeat2 />
              </button>
            )}
            <button
              disabled={!ready || failed || busy}
              aria-label={liked ? tr("Unlike story") : tr("Like story")}
              aria-pressed={liked}
              onClick={act}
            >
              <Heart
                fill={liked ? "#fc416e" : "none"}
                color={liked ? "#fc416e" : "white"}
              />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function Stories({ zone }: { zone: "home" | "public" }) {
  const [archived, archive] = useState(false);
  const saving = useDevice("saver") === "on";
  const user = useMe().person,
    create = useContext(CreateContext).story;
  const { data, error, refetch } = useData<Story[]>("/stories?zone=" + zone);
  const [at, set] = useState<string>(),
    [queue, order] = useState<string[]>([]);
  const [time, tick] = useState(Date.now);
  const cutoff = Math.max(time, Date.now());
  const items = (data || []).filter((s) => Date.parse(s.expires) > cutoff);
  const nextExpiry = Math.min(...items.map((s) => Date.parse(s.expires)));
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(
      () => tick(Date.now()),
      Math.max(0, nextExpiry - Date.now() + 1),
    );
    return () => window.clearTimeout(timer);
  }, [nextExpiry]);
  const groups = new Map<string, Story[]>([[user.id, []]]);
  for (const s of items) {
    if (!groups.has(s.author.id)) groups.set(s.author.id, []);
    groups.get(s.author.id)!.push(s);
  }
  const sets = [...groups.values()];
  const ranked = [
    sets[0],
    ...sets
      .slice(1)
      .sort(
        (a, b) =>
          Number(b.some((s) => !s.seen)) - Number(a.some((s) => !s.seen)) ||
          Date.parse(b[b.length - 1].created_at) -
            Date.parse(a[a.length - 1].created_at),
      ),
  ];
  const selected = items.find((s) => s.id === at);
  const close = () => set(undefined);
  function step(direction: number) {
    const active = queue.filter((id) => items.some((s) => s.id === id));
    const pos = active.indexOf(at!) + direction;
    set(active[Math.max(0, pos)]);
  }
  return (
    <section className="storyRow" aria-label={tr("Stories")}>
      {ranked.map((setOfStories, i) => {
        const mine = i === 0,
          author = mine ? user : setOfStories[0].author;
        const first = setOfStories.find((s) => !s.seen),
          has = setOfStories.length > 0;
        const preview = first || setOfStories[setOfStories.length - 1];
        return (
          <div
            className={
              "storyCard" +
              (!has ? " emptyStory" : !first && !mine ? " viewedStory" : "")
            }
            key={author.id}
          >
            <button
              className={"storyCover tone " + (preview?.color || "ocean")}
              aria-label={
                mine
                  ? has
                    ? tr("View your story")
                    : tr("Create story")
                  : tr("View story by ") + author.name
              }
              onClick={() => {
                if (!has) {
                  create();
                  return;
                }
                order(ranked.flat().map((s) => s.id));
                set((first || setOfStories[0]).id);
              }}
            >
              {!saving && preview?.photo && (
                <img
                  loading="lazy"
                  className="storyThumb"
                  src={base + "/stories/" + preview.id + "/photo?preview=true"}
                  crossOrigin="use-credentials"
                  alt=""
                  onError={(e) => {
                    e.currentTarget.hidden = true;
                  }}
                  key={preview.id}
                />
              )}
              {has && !preview.photo && (
                <span className="storyExcerpt">{preview.caption}</span>
              )}
              <Avatar user={author} />
              <span className="storyLabel">
                {mine
                  ? has
                    ? tr("Your story")
                    : tr("Create story")
                  : author.name}
                {!mine && <Badge user={author} />}
              </span>
              {has && setOfStories.length > 1 && (
                <span className="storyNumber">{setOfStories.length}</span>
              )}
            </button>
            {mine && (
              <button
                className="addMoment"
                aria-label={tr("Add to story")}
                onClick={create}
              >
                <Plus />
              </button>
            )}
          </div>
        );
      })}
      <button className="findStories" onClick={() => archive(true)}>
        <Archive />
        {tr("Story archive")}
      </button>
      {archived && <ArchiveList close={() => archive(false)} />}
      {error ? (
        <button onClick={() => refetch()}>{tr("Retry stories")}</button>
      ) : !data ? (
        <span className="storyLoading" role="status">
          {tr("Loading stories…")}
        </span>
      ) : (
        ranked.length === 1 && (
          <Link
            className="findStories"
            to={zone === "home" ? "/friends/discover" : "/feed"}
          >
            {zone === "home" ? <UserRoundPlus /> : <CirclePlus />}
            {zone === "home" ? tr("Find friends") : tr("Home feed")}
          </Link>
        )
      )}
      {selected && (
        <Sheet viewer title={tr("Story")} close={close}>
          <Slide
            key={selected.id}
            item={selected}
            sequence={groups.get(selected.author.id)!}
            step={step}
            close={close}
          />
        </Sheet>
      )}
    </section>
  );
}
