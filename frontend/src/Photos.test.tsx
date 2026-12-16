import { afterEach, expect, it, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { cache } from "./api";
import { AccountContext, type Account } from "./common";
import { ProfilePhotos } from "./ProfilePhotos";
import { Feed } from "./Feed";
import { geometry, initial, preparePhoto } from "./photoTools";

const account = {
  person: { id: "1", username: "ana", name: "Ana Park", avatar: null },
  details: { first_name: "Ana" },
  privacy: { audience: "friends" },
  media: true,
  imgbb: true,
} as Account;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cache.clear();
});

it("keeps square and rotated cover crops within the image", () => {
  expect(geometry(1200, 800, { ...initial, ratio: 1, x: 5, y: -1 })).toEqual({
    cropW: 800,
    cropH: 800,
    x: 0.25,
    y: -0,
  });
  const crop = geometry(600, 1200, {
    ...initial,
    turn: 1,
    ratio: 3,
    zoom: 2,
    y: 2,
  });
  expect(crop.cropW).toBe(600);
  expect(crop.cropH).toBe(200);
  expect(crop.y).toBe(1);
});

function mount(component: React.ReactNode) {
  const calls: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, opts: RequestInit) => {
    if (url.endsWith("/auth/bootstrap")) return Response.json({ csrf: "test" });
    if (url.endsWith("/media")) {
      expect(opts.body).toBeInstanceOf(FormData);
      expect(opts.credentials).toBe("include");
      calls.push("uploaded");
      return Response.json({ id: "asset" });
    }
    if (opts.method !== "GET") {
      calls.push([url.split("/api/v1")[1], JSON.parse(String(opts.body))]);
      return Response.json(null);
    }
    return Response.json({ items: [], cursor: null });
  });
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 1200;
      naturalHeight = 800;
      async decode() {}
    },
  );
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) =>
    cb(new Blob(["photo"], { type: "image/webp" })),
  );
  render(
    <MemoryRouter>
      <QueryClientProvider client={cache}>
        <AccountContext.Provider value={account}>
          {component}
        </AccountContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return calls;
}
const file = () =>
  new File([new Uint8Array([0x89, 80, 78, 71, 13, 10, 26, 10])], "photo.png", {
    type: "image/png",
  });

it("hides destructive profile controls and lets an owner replace a photo with an audience", async () => {
  const user = userEvent.setup();
  const calls = mount(
    <ProfilePhotos
      person={{ ...account.person, avatar: "old" }}
      cover="cover"
    />,
  );
  expect(screen.queryByText("Crop profile picture")).toBeNull();
  await user.click(screen.getByLabelText("Profile picture options"));
  expect(screen.getByText("Remove profile picture")).toBeTruthy();
  await user.upload(screen.getByLabelText("Upload profile picture"), file());
  await user.selectOptions(
    await screen.findByLabelText("Photo update audience"),
    "private",
  );
  await user.click(screen.getByText("Save photo"));
  await waitFor(() =>
    expect(calls).toEqual([
      "uploaded",
      ["/profile/photos/avatar", { image: "asset", audience: "private" }],
    ]),
  );
});

it("only uploads after crop confirmation and saves just the new cover", async () => {
  const calls = mount(<ProfilePhotos person={account.person} cover={null} />);
  const user = userEvent.setup();
  await user.upload(screen.getByLabelText("Upload profile picture"), file());
  await user.click(await screen.findByText("Cancel"));
  expect(calls).toEqual([]);
  await user.upload(screen.getByLabelText("Upload cover photo"), file());
  const preview = (await screen.findByLabelText(
    /Crop preview/,
  )) as HTMLCanvasElement;
  await waitFor(() => expect(preview.width).toBe(3 * preview.height));
  await user.click(screen.getByText("Rotate"));
  await user.click(screen.getByText("Save photo"));
  await waitFor(() =>
    expect(calls).toEqual([
      "uploaded",
      ["/profile/photos/cover", { image: "asset" }],
    ]),
  );
});

