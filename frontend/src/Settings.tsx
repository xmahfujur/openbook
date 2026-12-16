import { Protection, Export, Privacy } from "./Trust";
import { tr } from "./translate";
import { clearDeviceDrafts } from "./drafts";
import { Preferences } from "./Preferences";
import { ProfilePhotos } from "./ProfilePhotos";
import { Interests } from "./FeedControls";
import { DeviceAlerts } from "./DeviceAlerts";
import { useState, useEffect, type FormEvent } from "react";
import { Sun, Moon, Monitor } from "lucide-react";
import { NavLink, useParams } from "react-router-dom";
import { api, cache } from "./api";
import { Field, Password, Notice, Result, type Delivery } from "./Auth";
import {
  useMe,
  Audience,
  when,
  useData,
  storageNote,
  State,
  useAction,
} from "./common";

type Session = {
  id: string;
  device: string;
  current: boolean;
  expires: string;
};
function Sessions() {
  const { data, error } = useData<Session[]>("/auth/sessions"),
    { run, notice } = useAction();
  return (
    <section className="panel">
      <h4>{tr("Active sessions")}</h4>
      {notice}
      {data ? (
        data.map((s) => (
          <div className="entryRow" key={s.id}>
            <div className="min-w-0">
              <p>{s.device}</p>
              <small>
                {tr("Expires")} {when(s.expires)}
              </small>
            </div>
            <button
              onClick={() =>
                s.current ? logout() : run("/auth/sessions/" + s.id, "DELETE")
              }
            >
              {s.current ? tr("Log out here") : tr("Revoke")}
            </button>
          </div>
        ))
      ) : (
        <State error={error} />
      )}
    </section>
  );
}
export async function logout() {
  try {
    await api("/auth/logout", "POST");
    if (navigator.clearAppBadge) void navigator.clearAppBadge().catch(() => {});
    clearDeviceDrafts();
    cache.clear();
    location.assign("/login");
  } catch (e) {
    alert((e as Error).message);
  }
}
function Form({
  title,
  action,
  children,
}: {
  title: string;
  action: string;
  children: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false),
    [error, set] = useState(""),
    [result, show] = useState<Delivery>();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    set("");
    show(undefined);
    try {
      if (action === "profile") {
        const values = Object.fromEntries(data) as Record<string, unknown>;
        await api("/profile", "PUT", values);
      } else if (action === "settings") {
        const values = Object.fromEntries(data) as Record<string, unknown>;
        for (const key of ["email", "in_app", "discoverable"])
          values[key] = data.has(key);
        await api("/settings", "PUT", values);
      } else if (action === "email") {
        show(
          await api<Delivery>("/auth/email", "POST", Object.fromEntries(data)),
        );
        return;
      } else {
        if (
          action === "account/delete" &&
          prompt(
            tr(
              "Permanently delete your account, posts and connections? Type DELETE to confirm.",
            ),
          ) !== "DELETE"
        )
          return;
        if (
          action === "account/deactivate" &&
          !confirm(
            tr("Deactivate until you log in and reactivate your account?"),
          )
        )
          return;
        await api("/auth/" + action, "POST", Object.fromEntries(data));
        clearDeviceDrafts();
        location.assign("/login");
        return;
      }
      await cache.invalidateQueries();
      show({ message: tr("Changes saved.") });
    } catch (e) {
      set((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="panel stack" onSubmit={submit}>
      <h4>{title}</h4>
      {children}
      <Notice text={error} />
      {result &&
        (action === "email" ? (
          <Result result={result} />
        ) : (
          <p role="status">{result.message}</p>
        ))}
      <button
        disabled={busy}
        className={action.startsWith("account") ? "danger" : "accent"}
      >
        {busy
          ? tr("Saving…")
          : ["settings", "profile"].includes(action)
            ? tr("Save changes")
            : title}
      </button>
    </form>
  );
}
function Current() {
  return (
    <Field
      label={tr("Current password")}
      name="password"
      type="password"
      autoComplete="current-password"
    />
  );
}
function Appearance() {
  const [choice, setChoice] = useState(
    document.documentElement.dataset.appearance || "system",
  );
  useEffect(() => {
    function sync() {
      setChoice(document.documentElement.dataset.appearance || "system");
    }
    window.addEventListener("openbook:theme", sync);
    return () => window.removeEventListener("openbook:theme", sync);
  }, []);
  return (
    <section className="panel appearance">
      <h4>{tr("Appearance")}</h4>
      <p>{tr("Choose a theme for this device.")}</p>
      <div role="group" aria-label={tr("Appearance")}>
        {(
          [
            ["system", tr("System default"), Monitor],
            ["light", tr("Light"), Sun],
            ["dark", tr("Dark"), Moon],
          ] as const
        ).map(([value, label, Icon]) => (
          <button
            key={value}
            aria-pressed={value === choice}
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("openbook:appearance", { detail: value }),
              )
            }
          >
            <Icon />
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
export function SettingsPage() {
  const me = useMe(),
    d = me.details,
    p = me.privacy,
    { part = "general" } = useParams();
  return (
    <>
      <div className="panel">
        <h3>{tr("Settings")}</h3>
        <nav className="tabs">
          {["general", "interests", "privacy", "security", "account"].map(
            (k) => (
              <NavLink key={k} to={"/settings/" + k}>
                {tr(k)}
              </NavLink>
            ),
          )}
        </nav>
      </div>
      {part === "security" && <Protection />}
      {part === "privacy" && <Privacy />}
      {part === "account" && <Export />}
      {part === "interests" && (
        <div className="panel">
          <div className="row wrap">
            <NavLink to="/open/control">{tr("Feed Control")}</NavLink>
            <NavLink to="/open/mood">OpenMood</NavLink>
          </div>
          <Interests />
        </div>
      )}
      {part === "general" && (
        <>
          <Preferences />
          <Appearance />
        </>
      )}
      {part === "general" && (
        <section className="panel">
          <h4>{tr("Profile and cover photos")}</h4>
          <ProfilePhotos person={me.person} cover={d.cover} />
        </section>
      )}
      {part === "general" && (
        <Form title={tr("Edit profile")} action="profile">
          <div className="pair">
            <Field
              label={tr("First name")}
              name="first_name"
              maxLength={50}
              defaultValue={d.first_name}
            />
            <Field
              label={tr("Last name")}
              name="last_name"
              maxLength={50}
              defaultValue={d.last_name}
            />
          </div>
          <Field
            label={tr("Username")}
            name="username"
            defaultValue={me.person.username}
            pattern="[a-z0-9_]{3,30}"
          />
          <label>
            {tr("Bio")}
            <textarea name="bio" maxLength={300} defaultValue={d.bio} />
          </label>
          <Field
            label={tr("Location")}
            name="location"
            defaultValue={d.location}
            required={false}
            maxLength={100}
          />
          <Field
            label={tr("Website")}
            name="website"
            type="url"
            defaultValue={d.website}
            required={false}
            maxLength={500}
          />
          <p>
            {tr("Birthday (private) ·")} {d.birthday}
          </p>
          {!me.media && <p>{storageNote}</p>}
        </Form>
      )}
      {part === "privacy" && <DeviceAlerts />}
      {part === "privacy" && (
        <Form title={tr("Privacy and notifications")} action="settings">
          <Audience
            name="audience"
            value={p.audience}
            label={tr("Default audience for new posts")}
          />
          <Audience
            name="visibility"
            value={p.visibility}
            label={tr("Who can see your profile details?")}
          />
          <p>
            {tr(
              "Your name, photo and username identify you. Existing posts keep their own audience.",
            )}
          </p>
          <Audience
            name="friends"
            value={p.friends}
            label={tr("Who can view your friends list?")}
          />
          <Audience
            name="requests"
            value={p.requests}
            label={tr("Who can send friend requests?")}
            request
          />
          <label>
            <input
              type="checkbox"
              name="discoverable"
              defaultChecked={p.discoverable}
            />
            {tr("Include me in username search and suggestions")}
          </label>
          <label>
            <input type="checkbox" name="in_app" defaultChecked={p.in_app} />
            {tr("In-app notifications")}
          </label>
          <label>
            <input
              type="checkbox"
              name="email"
              defaultChecked={p.email}
              disabled={!me.mail}
            />
            {tr("Email notifications")}{" "}
            {me.mail ? "" : "(provider unavailable)"}
          </label>
        </Form>
      )}
      {part === "security" && (
        <>
          <Sessions />
          <Form action="password" title={tr("Change password")}>
            <Field
              label={tr("Current password")}
              name="current"
              type="password"
            />
            <Password />
            <p>{tr("This signs you out on all devices.")}</p>
          </Form>
        </>
      )}
      {part === "account" && (
        <>
          <Form action="email" title={tr("Change email")}>
            <p>
              {me.email} · {me.status}
            </p>
            <Field label={tr("New email")} name="email" type="email" />
            <Current />
          </Form>
          <Form action="account/deactivate" title={tr("Deactivate account")}>
            <Current />
          </Form>
          <Form action="account/delete" title={tr("Delete account")}>
            <p>
              {tr(
                "Deletion permanently removes your profile, posts and connections.",
              )}
            </p>
            <Current />
          </Form>
        </>
      )}
    </>
  );
}
