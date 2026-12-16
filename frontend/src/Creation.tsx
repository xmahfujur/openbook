import { useRef, useState, type RefObject, type ReactNode } from "react";
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  Clock3,
  GalleryHorizontal,
  Globe,
  Images,
  LayoutGrid,
  LockKeyhole,
  MessageCircle,
  Pencil,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  Avatar,
  Badge,
  formats,
  storageNote,
  useData,
  useMe,
  when,
} from "./common";
import { api, cache } from "./api";
import { Editor, Preview, usePhotos, type Layout } from "./Photos";
import { hostingNote } from "./photoTools";
import { Sheet } from "./Stories";

import { FriendsPicker, type Circle } from "./Circles";
import type { Draft } from "./createContext";

type TimedPost = {
  id: string;
  created_at: string;
  body: string;
  audience: string;
};
export function Scheduled() {
  const path = "/posts/scheduled";
  const { data, refetch } = useData<TimedPost[]>(path);
  const [error, report] = useState("");
  const [busy, lock] = useState(false);
  if (!data?.length) return null;
  async function cancel(id: string) {
    if (busy || !confirm("Cancel this scheduled post?")) return;
    lock(true);
    report("");
    try {
      await api(path + "/" + id, "DELETE");
    } catch (e) {
      report((e as Error).message);
    } finally {
      await refetch();
      lock(false);
    }
  }
  return (
    <details className="scheduledList">
      <summary>Scheduled posts ({data.length})</summary>
      {data.map((p) => (
        <div key={p.id} className="row spread">
          <div>
            <strong>{when(p.created_at)}</strong>
            <small>
              {p.audience} · {p.body.slice(0, 60) || "Photo post"}
            </small>
          </div>
          <button disabled={busy} onClick={() => void cancel(p.id)}>
            Cancel post
          </button>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

function Setting({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <label className="publishSetting">
      {icon}
      <span>
        <strong>{title}</strong>
        {description && <small>{description}</small>}
      </span>
      {children}
    </label>
  );
}
const audiences: Record<string, string> = {
  public: "Public",
  friends: "Friends",
  private: "Only me",
};
const aiPrefix = "Created or edited with AI\n";
const colors = ["ocean", "sunset", "forest", "midnight", "berry"];

export function Creation({
  story,
  picker,
  close,
  draft,
}: {
  story: boolean;
  picker: RefObject<HTMLInputElement | null>;
  close: () => void;
  draft?: Draft;
}) {
  const me = useMe();
  const limit = story ? 1 : 6;
  const pictures = usePhotos([], limit);
  const { photos, preparing } = pictures;
  const camera = useRef<HTMLInputElement>(null);
  const [review, setReview] = useState(!!draft?.review);
  const [text, write] = useState(draft?.body || "");
  const [audience, choose] = useState<string>(
    draft?.audience ||
      (story && me.privacy.audience !== "private"
        ? "friends"
        : me.privacy.audience),
  );
  const { data: circles } = useData<Circle[]>("/spaces/circles", !story);
  const [guests, invite] = useState<string[]>([]);
  const [picking, openPicker] = useState(false);
  const circleId = audience.startsWith("circle:")
    ? audience.slice(7)
    : undefined;
  const audienceLabel = circleId
    ? circles?.find((c) => c.id === circleId)?.name || "Circle"
    : audiences[audience];
  const [scope, setScope] = useState("everyone");
  const [ai, disclose] = useState(false);
  const [alsoStory, crosspost] = useState(false);
  const [later, schedule] = useState(false);
  const [time, setTime] = useState("");
  const [color, paint] = useState("ocean");
  const [layout, setLayout] = useState<Layout>("collage");
  const [index, select] = useState(0);
  const [editing, edit] = useState(false);
  const [busy, lock] = useState(false);
  const [error, report] = useState("");
  const [progress, track] = useState(0);
  const [result, done] = useState("");
  const photo = photos[index];
  const full = photos.length >= limit;
  const title = story ? "New story" : "New post";
  const heading = result
    ? "Post saved"
    : review
      ? story
        ? "Story settings"
        : "Post settings"
      : title;
  const AudienceIcon =
    audience === "friends"
      ? Users
      : audience === "private"
        ? LockKeyhole
        : Globe;
  const caption = text.trim();
  const copyText = (ai ? aiPrefix : "") + caption;
  const canCopy = !circleId && !later && copyText.length <= 280;
  function back() {
    if (review && !result) {
      setReview(false);
      report("");
      return;
    }
    close();
  }
  async function add(input: HTMLInputElement) {
    if (busy || preparing) return;
    const first = photos.length;
    report("");
    if (await pictures.add(input, full ? index : undefined))
      select(full ? index : first);
  }
  async function sendStory(body: string) {
    const data = new FormData();
    data.set("color", color);
    data.set("caption", body);
    data.set("audience", audience);
    if (photos[0] instanceof File) data.set("photo", photos[0]);
    await api("/stories", "POST", data);
  }
  async function share() {
    if (busy || preparing || (!caption && !photo)) return;
    if (!review) {
      setReview(true);
      return;
    }
    const publishAt = later ? new Date(time) : undefined;
    if (publishAt && !(publishAt.getTime() > Date.now())) {
      report("Choose a date and time in the future.");
      return;
    }
    lock(true);
    report("");
    try {
      if (story) await sendStory(caption);
      else {
        const images = await pictures.upload(track);
        track(0);
        await api("/posts", "POST", {
          body: caption,
          images,
          audience: circleId ? "private" : audience,
          circle_id: circleId,
          collaborators:
            audience === "public" && !later && guests.length
              ? guests
              : undefined,
          layout: images.length > 1 ? layout : undefined,
          comment_scope: scope,
          ai_label: ai,
          publish_at: publishAt?.toISOString(),
        });
        draft?.posted();
        if (publishAt) {
          done(
            "Scheduled for " +
              publishAt.toLocaleString() +
              ". You can cancel it under Create → Scheduled posts.",
          );
          return;
        }
        if (alsoStory && canCopy) {
          try {
            await sendStory(copyText);
          } catch (e) {
            done(
              "Your post was shared. The story could not be shared. " +
                (e as Error).message,
            );
            return;
          }
        }
      }
      close();
    } catch (e) {
      report((e as Error).message);
    } finally {
      lock(false);
      track(0);
      void cache.invalidateQueries();
    }
  }
  const audiencePicker = (
    <select
      aria-label={story ? "Story audience" : "Post audience"}
      value={audience}
      onChange={(e) => {
        choose(e.target.value);
        invite([]);
        crosspost(false);
      }}
    >
      {Object.entries(audiences).map(([key, label]) => (
        <option key={key} value={key}>
          {label}
        </option>
      ))}
      {!story &&
        Array.isArray(circles) &&
        circles.map((c) => (
          <option key={c.id} value={"circle:" + c.id}>
            Circle · {c.name}
          </option>
        ))}
    </select>
  );
  const tools = me.media && (
    <div className="draftTools">
      <button disabled={preparing} onClick={() => picker.current?.click()}>
        <Images />
        {full ? "Replace" : photo ? "Add media" : "Gallery"}
      </button>
      <button
        disabled={preparing}
        onClick={() => camera.current?.click()}
        aria-label={full ? "Replace using camera" : "Camera"}
      >
        <Camera />
      </button>
      {photo && (
        <>
          <button
            disabled={preparing}
            className="ml-auto"
            onClick={() => edit(true)}
            aria-label="Edit photo"
          >
            <Pencil />
          </button>
          <button
            disabled={preparing}
            onClick={() => {
              pictures.remove(index);
              select(Math.max(0, index - 1));
            }}
            aria-label="Remove photo"
          >
            <Trash2 />
          </button>
        </>
      )}
    </div>
  );
  return (
    <Sheet title={heading} close={back} busy={busy} customHeader>
      <div className="createFlow">
        <div className="draftBar">
          <button
            aria-label={review && !result ? "Back" : "Close"}
            disabled={busy}
            onClick={back}
          >
            {review && !result ? <ArrowLeft /> : <X />}
          </button>
          <h3>{heading}</h3>
          {result ? (
            <button className="accent" onClick={close}>
              Done
            </button>
          ) : (
            <button
              className="accent"
              disabled={busy || preparing || (!caption && !photo)}
              onClick={() => void share()}
            >
              {busy
                ? "Saving…"
                : !review
                  ? "Next"
                  : story
                    ? "Share story"
                    : later
                      ? "Schedule"
                      : "Share"}
            </button>
          )}
        </div>
        {result ? (
          <div className="savedPost" role="status">
            <Check />
            {result}
          </div>
        ) : (
          <div className="draftScroll" key={String(review)}>
            {review ? (
              <fieldset className="publishOptions" disabled={busy}>
                <Setting
                  title={story ? "Story audience" : "Post audience"}
                  description={audienceLabel}
                  icon={<AudienceIcon />}
                >
                  {audiencePicker}
                  <ChevronRight />
                </Setting>
                {story ? (
                  <p>
                    Visible for 24 hours. Only you can see who viewed or liked
                    your story.
                  </p>
                ) : (
                  <>
                    {circleId && (
                      <p>
                        Only you and current members of this circle can see the
                        post.
                      </p>
                    )}
                    <details
                      className="collabPick"
                      open={picking}
                      onToggle={(e) => openPicker(e.currentTarget.open)}
                    >
                      <summary>
                        <Users /> Invite collaborators{" "}
                        {guests.length > 0 && "(" + guests.length + ")"}
                      </summary>
                      {audience !== "public" || later ? (
                        <p>Choose Public and Publish now to invite friends.</p>
                      ) : (
                        picking && (
                          <>
                            <p>
                              Your post goes live immediately. Friends who
                              accept can edit its caption and show it on their
                              profiles.
                            </p>
                            <FriendsPicker
                              ids={guests}
                              change={invite}
                              max={5}
                            />
                          </>
                        )
                      )}
                    </details>
                    <Setting
                      title="Who can comment"
                      description={
                        scope === "everyone"
                          ? "Everyone who can see this post"
                          : scope === "friends"
                            ? "Friends and me"
                            : "Comments off"
                      }
                      icon={<MessageCircle />}
                    >
                      <select
                        aria-label="Who can comment"
                        value={scope}
                        onChange={(e) => setScope(e.target.value)}
                      >
                        <option value="everyone">
                          Everyone who can see this post
                        </option>
                        <option value="friends">Friends and me</option>
                        <option value="off">Comments off</option>
                      </select>
                      <ChevronRight />
                    </Setting>
                    <Setting
                      title="Scheduling options"
                      description={later ? "Schedule for later" : "Publish now"}
                      icon={<Clock3 />}
                    >
                      <select
                        aria-label="Scheduling options"
                        value={later ? "later" : "now"}
                        onChange={(e) => {
                          schedule(e.target.value === "later");
                          invite([]);
                          crosspost(false);
                          report("");
                        }}
                      >
                        <option value="now">Publish now</option>
                        <option value="later">Schedule for later</option>
                      </select>
                      <ChevronRight />
                    </Setting>
                    {later && (
                      <label className="scheduleTime">
                        Publish in your local time
                        <input
                          type="datetime-local"
                          value={time}
                          onChange={(e) => {
                            setTime(e.target.value);
                            report("");
                          }}
                        />
                      </label>
                    )}
                    <Setting
                      title="Share to story"
                      icon={<CirclePlus />}
                      description={
                        circleId
                          ? "Circle posts stay inside your circle."
                          : later
                            ? "Available when publishing now."
                            : !canCopy
                              ? "Stories can contain up to 280 characters including the AI label."
                              : "Share a separate copy of your " +
                                (photo ? "first photo and caption" : "text") +
                                " with the same audience for 24 hours."
                      }
                    >
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label="Share to story"
                        disabled={!canCopy}
                        checked={alsoStory && canCopy}
                        onChange={(e) => crosspost(e.target.checked)}
                      />
                    </Setting>
                    <Setting
                      title="Add AI label"
                      icon={<Sparkles />}
                      description="Tell people this post was created or edited with AI."
                    >
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label="Add AI label"
                        checked={ai}
                        onChange={(e) => {
                          disclose(e.target.checked);
                          if (
                            e.target.checked &&
                            (aiPrefix + caption).length > 280
                          )
                            crosspost(false);
                        }}
                      />
                    </Setting>
                  </>
                )}
                {photo && me.imgbb && <p>{hostingNote}</p>}
              </fieldset>
            ) : (
              <>
                <div className="draftIdentity">
                  <Avatar user={me.person} />
                  <div>
                    <strong>
                      {me.person.name} <Badge user={me.person} />
                    </strong>
                    <label className="draftAudience">
                      <AudienceIcon />
                      {audienceLabel}
                      <ChevronDown />
                      {audiencePicker}
                    </label>
                  </div>
                </div>
                {me.media ? (
                  <>
                    <input
                      hidden
                      type="file"
                      ref={picker}
                      accept={formats}
                      aria-label="Choose photos"
                      multiple={!story && !full}
                      onChange={(e) => void add(e.currentTarget)}
                    />
                    <input
                      hidden
                      type="file"
                      ref={camera}
                      accept={formats}
                      capture="environment"
                      aria-label="Take a photo"
                      onChange={(e) => void add(e.currentTarget)}
                    />
                  </>
                ) : (
                  <p>{storageNote}</p>
                )}
                {story ? (
                  <div className="storyForm">
                    <div
                      className={
                        "storyPreview tone " +
                        color +
                        (photo ? " pictured" : "")
                      }
                    >
                      {photo && <Preview photo={photo} />}
                      <textarea
                        aria-label="Story text"
                        placeholder={
                          photo ? "Add a caption…" : "Write your story…"
                        }
                        maxLength={280}
                        rows={photo ? 2 : 4}
                        value={text}
                        onChange={(e) => write(e.target.value)}
                      />
                    </div>
                    {tools}
                    <div className="row swatches" aria-label="Background">
                      {colors.map((c) => (
                        <button
                          key={c}
                          className={"tone " + c}
                          aria-label={c + " background"}
                          aria-pressed={c === color}
                          onClick={() => paint(c)}
                        />
                      ))}
                    </div>
                  </div>
                ) : (
                  <>
                    <textarea
                      className="draftCaption"
                      aria-label="Post text"
                      placeholder="What’s on your mind?"
                      maxLength={5000}
                      rows={photo ? 3 : 6}
                      value={text}
                      onChange={(e) => write(e.target.value)}
                    />
                    <div
                      className={photo ? "draftMedia hasPhoto" : "draftMedia"}
                    >
                      {photo && <Preview photo={photo} />}
                      {tools}
                    </div>
                    {photos.length > 1 && (
                      <>
                        <div
                          className="draftStrip"
                          aria-label="Selected photos"
                        >
                          {photos.map((p, i) => (
                            <button
                              key={i}
                              aria-label={"Photo " + (i + 1)}
                              aria-pressed={index === i}
                              onClick={() => select(i)}
                            >
                              <Preview photo={p} />
                              <span>{i + 1}</span>
                            </button>
                          ))}
                        </div>
                        <div className="draftOrder">
                          <button
                            aria-label="Move photo earlier"
                            disabled={preparing || !index}
                            onClick={() => {
                              pictures.swap(index, index - 1);
                              select(index - 1);
                            }}
                          >
                            <ChevronLeft />
                          </button>
                          {index + 1} of {photos.length}
                          <button
                            aria-label="Move photo later"
                            disabled={preparing || index === photos.length - 1}
                            onClick={() => {
                              pictures.swap(index, index + 1);
                              select(index + 1);
                            }}
                          >
                            <ChevronRight />
                          </button>
                          <div
                            className="layoutChoice"
                            role="group"
                            aria-label="Photo layout"
                          >
                            <button
                              aria-pressed={layout === "collage"}
                              onClick={() => setLayout("collage")}
                            >
                              <LayoutGrid />
                              Collage
                            </button>
                            <button
                              aria-pressed={layout === "carousel"}
                              onClick={() => setLayout("carousel")}
                            >
                              <GalleryHorizontal />
                              Carousel
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </>
                )}
                {preparing ? (
                  <p role="status">Preparing photos…</p>
                ) : pictures.error ? (
                  <p role="alert">{pictures.error}</p>
                ) : (
                  !photo &&
                  me.media && (
                    <p>
                      {story ? "Choose one photo" : "Select up to six photos"}{" "}
                      or share text only.
                    </p>
                  )
                )}
                {editing && photo && (
                  <Editor
                    mode="photo"
                    photo={photo}
                    close={() => edit(false)}
                    save={(file) => pictures.replace(index, file)}
                  />
                )}
              </>
            )}
          </div>
        )}
        {progress > 0 && (
          <p role="status">
            Uploading photo {progress} of {photos.length}…
          </p>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Sheet>
  );
}
