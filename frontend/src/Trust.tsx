import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { startRegistration } from "@simplewebauthn/browser";
import { KeyRound, ShieldCheck, Download } from "lucide-react";
import { api } from "./api";
import { useData, useAction, State } from "./common";
import type { Editor } from "./Studio";

export function Protection() {
  const { data, error, refetch } = useData<{
    enabled: boolean;
    remaining: number;
    keys: { id: string; device: string }[];
  }>("/auth/protection");
  const [password, enter] = useState(""),
    [code, type] = useState("");
  const [qr, set] = useState<{ key: string; uri: string }>(),
    [codes, reveal] = useState<string[]>([]);
  const [busy, lock] = useState(false),
    [result, tell] = useState("");
  async function act(action: string, id?: string) {
    if (!password) return tell("Enter your current password first.");
    lock(true);
    tell("");
    try {
      const body = { password, code };
      if (action === "begin") {
        set(await api("/auth/protection/begin", "POST", body));
        return;
      }
      if (action === "register") {
        const optionsJSON = await api<
          Parameters<typeof startRegistration>[0]["optionsJSON"]
        >("/auth/passkey/enroll", "POST", body);
        await api(
          "/auth/passkey/save",
          "POST",
          await startRegistration({ optionsJSON }),
        );
      } else if (action === "remove")
        await api("/auth/passkey/remove", "POST", { ...body, id });
      else {
        const r = await api<{ codes: string[] }>(
          "/auth/protection/" + action,
          "POST",
          body,
        );
        reveal(r.codes);
        set(undefined);
      }
      enter("");
      type("");
      tell("Security settings updated.");
      await refetch();
    } catch (e) {
      tell((e as Error).message);
    } finally {
      lock(false);
    }
  }
  if (!data?.keys) return <State error={error} />;
  return (
    <section className="panel obStack">
      <h4>
        <ShieldCheck /> Sign-in protection
      </h4>
      <p>
        Two-factor authentication is{" "}
        {data.enabled
          ? "on · " + data.remaining + " unused recovery codes"
          : "off"}
        . Changes also apply to the admin console.
      </p>
      <label>
        Current password
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => enter(e.target.value)}
        />
      </label>
      {qr && (
        <>
          <p>
            Scan with your authenticator app or copy the setup key. It expires
            in ten minutes.
          </p>
          <QRCodeSVG
            className="obQR"
            size={206}
            value={qr.uri}
            marginSize={4}
          />
          <code>{qr.key}</code>
        </>
      )}
      {(qr || data.enabled) && (
        <label>
          Authenticator or recovery code
          <input
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => type(e.target.value)}
          />
        </label>
      )}
      {data.enabled ? (
        <div className="row wrap">
          <button disabled={busy} onClick={() => act("codes")}>
            Replace recovery codes
          </button>
          <button
            className="danger"
            disabled={busy}
            onClick={() =>
              confirm("Disable two-factor authentication?") && act("disable")
            }
          >
            Disable
          </button>
        </div>
      ) : (
        <button
          className="accent"
          disabled={busy}
          onClick={() => act(qr ? "enable" : "begin")}
        >
          {qr ? "Verify and enable" : "Set up two-factor authentication"}
        </button>
      )}
      {!!codes.length && (
        <div className="obBox">
          <strong>Save these single-use codes now</strong>
          <p>Store them offline. They will only appear once.</p>
          <pre>{codes.join("\n")}</pre>
          <button onClick={() => reveal([])}>I saved them</button>
        </div>
      )}
      {result && <p role="status">{result}</p>}
      <h4>
        <KeyRound /> Passkeys
      </h4>
      {data.keys.map((k) => (
        <div key={k.id}>
          <small>{k.device}</small>
          <button
            disabled={busy}
            onClick={() =>
              confirm("Remove this passkey?") && act("remove", k.id)
            }
          >
            Remove passkey
          </button>
        </div>
      ))}
      <button disabled={busy} onClick={() => act("register")}>
        Add a passkey
      </button>
      <small>
        Use a device PIN, fingerprint or face scan. When two-factor
        authentication is on, enter a fresh code for each action.
      </small>
    </section>
  );
}
export function Export() {
  const [password, set] = useState(""),
    [error, warn] = useState(""),
    [busy, lock] = useState(false);
  async function download() {
    lock(true);
    warn("");
    try {
      const data = await api("/export", "POST", { password });
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "openbook-data.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      set("");
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <section className="panel obStack">
      <h4>
        <Download /> Download my data
      </h4>
      <p>
        Get a JSON copy of account details, posts, comments, activity and sent
        messages. Encrypted messages stay encrypted. Media files are excluded.
      </p>
      <label>
        Current password
        <input
          type="password"
          value={password}
          autoComplete="current-password"
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <button disabled={!password || busy} onClick={download}>
        Download JSON
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
type Family = {
  teen: boolean;
  links: { name: string; accepted: boolean; minutes: number; usage: number }[];
};
export function Privacy() {
  const { data } = useData<Editor>("/studio");
  const { data: f } = useData<Family>("/family");
  const { run, pending, notice } = useAction();
  const [saved, set] = useState(false);
  const c = data?.controls;
  if (!c) return null;
  return (
    <section className="panel obStack">
      <h4>Privacy & interactions</h4>
      <form
        className="obStack"
        onChange={() => set(false)}
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget);
          run(
            "/studio/privacy",
            "PUT",
            {
              locked: d.has("locked"),
              hide_counts: d.has("hide_counts"),
              measure: d.has("measure"),
              filters: String(d.get("filters")).split(","),
            },
            () => set(true),
          );
        }}
      >
        <label className="obCheck">
          <input type="checkbox" name="locked" defaultChecked={c.locked} /> Lock
          profile
        </label>
        <small>
          Limit profile details, feed posts and stories to friends or their
          existing narrower audience. Name, avatar and community activity can
          still be public.
        </small>
        <label className="obCheck">
          <input
            type="checkbox"
            name="hide_counts"
            defaultChecked={c.hide_counts}
          />{" "}
          Hide my post and photo like counts from others
        </label>
        <label className="obCheck">
          <input type="checkbox" name="measure" defaultChecked={c.measure} />{" "}
          Learn from time on posts and photo swipes
        </label>
        <small>
          Turning this off also deletes your stored view and sponsored click
          history.
        </small>
        <label>
          Filter comments containing these phrases
          <textarea
            name="filters"
            placeholder="Separate phrases with commas"
            defaultValue={c.filters.join(", ")}
          />
        </label>
        <small>
          Restrict someone on their profile to hide their posts from your feeds
          and stop new comments on your posts.
        </small>
        <button className="accent" disabled={pending}>
          {saved ? "Saved" : "Save controls"}
        </button>
      </form>
      {notice}
      {f?.links && (
        <>
          <h4>Family supervision</h4>
          <p>
            Teens can invite an adult friend. After acceptance, the adult sees
            approximate daily minutes and can set a break reminder. Either
            person can end sharing.
          </p>
          {f.teen && !f.links.length && (
            <button
              onClick={() => {
                const name = prompt("Adult friend's username")?.replace(
                  /^@/,
                  "",
                );
                if (name)
                  run(
                    "/family/" + encodeURIComponent(name) + "?action=invite",
                    "PUT",
                  );
              }}
            >
              Invite a guardian
            </button>
          )}
          {f.links.map((x) => (
            <div className="obBox" key={x.name}>
              <strong>@{x.name}</strong>
              <p>
                {x.accepted
                  ? x.usage + " min today · reminder at " + x.minutes + " min"
                  : "Awaiting guardian approval"}
              </p>
              {!f.teen &&
                (x.accepted ? (
                  <button
                    onClick={() => {
                      const m = prompt(
                        "Minutes per day (5–480)",
                        String(x.minutes),
                      );
                      if (m)
                        run(
                          "/family/" +
                            x.name +
                            "?action=limit&minutes=" +
                            Number(m),
                          "PUT",
                        );
                    }}
                  >
                    Set reminder
                  </button>
                ) : (
                  <button
                    onClick={() =>
                      run("/family/" + x.name + "?action=accept", "PUT")
                    }
                  >
                    Accept
                  </button>
                ))}
              <button
                onClick={() => run("/family/" + x.name + "?action=end", "PUT")}
              >
                End sharing
              </button>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
