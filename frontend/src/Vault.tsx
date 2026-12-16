import { tr } from "./translate";
import { useEffect, useState, useCallback, type FormEvent } from "react";
import { LockKeyhole, Trash2 } from "lucide-react";
import { api } from "./api";
import { draw, decode, initial, preparePhoto } from "./photoTools";

const path = "/spaces/vault",
  marker = "OpenVault v1";
const encode = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 16384)
    s += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(s);
};
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function derive(password: string, salt: string) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt: bytes(salt) },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
async function seal(key: CryptoKey, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(value),
  );
  const merged = new Uint8Array(12 + data.byteLength);
  merged.set(iv);
  merged.set(new Uint8Array(data), 12);
  return encode(merged);
}
async function unseal(key: CryptoKey, value: string) {
  const bundle = bytes(value);
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bundle.slice(0, 12) },
      key,
      bundle.slice(12),
    ),
  );
}
async function photo(file: File) {
  const image = await decode(await preparePhoto(file));
  const canvas = document.createElement("canvas");
  for (const size of [1280, 960, 720]) {
    draw(canvas, image, initial, size);
    const src = canvas.toDataURL("image/jpeg", 0.8);
    if (src.length < 1250000) return src;
  }
  throw Error(tr("Choose a smaller image."));
}

