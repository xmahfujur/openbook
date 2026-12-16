import { useEffect, useState, useSyncExternalStore } from "react";
import type { Photo } from "./photoTools";

export type Copy = {
  text: string;
  audience?: string;
  scope?: string;
  ai?: boolean;
  guests?: string[];
  layout?: "carousel" | "collage";
  later?: boolean;
  time?: string;
  media?: boolean;
};
const prefix = "openbook:draft:";
const event = "openbook:draft";
const fallback = new Map<string, string>();
function subscribe(cb: () => void) {
  window.addEventListener(event, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(event, cb);
    window.removeEventListener("storage", cb);
  };
}
function raw(key: string) {
  if (!key) return "";
  if (fallback.has(key)) return fallback.get(key)!;
  try {
    return window.localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}
export function readDraft(key: string): Copy {
  try {
    return JSON.parse(raw(key)) || { text: "" };
  } catch {
    return { text: "" };
  }
}
function store(key: string, value: string) {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
    fallback.delete(key);
  } catch {
    fallback.set(key, value);
  }
  window.dispatchEvent(new Event(event));
}
export function draftKey(uid: string, contact = "post") {
  return prefix + uid + ":" + contact;
}
export function useCopy(key: string) {
  const value = useSyncExternalStore(subscribe, () => raw(key));
  let copy: Copy = { text: "" };
  try {
    if (value) copy = JSON.parse(value);
  } catch {}
  function save(changes: Partial<Copy>) {
    const next = { ...readDraft(key), ...changes };
    const encoded = next.text || next.media ? JSON.stringify(next) : "";
    if (key && raw(key) !== encoded) store(key, encoded);
  }
  return { copy, save };
}

// Keep selected files on this device until sent or discarded.
let database: Promise<IDBDatabase> | undefined;
async function files(key: string, photos?: Photo[]) {
  database ??= new Promise((resolve, reject) => {
    const open = indexedDB.open("openbook-drafts", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("photos");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const db = await database;
  return new Promise<Photo[]>((resolve, reject) => {
    const tx = db.transaction("photos", photos ? "readwrite" : "readonly");
    const sheet = tx.objectStore("photos");
    const req = photos
      ? photos.length
        ? sheet.put(photos, key)
        : sheet.delete(key)
      : sheet.get(key);
    tx.oncomplete = () => resolve(photos || req.result || []);
    tx.onabort = () => reject(tx.error);
  });
}
export function discardDraft(key: string) {
  store(key, "");
  if (typeof indexedDB !== "undefined") void files(key, []).catch(() => {});
}
export function clearDeviceDrafts() {
  try {
    for (const key of Object.keys(window.localStorage))
      if (key.startsWith(prefix)) discardDraft(key);
  } catch {}
  fallback.clear();
}
export function useDraftFiles(
  key: string,
  photos: Photo[],
  restore: (items: Photo[]) => void,
) {
  const [loading, set] = useState(() => !!key && !!readDraft(key).media);
  const [error, fail] = useState(false);
  const [initial] = useState(photos);
  useEffect(() => {
    if (!loading) return;
    let active = true;
    files(key)
      .then((items) => {
        if (active) {
          restore(items);
          if (!items.length) fail(true);
        }
      })
      .catch(() => {
        if (active) fail(true);
      })
      .finally(() => {
        if (active) set(false);
      });
    return () => {
      active = false;
    };
  }, [key, loading, restore]);
  useEffect(() => {
    if (!key || loading || photos === initial) return;
    if (photos.length && photos.some((p) => typeof p === "string")) return;
    const current = readDraft(key);
    if (current.media !== !!photos.length) {
      store(
        key,
        photos.length || current.text
          ? JSON.stringify({ ...current, media: !!photos.length })
          : "",
      );
    }
    if (typeof indexedDB !== "undefined")
      void files(key, photos).catch(() => fail(true));
    else if (photos.length) fail(true);
  }, [key, photos, loading, initial]);
  return { loading, error };
}
