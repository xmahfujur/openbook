import { locale } from "./device";
import { tr } from "./translate";
import { useCopy, draftKey, discardDraft, useDraftFiles } from "./drafts";
import { Stories } from "./Stories";
import { sharedPost } from "./postLinks";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { ArrowLeft, MessageCircle, Send } from "lucide-react";
import { useSwipe } from "./Experience";
import { Link, NavLink, useParams, useNavigate } from "react-router-dom";
import { api, base, Failure } from "./api";
import { Avatar, Badge, By, State, type Person, useMe, when } from "./common";
import "./messages.css";
import { Gallery, usePhotos } from "./Photos";

function MessageText({ body }: { body: string }) {
  const path = sharedPost(body);
  return path ? (
    <Link className="postInChat" to={path}>
      {path.includes("?photo=") ? tr("View photo") : tr("View post")}{" "}
      {tr("on OpenBook ↗")}
    </Link>
  ) : (
    body
  );
}

type Conversation = {
  friend: Person;
  preview: string | null;
  sent: boolean;
  latest: string | null;
  unread: number;
};
type Message = {
  id: string;
  image: string | null;
  source: string;
  body: string;
  created_at: string;
  read_at: string | null;
};
type History = { friend: Person; items: Message[]; before: string | null };

function refresh(client: QueryClient, account: string) {
  const queryKey = ["messages", account];
  // A signal can arrive during the first load or while fetching older pages.
  const pending = client
    .getQueryCache()
    .findAll({ queryKey, type: "active", fetchStatus: "fetching" })
    .map((q) => q.promise);
  void Promise.allSettled(pending).then(() =>
    client.invalidateQueries({ queryKey }, { cancelRefetch: false }),
  );
}

export function useMessages(account?: string) {
  const client = useQueryClient();
  const [live, setLive] = useState(false);
  const count = useQuery({
    queryKey: ["messages", account, "unread"],
    queryFn: () => api<number>("/messages/unread"),
    enabled: !!account,
  });
  useEffect(() => {
    if (!account) return;
    let socket: WebSocket | undefined;
    let retry = 0,
      delay = 1000,
      stopped = false;
    const update = () => {
      refresh(client, account);
      void client.invalidateQueries({
        predicate: ({ queryKey: [key] }) =>
          typeof key === "string" &&
          (key.startsWith("/notifications") ||
            key.startsWith("/people/received")),
      });
    };
    function reconnect() {
      if (stopped) return;
      setLive(false);
      retry = window.setTimeout(connect, delay);
      delay = Math.min(delay * 2, 30000);
    }
    function connect() {
      if (typeof WebSocket === "undefined") return;
      try {
        socket = new WebSocket(base.replace(/^http/, "ws") + "/messages/ws");
      } catch {
        reconnect();
        return;
      }
      socket.onopen = () => {
        if (stopped) return;
        setLive(true);
        delay = 1000;
        update();
      };
      socket.onmessage = update;
      socket.onclose = reconnect;
    }
    connect();
    // Keep chat usable on networks that block WebSockets.
    const fallback = window.setInterval(() => {
      if (!document.hidden && navigator.onLine && socket?.readyState !== 1)
        update();
    }, 10000);
    return () => {
      stopped = true;
      window.clearInterval(fallback);
      window.clearTimeout(retry);
      socket?.close();
    };
  }, [client, account]);
  return { unread: count.data ?? 0, live };
}

