import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowLeft, Clock3, Copy, ImageOff, Search, X } from "lucide-react";
import { api } from "./api";
import { Avatar, Badge, media, useMe, type Person } from "./common";
import { People } from "./People";
import { tr } from "./translate";
import "./search.css";

export function FindPeople() {
  const { search } = useLocation();
  const [phone, setPhone] = useState(
    () => window.matchMedia?.(phoneLayout)?.matches,
  );
  useEffect(() => {
    const m = window.matchMedia?.(phoneLayout);
    const sync = () => setPhone(m?.matches);
    m?.addEventListener?.("change", sync);
    return () => m?.removeEventListener?.("change", sync);
  }, []);
  return phone ? (
    <Navigate replace to={"/search" + search} />
  ) : (
    <People kind="discover" />
  );
}
const phoneLayout =
  "(max-width: 830px), (pointer: coarse) and (max-width: 1024px)";
type Photo = { id: string; image: string; username: string; multiple: boolean };
function Tile({ photo, onOpen }: { photo: Photo; onOpen: () => void }) {
  const [failed, fail] = useState(false);
  return (
    <Link
      to={"/post/" + photo.id + "?photo=" + photo.image}
      aria-label={tr("Photo by") + " @" + photo.username}
      onClick={onOpen}
    >
      {failed ? (
        <ImageOff />
      ) : (
        <img
          alt=""
          src={media(photo.image) + "?preview=true"}
          loading="lazy"
          decoding="async"
          crossOrigin="use-credentials"
          onError={() => fail(true)}
        />
      )}
      {photo.multiple && (
        <Copy aria-hidden className="stackedPhoto" fill="white" size={18} />
      )}
    </Link>
  );
}
function useResults<T>(
  path: string,
  q: string,
  size: number,
  enabled: boolean,
) {
  return useInfiniteQuery({
    queryKey: ["search", path, q],
    enabled,
    initialPageParam: 0,
    staleTime: 10000,
    queryFn: ({ pageParam }) =>
      api<T[]>(path + "?q=" + encodeURIComponent(q) + "&offset=" + pageParam),
    getNextPageParam: (last, _, start) =>
      last.length === size ? start + size : undefined,
  });
}

