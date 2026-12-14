import { it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { cache } from "./api";
import { AccountContext, type Account } from "./common";
import { Feed } from "./Feed";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  cache.clear();
});
it("posts to the selected audience using CSRF and refreshes the feed", async () => {
  const me = {
    person: { id: "1", username: "ana", name: "Ana Park" },
    details: { first_name: "Ana" },
    privacy: { audience: "friends" },
  } as Account;
  const posts: unknown[] = [];
  const send = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith("bootstrap")) return Response.json({ csrf: "csrf" });
    if (url.endsWith("/posts")) {
      posts.push({
        ...JSON.parse(options.body as string),
        id: "p",
        created_at: new Date().toISOString(),
        author: me.person,
        counts: {},
        comments: 0,
      });
      return Response.json({ id: "p" });
    }
    return Response.json({ items: posts, cursor: null });
  });
  vi.stubGlobal("fetch", send);
  render(
    <MemoryRouter>
      <QueryClientProvider client={cache}>
        <AccountContext.Provider value={me}>
          <Feed />
        </AccountContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByText("Photo"));
  expect(screen.getByRole("alert").textContent).toContain("not configured");
  await user.type(screen.getByRole("textbox"), "Another day");
  await user.selectOptions(screen.getByRole("combobox"), "private");
  await user.click(screen.getByText("Post"));
  await waitFor(() =>
    expect(screen.getByRole("article").textContent).toContain("Another day"),
  );
  expect(posts[0]).toMatchObject({ audience: "private" });
  expect(
    send.mock.calls.find(([url]) => url.endsWith("/posts"))?.[1],
  ).toMatchObject({
    credentials: "include",
    headers: { "X-CSRF-Token": "csrf" },
  });
});
