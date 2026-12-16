import { useSyncExternalStore } from "react";
type Key = "language" | "saver";
const memory = new Map<Key, string>();
function read(key: Key) {
  let value = memory.get(key);
  try {
    value ??= window.localStorage.getItem("openbook:" + key) ?? "";
    memory.set(key, value);
  } catch {}
  return key === "language"
    ? value === "bn"
      ? "bn"
      : "en"
    : value === "on"
      ? "on"
      : "off";
}
const event = "openbook:device";
export function setDevice(key: Key, value: string) {
  memory.set(key, value);
  try {
    window.localStorage.setItem("openbook:" + key, value);
  } catch {}
  window.dispatchEvent(new Event(event));
}
function subscribe(refresh: () => void) {
  const sync = (e: StorageEvent) => {
    if (e.key && !["openbook:saver", "openbook:language"].includes(e.key))
      return;
    memory.clear();
    refresh();
  };
  window.addEventListener(event, refresh);
  window.addEventListener("storage", sync);
  return () => {
    window.removeEventListener(event, refresh);
    window.removeEventListener("storage", sync);
  };
}
export function useDevice(key: Key) {
  return useSyncExternalStore(subscribe, () => read(key));
}
export const locale = () => (read("language") === "bn" ? "bn-BD" : "en");
