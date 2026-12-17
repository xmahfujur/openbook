import nacl from "tweetnacl";
import { api } from "./api";
import { tr } from "./translate";

export type Identity = {
  account: string;
  public: string;
  secret?: Uint8Array;
  history?: Record<string, Uint8Array>;
  missing?: string[];
  needsLogin?: boolean;
};

export function b64(a: Uint8Array) {
  let s = "";
  for (let i = 0; i < a.length; i += 16384)
    s += String.fromCharCode(...a.subarray(i, i + 16384));
  return btoa(s);
}
export const bytes = (s: string) =>
  Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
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

type Sync = {
  account: string;
  public: string | null;
  previous: string[];
  archive: Record<string, { to: string; packet: string }>;
  device: string | null;
  packet: string | null;
  pending: string[];
  backup: string | null;
};

// A one-login transport key is bound by the API after authentication and MFA.
// A cookie alone cannot register or replace a target for key transfer.
let loginKey: { device: string; key: CryptoKey } | undefined;
export async function signIn<T>(path: string, data: object, password?: string) {
  const device = nacl.box.keyPair();
  const pub = b64(device.publicKey);
  const result = await api<T & { account?: string }>(path, "POST", {
    ...data,
    chat_device: pub,
  });
  loginKey = undefined;
  if (result.account) {
    // Failure to initialize local crypto must not prevent ordinary sign-in.
    try {
      await storeKey("device:" + result.account, device.secretKey);
      if (password) {
        const key = await wrappingKey(result.account, password);
        loginKey = { device: pub, key };
        window.setTimeout(() => {
          if (loginKey?.device === pub) loginKey = undefined;
        }, 600000);
        // Start recovery before route navigation. Even an immediate reload
        // should find the restored key in IndexedDB. Keep slow sync off the
        // critical path when the network or another device is unavailable.
        await Promise.race([
          identity(result.account),
          new Promise((resolve) => window.setTimeout(resolve, 3500)),
        ]);
      }
    } catch {
      /* Existing local chat keys are still usable. */
    }
  }
  return result;
}

export async function wrappingKey(account: string, password: string) {
  const encode = new TextEncoder();
  const material = await crypto.subtle.importKey(
    "raw",
    encode.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      iterations: 600000,
      salt: encode.encode("OpenMessage account backup v1/" + account),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function wrap(secret: Uint8Array, key: CryptoKey) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new Uint8Array(secret),
  );
  return b64(new Uint8Array([...iv, ...new Uint8Array(cipher)]));
}
export async function unwrap(data: string, key: CryptoKey) {
  const payload = bytes(data);
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: payload.slice(0, 12) },
      key,
      payload.slice(12),
    ),
  );
}

// Keep transfers separate from message boxes. Only accept a private key
// that derives the expected account public key, even for archived packets.
export function transfer(secret: Uint8Array, target: string) {
  const peer = bytes(target),
    ephemeral = nacl.box.keyPair(),
    nonce = nacl.randomBytes(24);
  if (nacl.scalarMult(ephemeral.secretKey, peer).every((n) => !n))
    throw Error(tr("Invalid chat key."));
  return b64(
    new Uint8Array([
      ...ephemeral.publicKey,
      ...nonce,
      ...nacl.box(secret, nonce, peer, ephemeral.secretKey),
    ]),
  );
}
export function receive(packet: string, device: Uint8Array, expected: string) {
  const data = bytes(packet);
  const peer = data.slice(0, 32);
  if (data.length !== 104 || nacl.scalarMult(device, peer).every((n) => !n))
    return;
  const value = nacl.box.open(data.slice(56), data.slice(32, 56), peer, device);
  if (value && publicFor(value) === expected) return value;
}
const historic = (account: string, pub: string) =>
  "history:" + account + ":" + pub;
async function save(account: string, secret: Uint8Array) {
  const current = await storeKey(account);
  if (current && publicFor(current) !== publicFor(secret))
    await storeKey(historic(account, publicFor(current)), current);
  await storeKey(account, secret);
}

