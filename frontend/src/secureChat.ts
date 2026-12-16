import nacl from "tweetnacl";
import { api } from "./api";
import type { Person } from "./common";
import { tr } from "./translate";

export type Member = Person & { public: string | null; online: boolean };
export type Room = {
  id: string;
  title: string | null;
  users: Member[];
  initiator: string;
  state: "active" | "friends" | "pending";
  lifetime: number;
  pinned: boolean;
  theme: string;
  wallpaper: string;
  unread: number;
  latest?: string;
};
export type Envelope = {
  keys: Record<string, string>;
  recipients: Record<string, string>;
  cipher: string;
};
export type FileInfo = {
  name: string;
  type: string;
  secret: string;
  kind: "photo" | "voice" | "document";
  size: number;
};
export type Content = { text: string; file?: FileInfo };
export type Letter = {
  id: string;
  source: string;
  created_at: string;
  expires?: string;
  reply?: string;
  envelope: Envelope;
  edited: boolean;
  reactions: Record<string, string>;
};
export type Identity = { account: string; public: string; secret?: Uint8Array };
export type Signal = {
  kind: "offer" | "answer" | "end" | "decline" | "typing";
  room: string;
  session: string;
  source: string;
  envelope?: Envelope;
};

const encode = (s: string) => Uint8Array.from(new TextEncoder().encode(s));
export function b64(a: Uint8Array) {
  let s = "";
  for (let i = 0; i < a.length; i += 16384)
    s += String.fromCharCode(...a.subarray(i, i + 16384));
  return btoa(s);
}
export const bytes = (s: string) =>
  Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const pack = (nonce: Uint8Array, cipher: Uint8Array) => {
  const out = new Uint8Array(24 + cipher.length);
  out.set(nonce);
  out.set(cipher, 24);
  return b64(out);
};
function storeKey(account: string, key?: Uint8Array) {
  return new Promise<Uint8Array | undefined>((resolve, reject) => {
    const opening = indexedDB.open("openmessage-keys", 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("private");
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const tx = db.transaction("private", key ? "readwrite" : "readonly");
      const table = tx.objectStore("private");
      const request = key ? table.put(key, account) : table.get(account);
      tx.oncomplete = () => {
        db.close();
        resolve(key || request.result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
export function publicFor(secret: Uint8Array) {
  return b64(nacl.box.keyPair.fromSecretKey(secret).publicKey);
}
async function init(account: string): Promise<Identity> {
  const status = await api<{ public: string | null }>("/chat/identity");
  let secret = await storeKey(account);
  if (!status.public) {
    secret = secret || nacl.box.keyPair().secretKey;
    await storeKey(account, secret);
    const pub = publicFor(secret);
    const result = await api<{ public: string }>("/chat/identity", "PUT", {
      public: pub,
    });

    status.public = result.public;
  }
  return {
    account,
    public: status.public,
    secret: secret && publicFor(secret) === status.public ? secret : undefined,
  };
}
export async function identity(account: string): Promise<Identity> {
  return navigator.locks
    ? navigator.locks.request("openmessage:" + account, () => init(account))
    : init(account);
}
export async function recover(self: Identity, code: string, password?: string) {
  if (!password && !code.trim()) throw Error(tr("Enter your recovery key."));
  const secret = password ? nacl.box.keyPair().secretKey : bytes(code.trim());
  const pub = publicFor(secret);
  if (password) await api("/chat/identity", "PUT", { public: pub, password });
  else if (pub !== self.public)
    throw Error(tr("This key does not match your account."));
  await storeKey(self.account, secret);
}
export const contactKey = (self: Identity, id: string) =>
  "om:trusted:" + self.account + ":" + id;
export function changedKey(self: Identity, user: Member) {
  const previous = localStorage.getItem(contactKey(self, user.id));
  return !!previous && previous !== user.public;
}
export function remember(self: Identity, user: Member) {
  if (user.public) localStorage.setItem(contactKey(self, user.id), user.public);
}
function seal(data: Uint8Array, key: Uint8Array) {
  const nonce = nacl.randomBytes(24);
  return pack(nonce, nacl.secretbox(data, nonce, key));
}
function unseal(data: string, key: Uint8Array) {
  const packet = bytes(data);
  const result = nacl.secretbox.open(
    packet.slice(24),
    packet.slice(0, 24),
    key,
  );
  if (!result) throw Error(tr("Cannot verify this message."));
  return result;
}
export function encrypt(
  self: Identity,
  room: Room,
  context: string,
  value: unknown,
): Envelope {
  if (
    !self.secret ||
    !room.users.some((p) => p.id === self.account && p.public === self.public)
  )
    throw Error(tr("Restore your chat key on this device."));
  const key = nacl.randomBytes(32);
  const keys: Record<string, string> = {},
    recipients: Record<string, string> = {};
  for (const p of room.users) {
    if (!p.public)
      throw Error(
        tr("Every member must open the updated app before you can send."),
      );
    if (p.id !== self.account) {
      if (changedKey(self, p))
        throw Error(tr("A member’s key changed. Verify it in chat settings."));
      remember(self, p);
    }
    const nonce = nacl.randomBytes(24);
    const peer = bytes(p.public);
    if (nacl.scalarMult(self.secret, peer).every((n) => !n))
      throw Error(tr("Invalid chat key."));
    keys[p.id] = pack(nonce, nacl.box(key, nonce, peer, self.secret));
    recipients[p.id] = p.public;
  }
  return {
    keys,
    recipients,
    cipher: seal(
      encode(
        JSON.stringify({
          version: 1,
          room: room.id,
          source: self.account,
          context,
          value,
        }),
      ),
      key,
    ),
  };
}
export function decrypt<T>(
  self: Identity,
  room: Room,
  context: string,
  source: string,
  box: Envelope,
): T {
  const author = room.users.find((p) => p.id === source);
  const previous = localStorage.getItem(contactKey(self, source));
  const pub = box.recipients[source];
  if (
    !self.secret ||
    box.recipients[self.account] !== self.public ||
    !pub ||
    (source !== self.account &&
      (previous ? previous !== pub : author?.public !== pub))
  )
    throw Error(tr("Cannot verify this message."));
  const packet = bytes(box.keys[self.account]);
  const key = nacl.box.open(
    packet.slice(24),
    packet.slice(0, 24),
    bytes(pub),
    self.secret,
  );
  if (!key) throw Error(tr("Cannot verify this message."));
  const record = JSON.parse(new TextDecoder().decode(unseal(box.cipher, key)));
  if (
    record.version !== 1 ||
    record.room !== room.id ||
    record.context !== context ||
    record.source !== source
  )
    throw Error(tr("Cannot verify this message."));
  if (author && author.id !== self.account && !previous) remember(self, author);
  return record.value as T;
}
export const decodeFile = (data: string, info: FileInfo) =>
  unseal(data, bytes(info.secret));
export const letterContext = (id: string) => "message:" + id;
export const allowedDocs = /\.(pdf|txt|csv|docx?|xlsx?|pptx?|odt|rtf)$/i;
export type Attachment = { blob: File; kind: FileInfo["kind"] };
export async function sendEncrypted(
  self: Identity,
  room: Room,
  text: string,
  reply?: string,
  upload?: Attachment,
) {
  const id = crypto.randomUUID();
  const value: Content = { text };
  let attachment: string | undefined;
  if (upload) {
    const { blob, kind } = upload;
    if (!blob.size || blob.size > 4 * 1024 ** 2)
      throw Error(tr("Choose a file up to 4 MB."));
    if (kind === "document" && !allowedDocs.test(blob.name))
      throw Error(tr("Choose a PDF, text or Office document."));
    const secret = nacl.randomBytes(32);
    value.file = {
      kind,
      name: blob.name,
      type: blob.type,
      size: blob.size,
      secret: b64(secret),
    };
    attachment = seal(new Uint8Array(await blob.arrayBuffer()), secret);
  }
  const envelope = encrypt(self, room, letterContext(id), { ...value, reply });
  return api("/chat/" + room.id + "/letters", "POST", {
    id,
    reply,
    envelope,
    attachment,
  });
}
export async function shareInChat(account: string, uid: string, url: string) {
  const self = await identity(account);
  const room = await api<Room>("/chat/direct/" + uid, "POST");
  await sendEncrypted(self, room, url);
}
