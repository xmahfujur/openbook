import { useState, useContext, type FormEvent } from "react";
import { CreateContext } from "./createContext";
import { ImagePlus, GalleryHorizontal, LayoutGrid, Send } from "lucide-react";
import { usePhotos, type Layout } from "./Photos";
import { api, cache } from "./api";
import { Notice } from "./Auth";
import { useMe, Avatar, Audience, storageNote } from "./common";
import type { Post } from "./Feed";

export function Composer({
  edit,
  share,
  close,
  onBusy,
  posted,
}: {
  edit?: Post;
  share?: Post;
  close?: () => void;
  onBusy?: (value: boolean) => void;
  posted?: () => void;
}) {
  const me = useMe();
  const startPost = useContext(CreateContext).post;
  const launch = !edit && !share && startPost;
  function open(form: HTMLFormElement, review = false) {
    const data = new FormData(form);
    const body = String(data.get("body"));
    if (launch)
      launch({
        body,
        audience: String(data.get("audience")),
        review: review && !!body.trim(),
        posted: () => form.reset(),
      });
  }
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [progress, setProgress] = useState(0);
  const photos = usePhotos(edit?.images, 6);
  const [layout, chooseLayout] = useState<Layout>(edit?.layout || "collage");
  async function post(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (photos.preparing || busy) return;
    if (launch) return open(e.currentTarget, true);
    const form = e.currentTarget,
      data = new FormData(form);
    const body = String(data.get("body")).trim(),
      audience = data.get("audience");
    if (!body && !photos.photos.length && !share && !edit?.original) {
      setError("Write something or attach an image.");
      return;
    }
    setBusy(true);
    onBusy?.(true);
    setError("");
    try {
      const images = await photos.upload(setProgress);
      setProgress(0);
      const payload = {
        body,
        audience,
        images: edit?.photo_kind ? undefined : images,
        layout: images.length > 1 ? layout : undefined,
      };
      if (edit) await api("/posts/" + edit.id, "PATCH", payload);
      else
        await api("/posts", "POST", {
          ...payload,
          original: share?.id,
        });
      form.reset();
      chooseLayout("collage");
      photos.clear();
      await cache.invalidateQueries();
      if (posted) posted();
      else close?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      onBusy?.(false);
      setProgress(0);
    }
  }
  return (
    <form className="composer" onSubmit={post}>
      {share && <h4>Share {share.author.name}’s post</h4>}
      <div className="row start">
        <Avatar user={me.person} />
        <textarea
          name="body"
          readOnly={busy}
          rows={2}
          placeholder={
            share
              ? "Add a thought…"
              : "What’s on your mind, " + me.details.first_name + "?"
          }
          defaultValue={edit?.body}
          maxLength={5000}
        />
      </div>
      {edit?.photo_kind ? (
        <p className="editPhotoNote">
          Edit the caption and audience here. To change the photo, use the
          camera button on your profile.
        </p>
      ) : (
        photos.tray(busy)
      )}
      {photos.photos.length > 1 && (
        <div className="layoutChoice" role="group" aria-label="Photo layout">
          <button
            type="button"
            disabled={busy}
            aria-pressed={layout === "collage"}
            onClick={() => chooseLayout("collage")}
          >
            <LayoutGrid />
            Collage
          </button>
          <button
            type="button"
            disabled={busy}
            aria-pressed={layout === "carousel"}
            onClick={() => chooseLayout("carousel")}
          >
            <GalleryHorizontal />
            Carousel
          </button>
        </div>
      )}
      {progress > 0 && (
        <p role="status">
          Preparing photo {progress} of {photos.photos.length}…
        </p>
      )}
      <Notice text={error} />
      <div className="row wrap">
        {edit?.photo_kind ? null : me.media ? (
          launch ? (
            <button type="button" onClick={(e) => open(e.currentTarget.form!)}>
              <ImagePlus /> Photo
            </button>
          ) : (
            photos.pick(busy)
          )
        ) : (
          <button type="button" onClick={() => setError(storageNote)}>
            <ImagePlus /> Photo
          </button>
        )}
        {edit?.circle ? (
          <>
            <input type="hidden" name="audience" value="private" />
            <small>Circle audience</small>
          </>
        ) : (
          <Audience
            name="audience"
            value={edit?.audience || me.privacy.audience}
            label="Audience"
          />
        )}
        {close && (
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
        )}
        <button className="accent ml-auto" disabled={busy || photos.preparing}>
          {busy ? "Saving…" : edit ? "Save" : share ? "Share" : "Post"}
          <Send />
        </button>
      </div>
    </form>
  );
}
