import { syncHint } from "./chatIdentity";
import { locale } from "./device";
import { tr } from "./translate";
import { useCopy, draftKey, discardDraft, useDraftFiles } from "./drafts";
import { Stories } from "./Stories";
import { sharedPost } from "./postLinks";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { ArrowLeft, MessageCircle, Send } from "lucide-react";
import { useSwipe } from "./Experience";
import { Link, NavLink, useParams, useNavigate } from "react-router-dom";
import { api, base } from "./api";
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

import { useMemo } from "react";
import { Sheet } from "./Stories";
import { Art } from "./Reactions";
import {
  KeyRound,
  UsersRound,
  Pin,
  Phone,
  Video,
  Ellipsis,
  Reply,
  Trash2,
  LockKeyhole,
  Timer,
  Pencil,
  X,
  Check,
} from "lucide-react";
import {
  identity,
  encrypt,
  decrypt,
  letterContext,
  sendEncrypted,
  previewText,
  changedKey,
  type Attachment,
  type Room,
  type Identity,
  type Content,
  type Letter,
  type Signal,
} from "./secureChat";
import {
  KeyPanel,
  GroupForm,
  FileBubble,
  Options,
  DocumentPicker,
  Recorder,
} from "./ChatTools";
import { Calls, startCall } from "./Calls";
import "./om.css";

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
      socket.onmessage = (event) => {
        if (!event || event.data === "messages") {
          update();
          return;
        }
        try {
          const detail = JSON.parse(event.data);
          if (detail?.kind === "key-sync") {
            void client.invalidateQueries({
              queryKey: ["omIdentity", account],
            });
            update();
            return;
          }
          window.dispatchEvent(new CustomEvent("om:signal", { detail }));
        } catch {}
      };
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

type Contact = {
  friend: Person;
  preview?: string;
  latest?: string;
  unread: number;
  room?: Room;
};
type Legacy = {
  items: {
    id: string;
    body: string;
    image?: string;
    source: string;
    created_at: string;
    read_at?: string;
  }[];
  before: string | null;
};
type Page = { items: Letter[]; before: string | null; seen?: string };
type Decoded = Letter & { body?: Content };
export function useIdentity(uid?: string) {
  return useQuery({
    queryKey: ["omIdentity", uid],
    enabled: !!uid,
    queryFn: () => identity(uid!),
    staleTime: 15000,
    refetchInterval: (q) => (q.state.data?.secret ? 60000 : 5000),
    retry: 2,
  });
}
export function CallLayer() {
  const { data } = useIdentity(useMe().person.id);
  return data?.secret ? <Calls self={data} /> : null;
}
const initial = (room: Room, uid: string) =>
  room.title
    ? { name: room.title, username: "group", id: room.id, avatar: null }
    : room.users.find((x) => x.id !== uid)!;
