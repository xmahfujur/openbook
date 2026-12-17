import { syncHint } from "./chatIdentity";
import { capture } from "./capture";
import { useEffect, useRef, useState } from "react";
import {
  FileText,
  Mic,
  Paperclip,
  Square,
  Trash2,
  LockKeyhole,
  ShieldCheck,
  Check,
  ImagePlus,
  Pin,
} from "lucide-react";
import { tr } from "./translate";
import { Avatar, type Person } from "./common";
import { api } from "./api";
import { Sheet } from "./Stories";
import {
  decodeFile,
  allowedDocs,
  changedKey,
  remember,
  recover,
  b64,
  type Attachment,
  type FileInfo,
  type Room,
  type Identity,
} from "./secureChat";

export function FileBubble({ info, path }: { info: FileInfo; path: string }) {
  const [url, set] = useState(""),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  const photo =
    info.kind === "photo" && /^image\/(jpeg|webp|png|gif)$/.test(info.type);
  const voice =
    info.kind === "voice" && /^audio\/(ogg|mp4|webm)/.test(info.type);
  const name = info.name.replace(/[^\p{L}\p{N} _.()-]/gu, "_").slice(-140);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);
  async function load() {
    wait(true);
    warn("");
    try {
      const data = decodeFile(await api<string>(path), info);
      if (!mounted.current) return;
      const file = new Blob([new Uint8Array(data)], {
        type: photo || voice ? info.type : "application/octet-stream",
      });
      set(URL.createObjectURL(file));
    } catch {
      warn(tr("File unavailable."));
    } finally {
      wait(false);
    }
  }
  if (!url)
    return (
      <>
        <button disabled={busy} className="omFile" onClick={load}>
          {photo ? <ImagePlus /> : voice ? <Mic /> : <FileText />}
          <span>
            {busy
              ? tr("Loading…")
              : photo
                ? tr("View photo")
                : voice
                  ? tr("Voice message")
                  : name}
            <small>{Math.ceil(info.size / 1024)} KB</small>
          </span>
        </button>
        {error && <small>{error}</small>}
      </>
    );
  if (voice) return <audio controls src={url} preload="metadata" />;
  if (photo)
    return (
      <a href={url} target="_blank" rel="noreferrer">
        <img className="omImage" src={url} alt={tr("Chat photo")} />
      </a>
    );
  return (
    <a
      className="omFile"
      href={url}
      download={allowedDocs.test(name) ? name : "file.bin"}
    >
      <FileText />
      {tr("Download")} · {name}
    </a>
  );
}

export function Recorder({
  choose,
  disabled,
}: {
  choose: (value: Attachment) => void;
  disabled: boolean;
}) {
  const record = useRef<MediaRecorder | null>(null);
  const [active, set] = useState(false),
    [error, warn] = useState(""),
    [seconds, tick] = useState(0);
  const live = useRef(true),
    time = useRef(0);
  function finish(cancel = false) {
    clearInterval(time.current);
    const rec = record.current;
    if (rec) {
      if (cancel) rec.onstop = null;
      if (rec.state !== "inactive") rec.stop();
      rec.stream.getTracks().forEach((t) => t.stop());
    }
    record.current = null;
    if (live.current) set(false);
  }
  useEffect(() => {
    live.current = true;
    const stop = () => finish(true);
    window.addEventListener("pagehide", stop);
    return () => {
      live.current = false;
      stop();
      window.removeEventListener("pagehide", stop);
    };
  }, []);
  async function start() {
    warn("");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw Error(tr("Recording is unavailable in this browser."));
      const stream = await capture();
      if (!live.current || record.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      let rec: MediaRecorder;
      try {
        rec = new MediaRecorder(stream, { audioBitsPerSecond: 64000 });
      } catch (e) {
        stream.getTracks().forEach((t) => t.stop());
        throw e;
      }
      record.current = rec;
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      rec.onstop = () => {
        if (!live.current) return;
        if (chunks.length)
          choose({
            blob: new File(chunks, "voice", {
              type: rec.mimeType || chunks[0].type,
            }),
            kind: "voice",
          });
        else warn(tr("No audio recorded."));
      };
      rec.onerror = () => {
        finish(true);
        warn(tr("No audio recorded."));
      };
      rec.start();
      tick(0);
      set(true);
      let elapsed = 0;
      time.current = window.setInterval(() => {
        tick(++elapsed);
        if (elapsed >= 120) finish();
      }, 1000);
    } catch (e) {
      finish(true);
      warn((e as Error).message);
    }
  }
  return (
    <>
      {active ? (
        <div className="omRecording">
          <button
            type="button"
            onClick={() => finish(true)}
            aria-label={tr("Cancel")}
          >
            <Trash2 />
          </button>
          <b>● {seconds}s</b>
          <button
            type="button"
            aria-label={tr("Stop recording")}
            onClick={() => finish()}
          >
            <Square />
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          aria-label={tr("Voice message")}
          onClick={start}
        >
          <Mic />
        </button>
      )}
      {error && (
        <button type="button" className="omProblem" onClick={() => warn("")}>
          {error} ×
        </button>
      )}
    </>
  );
}

