import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, it, expect, vi } from "vitest";
import { cache } from "./api";
import { AccountContext, type Account } from "./common";
import { setDevice } from "./device";
import { tr } from "./translate";
import { Gallery } from "./Photos";
import { useCopy, draftKey, clearDeviceDrafts } from "./drafts";
import type { Post } from "./Feed";

afterEach(() => {
  cleanup();
  clearDeviceDrafts();
  cache.clear();
  setDevice("language", "en");
  setDevice("saver", "off");
  vi.unstubAllGlobals();
});
it("keeps message drafts independent across accounts, contacts and remounts", () => {
  function Draft({ uid, id }: { uid: string; id: string }) {
    const { copy, save } = useCopy(draftKey(uid, id));
    return (
      <textarea
        value={copy.text}
        onChange={(e) => save({ text: e.target.value })}
      />
    );
  }
  const { rerender } = render(<Draft uid="me" id="ann" />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "hello" } });
  rerender(<Draft uid="me" id="bob" />);
  expect(screen.getByDisplayValue("")).toBeTruthy();
  rerender(<Draft uid="other" id="ann" />);
  expect(screen.getByDisplayValue("")).toBeTruthy();
  cleanup();
  render(<Draft uid="me" id="ann" />);
  expect(screen.getByDisplayValue("hello")).toBeTruthy();
});
it("defers media in Bangla data saver and double tapping selects Love once", async () => {
  const user = userEvent.setup();
  setDevice("language", "bn");
  setDevice("saver", "on");
  const put = vi.fn();
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (url.endsWith("bootstrap")) return Response.json({ csrf: "test" });
    put(new URL(url).pathname, options.method);
    return Response.json(null);
  });
  const posts = [{ id: "item", images: ["pic"] } as Post];
  render(
    <QueryClientProvider client={cache}>
      <AccountContext.Provider value={{ media: true } as Account}>
        <Gallery posts={posts} ids={["pic"]} alt="test" />
      </AccountContext.Provider>
    </QueryClientProvider>,
  );
  expect(screen.queryByRole("img")).toBeNull();
  await user.click(screen.getByText(/ছবি লোড করুন/));
  await user.dblClick(screen.getByAltText("test"));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith("/api/v1/posts/item/reaction/love", "PUT"),
  );
  expect(put).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(tr("Home")).toBe("হোম");
});
