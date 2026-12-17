import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import {
  Captions,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Heart,
  Music2,
  Play,
  Plus,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { api, base, cache } from "./api";
import { Avatar, Badge, type Person, useData, useMe } from "./common";
import { Sheet } from "./Stories";
import "./reels.css";

type Reel = {
  id: string;
  author: Person;
  created_at: string;
  caption: string;
  likes: number;
  liked: boolean;
  soundtrack: string;
  audience: string;
  subtitles: { start: number; end: number; text: string }[];
};
type Options = {
  ready: boolean;
  captions: boolean;
  sounds: string[];
  looks: string[];
};

function Editor({ close, done }: { close: () => void; done: () => void }) {
  const { data: opts, error } = useData<Options>("/reels/options");
  const [source, set] = useState(""),
    [duration, length] = useState(0),
    [start, from] = useState(0),
    [end, to] = useState(0);
  const [busy, lock] = useState(false),
    [notice, report] = useState(""),
    [look, filter] = useState("Natural"),
    [track, music] = useState(""),
    [mute, silent] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  useEffect(
    () => () => {
      if (source) URL.revokeObjectURL(source);
    },
    [source],
  );
  function pick(file?: File) {
    report("");
    length(0);
    from(0);
    to(0);
    set("");
    if (!file) return;
    if (file.size > 50 * 1024 ** 2) {
      report("Choose a video under 50 MB.");
      return;
    }
    set(URL.createObjectURL(file));
  }
  async function publish(form: HTMLFormElement) {
    if (busy || !source || !duration) return;
    const body = new FormData(form);
    body.set("start", String(start));
    body.set("duration", String(Math.min(60, end - start)));
    lock(true);
    report("");
    player.current?.pause();
    try {
      await api("/reels", "POST", body);
      done();
    } catch (e) {
      report((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <Sheet title="New reel" close={close} busy={busy}>
      <form
        className="clipForm"
        onSubmit={(e) => {
          e.preventDefault();
          void publish(e.currentTarget);
        }}
      >
        <fieldset disabled={busy}>
          <label>
            Choose a video
            <input
              type="file"
              required
              name="clip"
              accept="video/mp4,video/quicktime,video/webm,.mov"
              onChange={(e) => pick(e.target.files?.[0])}
            />
          </label>
          <small>
            Vertical center crop · Up to 60 seconds · MP4, MOV or WebM · 50 MB
          </small>
          {source && (
            <>
              <video
                className={"clipPreview " + look}
                key={source}
                ref={player}
                playsInline
                controls
                muted={mute}
                src={source}
                onError={() =>
                  report(
                    "Your browser can’t preview this file. Try an H.264 MP4.",
                  )
                }
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d >= 0.5) {
                    length(d);
                    to(Math.min(60, d));
                  } else
                    report(
                      "Choose a clip with a playable duration of at least half a second.",
                    );
                }}
                onTimeUpdate={(e) => {
                  const v = e.currentTarget;
                  if (
                    !v.paused &&
                    end &&
                    (v.currentTime >= end || v.currentTime < start - 0.15)
                  )
                    v.currentTime = start;
                }}
              />
              {duration > 0 && (
                <>
                  <label>
                    Start · {start.toFixed(1)}s
                    <input
                      type="range"
                      aria-label="Trim start"
                      min={0}
                      max={Math.min(7200, duration - 0.5)}
                      step={0.1}
                      value={start}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        from(n);
                        to(Math.min(duration, n + 60, Math.max(n + 0.5, end)));
                        if (player.current) player.current.currentTime = n;
                      }}
                    />
                  </label>
                  <label>
                    End · {end.toFixed(1)}s
                    <input
                      type="range"
                      aria-label="Trim end"
                      min={start + 0.5}
                      max={Math.min(duration, start + 60)}
                      step={0.1}
                      value={end}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        to(n);
                        if (player.current)
                          player.current.currentTime = Math.max(start, n - 1);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const v = player.current!;
                      v.currentTime = start;
                      void v.play().catch(() => report("Tap play to preview."));
                    }}
                  >
                    Preview cut · {(end - start).toFixed(1)}s
                  </button>
                </>
              )}
            </>
          )}
          <div className="clipPair">
            <label>
              Filter
              <select
                name="look"
                value={look}
                onChange={(e) => filter(e.target.value)}
              >
                {opts?.looks.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Audience
              <select name="audience">
                <option value="public">Public</option>
                <option value="friends">Friends</option>
                <option value="private">Only me</option>
              </select>
            </label>
          </div>
          <label>
            Music & sounds
            <select
              name="track"
              value={track}
              onChange={(e) => music(e.target.value)}
            >
              <option value="">No added sound</option>
              {["Music", "Sounds"].map((label, i) => (
                <optgroup label={label} key={label}>
                  {opts?.sounds.slice(i * 2, i * 2 + 2).map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          {track && (
            <audio
              controls
              loop
              key={track}
              src={base + "/reels/sound/" + encodeURIComponent(track)}
            />
          )}
          <label className="clipCheck">
            <input
              type="checkbox"
              checked={mute}
              onChange={(e) => silent(e.target.checked)}
              name="mute"
            />
            Mute original audio
          </label>
          {!mute && (
            <label className="clipCheck">
              <input
                type="checkbox"
                disabled={!opts?.captions}
                name="captions"
              />
              Auto captions{" "}
              {opts?.captions
                ? "· Send trimmed audio to Groq"
                : "· Service not connected"}
            </label>
          )}
          <textarea
            name="caption"
            aria-label="Reel description"
            placeholder="Write a description…"
            maxLength={500}
          />
          {opts && !opts.ready && (
            <small>
              Video publishing needs cloud storage. You can still preview your
              edit.
            </small>
          )}
          {(notice || error) && <p role="alert">{notice || error?.message}</p>}
          <button className="accent" disabled={!duration || !opts?.ready}>
            {busy ? "Processing video…" : "Publish reel"}
          </button>
        </fieldset>
      </form>
    </Sheet>
  );
}

function Clip({
  item,
  active,
  near,
  muted,
  toggle,
  remove,
}: {
  item: Reel;
  active: boolean;
  near: boolean;
  muted: boolean;
  toggle: () => void;
  remove: () => void;
}) {
  const mine = useMe().person.id === item.author.id;
  const video = useRef<HTMLVideoElement>(null);
  const [cc, sub] = useState(true),
    [subtitle, show] = useState(""),
    [paused, pause] = useState(true),
    [error, report] = useState(""),
    [busy, lock] = useState(false);
  const [liked, heart] = useState(item.liked);
  const path = "/reels/" + item.id;
  useEffect(() => {
    const v = video.current!;
    if (!active) {
      v.pause();
      return;
    }
    const play = () => {
      if (document.hidden) v.pause();
      else void v.play().catch(() => pause(true));
    };
    play();
    document.addEventListener("visibilitychange", play);
    return () => {
      v.pause();
      document.removeEventListener("visibilitychange", play);
    };
  }, [active]);
  async function act(del = false) {
    if (del && !confirm("Delete this reel?")) return;
    lock(true);
    report("");
    try {
      if (del) {
        await api(path, "DELETE");
        remove();
      } else {
        await api(path + "/like?liked=" + !liked, "PUT");
        heart(!liked);
      }
    } catch (e) {
      report((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <article className="reelClip" aria-label={"Reel by " + item.author.name}>
      <video
        ref={video}
        src={near ? base + path + "/play" : undefined}
        preload={active ? "auto" : "metadata"}
        playsInline
        loop
        muted={muted}
        onPlay={() => pause(false)}
        onPause={() => pause(true)}
        onError={() => {
          if (near) report("Playback failed. Tap to retry.");
        }}
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          show(
            item.subtitles.find((x) => x.start <= t && x.end > t)?.text || "",
          );
        }}
      />
      <button
        className="clipTap"
        aria-label={paused ? "Play reel" : "Pause reel"}
        onClick={() => {
          const v = video.current!;
          if (v.error) {
            report("");
            v.load();
          }
          if (v.paused) void v.play().catch(() => report("Tap to retry."));
          else v.pause();
        }}
      >
        {paused && <Play size={42} fill="white" />}
      </button>
      <div className="clipBy">
        {error && <strong role="alert">{error}</strong>}
        {cc && subtitle && <p className="clipSubtitle">{subtitle}</p>}
        <Link to={"/u/" + item.author.username}>
          <Avatar user={item.author} />
          {item.author.name}
          <Badge user={item.author} />
        </Link>
        <p>{item.caption}</p>
        <small>
          <Music2 size={15} />
          {item.soundtrack} · {item.audience}
        </small>
      </div>
      <div className="clipTools">
        <button aria-label={muted ? "Enable sound" : "Mute"} onClick={toggle}>
          {muted ? <VolumeX /> : <Volume2 />}
        </button>
        {item.subtitles.length > 0 && (
          <button
            aria-label="Captions"
            aria-pressed={cc}
            onClick={() => sub(!cc)}
          >
            <Captions />
          </button>
        )}
        <button
          aria-label="Like reel"
          aria-pressed={liked}
          disabled={busy}
          onClick={() => act()}
        >
          <Heart fill={liked ? "#fc416e" : "none"} />
          {item.likes + Number(liked) - Number(item.liked)}
        </button>
        {mine && (
          <button
            aria-label="Delete reel"
            disabled={busy}
            onClick={() => act(true)}
          >
            <Trash2 />
          </button>
        )}
      </div>
    </article>
  );
}

export function Reels() {
  const navigate = useNavigate();
  const [creating, edit] = useState(useLocation().search.includes("create=1"));
  const [index, show] = useState(0),
    [muted, mute] = useState(true);
  const list = useRef<HTMLDivElement>(null);
  const query = useInfiniteQuery({
    queryKey: ["reels"],
    initialPageParam: "",
    queryFn: ({ pageParam }) => api<Reel[]>("/reels" + pageParam),
    getNextPageParam: (page) => {
      const last = page.at(-1);
      return page.length === 12 && last
        ? "?before=" +
            encodeURIComponent(last.created_at) +
            "&after_id=" +
            last.id
        : undefined;
    },
  });
  const items = query.data?.pages.flat() || [];
  function jump(n: number) {
    const box = list.current!;
    box.scrollTo({ top: n * box.clientHeight, behavior: "smooth" });
  }
  function reset() {
    edit(false);
    show(0);
    list.current?.scrollTo(0, 0);
    void cache.resetQueries({ queryKey: ["reels"] });
  }
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  useEffect(() => {
    if (
      index >= items.length - 2 &&
      query.hasNextPage &&
      !query.isFetchingNextPage &&
      !query.isFetchNextPageError
    )
      void query.fetchNextPage();
  }, [index, items.length, query]);
  return createPortal(
    <div
      className="social reelScreen"
      onKeyDown={(e) => {
        if (creating) return;
        if (e.key === "Escape") navigate("/feed");
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          jump(index + (e.key === "ArrowDown" ? 1 : -1));
        }
      }}
    >
      <div className="clipTop">
        <button aria-label="Close reels" onClick={() => navigate("/feed")}>
          <X />
        </button>
        <b>OpenReels</b>
        <button aria-label="New reel" onClick={() => edit(true)}>
          <Plus />
        </button>
      </div>
      <div
        ref={list}
        tabIndex={0}
        className="clipStack"
        onScroll={(e) => {
          const box = e.currentTarget;
          show(Math.round(box.scrollTop / box.clientHeight));
        }}
      >
        {items.map((item, i) => (
          <Clip
            key={item.id}
            item={item}
            near={Math.abs(i - index) <= 1}
            active={i === index && !creating}
            muted={muted}
            toggle={() => mute(!muted)}
            remove={reset}
          />
        ))}
        {!items.length && (
          <div className="clipEmpty">
            <Clapperboard size={48} />
            <h2>
              {query.isPending
                ? "Loading reels…"
                : query.error?.message || "Share the first reel"}
            </h2>
            {query.error ? (
              <button onClick={() => query.refetch()}>Retry</button>
            ) : (
              !query.isPending && (
                <>
                  <p>
                    Turn a moment into a 60-second video with music and
                    captions.
                  </p>
                  <button className="accent" onClick={() => edit(true)}>
                    Create reel
                  </button>
                </>
              )
            )}
          </div>
        )}
      </div>
      {query.isFetchNextPageError && (
        <button className="clipRetry" onClick={() => query.fetchNextPage()}>
          Retry loading reels
        </button>
      )}
      {items.length > 1 && (
        <div className="clipNav">
          <button
            disabled={!index}
            aria-label="Previous reel"
            onClick={() => jump(index - 1)}
          >
            <ChevronUp />
          </button>
          <button
            disabled={index === items.length - 1}
            aria-label="Next reel"
            onClick={() => jump(index + 1)}
          >
            <ChevronDown />
          </button>
        </div>
      )}
      {creating && <Editor close={() => edit(false)} done={reset} />}
    </div>,
    document.body,
  );
}
