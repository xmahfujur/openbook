import { useState, type FormEvent } from "react";
import { NavLink, useParams } from "react-router-dom";
import { api, cache } from "./api";
import { Field, Password, Notice, Result, type Delivery } from "./Auth";
import {
  useMe,
  Audience,
  when,
  useData,
  upload,
  formats,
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
      <h4>Active sessions</h4>
      {notice}
      {data ? (
        data.map((s) => (
          <div className="entryRow" key={s.id}>
            <div className="min-w-0">
              <p>{s.device}</p>
              <small>Expires {when(s.expires)}</small>
            </div>
            <button
              onClick={() =>
                s.current ? logout() : run("/auth/sessions/" + s.id, "DELETE")
              }
            >
              {s.current ? "Log out here" : "Revoke"}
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
  const me = useMe();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    set("");
    show(undefined);
    try {
      if (action === "profile") {
        const values = Object.fromEntries(data) as Record<string, unknown>;
        for (const key of ["avatar", "cover"] as const) {
          const file = data.get(key) as File | null;
          values[key] = file?.size
            ? await upload(file)
            : data.has("clear" + key)
              ? null
              : me.details[key];
          delete values["clear" + key];
        }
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
            "Permanently delete your account, posts and connections? Type DELETE to confirm.",
          ) !== "DELETE"
        )
          return;
        if (
          action === "account/deactivate" &&
          !confirm("Deactivate until you log in and reactivate your account?")
        )
          return;
        await api("/auth/" + action, "POST", Object.fromEntries(data));
        location.assign("/login");
        return;
      }
      await cache.invalidateQueries();
      show({ message: "Changes saved." });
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
          ? "Saving…"
          : ["settings", "profile"].includes(action)
            ? "Save changes"
            : title}
      </button>
    </form>
  );
}
function Current() {
  return (
    <Field
      label="Current password"
      name="password"
      type="password"
      autoComplete="current-password"
    />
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
        <h3>Settings</h3>
        <nav className="tabs">
          {["general", "privacy", "security", "account"].map((k) => (
            <NavLink key={k} to={"/settings/" + k}>
              {k}
            </NavLink>
          ))}
        </nav>
      </div>
      {part === "general" && (
        <Form title="Edit profile" action="profile">
          <div className="pair">
            <Field
              label="First name"
              name="first_name"
              maxLength={50}
              defaultValue={d.first_name}
            />
            <Field
              label="Last name"
              name="last_name"
              maxLength={50}
              defaultValue={d.last_name}
            />
          </div>
          <Field
            label="Username"
            name="username"
            defaultValue={me.person.username}
            pattern="[a-z0-9_]{3,30}"
          />
          <label>
            Bio
            <textarea name="bio" maxLength={300} defaultValue={d.bio} />
          </label>
          <Field
            label="Location"
            name="location"
            defaultValue={d.location}
            required={false}
            maxLength={100}
          />
          <Field
            label="Website"
            name="website"
            type="url"
            defaultValue={d.website}
            required={false}
            maxLength={500}
          />
          <p>Birthday (private) · {d.birthday}</p>
          {me.media ? (
            (["avatar", "cover"] as const).map((k) => (
              <div key={k}>
                <label>
                  {k === "avatar" ? "Profile photo" : "Cover photo"}
                  <input type="file" name={k} accept={formats} />
                </label>
                {d[k] && (
                  <label>
                    <input type="checkbox" name={"clear" + k} />
                    Remove current image
                  </label>
                )}
              </div>
            ))
          ) : (
            <p>{storageNote}</p>
          )}
        </Form>
      )}
      {part === "privacy" && (
        <Form title="Privacy and notifications" action="settings">
          <Audience
            name="audience"
            value={p.audience}
            label="Default audience for new posts"
          />
          <Audience
            name="visibility"
            value={p.visibility}
            label="Who can see your profile details?"
          />
          <p>
            Your name, photo and username identify you. Existing posts keep
            their own audience.
          </p>
          <Audience
            name="friends"
            value={p.friends}
            label="Who can view your friends list?"
          />
          <Audience
            name="requests"
            value={p.requests}
            label="Who can send friend requests?"
            request
          />
          <label>
            <input
              type="checkbox"
              name="discoverable"
              defaultChecked={p.discoverable}
            />
            Include me in username search and suggestions
          </label>
          <label>
            <input type="checkbox" name="in_app" defaultChecked={p.in_app} />
            In-app notifications
          </label>
          <label>
            <input
              type="checkbox"
              name="email"
              defaultChecked={p.email}
              disabled={!me.mail}
            />
            Email notifications {me.mail ? "" : "(provider unavailable)"}
          </label>
        </Form>
      )}
      {part === "security" && (
        <>
          <Sessions />
          <Form action="password" title="Change password">
            <Field label="Current password" name="current" type="password" />
            <Password />
            <p>This signs you out on all devices.</p>
          </Form>
        </>
      )}
      {part === "account" && (
        <>
          <Form action="email" title="Change email">
            <p>
              {me.email} · {me.status}
            </p>
            <Field label="New email" name="email" type="email" />
            <Current />
          </Form>
          <Form action="account/deactivate" title="Deactivate account">
            <Current />
          </Form>
          <Form action="account/delete" title="Delete account">
            <p>
              Deletion permanently removes your profile, posts and connections.
            </p>
            <Current />
          </Form>
        </>
      )}
    </>
  );
}
