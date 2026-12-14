import { useState } from "react";
import { useData, useAction, State, media, when } from "./common";
type Log = {
  created_at: string;
  actor?: string;
  event?: string;
  admin?: string;
  action?: string;
  subject?: string;
};
type Dashboard = {
  users: { id: string; username: string; role: string; status: string }[];
  reports: {
    id: string;
    username: string;
    subject: string;
    reason: string;
    post_id?: string;
    body?: string;
    images: string[];
  }[];
  history: Log[];
  audit: Log[];
};
export function Admin() {
  const [q, set] = useState(""),
    [page, change] = useState(0);
  const { data, error } = useData<Dashboard>(
    "/admin?q=" + encodeURIComponent(q) + "&offset=" + page * 40,
  );
  const { run, notice } = useAction();
  function act(action: string, id: string) {
    if (confirm("Confirm " + action + "?")) run("/admin/" + action + "/" + id);
  }
  return (
    <>
      <section className="panel">
        <h3>Administration</h3>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            set(String(new FormData(e.currentTarget).get("q")));
            change(0);
          }}
        >
          <input name="q" placeholder="Find a username" />
          <button>Search</button>
        </form>
        {notice}
        {!data ? (
          <State error={error} />
        ) : (
          data.users.map((u) => (
            <div className="entryRow" key={u.id}>
              <span>
                @{u.username} · {u.status} · {u.role}
              </span>
              {u.role !== "admin" &&
                ["suspended", "active"].includes(u.status) && (
                  <button
                    onClick={() =>
                      act(u.status === "active" ? "suspend" : "restore", u.id)
                    }
                  >
                    {u.status === "active" ? "Suspend" : "Restore"}
                  </button>
                )}
            </div>
          ))
        )}
        {page > 0 && <button onClick={() => change(page - 1)}>Previous</button>}
        {data?.users.length === 40 && (
          <button onClick={() => change(page + 1)}>Next</button>
        )}
      </section>
      <section className="panel">
        <h4>Open reports</h4>
        {data?.reports.length === 0 && <p>No open reports.</p>}
        {data?.reports.map((r) => (
          <div className="original" key={r.id}>
            <b>@{r.username}</b>
            <p>{r.reason}</p>
            <p>{r.body}</p>
            {r.images.map((id) => (
              <img
                key={id}
                src={media(id)}
                crossOrigin="use-credentials"
                alt="Reported content"
              />
            ))}
            <div className="row wrap">
              {r.post_id && (
                <button onClick={() => act("remove", r.id)}>Remove post</button>
              )}
              <button onClick={() => act("suspend", r.subject)}>Suspend</button>
              <button onClick={() => act("resolve", r.id)}>Resolve</button>
            </div>
          </div>
        ))}
      </section>
      {(["history", "audit"] as const).map((k) => (
        <details className="panel" key={k}>
          <summary>
            {k === "history" ? "Moderation history" : "Audit log"}
          </summary>
          {data?.[k].map((l, i) => (
            <div className="original" key={i}>
              <b>{l.event || l.action}</b> · {when(l.created_at)}
              <p>
                {l.actor || l.admin} {l.subject}
              </p>
            </div>
          ))}
        </details>
      ))}
    </>
  );
}
