import { useState, useRef, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Crop,
  ImagePlus,
  RotateCw,
  X,
  Trash2,
} from "lucide-react";
import { api, cache } from "./api";
import { Avatar, formats, media, useMe, type Person } from "./common";
import {
  preparePhoto,
  decode,
  draw,
  geometry,
  hostingNote,
  initial,
  renderPhoto,
  sendPhoto,
  type Mode,
  type Photo,
} from "./photoTools";
import "./photos.css";

function Dialog({
  title,
  children,
  close,
  move,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  move?: (step: number) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return createPortal(
    <dialog
      aria-label={title}
      className="photoDialog"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === ref.current) close();
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") move?.(-1);
        if (e.key === "ArrowRight") move?.(1);
      }}
    >
      <div className="photoTop">
        <strong>{title}</strong>
        <button type="button" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      <div className="photoInner">{children}</div>
    </dialog>,
    document.body,
  );
}

function Editor({
  photo,
  mode,
  save,
  close,
}: {
  photo: Photo;
  mode: Mode;
  save: (file: File) => Promise<void> | void;
  close: () => void;
}) {
  const title =
    mode === "avatar"
      ? "Profile picture"
      : mode === "cover"
        ? "Cover photo"
        : "Edit photo";
  const start = {
    ...initial,
    ratio: mode === "avatar" ? 1 : mode === "cover" ? 3 : 0,
  };
  const [t, set] = useState(start);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, load] = useState<HTMLImageElement>();
  const [error, report] = useState("");
  const [busy, setBusy] = useState(false);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const me = useMe();
  useEffect(() => {
    let stop = false;
    void decode(photo).then(
      (img) => {
        if (!stop) load(img);
      },
      (e) => {
        if (!stop) report(e.message);
      },
    );
    return () => {
      stop = true;
    };
  }, [photo]);
  useEffect(() => {
    if (image && canvas.current) {
      try {
        draw(canvas.current, image, t, 900);
      } catch (e) {
        report((e as Error).message);
      }
    }
  }, [image, t]);
  function change(values: Partial<typeof t>) {
    if (!image || busy) return;
    const next = { ...t, ...values };
    const { x, y } = geometry(image.naturalWidth, image.naturalHeight, next);
    set({ ...next, x, y });
  }
  async function apply() {
    if (!image || busy) return;
    setBusy(true);
    report("");
    try {
      const file = await renderPhoto(image, t, mode);
      await save(file);
      close();
    } catch (e) {
      report((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={title}
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="photoWorkspace">
        {!image && !error && <span>Preparing photo…</span>}
        {image && (
          <canvas
            ref={canvas}
            tabIndex={0}
            className={mode === "avatar" ? "roundCrop" : ""}
            aria-label="Crop preview. Drag or use arrow keys to move the photo."
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = {
                x: e.clientX,
                y: e.clientY,
                left: t.x,
                top: t.y,
              };
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const box = e.currentTarget.getBoundingClientRect();
              change({
                x: d.left + (e.clientX - d.x) / box.width,
                y: d.top + (e.clientY - d.y) / box.height,
              });
            }}
            onKeyDown={(e) => {
              if (e.key.startsWith("Arrow")) {
                e.preventDefault();
                change({
                  x:
                    t.x +
                    (e.key === "ArrowRight"
                      ? 0.03
                      : e.key === "ArrowLeft"
                        ? -0.03
                        : 0),
                  y:
                    t.y +
                    (e.key === "ArrowDown"
                      ? 0.03
                      : e.key === "ArrowUp"
                        ? -0.03
                        : 0),
                });
              }
            }}
          />
        )}
      </div>
      <div className="photoTools">
        <p>Drag to position the photo. Use the slider to zoom.</p>
        <label>
          Zoom{" "}
          <input
            type="range"
            min="1"
            max="4"
            step="0.01"
            value={t.zoom}
            onChange={(e) => change({ zoom: Number(e.target.value) })}
          />
          {Math.round(t.zoom * 100)}%
        </label>
        <div className="photoBar">
          {mode === "photo" && (
            <select
              aria-label="Crop shape"
              disabled={!image || busy}
              value={t.ratio}
              onChange={(e) =>
                change({ ratio: Number(e.target.value), x: 0, y: 0, zoom: 1 })
              }
            >
              <option value={0}>Original</option>
              <option value={1}>Square</option>
              <option value={0.8}>Portrait</option>
              <option value={9 / 16}>Story (9:16)</option>
              <option value={16 / 9}>Wide</option>
            </select>
          )}
          <button
            type="button"
            onClick={() => change({ turn: (t.turn + 1) % 4, x: 0, y: 0 })}
          >
            <RotateCw />
            Rotate
          </button>
          <button type="button" onClick={() => change(start)}>
            Reset
          </button>
        </div>
        {mode !== "photo" && me.imgbb && <p>{hostingNote}</p>}
        {mode === "avatar" && (
          <p>
            The full square photo is visible to members who can see your profile
            picture.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="photoBar">
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="photoApply"
            disabled={!image || busy}
            onClick={apply}
          >
            {busy ? "Saving…" : mode === "photo" ? "Apply crop" : "Save photo"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

export function Viewer({
  ids,
  index = 0,
  close,
  usePhoto,
}: {
  ids: string[];
  index?: number;
  close: () => void;
  usePhoto?: (photo: string, mode: "avatar" | "cover") => void;
}) {
  const [at, set] = useState(index);
  const move = (step: number) =>
    set((i) => (i + step + ids.length) % ids.length);
  return (
    <Dialog
      title={
        ids.length > 1 ? "Photo " + (at + 1) + " of " + ids.length : "Photo"
      }
      close={close}
      move={move}
    >
      <div className="photoStage">
        <img
          src={media(ids[at])}
          crossOrigin="use-credentials"
          alt={"Photo " + (at + 1)}
        />
        {ids.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous photo"
              onClick={() => move(-1)}
            >
              <ChevronLeft />
            </button>
            <button
              type="button"
              aria-label="Next photo"
              onClick={() => move(1)}
            >
              <ChevronRight />
            </button>
          </>
        )}
      </div>
      {usePhoto && (
        <div className="photoBar photoReuse">
          <button type="button" onClick={() => usePhoto(ids[at], "avatar")}>
            Use as profile picture
          </button>
          <button type="button" onClick={() => usePhoto(ids[at], "cover")}>
            Use as cover
          </button>
        </div>
      )}
    </Dialog>
  );
}

async function update(mode: "avatar" | "cover", image: string | null) {
  await api("/profile/photos/" + mode, "PUT", { image });
  await cache.invalidateQueries();
}

export type Layout = "collage" | "carousel";
function Carousel({ children, count }: { children: ReactNode; count: number }) {
  const track = useRef<HTMLDivElement>(null);
  const [slide, show] = useState(0);
  function jump(index: number) {
    const el = track.current!;
    el.scrollTo({
      left: index * el.clientWidth,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }
  return (
    <div className="postCarousel" aria-label="Photo carousel" role="group">
      <div
        className="slideTrack"
        ref={track}
        onScroll={({ currentTarget: t }) =>
          show(Math.round(t.scrollLeft / t.clientWidth))
        }
      >
        {children}
      </div>
      <span className="slideNumber" aria-live="polite">
        {slide + 1} / {count}
      </span>
      {slide > 0 && (
        <button
          className="pagePhoto backPhoto"
          type="button"
          aria-label="Previous photo"
          onClick={() => jump(slide - 1)}
        >
          <ChevronLeft />
        </button>
      )}
      {slide < count - 1 && (
        <button
          className="pagePhoto nextPhoto"
          type="button"
          aria-label="Next photo"
          onClick={() => jump(slide + 1)}
        >
          <ChevronRight />
        </button>
      )}
      <div className="slideSteps">
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            type="button"
            aria-label={"Go to photo " + (i + 1)}
            aria-pressed={slide === i}
            onClick={() => jump(i)}
          />
        ))}
      </div>
    </div>
  );
}
export type ViewerProps = {
  ids: string[];
  index: number;
  close: () => void;
  usePhoto?: (photo: string, mode: "avatar" | "cover") => void;
};
export function Gallery({
  initial,
  renderViewer,
  layout,
  ids,
  alt,
  own = false,
}: {
  ids: string[];
  alt: string;
  own?: boolean;
  layout?: Layout;
  initial?: number;
  renderViewer?: (props: ViewerProps) => ReactNode;
}) {
  const [at, set] = useState<number | undefined>(initial);
  const [chosen, choose] = useState<{
    photo: string;
    mode: "avatar" | "cover";
  }>();
  const me = useMe();
  const tiles = ids.map((id, i) => (
    <button
      type="button"
      key={id}
      onClick={() => set(i)}
      aria-label={"View photo " + (i + 1)}
    >
      <img
        crossOrigin="use-credentials"
        loading="lazy"
        src={media(id)}
        alt={alt}
      />
    </button>
  ));
  return (
    <>
      {layout === "carousel" && ids.length > 1 ? (
        <Carousel count={ids.length}>{tiles}</Carousel>
      ) : (
        <div
          className={
            "photos " +
            (ids.length > 1 ? "many " : "") +
            (layout && ids.length > 1 ? "collage tiles" + ids.length : "")
          }
        >
          {tiles}
        </div>
      )}
      {at !== undefined &&
        ids[at] &&
        (renderViewer ?? ((props) => <Viewer {...props} />))({
          ids,
          index: at,
          close: () => set(undefined),
          usePhoto:
            own && me.media
              ? (photo, mode) => {
                  set(undefined);
                  choose({ photo, mode });
                }
              : undefined,
        })}
      {chosen && (
        <Editor
          mode={chosen.mode}
          photo={chosen.photo}
          close={() => choose(undefined)}
          save={async (file) => update(chosen.mode, await sendPhoto(file))}
        />
      )}
    </>
  );
}

function Preview({ photo }: { photo: Photo }) {
  const [url, set] = useState("");
  useEffect(() => {
    if (typeof photo === "string") return;
    const src = URL.createObjectURL(photo);
    set(src);
    return () => URL.revokeObjectURL(src);
  }, [photo]);
  return (
    <img
      alt="Photo preview"
      crossOrigin={typeof photo === "string" ? "use-credentials" : undefined}
      src={typeof photo === "string" ? media(photo) : url || undefined}
    />
  );
}

export function usePhotos(existing: string[] = [], max = 1) {
  const [photos, set] = useState<Photo[]>(existing);
  const [at, edit] = useState<number>();
  const [error, report] = useState("");
  const me = useMe();
  const [preparing, prepare] = useState(false);
  async function add(input: HTMLInputElement) {
    const files = Array.from(input.files || []);
    report("");
    if (!files.length) return;
    if (photos.length + files.length > max) {
      input.value = "";
      report("Select up to " + max + " photos.");
      return;
    }
    prepare(true);
    try {
      // Work sequentially to avoid decoding several camera-sized images at once.
      const accepted: File[] = [];
      const errors: string[] = [];
      for (const file of files) {
        try {
          accepted.push(await preparePhoto(file));
        } catch (e) {
          errors.push(
            (files.length > 1 ? file.name + ": " : "") + (e as Error).message,
          );
        }
      }
      set((current) => [...current, ...accepted]);
      report(errors.join(" "));
    } finally {
      input.value = "";
      prepare(false);
    }
  }
  function swap(i: number, other: number) {
    const next = photos.slice();
    [next[i], next[other]] = [next[other], next[i]];
    set(next);
  }
  return {
    photos,
    preparing,
    clear: () => {
      set([]);
      report("");
    },
    async upload(progress?: (n: number) => void) {
      const ids = [];
      for (const photo of photos) {
        progress?.(ids.length + 1);
        ids.push(await sendPhoto(photo));
      }
      return ids;
    },
    pick: (busy: boolean, label?: string) =>
      me.media &&
      photos.length < max && (
        <label className="pick photoPick">
          <ImagePlus />
          {label || (max > 1 ? "Photo" : null)}
          <input
            type="file"
            aria-label="Add photo"
            multiple={max > 1}
            disabled={busy || preparing}
            accept={formats}
            onChange={(e) => void add(e.currentTarget)}
          />
        </label>
      ),
    tray: (busy: boolean) => (
      <>
        {preparing && (
          <p role="status" className="preparingPhoto">
            Preparing photos…
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {photos.length > 0 && (
          <div className="photoTray">
            <div className="photoStrip">
              {photos.map((photo, i) => (
                <div className="tile" key={i}>
                  <Preview photo={photo} />
                  <div>
                    {i > 0 && (
                      <button
                        type="button"
                        disabled={busy || preparing}
                        aria-label={"Move photo " + (i + 1) + " left"}
                        onClick={() => swap(i, i - 1)}
                      >
                        <ChevronLeft />
                      </button>
                    )}
                    {me.media && (
                      <button
                        type="button"
                        disabled={busy || preparing}
                        aria-label={"Crop photo " + (i + 1)}
                        onClick={() => edit(i)}
                      >
                        <Crop />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy || preparing}
                      aria-label={"Remove photo " + (i + 1)}
                      onClick={() => {
                        set(photos.filter((_, j) => j !== i));
                        report("");
                      }}
                    >
                      <X />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            {me.imgbb && photos.some((p) => typeof p !== "string") && (
              <small>{hostingNote}</small>
            )}
          </div>
        )}
        {at !== undefined && photos[at] && (
          <Editor
            mode="photo"
            photo={photos[at]}
            close={() => edit(undefined)}
            save={(file) =>
              set(photos.map((old, i) => (at === i ? file : old)))
            }
          />
        )}
      </>
    ),
  };
}

export function ProfilePhotos({
  person,
  cover,
  step,
}: {
  step?: "avatar" | "cover";
  person: Person;
  cover: string | null;
}) {
  const me = useMe();
  const mine = person.id === me.person.id;
  const [view, show] = useState<string>();
  const [edit, open] = useState<{ mode: "avatar" | "cover"; photo: Photo }>();
  const [error, report] = useState("");
  const [busy, wait] = useState(false);
  function actions(mode: "avatar" | "cover", id: string | null) {
    if (!mine || (step && step !== mode)) return null;
    const name = mode === "avatar" ? "profile picture" : "cover photo";
    return (
      <div className={"changePhoto " + mode + "Actions"}>
        {me.media && (
          <label className="pick">
            <Camera />
            {step
              ? (id ? "Change " : "Add ") + name
              : mode === "cover" && (id ? "Change cover" : "Add cover")}
            <input
              type="file"
              accept={formats}
              aria-label={"Upload " + name}
              disabled={busy}
              onChange={async (e) => {
                const input = e.currentTarget;
                const photo = input.files?.[0];
                if (!photo) return;
                report("");
                wait(true);
                try {
                  open({ mode, photo: await preparePhoto(photo) });
                } catch (e) {
                  report((e as Error).message);
                } finally {
                  input.value = "";
                  wait(false);
                }
              }}
            />
          </label>
        )}
        {id && me.media && (
          <button
            type="button"
            title={"Crop " + name}
            aria-label={"Crop " + name}
            disabled={busy}
            onClick={() => open({ mode, photo: id })}
          >
            <Crop />
          </button>
        )}
        {id && (
          <button
            type="button"
            title={"Remove " + name}
            aria-label={"Remove " + name}
            disabled={busy}
            onClick={async () => {
              if (!confirm("Remove your " + name + " from OpenBook?")) return;
              wait(true);
              report("");
              try {
                await update(mode, null);
              } catch (e) {
                report((e as Error).message);
              } finally {
                wait(false);
              }
            }}
          >
            <Trash2 />
          </button>
        )}
      </div>
    );
  }
  return (
    <div
      className={
        "profilePhotos" + (step ? " setupPhotos " + step + "Step" : "")
      }
    >
      <div className="coverWrap">
        {cover ? (
          <button
            type="button"
            className="openCover"
            onClick={() => show(cover)}
          >
            <img
              className="cover"
              crossOrigin="use-credentials"
              src={media(cover)}
              alt="View cover photo"
            />
          </button>
        ) : (
          <div className="cover" />
        )}
        {actions("cover", cover)}
      </div>
      <div className="avatarWrap">
        {person.avatar ? (
          <button
            type="button"
            aria-label="View profile picture"
            onClick={() => show(person.avatar!)}
          >
            <Avatar user={person} />
          </button>
        ) : (
          <Avatar user={person} />
        )}
        {actions("avatar", person.avatar)}
      </div>
      {busy && (
        <p role="status" className="preparingPhoto">
          Updating photo…
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {view && <Viewer ids={[view]} close={() => show(undefined)} />}
      {edit && (
        <Editor
          mode={edit.mode}
          photo={edit.photo}
          close={() => open(undefined)}
          save={async (file) => update(edit.mode, await sendPhoto(file))}
        />
      )}
    </div>
  );
}
