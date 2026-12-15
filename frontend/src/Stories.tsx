import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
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
import {
  Avatar,
  Badge,
  Audience,
  type Person,
  useData,
  useMe,
  when,
} from "./common";
import { usePhotos } from "./Photos";

export const CreateContext = createContext<() => void>(() => {});
type Story = {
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
  busy = false,
}: {
  children: ReactNode;
  title: string;
  close: () => void;
  viewer?: boolean;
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
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) close();
      }}
    >
      <div className={viewer ? "stage" : "sheetBody"}>
        {!viewer && (
          <div className="sheetTitle">
            <h3>{title}</h3>
            <button disabled={busy} onClick={close} aria-label="Close">
              <X />
            </button>
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
}

export function StoryEditor({ close }: { close: () => void }) {
  const me = useMe(),
    client = useQueryClient();
  const pictures = usePhotos();
  const file = pictures.photos[0];
  const [color, setColor] = useState("ocean"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [url, setUrl] = useState(""),
    [text, setText] = useState("");
  useEffect(() => {
    if (!file || typeof file === "string") {
      setUrl("");
      return;
    }
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || pictures.preparing) return;
    setBusy(true);
    setError("");
    const data = new FormData(e.currentTarget);
    data.set("color", color);
    try {
      if (file && typeof file !== "string") data.set("photo", file);
      await api("/stories", "POST", data);
      void client.invalidateQueries(storyQueries);
      close();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <Sheet title="New story" close={close} busy={busy}>
      <form onSubmit={submit} className="storyForm">
        <div
          className={"storyPreview tone " + color + (file ? " pictured" : "")}
        >
          {url && <img src={url} alt="Story preview" />}
          <textarea
            name="caption"
            aria-label="Story text"
            placeholder={file ? "Add a caption…" : "Write your story…"}
            maxLength={280}
            rows={file ? 2 : 4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={busy}
          />
        </div>
        <div className="row wrap">
          {pictures.pick(busy, "Photo")}
          <div className="row swatches" aria-label="Background">
            {["ocean", "sunset", "forest", "midnight", "berry"].map((c) => (
              <button
                type="button"
                key={c}
                className={"tone " + c}
                aria-label={c + " background"}
                aria-pressed={c === color}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
        </div>
        {pictures.tray(busy)}
        <div className="row spread">
          <Audience
            name="audience"
            label="Story audience"
            value={me.privacy.audience === "private" ? "private" : "friends"}
          />
          <button
            className="accent"
            disabled={busy || pictures.preparing || (!file && !text.trim())}
          >
            {busy ? "Sharing…" : "Share story"}
          </button>
        </div>
        <p>
          Visible for 24 hours. Only you can see who viewed or liked your story.
        </p>
        {error && <p role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}

function Viewers({ id }: { id: string }) {
  const [offset, set] = useState(0);
  const { data, error } = useData<{ person: Person; liked: boolean }[]>(
    "/stories/" + id + "/viewers?offset=" + offset,
  );
  return (
    <div className="viewList">
      <strong>Viewed by</strong>
      {!data
        ? error?.message || "Loading…"
        : data.length === 0
          ? offset
            ? "No more views."
            : "No views yet."
          : data.map(({ person, liked }) => (
              <div key={person.id} className="row">
                <Avatar user={person} />
                {person.name}
                <Badge user={person} />
                {liked && (
                  <Heart aria-label="Liked" fill="#fc416e" color="#fc416e" />
                )}
              </div>
            ))}
      <div className="row">
        {offset > 0 && (
          <button onClick={() => set(offset - 50)}>Previous</button>
        )}
        {data?.length === 50 && (
          <button onClick={() => set(offset + 50)}>More</button>
        )}
      </div>
    </div>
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
  const touch = useRef<number | null>(null);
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
      if (viewers) return;
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, viewers]);
  async function act() {
    if (mine && !confirm("Delete this story?")) return;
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
    <div
      className={"slide tone " + item.color}
      onTouchStart={(e) => {
        touch.current = viewers ? null : e.touches[0].clientX;
      }}
      onTouchEnd={(e) => {
        if (touch.current === null) return;
        const dx = e.changedTouches[0].clientX - touch.current;
        if (Math.abs(dx) > 45) step(dx < 0 ? 1 : -1);
        touch.current = null;
      }}
    >
      {!failed && item.photo && (
        <img
          className="storyPhoto"
          src={base + path + "/photo"}
          crossOrigin="use-credentials"
          alt={"Story by " + item.author.name}
          onLoad={() => show(true)}
          onError={() => {
            fail(true);
            report("Photo unavailable.");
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
            {mine ? "Your story" : item.author.name}
            {!mine && <Badge user={item.author} />}
            <small>
              {when(item.created_at)} ·{" "}
              {item.audience === "private" ? "Only me" : item.audience}
            </small>
          </span>
        </Link>
        <button
          aria-label={paused ? "Play" : "Pause"}
          onClick={() => pause(!paused)}
        >
          {paused ? <Play /> : <Pause />}
        </button>
        <button aria-label="Close story" onClick={close}>
          <X />
        </button>
      </div>
      {!failed && (
        <div
          className={"storyText" + (item.photo ? " caption" : "")}
          onClick={() => pause(!paused)}
        >
          {ready ? item.caption : "Loading photo…"}
        </div>
      )}
      <div className="stepZones">
        <button aria-label="Previous story" onClick={() => step(-1)}>
          <ChevronLeft />
        </button>
        <button aria-label="Next story" onClick={() => step(1)}>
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
              Viewers
            </button>
            <button aria-label="Delete story" disabled={busy} onClick={act}>
              <Trash2 />
            </button>
          </>
        ) : (
          <>
            {!error && <span>Author can see your view</span>}
            <button
              disabled={!ready || failed || busy}
              aria-label={liked ? "Unlike story" : "Like story"}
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
  const user = useMe().person,
    create = useContext(CreateContext);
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
    <section className="storyRow" aria-label="Stories">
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
                    ? "View your story"
                    : "Create story"
                  : "View story by " + author.name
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
              {preview?.photo && (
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
                {mine ? (has ? "Your story" : "Create story") : author.name}
                {!mine && <Badge user={author} />}
              </span>
              {has && setOfStories.length > 1 && (
                <span className="storyNumber">{setOfStories.length}</span>
              )}
            </button>
            {mine && (
              <button
                className="addMoment"
                aria-label="Add to story"
                onClick={create}
              >
                <Plus />
              </button>
            )}
          </div>
        );
      })}
      {error ? (
        <button onClick={() => refetch()}>Retry stories</button>
      ) : !data ? (
        <span className="storyLoading" role="status">
          Loading stories…
        </span>
      ) : (
        ranked.length === 1 && (
          <Link
            className="findStories"
            to={zone === "home" ? "/friends/discover" : "/feed"}
          >
            {zone === "home" ? <UserRoundPlus /> : <CirclePlus />}
            {zone === "home" ? "Find friends" : "Home feed"}
          </Link>
        )
      )}
      {selected && (
        <Sheet viewer title="Story" close={close}>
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
