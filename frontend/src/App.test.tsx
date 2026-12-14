import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { cache } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  cache.clear();
});

function mount(
  path: string,
  feed = () => ({ items: [] as unknown[], cursor: null }),
) {
  // Browsers can return a Promise from scrollTo. React must never call it.
  vi.stubGlobal(
    "scrollTo",
    vi.fn(async () => undefined),
  );
  const person = { id: "1", username: "ana", name: "Ana Park", avatar: null };
  vi.stubGlobal("WebSocket", undefined);
  vi.stubGlobal("fetch", async (url: string) => {
    const route = new URL(url).pathname.replace("/api/v1", "");
    if (route === "/me")
      return Response.json({
        person,
        details: { first_name: "Ana" },
        privacy: { audience: "friends" },
      });
    if (route === "/profile/ana")
      return Response.json({ person, restricted: true });
    if (route === "/feed") return Response.json(feed());
    if (route === "/messages/unread") return Response.json(0);
    if (route === "/auth/bootstrap") return Response.json({ csrf: "test" });
    if (route === "/auth/verify")
      return Response.json({ message: "Email verified." });
    return Response.json([]);
  });
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={cache}>
        <App />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

it("keeps rendering from verification through login and signup", async () => {
  const user = userEvent.setup();
  mount("/verify#token=sample");
  await screen.findByText("Email verified.");
  await user.click(await screen.findByText("Back to log in"));
  expect(await screen.findByText("Welcome back")).toBeTruthy();
  await user.click(screen.getByText("Create new account"));
  expect(await screen.findByText("Create your account")).toBeTruthy();
});

it("updates an active feed without losing a draft and stops polling when idle", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  const feed = vi.fn(() => ({ items: [] as unknown[], cursor: null }));
  mount("/feed", feed);
  await screen.findByText("Your feed starts here");
  const draft = screen.getByPlaceholderText(
    /on your mind/,
  ) as HTMLTextAreaElement;
  await userEvent.type(draft, "Work in progress");
  feed.mockReturnValue({
    items: [
      {
        id: "post-1",
        author: { id: "2", name: "Jay Bell", username: "jay" },
        created_at: new Date().toISOString(),
        images: [],
        counts: {},
        comments: 0,
        body: "A new post from a friend",
        audience: "friends",
      },
    ],
    cursor: null,
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
  });
  expect(await screen.findByText("A new post from a friend")).toBeTruthy();
  expect(draft.value).toBe("Work in progress");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120_000);
  });
  const count = feed.mock.calls.length;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(feed).toHaveBeenCalledTimes(count);
});

it("switches signed-in pages without reloading the document", async () => {
  const user = userEvent.setup();
  mount("/u/ana");
  await screen.findByText("Edit profile");
  const header = within(screen.getByRole("banner"));
  for (const [link, title] of [
    ["Home", "Your feed"],
    ["Friends", "People"],
    ["OpenMessage", "OpenMessage"],
    ["Notifications", "Notifications"],
    ["Home", "Your feed"],
  ]) {
    await user.click(header.getByRole("link", { name: link }));
    expect(await screen.findByRole("heading", { name: title })).toBeTruthy();
  }
});
