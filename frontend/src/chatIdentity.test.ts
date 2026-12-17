import { expect, it } from "vitest";
import nacl from "tweetnacl";
import {
  transfer,
  receive,
  publicFor,
  wrap,
  unwrap,
  wrappingKey,
  b64,
} from "./chatIdentity";

it("binds transfers to the device and rejects unrelated or damaged keys", () => {
  const account = nacl.box.keyPair().secretKey,
    device = nacl.box.keyPair().secretKey;
  const packet = transfer(account, publicFor(device));
  expect(packet).toHaveLength(140);
  expect(receive(packet, device, publicFor(account))).toEqual(account);
  expect(receive(packet, account, publicFor(account))).toBeUndefined();
  expect(receive(packet, device, publicFor(device))).toBeUndefined();
  expect(
    receive(
      (packet[0] === "A" ? "B" : "A") + packet.slice(1),
      device,
      publicFor(account),
    ),
  ).toBeUndefined();
  expect(() => transfer(account, b64(new Uint8Array(32)))).toThrow();
});
it("binds password recovery to one account and checks authentication", async () => {
  const account = nacl.box.keyPair().secretKey;
  const key = await wrappingKey("one", "test password");
  const backup = await wrap(account, key);
  expect(backup).toHaveLength(80);
  expect(backup).not.toContain(b64(account));
  expect(
    await unwrap(backup, await wrappingKey("one", "test password")),
  ).toEqual(account);
  await expect(
    unwrap(backup, await wrappingKey("two", "test password")),
  ).rejects.toThrow();
  await expect(
    unwrap(backup, await wrappingKey("one", "wrong password")),
  ).rejects.toThrow();
});
