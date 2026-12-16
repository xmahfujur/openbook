import { afterEach, it, expect, vi } from "vitest";
import {
  render,
  screen,
  within,
  waitFor,
  cleanup,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { cache } from "./api";
import { AccountContext, type Account } from "./common";
import { Feed } from "./Feed";

const account = {
  person: { name: "Jamie Lee", username: "jamie", id: "a", verified: true },
  details: { first_name: "Jamie" },
  privacy: { audience: "friends" },
} as Account;
function mount(component: React.ReactNode) {
  render(
    <MemoryRouter>
      <QueryClientProvider client={cache}>
        <AccountContext.Provider value={account}>
          {component}
        </AccountContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
afterEach(() => {
  cleanup();
  cache.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("keeps replies out of previews and sends a reply to the chosen comment in the dialog", async () => {
  const user = userEvent.setup();
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
  const comment = {
    id: "c",
    body: "Nice day",
    author: account.person,
    replies: 1,
    likes: 0,
    created_at: new Date().toISOString(),
  };
  const post = {
    id: "p",
    author: account.person,
    body: "Walk",
    images: [],
    counts: {},
    comments: 2,
    previews: [comment],
    created_at: comment.created_at,
  };
  const submitted = vi.fn();
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (url.endsWith("/auth/bootstrap")) return Response.json({ csrf: "mock" });
    if (url.includes("/feed?"))
      return Response.json({ items: [post], cursor: null });
    if (options.method === "POST") {
      submitted(JSON.parse(String(options.body)));
      return Response.json({ id: "n" });
    }
    if (url.includes("parent=c"))
      return Response.json([
        { ...comment, id: "r", body: "It is!", parent: "c", replies: 0 },
      ]);
    return Response.json([comment]);
  });
  mount(<Feed />);
  await screen.findByText("Nice day");
  expect(screen.queryByText("It is!")).toBeNull();
  await user.click(screen.getByText("Comment"));
  const dialog = within(await screen.findByRole("dialog"));
  await user.click(await dialog.findByText("View 1 reply"));
  await dialog.findByText("It is!", { exact: false });
  await user.click(dialog.getAllByText("Reply")[1]);
  await user.type(dialog.getByRole("textbox"), "See you soon");
  await user.click(dialog.getByLabelText("Send comment"));
  await waitFor(() =>
    expect(submitted).toHaveBeenCalledWith({
      body: "See you soon",
      parent: "r",
    }),
  );
  await user.click(dialog.getByLabelText("Close"));
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("labels sponsored posts from verified official profiles", async () => {
  const post = {
    id: "official-post",
    author: {
      ...account.person,
      name: "OpenBook",
      username: "openbook",
      official: true,
    },
    body: "Our latest update",
    sponsored: true,
    images: [],
    counts: {},
    comments: 0,
    created_at: new Date().toISOString(),
  };
  vi.stubGlobal("fetch", async () =>
    Response.json({ items: [post], cursor: null }),
  );
  mount(<Feed />);
  await screen.findByText(/Sponsored ·/);
  const by = screen.getByText("OpenBook").closest("a")!;
  expect(by.getAttribute("href")).toBe("/u/openbook");
  expect(within(by).getByLabelText("Verified")).toBeTruthy();
  expect(by.querySelector("img")?.getAttribute("src")).toContain("mark.svg");
});
