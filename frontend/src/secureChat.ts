import nacl from "tweetnacl";
import { api, Failure } from "./api";
import { b64, bytes, identity, type Identity } from "./chatIdentity";
export {
  b64,
  bytes,
  identity,
  recover,
  publicFor,
  type Identity,
} from "./chatIdentity";
import type { Person } from "./common";
import { tr } from "./translate";

export type Member = Person & {
  public: string | null;
  previous?: string[];
  online: boolean;
};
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
  preview?: Pick<Letter, "id" | "source" | "expires" | "envelope"> | null;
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
export type Signal = {
  kind: "offer" | "answer" | "end" | "decline" | "typing";
  room: string;
  session: string;
  source: string;
  envelope?: Envelope;
};

const encode = (s: string) => Uint8Array.from(new TextEncoder().encode(s));
const pack = (nonce: Uint8Array, cipher: Uint8Array) => {
  const out = new Uint8Array(24 + cipher.length);
  out.set(nonce);
  out.set(cipher, 24);
  return b64(out);
};
export const contactKey = (self: Identity, id: string) =>
  "om:trusted:" + self.account + ":" + id;
export function changedKey(self: Identity, user: Member) {
  const previous = localStorage.getItem(contactKey(self, user.id));
  // A normal device login never rotates the account key. A password-confirmed
  // rotation carries the pinned predecessor in the authenticated directory.
  return (
    !!previous && previous !== user.public && !user.previous?.includes(previous)
  );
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
  const pub = box.recipients[source];
  const target = box.recipients[self.account];
  const secret = target === self.public ? self.secret : self.history?.[target];
  if (
    !secret ||
    !pub ||
    (source !== self.account &&
      (!author ||
        changedKey(self, author) ||
        (author.public !== pub &&
          !(
            context.startsWith("message:") && author.previous?.includes(pub)
          )))) ||
    (source === self.account && pub !== target)
  )
    throw Error(tr("Cannot verify this message."));
  const packet = bytes(box.keys[self.account]);
  const key = nacl.box.open(
    packet.slice(24),
    packet.slice(0, 24),
    bytes(pub),
    secret,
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
  if (author && author.id !== self.account && author.public === pub)
    remember(self, author);
  return record.value as T;
}
export function previewText(self: Identity, room: Room) {
  const last = room.preview;
  if (!last || room.state === "pending") return;
  try {
    const body = decrypt<Content>(
      self,
      room,
      letterContext(last.id),
      last.source,
      last.envelope,
    );
    const text = body.text.trim().replace(/\s+/g, " ").slice(0, 160);
    const content =
      text ||
      (body.file?.kind === "photo"
        ? tr("Photo")
        : body.file?.kind === "voice"
          ? tr("Voice message")
          : tr("Document"));
    const prefix =
      last.source === self.account
        ? tr("You")
        : room.title
          ? room.users.find((u) => u.id === last.source)?.name
          : null;
    return prefix ? prefix + ": " + content : content;
  } catch {
    return self.secret
      ? tr("Cannot verify this message.")
      : tr("Syncing messages…");
  }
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
  const send = (current: Room) =>
    api("/chat/" + room.id + "/letters", "POST", {
      id,
      reply,
      attachment,
      envelope: encrypt(self, current, letterContext(id), { ...value, reply }),
    });
  try {
    return await send(room);
  } catch (e) {
    if (!(e instanceof Failure) || e.status !== 409) throw e;
    const updated = (await api<Room[]>("/chat/rooms")).find(
      (r) => r.id === room.id,
    );
    if (
      !updated ||
      !updated.users.some(
        (p) => room.users.find((u) => u.id === p.id)?.public !== p.public,
      ) ||
      updated.users.length !== room.users.length ||
      !updated.users.every((p) => room.users.some((u) => u.id === p.id))
    )
      throw e;
    return send(updated);
  }
}
export async function shareInChat(account: string, uid: string, url: string) {
  const self = await identity(account);
  const room = await api<Room>("/chat/direct/" + uid, "POST");
  await sendEncrypted(self, room, url);
}
