import { tr } from "./translate";
import { useState } from "react";
import { Camera, Crop, Expand, Trash2, ImagePlus } from "lucide-react";
import { Avatar, formats, media, useMe, useData, type Person } from "./common";
import { Editor, updatePhoto } from "./Photos";
import { PostViewer } from "./PostGallery";
import type { Post } from "./Feed";
import { Sheet } from "./Stories";
import { preparePhoto, sendPhoto, type Photo } from "./photoTools";

type Kind = "avatar" | "cover";
const names = { avatar: "profile picture", cover: "cover photo" };

function ProfileViewer({
  person,
  id,
  kind,
  close,
  options,
}: {
  person: Person;
  id: string;
  kind: Kind;
  close: () => void;
  options?: () => void;
}) {
  const { data, error } = useData<{ items: Post[] }>("/feed?photo=" + id);
  // Members may see a profile image without permission to see its update post.
  const post = data?.items.find((item) => item.images.includes(id));
  const fallback: Post = {
    id: "",
    images: [id],
    author: person,
    body: "",
    audience: "",
    counts: {},
    comments: 0,
    reaction: null,
    saved: false,
    created_at: "",
    original: null,
  };
  return (
    <PostViewer
      posts={[post || fallback]}
      ids={[id]}
      index={0}
      close={close}
      profileOptions={options}
      status={
        error
          ? tr("Couldn’t load the discussion.")
          : !data
            ? tr("Loading post…")
            : tr(names[kind])
      }
    />
  );
}

export function ProfilePhotos({
  person,
  cover,
  step,
}: {
  person: Person;
  cover: string | null;
  step?: Kind;
}) {
  const me = useMe();
  const mine = person.id === me.person.id;
  const [view, show] = useState<Kind>();
  const [menu, choose] = useState<Kind>();
  const [edit, open] = useState<{ mode: Kind; photo: Photo }>();
  const [error, report] = useState("");
  const [busy, wait] = useState(false);
  const images = { avatar: person.avatar, cover };
  function upload(mode: Kind) {
    const name = tr(names[mode]);
    return (
      <label className="pick">
        {images[mode] ? <ImagePlus /> : <Camera />}
        {step
          ? (images[mode] ? tr("Change ") : tr("Add ")) + name
          : images[mode]
            ? tr("Replace ") + name
            : mode === "cover"
              ? tr("Add cover")
              : null}
        <input
          type="file"
          accept={formats}
          aria-label={tr("Upload ") + name}
          disabled={busy}
          onChange={async (e) => {
            const input = e.currentTarget,
              photo = input.files?.[0];
            if (!photo) return;
            input.value = "";
            report("");
            wait(true);
            choose(undefined);
            show(undefined);
            try {
              open({ mode, photo: await preparePhoto(photo) });
            } catch (e) {
              report((e as Error).message);
            } finally {
              wait(false);
            }
          }}
        />
      </label>
    );
  }
  function actions(mode: Kind) {
    if (!mine || (step && step !== mode)) return null;
    return (
      <div className={"changePhoto " + mode + "Actions"}>
        {images[mode] ? (
          <button
            type="button"
            disabled={busy}
            aria-haspopup="dialog"
            aria-label={
              mode === "avatar"
                ? tr("Profile picture options")
                : tr("Cover photo options")
            }
            onClick={() => choose(mode)}
          >
            <Camera />
            {step
              ? tr("Change ") + tr(names[mode])
              : mode === "cover" && <span>{tr("Edit cover")}</span>}
          </button>
        ) : (
          me.media && upload(mode)
        )}
      </div>
    );
  }
  async function remove(kind: Kind) {
    if (
      !confirm(
        tr("Remove your ") +
          tr(names[kind]) +
          " from your profile? Published updates will stay on your timeline until you delete them.",
      )
    )
      return;
    wait(true);
    choose(undefined);
    show(undefined);
    report("");
    try {
      await updatePhoto(kind, null);
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait(false);
    }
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
            onClick={() => show("cover")}
          >
            <img
              className="cover"
              crossOrigin="use-credentials"
              src={media(cover)}
              alt={tr("View cover photo")}
            />
          </button>
        ) : (
          <div className="cover" />
        )}
        {actions("cover")}
      </div>
      <div className="avatarWrap">
        {person.avatar ? (
          <button
            type="button"
            aria-label={tr("View profile picture")}
            onClick={() => show("avatar")}
          >
            <Avatar user={person} />
          </button>
        ) : (
          <Avatar user={person} />
        )}
        {actions("avatar")}
      </div>
      {busy && (
        <p role="status" className="preparingPhoto">
          {tr("Updating photo…")}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {view && images[view] && (
        <ProfileViewer
          person={person}
          id={images[view]!}
          kind={view}
          close={() => show(undefined)}
          options={mine ? () => choose(view) : undefined}
        />
      )}
      {menu && images[menu] && (
        <Sheet
          title={menu === "avatar" ? tr("Profile picture") : tr("Cover photo")}
          close={() => choose(undefined)}
        >
          <div className="photoChoices">
            {!view && (
              <button
                onClick={() => {
                  show(menu);
                  choose(undefined);
                }}
              >
                <Expand />
                {tr("View")} {tr(names[menu])}
              </button>
            )}
            {me.media && upload(menu)}
            {me.media && (
              <button
                onClick={() => {
                  open({ mode: menu, photo: images[menu]! });
                  choose(undefined);
                  show(undefined);
                }}
              >
                <Crop />
                {tr("Crop")} {tr(names[menu])}
              </button>
            )}
            <button className="danger" onClick={() => void remove(menu)}>
              <Trash2 />
              {tr("Remove")} {tr(names[menu])}
            </button>
          </div>
        </Sheet>
      )}
      {edit && (
        <Editor
          mode={edit.mode}
          photo={edit.photo}
          close={() => open(undefined)}
          save={async (file, audience) =>
            updatePhoto(edit.mode, await sendPhoto(file), audience)
          }
        />
      )}
    </div>
  );
}
