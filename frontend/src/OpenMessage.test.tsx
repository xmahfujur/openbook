import nacl from "tweetnacl";
import * as crypto from "./secureChat";
import {
  encrypt,
  decrypt,
  publicFor,
  letterContext,
  type Room,
} from "./secureChat";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { cache } from "./api";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  vi.unstubAllGlobals();
  cache.clear();
});

it("opens a conversation, receives live replies without losing a draft and hides revoked chats", async () => {
  const user = userEvent.setup();
  const storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k),
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
    clear: () => storage.clear(),
  });
  const person = {
    id: "self",
    username: "ana",
    name: "Ana Park",
    avatar: null,
  };
  const friend = {
    id: "1362265c-9074-4afc-a894-a1668429c5e5",
    username: "ben",
    name: "Ben Lee",
    avatar: null,
  };
  const chat = "/chat/room/letters";
  const key = (account: string) => {
    const secret = nacl.box.keyPair().secretKey;
    return { secret, account, public: publicFor(secret) };
  };
  const a = key(person.id),
    b = key(friend.id);
  vi.spyOn(crypto, "identity").mockResolvedValue(a);
  const room = {
    id: "room",
    users: [
      { ...person, public: a.public, online: true },
      { ...friend, public: b.public, online: true },
    ],
    state: "friends",
  } as Room;
  const seal = (id: string, text: string) =>
    encrypt(b, room, letterContext(id), { text });

  const message = {
    source: friend.id,
    id: "one",
    envelope: seal("one", "Hello"),
    reactions: {},
    created_at: new Date().toISOString(),
    read_at: null as string | null,
  };
  const items = [message];
  let removed = false;
  let activity = 0;
  let fail = true;
  let signal!: () => void;
  class Socket {
    readyState = 1;
    set onmessage(fn: () => void) {
      signal = fn;
    }
    close() {}
  }
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("fetch", async (url: string, opts: RequestInit) => {
    const route = new URL(url).pathname.replace("/api/v1", "");
    const unread = items.filter(
      (m) => m.source === friend.id && !m.read_at,
    ).length;
    if (route === "/me") return Response.json({ person });
    if (route === "/notifications/unread") return Response.json(activity);
    if (route === "/auth/bootstrap") return Response.json({ csrf: "test" });
    if (route === "/messages/unread")
      return Response.json(removed ? 0 : unread);
    if (route === "/messages")
      return Response.json(removed ? [] : [{ friend, unread }]);
    if (route === "/chat/rooms")
      return Response.json(removed ? [] : [{ ...room, unread }]);
    if (removed)
      return Response.json({ detail: "Unavailable" }, { status: 404 });
    if (route.startsWith("/chat/room/read/")) {
      const through = route.split("/").at(-1);
      items.find((m) => m.id === through)!.read_at = new Date().toISOString();
      return Response.json({ read: 1 });
    }
    if (route === chat && opts.method === "POST") {
      if (fail)
        return Response.json({ detail: "Try sending again" }, { status: 503 });
      const sent = JSON.parse(String(opts.body));
      expect(String(opts.body)).not.toContain("Hello back");
      expect(
        decrypt(b, room, letterContext(sent.id), a.account, sent.envelope),
      ).toEqual({ text: "Hello back" });
      items.push({
        ...message,
        source: person.id,
        id: sent.id,
        envelope: sent.envelope,
        read_at: null,
      });
      return Response.json(items.at(-1));
    }
    if (route === chat) return Response.json({ friend, items, before: null });
    return Response.json([]);
  });
  render(
    <MemoryRouter initialEntries={["/messages"]}>
      <QueryClientProvider client={cache}>
        <App />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  await screen.findByLabelText("OpenMessage, 1 unread");
  activity = 2;
  await act(async () => signal());
  await screen.findByLabelText("Notifications, 2 unread");
  await user.click(await screen.findByText("Ben Lee"));
  const log = within(await screen.findByRole("log"));
  expect(await log.findByText("Hello")).toBeTruthy();
  await waitFor(() => expect(message.read_at).toBeTruthy());
  await screen.findByLabelText("OpenMessage");
  const input = screen.getByLabelText("Message") as HTMLTextAreaElement;
  await user.type(input, "Hello back");
  items.push({
    ...message,
    id: "two",
    envelope: seal("two", "Still there?"),
    read_at: null,
  });
  await act(async () => signal());
  await log.findByText("Still there?");
  expect(input.value).toBe("Hello back");
  await user.keyboard("{Enter}");
  await screen.findByText("Try sending again");
  expect(input.value).toBe("Hello back");
  fail = false;
  await user.click(screen.getByLabelText("Send message"));
  await log.findByText("Hello back");
  expect(input.value).toBe("");
  removed = true;
  await act(async () => signal());
  await screen.findByText("This conversation is unavailable.");
  expect(screen.queryByRole("log")).toBeNull();
});