function readRecent(key: string): string[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "[]");
    if (Array.isArray(saved))
      return saved.filter((x) => typeof x === "string").slice(0, 8);
  } catch {
    /* Browsing with storage disabled */
  }
  return [];
}

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const key = "openbook.search." + useMe().person.id;
  const initial = (params.get("q") || "").slice(0, 100);
  const [value, write] = useState(initial),
    [active, focus] = useState(!!initial);
  const [recent, setRecent] = useState(() => readRecent(key));
  const input = useRef<HTMLInputElement>(null);
  const text = value.trim();
  const [query, find] = useState(text);
  const waiting = text !== query;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => find(text), text ? 240 : 0);
    return () => clearTimeout(timer);
  }, [text, waiting]);
  function save(items: string[]) {
    setRecent(items);
    try {
      if (items.length) sessionStorage.setItem(key, JSON.stringify(items));
      else sessionStorage.removeItem(key);
    } catch {
      /* Optional history */
    }
  }
  function remember() {
    if (!text) return;
    save(
      [
        text,
        ...recent.filter((q) => q.toLowerCase() !== text.toLowerCase()),
      ].slice(0, 8),
    );
  }
  function update(next: string) {
    write(next);
    focus(true);
    if (window.scrollY) window.scrollTo(0, 0);
  }
  function reset(leave: boolean) {
    update("");
    find("");
    focus(!leave);
    if (window.scrollY) window.scrollTo(0, 0);
    if (leave) input.current?.blur();
    else input.current?.focus();
  }
  useEffect(() => {
    if (!waiting && query !== initial)
      setParams(query ? { q: query } : {}, { replace: true });
  }, [query, initial, waiting, setParams]);
  const browse = !active && !text;
  const photos = useResults<Photo>(
    "/search/photos",
    query,
    24,
    !waiting && (browse || !!text),
  );
  const tiles = photos.data?.pages.flat() || [];
  const suggest = !text && (!browse || (!photos.isPending && !tiles.length));
  const accounts = useResults<Person>(
    "/people/discover",
    query,
    40,
    !waiting && (!!text || suggest),
  );
  const people = accounts.data?.pages.flat() || [];
  const busy =
    waiting ||
    ((browse || !!text) && photos.isPending) ||
    ((suggest || !!text) && accounts.isPending);
  const error =
    ((browse || text) && photos.error) || ((suggest || text) && accounts.error);
  return (
    <section className="obExplore" aria-label={tr("Explore")}>
      <form
        role="search"
        className="exploreBar"
        onSubmit={(e) => {
          e.preventDefault();
          find(text);
          remember();
          input.current?.blur();
        }}
      >
        {!browse && (
          <button
            type="button"
            aria-label={tr("Back")}
            onClick={() => reset(true)}
          >
            <ArrowLeft />
          </button>
        )}
        <div className="exploreInput">
          <Search size={19} aria-hidden />
          <input
            type="search"
            ref={input}
            aria-label={tr("Search people and photos")}
            placeholder={tr("Search")}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="search"
            value={value}
            maxLength={100}
            onFocus={() => {
              focus(true);
              if (window.scrollY) window.scrollTo(0, 0);
            }}
            onChange={(e) => update(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                reset(true);
              }
            }}
          />
          {value && (
            <button
              type="button"
              aria-label={tr("Clear search")}
              onClick={() => reset(false)}
            >
              <X size={16} />
            </button>
          )}
        </div>
      </form>
      {active && !text && recent.length > 0 && (
        <div className="exploreRecent">
          <div className="exploreTitle">
            <strong>{tr("Recent searches")}</strong>
            <button onClick={() => save([])}>{tr("Clear all")}</button>
          </div>
          {recent.map((q) => (
            <div className="exploreHistory" key={q}>
              <button
                onClick={() => {
                  update(q);
                  find(q);
                }}
              >
                <Clock3 />
                <span>{q}</span>
              </button>
              <button
                aria-label={tr("Remove search") + " " + q}
                onClick={() => save(recent.filter((x) => x !== q))}
              >
                <X />
              </button>
            </div>
          ))}
        </div>
      )}
      {!waiting && (suggest || text) && people.length > 0 && (
        <>
          <div className="exploreTitle">
            <strong>
              {suggest ? tr("Suggested for you") : tr("Accounts")}
            </strong>
          </div>
          {people.slice(0, suggest ? 8 : undefined).map((u) => (
            <Link
              className="exploreAccount"
              key={u.id}
              to={"/u/" + u.username}
              onClick={remember}
            >
              <Avatar user={u} />
              <span>
                <strong>
                  {u.username}
                  <Badge user={u} />
                </strong>
                <small>{u.name}</small>
              </span>
            </Link>
          ))}
          {!suggest && accounts.hasNextPage && (
            <button
              className="exploreMore"
              disabled={accounts.isFetchingNextPage}
              onClick={() => accounts.fetchNextPage()}
            >
              {tr("More accounts")}
            </button>
          )}
        </>
      )}
      {!waiting && (browse || text) && tiles.length > 0 && (
        <>
          {text && (
            <div className="exploreTitle">
              <strong>{tr("Photos")}</strong>
            </div>
          )}
          <div className="exploreGrid">
            {tiles.map((p) => (
              <Tile key={p.id} photo={p} onOpen={remember} />
            ))}
          </div>
          {photos.hasNextPage && (
            <button
              className="exploreMore"
              disabled={photos.isFetchingNextPage}
              onClick={() => photos.fetchNextPage()}
            >
              {tr("Load more")}
            </button>
          )}
        </>
      )}
      {busy && (
        <div
          className="exploreLoading"
          role="status"
          aria-label={tr("Loading…")}
        />
      )}
      {!waiting && error && (
        <div className="exploreEmpty" role="alert">
          {tr("Search is unavailable.")}
          <button
            onClick={() => {
              if (photos.error) void photos.refetch();
              if (accounts.error) void accounts.refetch();
            }}
          >
            {tr("Try again")}
          </button>
        </div>
      )}
      {!busy &&
        !error &&
        !(tiles.length && (browse || text)) &&
        !people.length &&
        !(active && !text && recent.length > 0) && (
          <div className="exploreEmpty" role="status">
            <Search size={34} />
            {text && <strong>{tr("No results found")}</strong>}
            <p>{tr("Try a name, @username or hashtag.")}</p>
          </div>
        )}
    </section>
  );
}
