import { locale } from "./device";
import { tr } from "./translate";
import { useEffect, useState } from "react";
import { BellRing, Download } from "lucide-react";
import { api } from "./api";

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}
let installEvent: InstallEvent | undefined;
export function setupApp() {
  if ("serviceWorker" in navigator && window.isSecureContext) {
    const sync = () =>
      void navigator.serviceWorker.ready
        .then((reg) =>
          reg.active?.postMessage({
            type: "language",
            value: locale() === "bn-BD" ? "bn" : "en",
          }),
        )
        .catch(() => {});
    window.addEventListener("openbook:device", sync);
    navigator.serviceWorker.addEventListener("controllerchange", sync);
    void navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then(sync)
      .catch(() => {});
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    installEvent = e as InstallEvent;
    window.dispatchEvent(new Event("installready"));
  });
  window.addEventListener("appinstalled", () => {
    installEvent = undefined;
    window.dispatchEvent(new Event("installready"));
  });
}

function Install() {
  const [prompt, set] = useState(installEvent);
  useEffect(() => {
    const sync = () => set(installEvent);
    window.addEventListener("installready", sync);
    return () => window.removeEventListener("installready", sync);
  }, []);
  if (window.matchMedia?.("(display-mode: standalone)").matches) return null;
  return prompt ? (
    <button
      type="button"
      onClick={async () => {
        await prompt.prompt();
        await prompt.userChoice;
        installEvent = undefined;
        set(undefined);
      }}
    >
      <Download /> {tr("Install OpenBook")}
    </button>
  ) : (
    <p>
      {tr("On Android, open OpenBook in Chrome and choose")}{" "}
      <b>{tr("Add to Home screen")}</b> {tr("in the menu, then")}{" "}
      <b>{tr("Install")}</b>.
    </p>
  );
}

const capable = () =>
  window.isSecureContext &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

export function DeviceAlerts() {
  const [enabled, setEnabled] = useState(false);
  const [test, setTest] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, report] = useState("");
  const supported = capable();
  const blocked = supported && Notification.permission === "denied";
  useEffect(() => {
    if (!supported || blocked) return;
    let stopped = false;
    async function check() {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (!sub) return;
      const hash = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(sub.endpoint),
      );
      const id = Array.from(new Uint8Array(hash), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      const info = await api<{ device: string | null }>("/push");
      if (!stopped) setEnabled(info.device === id);
    }
    void check()
      .catch(() => {
        if (!stopped) report(tr("Could not check alerts. Try again."));
      })
      .finally(() => {
        if (!stopped) setBusy(false);
      });
    return () => {
      stopped = true;
    };
  }, [supported, blocked]);
  async function toggle() {
    setTest("");
    setBusy(true);
    report("");
    try {
      if (!enabled && (await Notification.requestPermission()) !== "granted") {
        report(
          tr(
            "Permission was not granted. You can still see alerts in OpenBook.",
          ),
        );
        return;
      }
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg?.active)
        throw new Error(
          tr(
            "OpenBook is still preparing notifications. Try again in a moment.",
          ),
        );
      let sub = await reg.pushManager.getSubscription();
      if (enabled) {
        await api("/push", "DELETE");
        setEnabled(false);
        await sub?.unsubscribe();
      } else {
        const { publicKey } = await api<{ publicKey: string }>("/push");
        const key = Uint8Array.from(
          atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")),
          (c) => c.charCodeAt(0),
        );
        if (
          sub &&
          sub.options.applicationServerKey &&
          !key.every(
            (v, i) =>
              new Uint8Array(sub!.options.applicationServerKey!)[i] === v,
          )
        ) {
          await sub.unsubscribe();
          sub = null;
        }
        sub ??= await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
        await api("/push", "PUT", {
          endpoint: sub.endpoint,
          keys: sub.toJSON().keys,
        });
        setEnabled(true);
      }
    } catch (e) {
      report(
        e instanceof Error
          ? e.message
          : tr("Unable to change device alerts. Please retry."),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel deviceAlerts">
      <h4>{tr("Notifications on this device")}</h4>
      {!supported ? (
        <p>
          {tr(
            "Open this site in Chrome to enable phone or desktop notifications.",
          )}
        </p>
      ) : blocked ? (
        <p>
          {tr(
            "Notifications are blocked. Allow them in your browser’s site settings and reopen OpenBook.",
          )}
        </p>
      ) : (
        <>
          <p>
            {enabled
              ? tr("Alerts are on for this session.")
              : tr(
                  "Get alerts for messages and new activity, even when OpenBook is closed.",
                )}{" "}
            {tr("Message contents stay hidden.")}
          </p>
          <button
            type="button"
            className={enabled ? "" : "accent"}
            disabled={busy}
            onClick={toggle}
          >
            <BellRing />
            {busy
              ? tr("Please wait…")
              : enabled
                ? tr("Turn off notifications")
                : tr("Enable notifications")}
          </button>
          {enabled && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                report("");
                setTest("");
                setBusy(true);
                try {
                  await api("/push/test", "POST");
                  setTest(
                    tr("Test sent. Check your device’s notification panel."),
                  );
                } catch (e) {
                  report((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {tr("Send test notification")}
            </button>
          )}
          {test && <p role="status">{test}</p>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <Install />
    </section>
  );
}
