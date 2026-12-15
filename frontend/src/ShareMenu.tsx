import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  Copy,
  Mail,
  MessageCircle,
  Send,
  Share2,
  SquarePen,
  Smartphone,
  ChevronRight,
} from "lucide-react";
import { api, cache } from "./api";
import { Avatar, Badge, State, media, useMe, type Person } from "./common";
import type { Post } from "./Feed";
import { Composer } from "./Composer";
import { Sheet } from "./Stories";

type View = "options" | "profile" | "friends" | "shared";
const titles = {
  options: "Share",
  profile: "Share on your profile",
  friends: "Send in OpenMessage",
  shared: "Post shared",
};
export function ShareMenu({
  post,
  photo,
  close,
}: {
  post: Post;
  photo?: string;
  close: () => void;
}) {
  const [view, show] = useState<View>("options");
  const [busy, wait] = useState(false),
    [status, tell] = useState(""),
    [fallback, manual] = useState(false);
  const [sent, mark] = useState<string[]>([]),
    [search, filter] = useState("");
  const me = useMe();
  const inbox = useQuery({
    queryKey: ["messages", me.person.id, "inbox"],
    queryFn: () => api<{ friend: Person }[]>("/messages"),
    enabled: view === "friends",
    gcTime: 0,
  });
  const friends = inbox.data
    ?.map((c) => c.friend)
    .filter((p) =>
      (p.name + " @" + p.username)
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    );
  const url =
    window.location.origin +
    "/post/" +
    post.id +
    (photo ? "?photo=" + photo : "");
  const encoded = encodeURIComponent(url);
  const image = photo || post.images[0] || post.original?.images[0];
  const title = photo ? "Photo on OpenBook" : "Post on OpenBook";
  const original = post.original || post;
  function switchTo(v: View) {
    show(v);
    tell("");
    manual(false);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      tell("Link copied");
      manual(false);
    } catch {
      tell("Select the link below to copy it.");
      manual(true);
    }
  }
  async function nativeShare() {
    try {
      await navigator.share({ title, url });
      tell("");
    } catch (err) {
      if ((err as Error).name !== "AbortError")
        tell("Couldn’t open the app picker. Try copying the link.");
    }
  }
  async function send(friend: Person) {
    if (busy || sent.includes(friend.id)) return;
    wait(true);
    tell("");
    try {
      await api("/messages/" + friend.id, "POST", { body: url });
      mark((ids) => [...ids, friend.id]);
      tell("Sent to " + friend.name);
      void cache.invalidateQueries({ queryKey: ["messages", me.person.id] });
    } catch (err) {
      tell((err as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <Sheet title={titles[view]} close={close} busy={busy}>
      <div className="shareBox">
        {view === "shared" ? (
          <div className="sharedDone">
            <Check />
            Shared on your profile
            <button className="accent" onClick={close}>
              Done
            </button>
          </div>
        ) : (
          <>
            {view !== "options" && (
              <button
                className="shareBack"
                onClick={() => switchTo("options")}
                disabled={busy}
              >
                <ArrowLeft />
                Share options
              </button>
            )}
            <div className="shareSummary">
              {image ? (
                <img src={media(image)} crossOrigin="use-credentials" alt="" />
              ) : (
                <Avatar user={post.author} />
              )}
              <div>
                <b>
                  {post.author.name}
                  <Badge user={post.author} />
                </b>
                <p>{post.body || post.original?.body || title}</p>
              </div>
            </div>
            <p className="shareNote">
              {view === "profile" && photo && !post.original
                ? "Your profile will share the entire post. "
                : ""}
              {view === "profile" && post.original
                ? "Your profile will share the original post. "
                : ""}
              {original.audience !== "public" || post.audience !== "public"
                ? "Only people in the original audience can open this content."
                : "People need to sign in to OpenBook to view this post."}
            </p>
            {view === "options" && (
              <>
                <div className="shareDestinations">
                  <button onClick={() => switchTo("profile")}>
                    <SquarePen />
                    Share on your profile
                    <ChevronRight />
                  </button>
                  <button onClick={() => switchTo("friends")}>
                    <MessageCircle />
                    Send in OpenMessage
                    <ChevronRight />
                  </button>
                  {typeof navigator.share === "function" && (
                    <button onClick={nativeShare}>
                      <Smartphone />
                      Share via other apps
                      <ChevronRight />
                    </button>
                  )}
                </div>
                <div className="shareShortcuts">
                  <button onClick={copy}>
                    {status === "Link copied" ? <Check /> : <Copy />}Copy link
                  </button>
                  <a
                    href={"https://wa.me/?text=" + encoded}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <MessageCircle />
                    WhatsApp
                  </a>
                  <a
                    href={"https://t.me/share/url?url=" + encoded}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Send />
                    Telegram
                  </a>
                  <a
                    href={
                      "mailto:?subject=" +
                      encodeURIComponent(title) +
                      "&body=" +
                      encoded
                    }
                  >
                    <Mail />
                    Email
                  </a>
                </div>
              </>
            )}
            {view === "profile" && (
              <Composer
                share={original}
                close={() => switchTo("options")}
                onBusy={wait}
                posted={() => switchTo("shared")}
              />
            )}
            {view === "friends" && (
              <>
                <input
                  placeholder="Search friends"
                  aria-label="Search friends to send to"
                  value={search}
                  onChange={(e) => filter(e.target.value)}
                />
                <div className="shareFriends">
                  {!friends ? (
                    <State error={inbox.error} />
                  ) : !friends.length ? (
                    <p>No friends found.</p>
                  ) : (
                    friends.map((person) => (
                      <div key={person.id}>
                        <Avatar user={person} />
                        <span>
                          {person.name}
                          <Badge user={person} />
                          <small>@{person.username}</small>
                        </span>
                        <button
                          disabled={busy || sent.includes(person.id)}
                          onClick={() => send(person)}
                        >
                          {sent.includes(person.id) ? (
                            <>
                              <Check />
                              Sent
                            </>
                          ) : (
                            <>
                              <Share2 />
                              Send
                            </>
                          )}
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
            {status && (
              <p className="shareStatus" role="status">
                {status}
              </p>
            )}
            {fallback && (
              <input
                aria-label="Post link"
                readOnly
                value={url}
                onFocus={(e) => e.target.select()}
                onClick={(e) => e.currentTarget.select()}
              />
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