function clock(time: string) {
  return new Date(time).toLocaleTimeString(locale(), {
    hour: "numeric",
    minute: "2-digit",
  });
}
function day(time: string) {
  return new Date(time).toLocaleDateString(locale(), {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function OpenMessage({ live }: { live: boolean }) {
  const { id } = useParams();
  const account = useMe().person.id;
  const [search, setSearch] = useState("");
  const { data, error } = useQuery({
    queryKey: ["messages", account, "inbox"],
    queryFn: () => api<Conversation[]>("/messages"),
    gcTime: 60000,
    staleTime: 4000,
  });
  const navigate = useNavigate();
  const swipe = useSwipe((delta) => {
    if (!data || !id) return;
    const i = data.findIndex((c) => c.friend.id === id);
    if (i < 0) return;
    const target = data[i + delta];
    if (target) navigate("/messages/" + target.friend.id, { replace: true });
    else if (delta < 0) navigate("/messages");
  });
  const term = search.trim().toLowerCase();
  const contacts = data?.filter(({ friend }) =>
    (friend.name + " @" + friend.username).toLowerCase().includes(term),
  );

  return (
    <section {...swipe} className={"panel messenger" + (id ? " inChat" : "")}>
      <div className="inbox">
        <div className="inboxTop">
          <h3>OpenMessage</h3>
          <input
            aria-label={tr("Search friends")}
            placeholder={tr("Search friends")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <nav aria-label={tr("Conversations")}>
          {!term && <Stories zone="home" />}
          {!data || error ? (
            <State error={error} />
          ) : !data.length ? (
            <p>
              {tr("Add a friend to start chatting.")}{" "}
              <Link to="/friends/discover">{tr("Find people")}</Link>
            </p>
          ) : !contacts?.length ? (
            <p>{tr("No matching friends.")}</p>
          ) : (
            contacts.map(({ friend, unread, preview, sent, latest }) => (
              <NavLink
                key={friend.id}
                to={"/messages/" + friend.id}
                className={({ isActive }) =>
                  "thread" +
                  (isActive ? " current" : "") +
                  (unread ? " unseen" : "")
                }
              >
                <Avatar user={friend} />
                <span className="threadText">
                  {friend.name}
                  <Badge user={friend} />
                  <small>
                    {preview
                      ? (sent ? tr("You · ") : "") + preview
                      : "@" + friend.username}
                  </small>
                </span>
                <span className="threadMeta">
                  {latest && (
                    <time title={when(latest)}>
                      {day(latest) === day(new Date().toISOString())
                        ? clock(latest)
                        : new Date(latest).toLocaleDateString(locale(), {
                            month: "short",
                            day: "numeric",
                          })}
                    </time>
                  )}
                  {unread > 0 && (
                    <span
                      key={unread}
                      className="messageCount"
                      aria-label={unread + tr(" unread")}
                    >
                      {unread}
                    </span>
                  )}
                </span>
              </NavLink>
            ))
          )}
        </nav>
      </div>
      {id ? (
        <Chat key={id} id={id} live={live} />
      ) : (
        <div className="chatIntro">
          <MessageCircle />
          <h3>{tr("Your conversations")}</h3>
          <p>{tr("Choose a friend to start a private chat.")}</p>
        </div>
      )}
    </section>
  );
}

function Chat({ id, live }: { id: string; live: boolean }) {
  const account = useMe().person.id;
  const path = "/messages/" + encodeURIComponent(id);
  const valid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
  const client = useQueryClient();
  const key = draftKey(account, id);
  const {
    copy: { text: draft },
    save,
  } = useCopy(key);
  const photos = usePhotos();
  const recovery = useDraftFiles(key, photos.photos, photos.restore);
  const [bottom, setBottom] = useState(true);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const previousHeight = useRef<number | null>(null);
  const { data, error, fetchNextPage, isFetchingNextPage, hasNextPage } =
    useInfiniteQuery({
      queryKey: ["messages", account, "chat", id],
      enabled: valid,
      initialPageParam: "" as string,
      queryFn: ({ pageParam }) =>
        api<History>(path + (pageParam ? "?before=" + pageParam : "")),
      getNextPageParam: (page) => page.before,
      gcTime: 0,
    });
  const latest = data?.pages[0];
  const items =
    data?.pages
      .slice()
      .reverse()
      .flatMap((page) => page.items) ?? [];
  const last = items.at(-1);
  const denied =
    !valid ||
    (error instanceof Failure && [403, 404, 422].includes(error.status));
  const send = useMutation({
    mutationFn: async (body: string) =>
      api<Message>(path, "POST", {
        body: body || "📷 Photo",
        image: (await photos.upload())[0],
      }),
    onSuccess: () => {
      discardDraft(key);
      photos.clear();
      stick.current = true;
      setBottom(true);
      input.current?.focus();
      refresh(client, account);
    },
    onError: () => refresh(client, account),
  });
  const {
    mutate: markRead,
    isPending: reading,
    error: readError,
    reset,
  } = useMutation({
    mutationFn: (through: string) => api(path + "/read", "POST", { through }),
    onSuccess: () => refresh(client, account),
  });
  const unread = items
    .filter((item) => item.source !== account && !item.read_at)
    .at(-1)?.id;
  const receipt = useRef("");
  useEffect(() => {
    function mark() {
      if (
        !denied &&
        bottom &&
        !document.hidden &&
        unread &&
        !reading &&
        receipt.current !== unread
      ) {
        receipt.current = unread;
        markRead(unread);
      }
    }
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [unread, reading, bottom, markRead, denied]);

  useLayoutEffect(() => {
    const el = log.current;
    if (!el || isFetchingNextPage) return;
    if (previousHeight.current !== null) {
      el.scrollTop += el.scrollHeight - previousHeight.current;
      previousHeight.current = null;
    } else if (stick.current) el.scrollTop = el.scrollHeight;
  }, [data, isFetchingNextPage, last?.id]);

  const back = (
    <Link
      className="chatBack"
      aria-label={tr("Back to conversations")}
      to="/messages"
    >
      <ArrowLeft />
    </Link>
  );
  if (!latest || denied)
    return (
      <div className="chatStatus">
        {back}
        {denied ? (
          <p>{tr("This conversation is unavailable.")}</p>
        ) : (
          <State error={error} />
        )}
      </div>
    );
  function submit() {
    if (
      (draft.trim() || photos.photos.length) &&
      !send.isPending &&
      !photos.preparing &&
      !recovery.loading
    )
      send.mutate(draft.trim());
  }
  return (
    <div className="chat">
      <div className="row chatHead">
        {back}
        <By user={latest.friend} />
        {!live && <small role="status">{tr("Reconnecting…")}</small>}
      </div>
      <div
        className="chatLog"
        role="log"
        aria-label={tr("Messages")}
        ref={log}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          setBottom(stick.current);
        }}
      >
        {hasNextPage && (
          <button
            className="older"
            disabled={isFetchingNextPage}
            onClick={() => {
              previousHeight.current = log.current!.scrollHeight;
              void fetchNextPage();
            }}
          >
            {isFetchingNextPage ? tr("Loading…") : tr("Earlier messages")}
          </button>
        )}
        {!items.length && (
          <div className="chatIntro">
            <Avatar user={latest.friend} />
            <h4>
              {latest.friend.name}
              <Badge user={latest.friend} />
            </h4>
            <p>{tr("Send your first message below.")}</p>
          </div>
        )}
        {items.map((m, i) => {
          const mine = m.source === account;
          return (
            <div key={m.id}>
              {(!i || day(items[i - 1].created_at) !== day(m.created_at)) && (
                <div className="chatDate">{day(m.created_at)}</div>
              )}
              <div className={mine ? "bubble mine" : "bubble"}>
                <div>
                  {m.image && (
                    <Gallery ids={[m.image]} alt={tr("Chat photo")} />
                  )}
                  {m.image && m.body === "📷 Photo" ? null : (
                    <MessageText body={m.body} />
                  )}
                </div>
                <small>
                  <time title={when(m.created_at)}>{clock(m.created_at)}</time>
                  {mine &&
                    i === items.length - 1 &&
                    (m.read_at ? tr(" · Seen") : tr(" · Sent"))}
                </small>
              </div>
            </div>
          );
        })}
      </div>
      {!bottom && (
        <button
          className="latestMessage"
          onClick={() => {
            log.current!.scrollTop = log.current!.scrollHeight;
          }}
        >
          {tr("Jump to latest")}
        </button>
      )}
      {error && (
        <div role="alert">
          <State error={error} />
        </div>
      )}
      {readError && unread && (
        <button
          onClick={() => {
            reset();
            markRead(unread);
          }}
        >
          {tr("Retry read receipt")}
        </button>
      )}
      {send.error && <p role="alert">{send.error.message}</p>}
      {recovery.error && (
        <p role="alert">
          {tr(
            "Couldn’t save or restore draft photos. Check attachments before sending.",
          )}
        </p>
      )}
      {photos.tray(send.isPending || recovery.loading)}
      <form
        className="chatForm"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {photos.pick(send.isPending || recovery.loading)}
        <textarea
          aria-label={tr("Message")}
          placeholder={tr("Write a message…")}
          rows={2}
          maxLength={2000}
          ref={input}
          value={draft}
          readOnly={send.isPending}
          onChange={(e) => save({ text: e.target.value })}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <button
          type="submit"
          className="accent"
          aria-label={tr("Send message")}
          disabled={
            (!draft.trim() && !photos.photos.length) ||
            send.isPending ||
            photos.preparing ||
            recovery.loading
          }
        >
          <Send />
        </button>
      </form>
    </div>
  );
}
