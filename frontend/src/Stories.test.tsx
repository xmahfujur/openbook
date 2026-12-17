import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { cache } from "./api";
import { App } from "./App";

const person = { id: "1", name: "Ana Park", username: "ana", avatar: null };
const friend = { ...person, id: "2", name: "Jay Bell", username: "jay" };
const story = {
  author: friend,
  id: "story",
  photo: false,
  caption: "Hello from Jay",
  color: "ocean",
  audience: "friends",
  created_at: new Date().toISOString(),
  expires: new Date(Date.now() + 360000).toISOString(),
  liked: false,
  seen: false,
};
const updates: unknown[] = [];
beforeEach(() => {
  updates.length = 0;
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("WebSocket", undefined);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
  const stories = [
    story,
    {
      ...story,
      id: "expired",
      author: { ...friend, id: "3", name: "Expired" },
      expires: "2020-01-01T00:00:00Z",
    },
  ];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    const path = new URL(url).pathname.replace("/api/v1", "");
    if (path === "/me")
      return Response.json({
        person,
        details: { first_name: "Ana" },
        privacy: { audience: "public" },
        media: true,
      });
    if (path === "/auth/bootstrap") return Response.json({ csrf: "test" });
    if (path === "/feed") return Response.json({ items: [], cursor: null });
    if (path === "/search/photos")
      return Response.json(
        new URL(url).searchParams.get("q")
          ? []
          : [{ id: "p", image: "a", username: "jay", multiple: true }],
      );
    if (path === "/people/discover")
      return Response.json(
        new URL(url).searchParams.get("q") === "Jay" ? [friend] : [],
      );
    if (path === "/spaces/circles")
      return Response.json([
        { id: "blue", name: "Family", members: [friend.id] },
      ]);
    if (path === "/posts" && options.method === "POST") {
      updates.push(JSON.parse(String(options.body)));
      return Response.json({ id: "post" });
    }
    if (path === "/stories" && options.method === "POST") {
      const data = options.body as FormData;
      updates.push(Object.fromEntries(data));
      stories.push({
        ...story,
        id: "mine",
        author: person,
        caption: String(data.get("caption")),
      });
      return Response.json({ id: "mine" });
    }
    if (path === "/stories") return Response.json(stories);
    if (path === "/stories/story/view")
      updates.push(JSON.parse(String(options.body)));
    if (path === "/messages/unread") return Response.json(3);
    return Response.json([]);
  });
  render(
    <MemoryRouter initialEntries={["/feed"]}>
      <QueryClientProvider client={cache}>
        <App />
      </QueryClientProvider>
    </MemoryRouter>,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  cache.clear();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});
