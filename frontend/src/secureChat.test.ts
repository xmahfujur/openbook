import { afterEach, beforeEach, expect, it, vi } from "vitest";
import nacl from "tweetnacl";
import {
  encrypt,
  decrypt,
  publicFor,
  type Room,
  type Identity,
} from "./secureChat";

function identity(account: string): Identity {
  const secret = nacl.box.keyPair().secretKey;
  return { account, secret, public: publicFor(secret) };
}
const sender = identity("a"),
  peer = identity("b"),
  member = identity("c");
const room = {
  id: "test",
  users: [sender, peer, member].map((u) => ({
    id: u.account,
    public: u.public,
  })),
} as Room;
beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});
it("allows only the group keys to open messages and verifies the conversation, author and context", () => {
  const box = encrypt(sender, room, "message:1", "private body");
  expect(JSON.stringify(box)).not.toContain("private body");
  for (const account of [sender, peer, member])
    expect(decrypt(account, room, "message:1", "a", box)).toBe("private body");
  for (const account of [identity("outsider"), identity("b")])
    expect(() => decrypt(account, room, "message:1", "a", box)).toThrow();
  expect(() => decrypt(peer, room, "message:2", "a", box)).toThrow();
  expect(() =>
    decrypt(peer, { ...room, id: "other" }, "message:1", "a", box),
  ).toThrow();
  expect(() => decrypt(peer, room, "message:1", "c", box)).toThrow();
  const cipher = (box.cipher[0] === "B" ? "A" : "B") + box.cipher.slice(1);
  expect(() =>
    decrypt(peer, room, "message:1", "a", { ...box, cipher }),
  ).toThrow();
});
it("uses fresh ciphertext and stops sending on key changes or incomplete enrollment", () => {
  const send = () => encrypt(sender, room, "message:1", "hello");
  expect(send().cipher).not.toBe(send().cipher);
  for (const replacement of [null, identity("b").public]) {
    const users = room.users.map((u) =>
      u.id === "b" ? { ...u, public: replacement } : u,
    );
    expect(() =>
      encrypt(sender, { ...room, users }, "message:2", "hi"),
    ).toThrow();
  }
});