it("persists the chosen carousel layout with a multi-photo post", async () => {
  const calls = mount(<Feed />);
  const user = userEvent.setup();
  expect(screen.queryByRole("group", { name: "Photo layout" })).toBeNull();
  await user.upload(screen.getByLabelText("Add photo"), [file(), file()]);
  await user.click(await screen.findByText("Carousel"));
  await user.click(screen.getByText("Post"));
  await waitFor(() =>
    expect(calls).toContainEqual([
      "/posts",
      {
        body: "",
        audience: "friends",
        images: ["asset", "asset"],
        layout: "carousel",
      },
    ]),
  );
});

it("previews, reorders, crops and removes images before publishing", async () => {
  const calls = mount(<Feed />);
  const user = userEvent.setup();
  await user.upload(screen.getByLabelText("Add photo"), [file(), file()]);
  expect(await screen.findAllByAltText("Photo preview")).toHaveLength(2);
  await user.upload(screen.getByLabelText("Replace photo 2"), file());
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Replace photo 2") as HTMLInputElement).disabled,
    ).toBe(false),
  );
  expect(screen.getAllByAltText("Photo preview")).toHaveLength(2);
  await user.click(screen.getByLabelText("Move photo 2 left"));
  await user.click(screen.getByLabelText("Remove photo 2"));
  await user.click(screen.getByLabelText("Crop photo 1"));
  await user.selectOptions(await screen.findByLabelText("Crop shape"), "1");
  await user.click(screen.getByText("Apply crop"));
  expect(calls).toEqual([]);
  await user.click(screen.getByText("Post"));
  await waitFor(() =>
    expect(calls).toEqual([
      "uploaded",
      ["/posts", { body: "", audience: "friends", images: ["asset"] }],
    ]),
  );
});
it("reads mobile photos by bytes when MIME type or filename is missing or wrong", async () => {
  mount(<Feed />);
  const bytes = new Uint8Array([255, 216, 255, 225]);
  for (const type of [
    "",
    "application/octet-stream",
    "image/heic",
    "image/jpg",
  ]) {
    const photo = await preparePhoto(new File([bytes], "content", { type }));
    expect(photo.type).toBe("image/jpeg");
  }
  expect(screen.getByLabelText("Add photo").getAttribute("accept")).toBe(
    "image/*",
  );
});
it("rejects unknown content and explains how to recover an empty cloud selection", async () => {
  await expect(
    preparePhoto(new File(["<svg/>"], "photo.jpg", { type: "image/jpeg" })),
  ).rejects.toThrow(/JPEG/);
  await expect(preparePhoto(new File([], "empty"))).rejects.toThrow(
    /Google Photos/,
  );
});
it("converts phone containers using the fallback only on native decode failure", async () => {
  mount(<Feed />);
  const close = vi.fn();
  const heicTo = vi.fn(async () => ({ width: 1200, height: 900, close }));
  vi.doMock("heic-to/csp", () => ({ heicTo }));
  try {
    const file = new File(
      [new Uint8Array([0, 0, 0, 20]), "ftypmif1", new Uint8Array(4), "heic"],
      "cloud",
    );
    expect((await preparePhoto(file)).type).toBe("image/webp");
    expect(heicTo).not.toHaveBeenCalled();
    vi.stubGlobal(
      "Image",
      class {
        async decode() {
          throw new Error("No native decoder");
        }
      },
    );
    expect((await preparePhoto(file)).type).toBe("image/webp");
    expect(heicTo).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  } finally {
    vi.doUnmock("heic-to/csp");
  }
});
it("keeps a valid selection when one photo in the batch is unreadable", async () => {
  const calls = mount(<Feed />);
  const user = userEvent.setup();
  await user.upload(screen.getByLabelText("Add photo"), [
    file(),
    new File(["invalid"], "broken.jpg", { type: "image/jpeg" }),
  ]);
  expect(await screen.findByAltText("Photo preview")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("broken.jpg");
  expect(calls).toEqual([]);
});
