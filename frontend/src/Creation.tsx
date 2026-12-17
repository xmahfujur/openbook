import { tr } from "./translate";
import { draftKey, useCopy, discardDraft, useDraftFiles } from "./drafts";
import {
  useEffect,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";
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
    if (busy || !confirm(tr("Cancel this scheduled post?"))) return;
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
      <summary>
        {tr("Scheduled posts (")}
        {data.length})
      </summary>
      {data.map((p) => (
        <div key={p.id} className="row spread">
          <div>
            <strong>{when(p.created_at)}</strong>
            <small>
              {tr(p.audience)} · {p.body.slice(0, 60) || tr("Photo post")}
            </small>
          </div>
          <button disabled={busy} onClick={() => void cancel(p.id)}>
            {tr("Cancel post")}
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
  const key = story ? "" : draftKey(me.person.id);
  const { copy, save } = useCopy(key);
  const { photos } = pictures;
  const recovery = useDraftFiles(key, photos, pictures.restore);
  const preparing = pictures.preparing || recovery.loading;
  const camera = useRef<HTMLInputElement>(null);
  const [review, setReview] = useState(!!draft?.review);
  const [text, write] = useState(draft?.body ?? copy.text);
  const [audience, choose] = useState<string>(
    draft?.audience ||
      copy.audience ||
      (story ? "public" : me.privacy.audience),
  );
  const { data: circles } = useData<Circle[]>("/spaces/circles");
  const [archive, keep] = useState(false),
    [repost, permit] = useState(false);
  const [kind, sticker] = useState(""),
    [titleText, prompt] = useState(""),
    [ends, until] = useState(""),
    [options, choices] = useState(["Yes", "No"]);
  const [guests, invite] = useState<string[]>(copy.guests || []);
  const [picking, openPicker] = useState(false);
  const circleId = audience.startsWith("circle:")
    ? audience.slice(7)
    : undefined;
  const audienceLabel = circleId
    ? circles?.find((c) => c.id === circleId)?.name || tr("Circle")
    : tr(audiences[audience] || "Only me");
  const [scope, setScope] = useState(copy.scope || "everyone");
  const [ai, disclose] = useState(!!copy.ai);
  const [alsoStory, crosspost] = useState(false);
  const [later, schedule] = useState(!!copy.later);
  const [time, setTime] = useState(copy.time || "");
  const [color, paint] = useState("ocean");
  const [layout, setLayout] = useState<Layout>(copy.layout || "collage");
  const [index, select] = useState(0);
  const [editing, edit] = useState(false);
  const [busy, lock] = useState(false);
  const [error, report] = useState("");
  const [progress, track] = useState(0);
  const [result, done] = useState("");
  useEffect(() => {
    if (key) save({ text, audience, scope, ai, guests, layout, later, time });
  }, [key, text, audience, scope, ai, guests, layout, later, time]);
  const photo = photos[index];
  const full = photos.length >= limit;
  const title = story ? tr("New story") : tr("New post");
  const heading = result
    ? tr("Post saved")
    : review
      ? story
        ? tr("Story settings")
        : tr("Post settings")
      : title;
  const AudienceIcon =
    audience === "friends"
      ? Users
      : audience === "private"
        ? LockKeyhole
        : Globe;
  const caption =
    text.trim() || (story && kind && !photo ? titleText.trim() : "");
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
    data.set("audience", circleId ? "private" : audience);
    if (circleId) data.set("circle_id", circleId);
    if (story) {
      data.set("allow_repost", String(repost && audience === "public"));
      data.set("archive", String(archive));
      if (kind)
        data.set(
          "sticker",
          JSON.stringify({
            kind,
            title: titleText,
            options: kind === "poll" ? options : [],
            ends:
              kind === "countdown" && ends
                ? new Date(ends).toISOString()
                : null,
          }),
        );
    }
    if (photos[0] instanceof File) data.set("photo", photos[0]);
    await api("/stories", "POST", data);
  }
  async function share() {
    if (busy || preparing || (!caption && !photo)) return;
    if (
      story &&
      kind &&
      (!titleText.trim() ||
        (kind === "countdown" && !(Date.parse(ends) > Date.now())) ||
        (kind === "poll" &&
          (!options.every((v) => v.trim()) ||
            options[0].trim() === options[1].trim())))
    ) {
      report("Add a sticker title and check the choices or countdown date.");
      return;
    }
    if (!review) {
      setReview(true);
      return;
    }
    const publishAt = later ? new Date(time) : undefined;
    if (publishAt && !(publishAt.getTime() > Date.now())) {
      report(tr("Choose a date and time in the future."));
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
        discardDraft(key);
        draft?.posted();
        if (publishAt) {
          done(
            tr("Scheduled for ") +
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
              tr("Your post was shared. The story could not be shared. ") +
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
      aria-label={story ? tr("Story audience") : tr("Post audience")}
      value={audience}
      onChange={(e) => {
        choose(e.target.value);
        invite([]);
        crosspost(false);
      }}
    >
      {Object.entries(audiences).map(([key, label]) => (
        <option key={key} value={key}>
          {tr(label)}
        </option>
      ))}
      {Array.isArray(circles) &&
        circles.map((c) => (
          <option key={c.id} value={"circle:" + c.id}>
            {story ? tr("Close Friends") + " ·" : tr("Circle ·")} {c.name}
          </option>
        ))}
    </select>
  );
  const tools = me.media && (
    <div className="draftTools">
      <button disabled={preparing} onClick={() => picker.current?.click()}>
        <Images />
        {full ? tr("Replace") : photo ? tr("Add media") : tr("Gallery")}
      </button>
      <button
        disabled={preparing}
        onClick={() => camera.current?.click()}
        aria-label={full ? tr("Replace using camera") : tr("Camera")}
      >
        <Camera />
      </button>
      {photo && (
        <>
          <button
            disabled={preparing}
            className="ml-auto"
            onClick={() => edit(true)}
            aria-label={tr("Edit photo")}
          >
            <Pencil />
          </button>
          <button
            disabled={preparing}
            onClick={() => {
              pictures.remove(index);
              select(Math.max(0, index - 1));
            }}
            aria-label={tr("Remove photo")}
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
            aria-label={review && !result ? tr("Back") : tr("Close")}
            disabled={busy}
            onClick={back}
          >
            {review && !result ? <ArrowLeft /> : <X />}
          </button>
          <h3>{heading}</h3>
          {result ? (
            <button className="accent" onClick={close}>
              {tr("Done")}
            </button>
          ) : (
            <button
              className="accent"
              disabled={busy || preparing || (!caption && !photo)}
              onClick={() => void share()}
            >
              {busy
                ? tr("Saving…")
                : !review
                  ? tr("Next")
                  : story
                    ? tr("Share story")
                    : later
                      ? tr("Schedule")
                      : tr("Share")}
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
                  title={story ? tr("Story audience") : tr("Post audience")}
                  description={audienceLabel}
                  icon={<AudienceIcon />}
                >
                  {audiencePicker}
                  <ChevronRight />
                </Setting>
                {story ? (
                  <div className="storyChoices">
                    <p>
                      {circleId
                        ? "Only current friends in this circle can see this story."
                        : "Your story disappears after 24 hours. Only you can see who responded."}
                    </p>
                    {!circles?.length && (
                      <small>
                        For Close Friends, first create a circle in OpenCircles.
                      </small>
                    )}
                    <label>
                      <input
                        type="checkbox"
                        checked={archive}
                        onChange={(e) => keep(e.target.checked)}
                      />{" "}
                      Save to my private story archive
                    </label>
                    {archive && photo && (
                      <small>
                        Archived photos stay on the image host after 24 hours.
                      </small>
                    )}
                    {audience === "public" && (
                      <label>
                        <input
                          type="checkbox"
                          checked={repost}
                          onChange={(e) => permit(e.target.checked)}
                        />{" "}
                        Allow reposts until this story expires
                      </label>
                    )}
                  </div>
                ) : (
                  <>
                    {circleId && (
                      <p>
                        {tr(
                          "Only you and current members of this circle can see the post.",
                        )}
                      </p>
                    )}
                    <details
                      className="collabPick"
                      open={picking}
                      onToggle={(e) => openPicker(e.currentTarget.open)}
                    >
                      <summary>
                        <Users /> {tr("Invite collaborators")}{" "}
                        {guests.length > 0 && "(" + guests.length + ")"}
                      </summary>
                      {audience !== "public" || later ? (
                        <p>
                          {tr(
                            "Choose Public and Publish now to invite friends.",
                          )}
                        </p>
                      ) : (
                        picking && (
                          <>
                            <p>
                              {tr(
                                "Your post goes live immediately. Friends who accept can edit its caption and show it on their profiles.",
                              )}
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
                      title={tr("Who can comment")}
                      description={
                        scope === "everyone"
                          ? tr("Everyone who can see this post")
                          : scope === "friends"
                            ? tr("Friends and me")
                            : tr("Comments off")
                      }
                      icon={<MessageCircle />}
                    >
                      <select
                        aria-label={tr("Who can comment")}
                        value={scope}
                        onChange={(e) => setScope(e.target.value)}
                      >
                        <option value="everyone">
                          {tr("Everyone who can see this post")}
                        </option>
                        <option value="friends">{tr("Friends and me")}</option>
                        <option value="off">{tr("Comments off")}</option>
                      </select>
                      <ChevronRight />
                    </Setting>
                    <Setting
                      title={tr("Scheduling options")}
                      description={
                        later ? tr("Schedule for later") : tr("Publish now")
                      }
                      icon={<Clock3 />}
                    >
                      <select
                        aria-label={tr("Scheduling options")}
                        value={later ? "later" : "now"}
                        onChange={(e) => {
                          schedule(e.target.value === "later");
                          invite([]);
                          crosspost(false);
                          report("");
                        }}
                      >
                        <option value="now">{tr("Publish now")}</option>
                        <option value="later">
                          {tr("Schedule for later")}
                        </option>
                      </select>
                      <ChevronRight />
                    </Setting>
                    {later && (
                      <label className="scheduleTime">
                        {tr("Publish in your local time")}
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
                      title={tr("Share to story")}
                      icon={<CirclePlus />}
                      description={
                        circleId
                          ? tr("Circle posts stay inside your circle.")
                          : later
                            ? tr("Available when publishing now.")
                            : !canCopy
                              ? tr(
                                  "Stories can contain up to 280 characters including the AI label.",
                                )
                              : tr("Share a separate copy of your ") +
                                (photo ? "first photo and caption" : "text") +
                                " with the same audience for 24 hours."
                      }
                    >
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={tr("Share to story")}
                        disabled={!canCopy}
                        checked={alsoStory && canCopy}
                        onChange={(e) => crosspost(e.target.checked)}
                      />
                    </Setting>
                    <Setting
                      title={tr("Add AI label")}
                      icon={<Sparkles />}
                      description={tr(
                        "Tell people this post was created or edited with AI.",
                      )}
                    >
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={tr("Add AI label")}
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
                      aria-label={tr("Choose photos")}
                      multiple={!story && !full}
                      onChange={(e) => void add(e.currentTarget)}
                    />
                    <input
                      hidden
                      type="file"
                      ref={camera}
                      accept={formats}
                      capture="environment"
                      aria-label={tr("Take a photo")}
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
                        aria-label={tr("Story text")}
                        placeholder={
                          photo || kind
                            ? tr("Add a caption…")
                            : tr("Write your story…")
                        }
                        maxLength={280}
                        rows={photo || kind ? 2 : 4}
                        value={text}
                        onChange={(e) => write(e.target.value)}
                      />
                      {kind && (
                        <div aria-hidden className="stickerCard stickerDraft">
                          <strong>{titleText || kind}</strong>
                          <small>
                            {kind === "poll"
                              ? options.join("  ·  ")
                              : kind === "reaction"
                                ? "🔥   ❤️   👏   😂"
                                : kind === "question"
                                  ? "Write a private reply…"
                                  : ends
                                    ? new Date(ends).toLocaleString()
                                    : "Choose a date"}
                          </small>
                        </div>
                      )}
                    </div>
                    {tools}
                    <div className="storyChoices">
                      <label>
                        Interactive sticker
                        <select
                          value={kind}
                          onChange={(e) => sticker(e.target.value)}
                        >
                          <option value="">None</option>
                          <option value="poll">Poll</option>
                          <option value="question">Question</option>
                          <option value="countdown">Countdown</option>
                          <option value="reaction">Emoji reaction</option>
                        </select>
                      </label>
                      {kind && (
                        <input
                          aria-label="Sticker title"
                          maxLength={80}
                          placeholder={
                            kind === "countdown"
                              ? "Event name"
                              : "Ask something…"
                          }
                          value={titleText}
                          onChange={(e) => prompt(e.target.value)}
                        />
                      )}
                      {kind === "countdown" && (
                        <input
                          aria-label="Countdown ends"
                          type="datetime-local"
                          value={ends}
                          onChange={(e) => until(e.target.value)}
                        />
                      )}
                      {kind === "poll" && (
                        <div className="row">
                          {options.map((o, i) => (
                            <input
                              key={i}
                              aria-label={"Choice " + (i + 1)}
                              maxLength={32}
                              value={o}
                              onChange={(e) =>
                                choices(
                                  options.map((v, j) =>
                                    i === j ? e.target.value : v,
                                  ),
                                )
                              }
                            />
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="row swatches" aria-label={tr("Background")}>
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
                    {(text || photos.length > 0) && (
                      <div className="draftHint">
                        <small>
                          {photos.length
                            ? tr("Draft with photos")
                            : tr("Draft on this device")}
                        </small>
                        <button
                          disabled={preparing}
                          onClick={() => {
                            discardDraft(key);
                            close();
                          }}
                        >
                          {tr("Discard draft")}
                        </button>
                      </div>
                    )}
                    {recovery.error && (
                      <p role="alert">
                        {tr(
                          "Couldn’t save or restore draft photos. Check attachments before sending.",
                        )}
                      </p>
                    )}
                    <textarea
                      className="draftCaption"
                      aria-label={tr("Post text")}
                      placeholder={tr("What’s on your mind?")}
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
                          aria-label={tr("Selected photos")}
                        >
                          {photos.map((p, i) => (
                            <button
                              key={i}
                              aria-label={tr("Photo ") + (i + 1)}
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
                            aria-label={tr("Move photo earlier")}
                            disabled={preparing || !index}
                            onClick={() => {
                              pictures.swap(index, index - 1);
                              select(index - 1);
                            }}
                          >
                            <ChevronLeft />
                          </button>
                          {index + 1} {tr("of")} {photos.length}
                          <button
                            aria-label={tr("Move photo later")}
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
                            aria-label={tr("Photo layout")}
                          >
                            <button
                              aria-pressed={layout === "collage"}
                              onClick={() => setLayout("collage")}
                            >
                              <LayoutGrid />
                              {tr("Collage")}
                            </button>
                            <button
                              aria-pressed={layout === "carousel"}
                              onClick={() => setLayout("carousel")}
                            >
                              <GalleryHorizontal />
                              {tr("Carousel")}
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </>
                )}
                {preparing ? (
                  <p role="status">{tr("Preparing photos…")}</p>
                ) : pictures.error ? (
                  <p role="alert">{pictures.error}</p>
                ) : (
                  !photo &&
                  me.media && (
                    <p>
                      {story
                        ? tr("Choose one photo")
                        : tr("Select up to six photos")}{" "}
                      {tr("or share text only.")}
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
            {tr("Uploading photo")} {progress} {tr("of")} {photos.length}…
          </p>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Sheet>
  );
}