export function DocumentPicker({
  disabled,
  choose,
}: {
  disabled: boolean;
  choose: (v: Attachment) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        hidden
        type="file"
        accept=".pdf,.txt,.csv,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.odt,.rtf"
        ref={input}
        onChange={(e) => {
          const blob = e.target.files?.[0];
          e.target.value = "";
          if (blob) choose({ blob, kind: "document" });
        }}
      />
      <button
        type="button"
        aria-label={tr("Attach document")}
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <Paperclip />
      </button>
    </>
  );
}
export function KeyPanel({
  self,
  onDone,
}: {
  self: Identity;
  onDone: () => void;
}) {
  const [reveal, toggle] = useState(false),
    [error, warn] = useState(""),
    [busy, lock] = useState(false);
  const [reset, setReset] = useState(false);
  const [data, setData] = useState("");
  async function transfer() {
    if (!data || busy) return;
    warn("");
    lock(true);
    try {
      const rotate = reset && !self.secret;
      await recover(self, rotate ? "" : data, rotate ? data : undefined);
      onDone();
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <div className="omTools">
      <h4>
        <ShieldCheck /> {tr("Chat key")}
      </h4>
      <p>
        {self.secret
          ? tr(
              "New sign-ins sync automatically. Review your devices in Settings.",
            )
          : syncHint(self)}
      </p>
      <p>{tr("Compare this public key with contacts outside OpenBook.")}</p>
      <code>{self.public}</code>
      {self.secret ? (
        <>
          <p>
            {tr(
              "Save your private recovery key somewhere safe before clearing browser data. Anyone with it and your account can read your chats.",
            )}
          </p>
          <button onClick={() => toggle(!reveal)}>
            {tr(reveal ? "Hide recovery key" : "Show recovery key")}
          </button>
          {reveal && <code>{b64(self.secret)}</code>}
          {!!self.missing?.length && (
            <details>
              <summary>{tr("Recover earlier messages")}</summary>
              <label>
                {tr("Enter your recovery key.")}
                <input
                  type="password"
                  autoComplete="off"
                  value={data}
                  onChange={(e) => setData(e.target.value)}
                  disabled={busy}
                />
              </label>
              <button disabled={busy || !data} onClick={transfer}>
                {tr("Restore key")}
              </button>
            </details>
          )}
        </>
      ) : (
        <>
          <label>
            {reset
              ? tr(
                  "Enter your account password to reset the key. Old messages will be unreadable.",
                )
              : tr("Enter your recovery key.")}
            <input
              key={String(reset)}
              type="password"
              value={data}
              autoComplete={reset ? "current-password" : "off"}
              onChange={(e) => setData(e.target.value)}
              disabled={busy}
            />
          </label>
          <button
            className={reset ? "danger" : "accent"}
            disabled={busy || !data}
            onClick={transfer}
          >
            {tr(reset ? "Confirm key reset" : "Restore key")}
          </button>
          <button
            disabled={busy}
            onClick={() => {
              setReset(!reset);
              setData("");
              warn("");
            }}
          >
            {tr(reset ? "Cancel" : "Reset lost key")}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function Options({
  room,
  self,
  close,
  refresh,
  leave,
}: {
  room: Room;
  self: Identity;
  close: () => void;
  refresh: () => void;
  leave: () => void;
}) {
  const { theme, wallpaper, lifetime, pinned } = room;
  const [prefs, set] = useState({ theme, wallpaper, lifetime, pinned });
  const [error, warn] = useState(""),
    [busy, lock] = useState(false);
  const [confirmed, trust] = useState<string[]>([]);
  async function save() {
    lock(true);
    try {
      await api("/chat/" + room.id + "/settings", "PUT", prefs);
      refresh();
      close();
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <Sheet title={tr("Chat settings")} close={close} busy={busy}>
      <div className="omTools">
        <button
          className="omPin"
          aria-pressed={prefs.pinned}
          onClick={() => set({ ...prefs, pinned: !prefs.pinned })}
        >
          <Pin />
          {tr(prefs.pinned ? "Pinned" : "Pin conversation")}
        </button>
        <h4>{tr("Chat theme")}</h4>
        <div className="omColors">
          {["blue", "violet", "jade", "rose", "amber"].map((t) => (
            <button
              key={t}
              aria-label={tr(t[0].toUpperCase() + t.slice(1))}
              data-color={t}
              aria-pressed={prefs.theme === t}
              onClick={() => set({ ...prefs, theme: t })}
            >
              {prefs.theme === t && <Check />}
            </button>
          ))}
        </div>
        <label>
          {tr("Wallpaper")}
          <select
            value={prefs.wallpaper}
            onChange={(e) => set({ ...prefs, wallpaper: e.target.value })}
          >
            {["plain", "dots", "waves", "night"].map((t) => (
              <option value={t} key={t}>
                {tr(t[0].toUpperCase() + t.slice(1))}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr("Disappearing messages")}
          <select
            value={prefs.lifetime}
            onChange={(e) =>
              set({ ...prefs, lifetime: Number(e.target.value) })
            }
          >
            {Object.entries({
              0: "Off",
              60: "1 minute",
              3600: "1 hour",
              86400: "24 hours",
              604800: "7 days",
            }).map(([v, t]) => (
              <option value={v} key={v}>
                {tr(t)}
              </option>
            ))}
          </select>
        </label>
        <p>
          {tr(
            "The timer applies to new messages for everyone, starting when sent. Screenshots and saved copies can remain.",
          )}
        </p>
        {error && <p role="alert">{error}</p>}
        <button className="accent" disabled={busy} onClick={save}>
          {tr("Save changes")}
        </button>
        <details>
          <summary>
            {tr("Members and keys")} · {room.users.length}
          </summary>
          {room.users.map((m) => (
            <div className="omKey" key={m.id}>
              <strong>
                {m.name} @{m.username}
              </strong>
              <code>{m.public || tr("Waiting for a key")}</code>
              {m.id !== self.account &&
                changedKey(self, m) &&
                !confirmed.includes(m.id) && (
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          tr(
                            "Have you verified this new key with your contact?",
                          ),
                        )
                      ) {
                        remember(self, m);
                        trust([...confirmed, m.id]);
                        refresh();
                      }
                    }}
                  >
                    {tr("Trust new key")}
                  </button>
                )}
            </div>
          ))}
          <KeyPanel self={self} onDone={() => location.reload()} />
        </details>
        {room.title && (
          <button
            className="danger"
            onClick={() => {
              if (
                confirm(tr("Leave this group and lose access to its messages?"))
              )
                leave();
            }}
          >
            {tr("Leave group")}
          </button>
        )}
      </div>
    </Sheet>
  );
}

export function GroupForm({
  friends,
  close,
  created,
}: {
  friends: Person[];
  close: () => void;
  created: (rid: string) => void;
}) {
  const [error, warn] = useState(""),
    [busy, set] = useState(false);
  return (
    <Sheet title={tr("New group")} close={close} busy={busy}>
      <form
        className="omTools"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const members = f.getAll("members");
          if (members.length < 2 || members.length > 15)
            return warn(tr("Choose 2 to 15 friends."));
          set(true);
          try {
            const g = await api<{ id: string }>("/chat/groups", "POST", {
              title: f.get("title"),
              members,
            });
            created(g.id);
          } catch (e) {
            warn((e as Error).message);
          } finally {
            set(false);
          }
        }}
      >
        <input
          placeholder={tr("Group name")}
          aria-label={tr("Group name")}
          name="title"
          maxLength={64}
          required
        />
        <p>{tr("Choose 2 to 15 friends.")}</p>
        <div className="omPicker">
          {friends.map((u) => (
            <label key={u.id}>
              <input type="checkbox" name="members" value={u.id} />
              <Avatar user={u} />
              {u.name} <small>@{u.username}</small>
            </label>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        <button disabled={busy} className="accent">
          <LockKeyhole /> {tr("Create group")}
        </button>
      </form>
    </Sheet>
  );
}
