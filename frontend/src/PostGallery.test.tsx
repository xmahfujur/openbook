import { it, expect, afterEach, vi } from "vitest";
import {
  screen,
  render,
  cleanup,
  within,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { cache } from "./api";
import { AccountContext, type Account } from "./common";
import { Feed } from "./Feed";
import { sharedPost, postPath } from "./postLinks";

const pid = "ec496862-b043-40c5-8fb8-5d7c8ee73172";
const aid = "36e60a64-a3c7-4d17-8dad-f33ef56cdfb2";
const path = "/post/" + pid + "?photo=" + aid;
const link = location.origin + path;
afterEach(() => {
  cleanup();
  cache.clear();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});
it("accepts local photo links in messages and after sign in", () => {
  expect(sharedPost(link)).toBe(path);
  expect(sharedPost("https://example.org" + path)).toBeNull();
  expect(postPath("//example.org")).toBeNull();
  expect(postPath(path + "&redirect=other")).toBeNull();
  expect(postPath("/post/" + pid)).toBe("/post/" + pid);
});
it("opens the linked image, likes only that image and opens the post discussion", async () => {
  const user = userEvent.setup();
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
  const account = {
    person: { id: "me", name: "Jamie Lee", username: "jamie" },
  } as Account;
  const post = {
    id: pid,
    author: account.person,
    images: ["other", aid],
    audience: "public",
    counts: {},
    comments: 1,
    body: "Two views",
    created_at: new Date().toISOString(),
    photo_likes: {},
  };
  const put = vi.fn();
  vi.stubGlobal("fetch", async (url: string, opts: RequestInit) => {
    if (url.endsWith("/auth/bootstrap")) return Response.json({ csrf: "csrf" });
    if (url.includes("/feed?"))
      return Response.json({ items: [post], cursor: null });
    if (opts.method === "PUT") {
      put(url);
      post.photo_likes = { [aid]: { count: 1, liked: true } };
      return Response.json(null);
    }
    if (url.includes("/posts/" + pid + "/comments?"))
      return Response.json([
        {
          id: "c",
          body: "For both photos",
          author: account.person,
          created_at: post.created_at,
        },
      ]);
    throw new Error(url);
  });
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={cache}>
        <AccountContext.Provider value={account}>
          <Feed item={pid} />
        </AccountContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  const viewer = within(
    await screen.findByRole("dialog", { name: "Post photos" }),
  );
  expect(viewer.getByText("2 / 2")).toBeTruthy();
  await user.click(viewer.getByLabelText("Like photo"));
  await viewer.findByLabelText("Unlike photo");
  expect(put).toHaveBeenCalledWith(
    expect.stringContaining(
      "/posts/" + pid + "/photos/" + aid + "/like?liked=true",
    ),
  );
  await user.click(viewer.getByText("Share"));
  await user.click(await screen.findByText("Copy link"));
  await waitFor(async () =>
    expect(await navigator.clipboard.readText()).toBe(link),
  );
  await user.click(screen.getByLabelText("Close"));
  await user.click(viewer.getByLabelText("Previous photo"));
  expect(viewer.getByLabelText("Like photo")).toBeTruthy();
  await user.click(viewer.getByText("Comment"));
  await screen.findByText("For both photos");
});