type Setup = { salt: string; proof: string };
type Stored = { id: string; created_at: string; ciphertext: string };
type Note = { text: string; image?: string; damaged?: boolean };
export function Vault() {
  const [setup, configure] = useState<Setup | null>();
  const [key, unlock] = useState<CryptoKey>();
  const [busy, lock] = useState(false),
    [error, warn] = useState("");
  useEffect(() => {
    void api<Setup | null>(path)
      .then(configure)
      .catch((e) => warn(e.message));
  }, []);
  async function enter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || setup === undefined) return;
    const values = new FormData(e.currentTarget);
    const password = String(values.get("password"));
    if (!setup && password !== values.get("again")) {
      warn(tr("Passphrases must match."));
      return;
    }
    lock(true);
    warn("");
    try {
      const salt =
        setup?.salt || encode(crypto.getRandomValues(new Uint8Array(16)));
      const next = await derive(password, salt);
      if (setup) {
        if ((await unseal(next, setup.proof).catch(() => "")) !== marker)
          throw Error(tr("Incorrect passphrase or damaged vault."));
      } else {
        const config = { salt, proof: await seal(next, marker) };
        await api(path, "POST", config);
        configure(config);
      }
      unlock(next);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const close = useCallback(() => unlock(undefined), []);
  if (!crypto.subtle)
    return <p>{tr("OpenVault needs a secure HTTPS connection.")}</p>;
  if (key) return <Unlocked secret={key} close={close} />;
  return (
    <>
      <p>
        {tr(
          "Notes and photos are encrypted in your browser. Only someone with your passphrase can open them. OpenBook cannot recover a forgotten passphrase.",
        )}
      </p>
      {setup === undefined ? (
        <small>{tr("Checking vault…")}</small>
      ) : (
        <form className="spaceForm" onSubmit={enter}>
          <label>
            {tr("Vault passphrase")}
            <input
              type="password"
              name="password"
              required
              minLength={12}
              autoComplete={setup ? "current-password" : "new-password"}
              placeholder={tr("At least 12 characters")}
            />
          </label>
          {!setup && (
            <label>
              {tr("Confirm passphrase")}
              <input
                type="password"
                name="again"
                required
                minLength={12}
                autoComplete="new-password"
              />
            </label>
          )}
          <button disabled={busy} className="accent">
            <LockKeyhole />
            {setup ? tr("Unlock vault") : tr("Create vault")}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
function Unlocked({ secret, close }: { secret: CryptoKey; close: () => void }) {
  const [items, set] = useState<(Stored & Note)[]>();
  const [offset, move] = useState(0),
    [nonce, reload] = useState(0);
  const [busy, lock] = useState(false),
    [error, warn] = useState("");
  useEffect(() => {
    let alive = true;
    set(undefined);
    void api<Stored[]>(path + "/items?offset=" + offset)
      .then((rows) =>
        Promise.all(
          rows.map(async (row) => {
            try {
              const note = JSON.parse(
                await unseal(secret, row.ciphertext),
              ) as Note;
              return {
                ...row,
                text: String(note.text),
                image: note.image?.startsWith("data:image/jpeg;base64,")
                  ? note.image
                  : undefined,
              };
            } catch {
              return {
                ...row,
                text: tr("Could not decrypt this entry."),
                damaged: true,
              };
            }
          }),
        ),
      )
      .then((r) => {
        if (alive) set(r);
      })
      .catch((e) => {
        if (alive) warn(e.message);
      });
    return () => {
      alive = false;
    };
  }, [secret, offset, nonce]);
  useEffect(() => {
    let timer: number;
    function reset() {
      clearTimeout(timer);
      timer = window.setTimeout(close, 300000);
    }

    reset();
    window.addEventListener("pagehide", close);
    document.addEventListener("pointerdown", reset);
    document.addEventListener("keydown", reset);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", close);
      document.removeEventListener("pointerdown", reset);
      document.removeEventListener("keydown", reset);
    };
  }, [close]);
  async function mutate(form?: HTMLFormElement, id?: string) {
    if (busy) return;
    lock(true);
    warn("");
    try {
      if (form) {
        const d = new FormData(form),
          text = String(d.get("note")).trim(),
          file = d.get("image") as File;
        if (!text && !file.size)
          throw Error(tr("Add a note or choose a photo."));
        const image = file.size ? await photo(file) : undefined;
        await api(path + "/items", "POST", {
          ciphertext: await seal(secret, JSON.stringify({ text, image })),
        });
        form.reset();
      } else if (id) await api(path + "/items/" + id, "DELETE");
      move(0);
      reload((n) => n + 1);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <>
      <div className="spaceRow">
        <small>
          {tr(
            "Locks after 5 minutes of inactivity or when you leave this page.",
          )}
        </small>
        <button onClick={close}>
          <LockKeyhole />
          {tr("Lock")}
        </button>
      </div>
      <form
        className="spaceForm"
        onSubmit={(e) => {
          e.preventDefault();
          void mutate(e.currentTarget);
        }}
      >
        <textarea
          name="note"
          placeholder={tr("A thought just for you…")}
          aria-label={tr("Private note")}
          maxLength={5000}
        />
        <label>
          {tr("Private photo")}
          <input type="file" name="image" accept="image/*" />
        </label>
        <small>
          {tr(
            "Photos are resized before encryption. Your vault holds 50 MB of encrypted data.",
          )}
        </small>
        <button className="accent" disabled={busy}>
          {busy ? tr("Saving…") : tr("Save privately")}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {!items && !error && <small>{tr("Unlocking entries…")}</small>}
      {items?.map((n) => (
        <article className="spaceEntry" key={n.id}>
          <div className="spaceRow">
            <small>{new Date(n.created_at).toLocaleString()}</small>
            <button
              aria-label={tr("Delete vault entry")}
              disabled={busy}
              onClick={() => {
                if (confirm(tr("Delete this entry permanently?")))
                  void mutate(undefined, n.id);
              }}
            >
              <Trash2 />
            </button>
          </div>
          {n.image && <img alt={tr("Private photo")} src={n.image} />}
          <p>{n.text}</p>
        </article>
      ))}
      <div className="row">
        {offset > 0 && (
          <button onClick={() => move(offset - 5)}>{tr("Newer")}</button>
        )}
        {items?.length === 5 && (
          <button onClick={() => move(offset + 5)}>{tr("Older")}</button>
        )}
      </div>
    </>
  );
}