export function OpenMessage({ live }: { live: boolean }) {
  const { id } = useParams(),
    account = useMe().person.id;
  const client = useQueryClient(),
    nav = useNavigate();
  const keys = useIdentity(account);
  const [term, search] = useState(""),
    [panel, open] = useState<"group" | "keys">(),
    [requests, filter] = useState(false);
  const friends = useQuery({
    queryKey: ["messages", account, "inbox"],
    queryFn: () => api<Contact[]>("/messages"),
    staleTime: 4000,
  });
  const rooms = useQuery({
    queryKey: ["messages", account, "rooms"],
    queryFn: () => api<Room[]>("/chat/rooms"),
    enabled: !!keys.data,
    refetchInterval: 20000,
  });
  const [clockNow, setNow] = useState(Date.now);
  const previews = useMemo(() => {
    const values = new Map<string, string | undefined>();
    if (keys.data)
      for (const room of rooms.data || [])
        values.set(room.id, previewText(keys.data, room));
    return values;
  }, [rooms.data, keys.data]);
  const expires = Math.min(
    ...(rooms.data || [])
      .map((r) =>
        r.preview?.expires ? Date.parse(r.preview.expires) : Infinity,
      )
      .filter((t) => t > clockNow),
  );
  useEffect(() => {
    if (!Number.isFinite(expires)) return;
    const timer = setTimeout(
      () => {
        setNow(Date.now());
        void client.invalidateQueries({
          queryKey: ["messages", account, "rooms"],
        });
      },
      Math.max(0, expires - Date.now() + 10),
    );
    return () => clearTimeout(timer);
  }, [expires, client, account]);
  const map = new Map((friends.data || []).map((c) => [c.friend.id, c]));
  for (const room of rooms.data || []) {
    const friend = initial(room, account);
    if (!friend) continue;
    const other = map.get(friend.id);
    map.set(friend.id, {
      friend,
      room,
      unread: room.unread + (other?.unread || 0),
      latest: room.latest || other?.latest,
      preview:
        room.preview?.expires && Date.parse(room.preview.expires) <= Date.now()
          ? undefined
          : room.latest
            ? previews.get(room.id)
            : other?.preview,
    });
  }
  const contacts = Array.from(map.values()).sort(
    (a, b) =>
      Number(!!b.room?.pinned) - Number(!!a.room?.pinned) ||
      (b.latest || "").localeCompare(a.latest || ""),
  );
  const pending = contacts.filter((c) => c.room?.state === "pending");
  const shown = (
    requests ? pending : contacts.filter((c) => c.room?.state !== "pending")
  ).filter(({ friend }) =>
    (friend.name + " @" + friend.username)
      .toLowerCase()
      .includes(term.trim().toLowerCase()),
  );
  const swipe = useSwipe((delta) => {
    const i = shown.findIndex((c) => c.friend.id === id);
    if (i < 0) return;
    const target = shown[i + delta];
    if (target) nav("/messages/" + target.friend.id, { replace: true });
    else if (delta < 0) nav("/messages");
  });
  const contact = id ? map.get(id) : undefined;
  const [typing, setTyping] = useState<Record<string, string>>({});
  useEffect(() => {
    const timers = new Map<string, number>();
    function heard(e: Event) {
      const data = (e as CustomEvent<Signal>).detail;
      if (data.kind !== "typing") return;
      setTyping((old) => ({ ...old, [data.room]: data.source }));
      clearTimeout(timers.get(data.room));
      timers.set(
        data.room,
        window.setTimeout(
          () => setTyping((old) => ({ ...old, [data.room]: "" })),
          4000,
        ),
      );
    }
    window.addEventListener("om:signal", heard);
    return () => {
      window.removeEventListener("om:signal", heard);
      timers.forEach((t) => clearTimeout(t));
    };
  }, []);
  const update = () => refresh(client, account);
  function exit() {
    update();
    nav("/messages");
  }
  const problem =
    friends.error || rooms.error || (keys.data ? null : keys.error);
  const room = contact?.room;
  return (
    <section
      {...swipe}
      className={"panel messenger om2" + (id ? " inChat" : "")}
    >
      <div className="inbox">
        <div className="inboxTop">
          <div className="omHeading">
            <h3>OpenMessage</h3>
            <button aria-label={tr("Chat key")} onClick={() => open("keys")}>
              <KeyRound />
            </button>
            <button aria-label={tr("New group")} onClick={() => open("group")}>
              <UsersRound />
            </button>
          </div>
          <input
            aria-label={tr("Search friends")}
            placeholder={tr("Search conversations")}
            value={term}
            onChange={(e) => search(e.target.value)}
          />
          <div className="omTabs">
            <button aria-pressed={!requests} onClick={() => filter(false)}>
              {tr("Chats")}
            </button>
            <button aria-pressed={requests} onClick={() => filter(true)}>
              {tr("Requests")} {pending.length || ""}
            </button>
          </div>
        </div>
        <nav aria-label={tr("Conversations")}>
          {keys.data && !keys.data.secret && (
            <button className="omNotice" onClick={() => open("keys")}>
              {tr("Syncing messages…")} {syncHint(keys.data)}
            </button>
          )}
          {!requests && !term && <Stories zone="home" />}
          {problem ? (
            <State error={problem} />
          ) : !friends.data || !rooms.data ? (
            <State error={null} />
          ) : !shown.length ? (
            <p>
              {requests
                ? tr("No message requests.")
                : tr("No matching friends.")}{" "}
              <Link to="/friends/discover">{tr("Find people")}</Link>
            </p>
          ) : (
            shown.map(({ friend, room: r, preview, unread, latest }) => (
              <NavLink
                key={friend.id}
                to={"/messages/" + friend.id}
                className={({ isActive }) =>
                  "thread" +
                  (isActive ? " current" : "") +
                  (unread ? " unseen" : "")
                }
              >
                <span className="omPortrait">
                  <Avatar user={friend} />
                  {r &&
                    !r.title &&
                    r.users.find((u) => u.id === friend.id)?.online && (
                      <i aria-label={tr("Online")} />
                    )}
                </span>
                <span className="threadText">
                  {friend.name}
                  <Badge user={friend} />
                  <small>
                    {r?.state === "pending"
                      ? tr(
                          r.initiator === account
                            ? "Request sent"
                            : "Message request",
                        )
                      : r && typing[r.id]
                        ? tr("Typing…")
                        : preview || "@" + friend.username}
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
                  {r?.pinned && <Pin size={13} />}
                  {unread > 0 && <span className="messageCount">{unread}</span>}
                </span>
              </NavLink>
            ))
          )}
        </nav>
      </div>
      {panel === "group" && (
        <GroupForm
          friends={friends.data?.map((x) => x.friend) || []}
          close={() => open(undefined)}
          created={async (rid) => {
            open(undefined);
            await rooms.refetch();
            nav("/messages/" + rid);
          }}
        />
      )}
      {panel === "keys" && keys.data && (
        <Sheet
          title={tr("End-to-end encryption")}
          close={() => open(undefined)}
        >
          <KeyPanel self={keys.data} onDone={() => location.reload()} />
        </Sheet>
      )}
      {!id ? (
        <div className="chatIntro">
          <MessageCircle />
          <h3>{tr("Your conversations")}</h3>
          <p>{tr("Choose a friend to start a private chat.")}</p>
          <button className="accent" onClick={() => open("group")}>
            {tr("New group")}
          </button>
        </div>
      ) : problem || !rooms.data || !friends.data || !keys.data ? (
        <div className="chatStatus">
          <Back />
          <State error={problem} />
        </div>
      ) : !contact ? (
        <div className="chatStatus">
          <Back />
          {tr("This conversation is unavailable.")}
        </div>
      ) : !room ? (
        <Start key={id} uid={id} update={update} />
      ) : room.state === "pending" ? (
        <RequestView
          room={room}
          account={account}
          exit={exit}
          update={update}
        />
      ) : (
        <Chat
          key={room.id}
          live={live}
          room={room}
          friend={contact.friend}
          self={keys.data}
          typing={typing[room.id]}
          update={update}
          exit={exit}
          legacy={friends.data.some((c) => c.friend.id === id && !!c.latest)}
        />
      )}
    </section>
  );
}