async function init(account: string): Promise<Identity> {
  let state = await api<Sync>("/chat/sync");
  if (state.account !== account) throw Error(tr("Account changed."));
  let local = await storeKey(account);
  if (!state.public) {
    local = local || nacl.box.keyPair().secretKey;
    await storeKey(account, local);
    await api("/chat/identity", "PUT", { public: publicFor(local), account });
    state = await api<Sync>("/chat/sync");
  }
  const pub = state.public;
  if (!pub || state.account !== account) throw Error(tr("Account changed."));
  let secret = local && publicFor(local) === pub ? local : undefined;
  const wrapping =
    loginKey?.device === state.device ? loginKey?.key : undefined;
  if (!secret && state.backup && wrapping) {
    const value = await unwrap(state.backup, wrapping).catch(() => undefined);
    if (value && publicFor(value) === pub) secret = value;
  }
  if (!secret && state.packet && state.device) {
    const device = await storeKey("device:" + account);
    if (device && publicFor(device) === state.device)
      secret = receive(state.packet, device, pub);
  }
  if (secret && secret !== local) await save(account, secret);
  const history: Record<string, Uint8Array> = {};
  for (const old of state.previous) {
    const value =
      local && publicFor(local) === old
        ? local
        : await storeKey(historic(account, old));
    if (value && publicFor(value) === old) history[old] = value;
  }
  if (!secret)
    return { account, public: pub, history, needsLogin: !state.device };
  // A reset can form a chain of encrypted historical keys.
  for (let progress = true; progress;) {
    progress = false;
    for (const old of state.previous) {
      const item = state.archive[old];
      if (!item || history[old]) continue;
      const target = item.to === pub ? secret : history[item.to];
      const recovered = target && receive(item.packet, target, old);
      if (recovered) {
        await storeKey(historic(account, old), recovered);
        history[old] = recovered;
        progress = true;
      }
    }
  }
  const missing = state.previous.filter((old) => !history[old]);
  const packets: Record<string, string> = {},
    archive: Record<string, string> = {};
  for (const device of state.pending) {
    try {
      packets[device] = transfer(secret, device);
    } catch {
      /* Ignore invalid targets independently. */
    }
  }
  for (const old of Object.keys(history)) {
    if (!state.archive[old] && Object.keys(archive).length < 32)
      archive[old] = transfer(history[old], pub);
  }
  const backup =
    !state.backup && wrapping ? await wrap(secret, wrapping) : undefined;
  if (backup || Object.keys(packets).length || Object.keys(archive).length) {
    // A transient failure must not lock an already unlocked device.
    try {
      await api("/chat/sync", "PUT", {
        account,
        public: pub,
        packets,
        archive,
        backup,
      });
    } catch {
      return { account, public: pub, secret, history, missing };
    }
  }
  if (wrapping && loginKey?.key === wrapping) loginKey = undefined;
  return { account, public: pub, secret, history, missing };
}
export async function identity(account: string): Promise<Identity> {
  return navigator.locks
    ? navigator.locks.request("openmessage:" + account, () => init(account))
    : init(account);
}
export function syncHint(self: Identity) {
  return tr(
    self.needsLogin
      ? "Sign in again on this device to start automatic sync."
      : "Open OpenBook on a device with your chats, or restore a recovery key.",
  );
}
export async function recover(self: Identity, code: string, password?: string) {
  if (!password && !code.trim()) throw Error(tr("Enter your recovery key."));
  const secret = password ? nacl.box.keyPair().secretKey : bytes(code.trim());
  const pub = publicFor(secret);
  if (password) {
    await api("/chat/identity", "PUT", {
      public: pub,
      password,
      account: self.account,
    });
  } else if (self.missing?.includes(pub)) {
    await storeKey(historic(self.account, pub), secret);
    await identity(self.account);
    return;
  } else if (pub !== self.public)
    throw Error(tr("This key does not match your account."));
  await save(self.account, secret);
  if (password) {
    const state = await api<Sync>("/chat/sync");
    if (state.account === self.account && state.public === pub) {
      await api("/chat/sync", "PUT", {
        account: self.account,
        public: pub,
        backup: await wrap(secret, await wrappingKey(self.account, password)),
      });
    }
  }
  await identity(self.account);
}