it("offers six mobile destinations and creates a public story with a selected background", async () => {
  const user = userEvent.setup();
  const nav = within(await screen.findByLabelText("Mobile navigation"));
  expect(nav.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
    "/feed",
    "/reels",
    "/friends/received",
    "/messages",
    "/search",
    "/u/ana",
  ]);
  await nav.findByLabelText("Messages, 3 unread");
  await user.click(screen.getByLabelText("Create"));
  await user.click(screen.getByRole("button", { name: /Story Share/ }));
  await user.type(screen.getByLabelText("Story text"), "A night out");
  await user.click(screen.getByLabelText("sunset background"));
  await user.click(screen.getByText("Next"));
  await user.click(screen.getByText("Share story"));
  await screen.findByLabelText("View your story");
  expect(updates[0]).toEqual({
    audience: "public",
    archive: "false",
    allow_repost: "false",
    caption: "A night out",
    color: "sunset",
  });
  await user.click(screen.getByLabelText("View your story"));
  await within(screen.getByRole("dialog")).findByText("A night out");
  expect(screen.getByText("Viewers")).toBeTruthy();
  await user.click(screen.getByLabelText("Close story"));
  await user.click(screen.getByLabelText("Create"));
  await user.click(screen.getByRole("button", { name: /Post Publish/ }));
  expect(within(screen.getByRole("dialog")).getByRole("textbox")).toBeTruthy();
});
it("skips expired stories, marks visible ones seen and supports pause and like", async () => {
  const user = userEvent.setup();
  await user.click(await screen.findByLabelText("View story by Jay Bell"));
  expect(screen.queryByLabelText(/by Expired/)).toBeNull();
  expect(screen.queryByText("Viewers")).toBeNull();
  expect(
    within(screen.getByRole("dialog")).getByText("Hello from Jay"),
  ).toBeTruthy();
  await user.click(screen.getByLabelText("Pause"));
  await user.click(screen.getByLabelText("Play"));
  await user.click(screen.getByLabelText("Like story"));
  await user.click(await screen.findByLabelText("Unlike story"));
  await waitFor(() =>
    expect(updates).toEqual([{}, { liked: true }, { liked: false }]),
  );
  await user.click(screen.getByLabelText("Next story"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("prevents copying a circle post to a wider story audience", async () => {
  const user = userEvent.setup();
  await user.click(await screen.findByLabelText("Create"));
  await user.click(screen.getByRole("button", { name: /Post Publish/ }));
  await user.type(screen.getByLabelText("Post text"), "Family reunion");
  await user.click(screen.getByText("Next"));
  await user.click(screen.getByLabelText("Share to story"));
  await user.selectOptions(
    screen.getByLabelText("Post audience"),
    await screen.findByRole("option", { name: "Circle · Family" }),
  );
  const mirror = screen.getByLabelText("Share to story") as HTMLInputElement;
  expect(mirror.disabled).toBe(true);
  expect(mirror.checked).toBe(false);
  await user.click(screen.getByText("Share"));
  await waitFor(() =>
    expect(updates).toEqual([
      expect.objectContaining({ audience: "private", circle_id: "blue" }),
    ]),
  );
});
it("opens the device picker during the tap and preserves text when the picker is cancelled", async () => {
  const user = userEvent.setup();
  const picks: boolean[] = [];
  vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (
    this: HTMLInputElement,
  ) {
    if (this.type === "file") picks.push(this.multiple);
  });
  await user.click(await screen.findByLabelText("Create story"));
  expect(picks).toEqual([false]);
  await user.click(screen.getByLabelText("Close"));
  await user.click(screen.getByLabelText("Create"));
  await user.click(screen.getByRole("button", { name: /Post Publish/ }));
  expect(picks).toEqual([false, true]);
  await user.type(screen.getByLabelText("Post text"), "A quieter day");
  await user.click(screen.getByText("Next"));
  await user.selectOptions(screen.getByLabelText("Post audience"), "friends");
  await user.selectOptions(screen.getByLabelText("Who can comment"), "off");
  await user.click(screen.getByLabelText("Add AI label"));
  await user.click(screen.getByLabelText("Back"));
  expect(
    (screen.getByLabelText("Post text") as HTMLTextAreaElement).value,
  ).toBe("A quieter day");
  expect(updates).toEqual([]);
  await user.click(screen.getByText("Next"));
  await user.click(screen.getByText("Share"));
  await waitFor(() =>
    expect(updates).toEqual([
      {
        body: "A quieter day",
        images: [],
        audience: "friends",
        ai_label: true,
        comment_scope: "off",
      },
    ]),
  );
});
it("keeps the composer open on file picker cancel and restores an unsent post", async () => {
  const user = userEvent.setup();
  const open = async () => {
    await user.click(await screen.findByLabelText("Create"));
    await user.click(screen.getByRole("button", { name: /Post Publish/ }));
  };
  await open();
  fireEvent(
    screen.getByLabelText("Choose photos"),
    new Event("cancel", { bubbles: true }),
  );
  await user.type(screen.getByLabelText("Post text"), "Private note");
  await user.selectOptions(screen.getByLabelText("Post audience"), "private");
  await user.click(within(screen.getByRole("dialog")).getByLabelText("Close"));
  await open();
  expect(
    (screen.getByLabelText("Post text") as HTMLTextAreaElement).value,
  ).toBe("Private note");
  expect(
    (screen.getByLabelText("Post audience") as HTMLSelectElement).value,
  ).toBe("private");
  await user.click(
    within(screen.getByRole("dialog")).getByText("Discard draft"),
  );
  await open();
  expect(
    (screen.getByLabelText("Post text") as HTMLTextAreaElement).value,
  ).toBe("");
});
it("keeps Close Friends poll stories limited to their circle", async () => {
  const user = userEvent.setup();
  await user.click(await screen.findByLabelText("Create"));
  await user.click(screen.getByRole("button", { name: /Story Share/ }));
  await user.selectOptions(
    screen.getByLabelText("Interactive sticker"),
    "poll",
  );
  await user.type(screen.getByLabelText("Sticker title"), "Tea?");
  await user.click(screen.getByText("Next"));
  await user.click(screen.getByLabelText(/Allow reposts/));
  await user.selectOptions(
    screen.getByLabelText("Story audience"),
    "circle:blue",
  );
  expect(screen.queryByLabelText(/Allow reposts/)).toBeNull();
  await user.click(screen.getByLabelText(/Save to my private/));
  await user.click(screen.getByText("Share story"));
  await waitFor(() =>
    expect(updates[0]).toMatchObject({
      allow_repost: "false",
      archive: "true",
      circle_id: "blue",
      audience: "private",
      sticker: expect.stringContaining("Tea?"),
    }),
  );
});
it("opens photo search separately from mobile friend tools", async () => {
  const user = userEvent.setup();
  const nav = within(await screen.findByLabelText("Mobile navigation"));
  await user.click(nav.getByText("Search"));
  const area = within(await screen.findByLabelText("Explore"));
  expect(
    (await area.findByRole("link", { name: /@jay/ })).getAttribute("href"),
  ).toBe("/post/p?photo=a");
  expect(screen.queryByText("My friends")).toBeNull();
  expect(screen.queryByText("Blocked")).toBeNull();
  const input = area.getByRole("searchbox");
  await user.type(input, "Jay");
  expect(
    (await area.findByRole("link", { name: /Jay Bell/ })).getAttribute("href"),
  ).toBe("/u/jay");
  await user.keyboard("{Enter}");
  await user.click(area.getByLabelText("Clear search"));
  expect(area.getByText("Jay")).toBeTruthy();
  await user.click(area.getByText("Clear all"));
  expect(area.queryByText("Jay")).toBeNull();
  await user.click(nav.getByLabelText("Friend requests"));
  expect(await screen.findByText("Blocked")).toBeTruthy();
});
