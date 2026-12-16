import { it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { cache } from "./api";
import { AccountContext, type Account } from "./common";
import { Feed } from "./Feed";
import { Interests } from "./FeedControls";

afterEach(() => {
  cleanup();
  cache.clear();
  vi.unstubAllGlobals();
});

it("keeps Home uncluttered, tunes topics in Settings, and undoes feedback without dropping the draft", async () => {
  const user = userEvent.setup();
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
  const me = {
    person: { id: "1", username: "ana", name: "Ana Park" },
    details: { first_name: "Ana" },
    privacy: { audience: "public" },
  } as Account;
  const post = {
    id: "p",
    author: { id: "2", name: "Jay Bell", username: "jay" },
    comments: 0,
    counts: {},
    images: [],
    audience: "public",
    body: "Live football",
    created_at: new Date().toISOString(),
  };
  let topics: string[] = [];
  let choice = "undo";
  const seen: string[] = [];
  vi.stubGlobal("fetch", async (input: string, opts: RequestInit) => {
    const url = new URL(input);
    const path = url.pathname.replace("/api/v1", "");
    if (path === "/auth/bootstrap") return Response.json({ csrf: "token" });
    if (path === "/feed/preferences") {
      if (opts.method === "PUT") topics = JSON.parse(String(opts.body)).topics;
      return Response.json({ topics, options: ["Sports", "Cooking"] });
    }
    if (path === "/posts/p/feedback") {
      choice = JSON.parse(String(opts.body)).choice;
      return Response.json(null);
    }
    seen.push(url.search);
    const latest = url.searchParams.get("order") === "latest";
    return Response.json({
      items: [
        {
          ...post,
          reason: latest
            ? null
            : topics.includes("Sports")
              ? "chosen"
              : "recent",
          feedback: choice === "undo" ? null : choice,
        },
      ],
      cursor: null,
    });
  });
  render(
    <MemoryRouter>
      <QueryClientProvider client={cache}>
        <AccountContext.Provider value={me}>
          <Feed />
          <Interests />
        </AccountContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  await screen.findByText("Live football");
  const draft = screen.getByRole("textbox") as HTMLTextAreaElement;
  await user.type(draft, "Draft");
  expect(screen.queryByText("Latest")).toBeNull();
  expect(screen.queryByText("For you")).toBeNull();
  expect(screen.queryByLabelText("Friends only")).toBeNull();
  expect(seen).toContain("?kind=home");
  await user.click(await screen.findByText("Sports"));
  await user.click(screen.getByText("Save interests"));
  await waitFor(() => expect(topics).toEqual(["Sports"]));
  await user.click(screen.getByLabelText("Post options"));
  await user.click(await screen.findByText("Why this post?"));
  await screen.findByText(/matches one of your selected interests/);
  await user.click(screen.getByText("Show less like this"));
  await screen.findByText("Undo");
  expect(choice).toBe("less");
  await user.click(screen.getByText("Undo"));
  await waitFor(() => expect(choice).toBe("undo"));
  expect(draft.value).toBe("Draft");
});