function Back() {
  return (
    <Link
      className="chatBack"
      aria-label={tr("Back to conversations")}
      to="/messages"
    >
      <ArrowLeft />
    </Link>
  );
}
function Start({ uid, update }: { uid: string; update: () => void }) {
  const [error, warn] = useState("");
  useEffect(() => {
    void api("/chat/direct/" + uid, "POST")
      .then(update)
      .catch((e) => warn(e.message));
  }, [uid]);
  return (
    <div className="chatStatus">
      <Back />
      {error || <State error={null} />}
    </div>
  );
}
function RequestView({
  room,
  account,
  exit,
  update,
}: {
  room: Room;
  account: string;
  exit: () => void;
  update: () => void;
}) {
  const [error, warn] = useState("");
  const decide = (yes: boolean) =>
    api("/chat/" + room.id + "/decision/" + (yes ? "accept" : "ignore"), "PUT")
      .then(yes ? update : exit)
      .catch((e) => warn(e.message));
  const person = initial(room, account);
  return (
    <div className="chat">
      <div className="row chatHead">
        <Back />
        <By user={person} />
      </div>
      <div className="chatIntro">
        <Avatar user={person} />
        {room.initiator === account ? (
          <h4>{tr("Request sent")}</h4>
        ) : (
          <>
            <h4>{tr("Message request")}</h4>
            <p>{tr("Accept to allow encrypted messages and calls.")}</p>
            <div className="row">
              <button onClick={() => decide(false)}>{tr("Ignore")}</button>
              <button className="accent" onClick={() => decide(true)}>
                {tr("Accept")}
              </button>
            </div>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}
function Archive({ account, id }: { account: string; id: string }) {
  const url = "/messages/" + id;
  const client = useQueryClient();
  const q = useInfiniteQuery({
    queryKey: ["messages", account, "legacy", id],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Legacy>(url + (pageParam ? "?before=" + pageParam : "")),
    getNextPageParam: (p) => p.before,
    gcTime: 0,
  });
  const unread = q.data?.pages[0].items
    .filter((x) => x.source !== account && !x.read_at)
    .at(-1)?.id;
  useEffect(() => {
    if (unread)
      void api(url + "/read", "POST", { through: unread })
        .then(() => refresh(client, account))
        .catch(() => {});
  }, [unread]);
  if (!q.data || q.error) return <State error={q.error} />;
  return (
    <details className="omArchive" open>
      <summary>{tr("Earlier messages · not end-to-end encrypted")}</summary>
      {q.hasNextPage && (
        <button onClick={() => q.fetchNextPage()}>
          {tr("Earlier messages")}
        </button>
      )}
      {q.data.pages
        .slice()
        .reverse()
        .flatMap((x) => x.items)
        .map((m) => (
          <div
            key={m.id}
            className={"bubble" + (m.source === account ? " mine" : "")}
          >
            <div>
              {m.image && <Gallery ids={[m.image]} alt={tr("Chat photo")} />}
              <MessageText body={m.body} />
            </div>
            <small>{when(m.created_at)}</small>
          </div>
        ))}
    </details>
  );
}
function Chat({
  room,
  friend,
  self,
  live,
  typing,
  update,
  exit,
  legacy,
}: {
  room: Room;
  friend: Person;
  self: Identity;
  live: boolean;
  typing?: string;
  update: () => void;
  exit: () => void;
  legacy: boolean;
}) {
  const account = self.account,
    path = "/chat/" + room.id;
  const draftId = draftKey(account, friend.id);
  const {
    copy: { text },
    save,
  } = useCopy(draftId);
  const photos = usePhotos([], 1, true);
  const recovery = useDraftFiles(draftId, photos.photos, photos.restore);
  const [extra, choose] = useState<Attachment>();
  const [panel, options] = useState(false),
    [reply, replyTo] = useState<string>(),
    [edit, editing] = useState<string>(),
    [change, write] = useState("");
  const [selected, select] = useState<string>(),
    [thread, view] = useState<string>();
  const [warning, warn] = useState(""),
    [busy, set] = useState(false);
  const [bottom, atEnd] = useState(true),
    log = useRef<HTMLDivElement>(null),
    input = useRef<HTMLTextAreaElement>(null);
  const lastTyped = useRef(0),
    height = useRef(0);
  const query = useInfiniteQuery({
    queryKey: ["messages", account, "secure", room.id],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Page>(path + "/letters" + (pageParam ? "?before=" + pageParam : "")),
    getNextPageParam: (p) => p.before,
    gcTime: 0,
  });
  const [time, tick] = useState(Date.now);
  const letters = useMemo(
    () =>
      query.data?.pages
        .slice()
        .reverse()
        .flatMap((p) => p.items)
        .map((m): Decoded => {
          try {
            const body = decrypt<Content & { reply?: string }>(
              self,
              room,
              letterContext(m.id),
              m.source,
              m.envelope,
            );
            if (
              typeof body.text !== "string" ||
              (body.file &&
                (!body.file.name ||
                  typeof body.file.name !== "string" ||
                  typeof body.file.type !== "string" ||
                  typeof body.file.secret !== "string" ||
                  typeof body.file.size !== "number"))
            )
              throw Error();
            return { ...m, body, reply: body.reply };
          } catch {
            return m;
          }
        }) || [],
    [query.data, room, self],
  );
  const rows = letters.filter(
    (m) => !m.expires || Date.parse(m.expires) > time,
  );
  const last = rows.at(-1);
  const next = Math.min(
    ...rows.filter((m) => m.expires).map((m) => Date.parse(m.expires!)),
  );
  const seen = query.data?.pages[0].seen;
  const typingName = room.users.find((u) => u.id === typing)?.name;
  const peer = room.users.find((u) => u.id !== account);
  const ready =
    !!self.secret &&
    room.users.length > 1 &&
    room.users.every((x) => x.public && !changedKey(self, x));
  const find = (id?: string) => rows.find((m) => m.id === id);
  const parent = find(reply),
    modifying = find(edit);
  const activeThread = find(thread);
  const contents = activeThread
    ? rows.filter((m) => m.id === thread || m.reply === thread)
    : rows;
  const receipt = useRef("");
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(
      () => {
        tick(Date.now());
        update();
      },
      Math.max(50, next - Date.now() + 25),
    );
    return () => clearTimeout(timer);
  }, [next]);
  useEffect(() => {
    function mark() {
      if (
        last &&
        room.unread &&
        bottom &&
        !thread &&
        self.secret &&
        last.body &&
        !document.hidden &&
        receipt.current !== last.id
      ) {
        receipt.current = last.id;
        void api(path + "/read/" + last.id, "PUT")
          .then(update)
          .catch((e) => {
            receipt.current = "";
            warn(e.message);
          });
      }
    }
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [last?.id, room.unread, bottom, thread, !!self.secret, !!last?.body]);
  useLayoutEffect(() => {
    const el = log.current;
    if (!el || query.isFetchingNextPage) return;
    if (height.current) {
      el.scrollTop += el.scrollHeight - height.current;
      height.current = 0;
    } else if (bottom) el.scrollTop = el.scrollHeight;
  }, [query.data, last?.id, thread, query.isFetchingNextPage, typing]);
  async function act(task: () => Promise<unknown>) {
    if (busy) return;
    set(true);
    warn("");
    try {
      await task();
      select(undefined);
      update();
    } catch (e) {
      warn((e as Error).message);
    } finally {
      set(false);
    }
  }
  function submit() {
    if (!ready || busy || photos.preparing || recovery.loading) return;
    const file = photos.photos[0];
    const upload: Attachment | undefined =
      extra ||
      (file instanceof File ? { blob: file, kind: "photo" } : undefined);
    void act(async () => {
      if (edit) {
        if (!modifying?.body || !change.trim())
          throw Error(tr("Edit unavailable."));
        await api(
          path + "/letters/" + edit,
          "PATCH",
          encrypt(self, room, letterContext(edit), {
            ...modifying.body,
            text: change.trim(),
          }),
        );
        editing(undefined);
        write("");
      } else {
        if (!text.trim() && !upload) return;
        if (reply && !parent) throw Error(tr("Original message unavailable."));
        await sendEncrypted(
          self,
          room,
          text.trim(),
          reply || activeThread?.id,
          upload,
        );
        discardDraft(draftId);
        choose(undefined);
        photos.clear();
        replyTo(undefined);
      }
      atEnd(true);
      input.current?.focus();
    });
  }
  function typingNow() {
    if (Date.now() - lastTyped.current < 2700) return;
    lastTyped.current = Date.now();
    void api(path + "/signal", "POST", { kind: "typing" }).catch(() => {});
  }
  const readyText = room.users.some((p) => !p.public)
    ? "Every member must open the updated app before you can send."
    : room.users.length < 2
      ? "No other members."
      : "A member’s key changed. Verify it in chat settings.";
  const action = selected && find(selected);
  const label = (m?: Decoded) =>
    m?.body?.text || m?.body?.file?.name || tr("Original message unavailable.");
  return (
    <div className="chat" data-color={room.theme} data-wall={room.wallpaper}>
      <div className="row chatHead">
        <Back />
        <div className="omName">
          {room.title ? (
            <div className="by">
              <Avatar user={friend} />
              <span>
                {room.title}
                <small>
                  {room.users.length} {tr("members")}
                </small>
              </span>
            </div>
          ) : (
            <By
              user={friend}
              sub={
                !live
                  ? tr("Reconnecting…")
                  : peer?.online
                    ? tr("Online")
                    : tr("Offline")
              }
            />
          )}
        </div>
        {!room.title && (
          <>
            <button
              aria-label={tr("Voice call")}
              disabled={!ready || !live}
              onClick={() => startCall(room, false)}
            >
              <Phone />
            </button>
            <button
              aria-label={tr("Video call")}
              disabled={!ready || !live}
              onClick={() => startCall(room, true)}
            >
              <Video />
            </button>
          </>
        )}
        <button aria-label={tr("Chat settings")} onClick={() => options(true)}>
          <Ellipsis />
        </button>
      </div>
      {panel && (
        <Options
          room={room}
          self={self}
          refresh={() => {
            update();
            void query.refetch();
          }}
          close={() => options(false)}
          leave={() =>
            void act(async () => {
              await api(path + "/decision/leave", "PUT");
              exit();
            })
          }
        />
      )}
      {activeThread && (
        <button
          className="omThread"
          onClick={() => {
            view(undefined);
            replyTo(undefined);
          }}
        >
          <ArrowLeft />
          {tr("Back to conversation")}
        </button>
      )}
      <div
        className="chatLog"
        ref={log}
        role="log"
        aria-label={tr("Messages")}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd(el.scrollHeight - el.scrollTop - el.clientHeight < 48);
        }}
      >
        {query.error || !query.data ? (
          <State error={query.error} />
        ) : (
          <>
            {query.hasNextPage ? (
              <button
                className="older"
                disabled={query.isFetchingNextPage}
                onClick={() => {
                  height.current = log.current!.scrollHeight;
                  void query.fetchNextPage();
                }}
              >
                {tr("Earlier messages")}
              </button>
            ) : (
              legacy &&
              !activeThread && <Archive account={account} id={friend.id} />
            )}
            <div className="omSecure">
              <LockKeyhole />
              {tr("End-to-end encryption")}
              {room.lifetime > 0 && (
                <span>
                  {" "}
                  · {tr("Timer")}{" "}
                  {room.lifetime < 3600
                    ? "1m"
                    : room.lifetime < 86400
                      ? "1h"
                      : room.lifetime === 86400
                        ? "24h"
                        : "7d"}
                </span>
              )}
            </div>
            {!rows.length && !legacy && (
              <div className="chatIntro">
                <Avatar user={friend} />
                <h4>{friend.name}</h4>
                <p>{tr("Send your first message below.")}</p>
              </div>
            )}
            {contents.map((m, i) => {
              const mine = m.source === account;
              const count = rows.filter((r) => r.reply === m.id).length;
              const target = find(m.reply);
              const member = room.users.find((x) => x.id === m.source);
              return (
                <div key={m.id} id={"om-" + m.id}>
                  {(!i ||
                    day(contents[i - 1].created_at) !== day(m.created_at)) && (
                    <div className="chatDate">{day(m.created_at)}</div>
                  )}
                  <div className={"bubble" + (mine ? " mine" : "")}>
                    {room.title && !mine && (
                      <strong>{member?.name || tr("Former member")}</strong>
                    )}
                    <div>
                      {m.reply && (
                        <button
                          className="omQuote"
                          disabled={!target}
                          onClick={() => {
                            view(m.reply);
                            replyTo(undefined);
                          }}
                        >
                          <Reply />
                          {label(target)}
                        </button>
                      )}
                      {m.body?.file && (
                        <FileBubble
                          path={path + "/file/" + m.id}
                          info={m.body.file}
                        />
                      )}
                      {m.body ? (
                        <MessageText body={m.body.text} />
                      ) : (
                        <em>{tr("Cannot verify this message.")}</em>
                      )}
                    </div>
                    <section className="letterMeta">
                      {Array.from(new Set(Object.values(m.reactions))).map(
                        (kind) => (
                          <span key={kind} className="omReact">
                            <Art kind={kind} />
                            {
                              Object.values(m.reactions).filter(
                                (v) => v === kind,
                              ).length
                            }
                          </span>
                        ),
                      )}
                      {count > 0 && (
                        <button
                          onClick={() => {
                            view(m.id);
                            replyTo(undefined);
                          }}
                        >
                          {count} {tr(count === 1 ? "reply" : "replies")}
                        </button>
                      )}
                      <small>
                        {m.expires && (
                          <Timer size={12} aria-label={when(m.expires)} />
                        )}
                        {m.edited && tr("Edited") + " · "}
                        {clock(m.created_at)}
                        {mine &&
                          i === contents.length - 1 &&
                          (seen && Date.parse(seen) >= Date.parse(m.created_at)
                            ? tr(" · Seen")
                            : tr(" · Sent"))}
                      </small>
                      <button
                        aria-label={tr("Message options")}
                        onClick={() => select(m.id)}
                      >
                        <Ellipsis />
                      </button>
                    </section>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
      {action && (
        <Sheet
          title={tr("Message options")}
          close={() => select(undefined)}
          busy={busy}
        >
          <div className="omTools">
            <p className="omSnippet">{label(action)}</p>
            <div className="omReactions">
              {Object.entries({
                like: "Like",
                love: "Love",
                laugh: "Haha",
                wow: "Wow",
                sad: "Cry",
              }).map(([kind, name]) => (
                <button
                  key={kind}
                  aria-label={tr(name)}
                  aria-pressed={action.reactions[account] === kind}
                  onClick={() =>
                    act(() =>
                      api(
                        path +
                          "/letters/" +
                          action.id +
                          "/react/" +
                          (action.reactions[account] === kind ? "none" : kind),
                        "PUT",
                      ),
                    )
                  }
                >
                  <Art kind={kind} />
                </button>
              ))}
            </div>
            <button
              onClick={() => {
                replyTo(action.id);
                editing(undefined);
                view(undefined);
                select(undefined);
                setTimeout(() => input.current?.focus(), 50);
              }}
            >
              <Reply />
              {tr("Reply")}
            </button>
            {action.source === account && (
              <>
                {action.body && (
                  <button
                    onClick={() => {
                      editing(action.id);
                      write(action.body!.text);
                      replyTo(undefined);
                      select(undefined);
                      setTimeout(() => input.current?.focus(), 50);
                    }}
                  >
                    <Pencil />
                    {tr("Edit")}
                  </button>
                )}
                <button
                  className="danger"
                  onClick={() => {
                    if (
                      confirm(
                        tr("Unsend for everyone? Saved copies may remain."),
                      )
                    )
                      void act(() =>
                        api(path + "/letters/" + action.id, "DELETE"),
                      );
                  }}
                >
                  <Trash2 />
                  {tr("Unsend")}
                </button>
              </>
            )}
            {warning && <p role="alert">{warning}</p>}
          </div>
        </Sheet>
      )}
      {typingName && (
        <span className="omTyping">
          {typingName} · {tr("Typing…")}
        </span>
      )}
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
      {!self.secret ? (
        <button className="omNotice" onClick={() => options(true)}>
          {tr("Syncing messages…")} {syncHint(self)}
        </button>
      ) : !ready ? (
        <button className="omNotice" onClick={() => options(true)}>
          {tr(readyText)}
        </button>
      ) : (
        <>
          {(reply || edit) && (
            <div className="omContext">
              <span>
                {tr(edit ? "Edit" : "Reply")} · {label(modifying || parent)}
              </span>
              <button
                aria-label={tr("Cancel")}
                onClick={() => {
                  editing(undefined);
                  replyTo(undefined);
                }}
              >
                <X />
              </button>
            </div>
          )}
          {warning && !selected && <p role="alert">{warning}</p>}
          {recovery.error && <p role="alert">{tr("File unavailable.")}</p>}
          {!edit && photos.tray(busy || recovery.loading)}
          {!edit && extra && (
            <div className="omContext">
              {extra.kind === "voice" ? (
                <AudioPreview blob={extra.blob} />
              ) : (
                <span>{extra.blob.name}</span>
              )}
              <button
                disabled={busy}
                aria-label={tr("Remove")}
                onClick={() => choose(undefined)}
              >
                <X />
              </button>
            </div>
          )}
          <form
            className="chatForm"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {!edit && !extra && !photos.photos.length && (
              <>
                {photos.pick(busy || recovery.loading)}
                <DocumentPicker
                  disabled={busy || photos.preparing || recovery.loading}
                  choose={choose}
                />
                <Recorder
                  disabled={busy || photos.preparing || recovery.loading}
                  choose={choose}
                />
              </>
            )}
            <textarea
              ref={input}
              aria-label={tr("Message")}
              placeholder={tr("Write a message…")}
              readOnly={busy}
              rows={1}
              maxLength={2000}
              value={edit ? change : text}
              onChange={(e) => {
                if (edit) write(e.target.value);
                else save({ text: e.target.value });
                typingNow();
              }}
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
              className="accent"
              aria-label={tr(edit ? "Save" : "Send message")}
              disabled={
                busy ||
                photos.preparing ||
                recovery.loading ||
                (edit
                  ? !change.trim()
                  : !text.trim() && !photos.photos.length && !extra)
              }
            >
              {edit ? <Check /> : <Send />}
            </button>
          </form>
        </>
      )}
    </div>
  );
}
function AudioPreview({ blob }: { blob: File }) {
  const [url, set] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(blob);
    set(src);
    return () => URL.revokeObjectURL(src);
  }, [blob]);
  return <audio controls src={url || undefined} />;
}
