import { useState } from "react";
import { useData, useAction, State, media, when, Badge } from "./common";
import { Link } from "react-router-dom";
import { base } from "./api";
import {
  ShieldCheck,
  BadgeCheck,
  Users,
  Flag,
  Files,
  History,
  Search,
  Trash2,
} from "lucide-react";
import "./admin.css";
type Log = {
  created_at: string;
  actor?: string;
  event?: string;
  admin?: string;
  action?: string;
  subject?: string;
};
type Dashboard = {
  stats: Record<string, number>;
  users: {
    name: string;
    verified: boolean;
    id: string;
    username: string;
    role: string;
    status: string;
  }[];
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

type Content = {
  id: string;
  username: string;
  created_at: string;
  images: string[];
  photo: boolean;
  post_id?: string;
  body: string;
};
const sections = {
  Members: Users,
  Content: Files,
  Reports: Flag,
  History: History,
};
type Tab = keyof typeof sections;
const kinds = { post: "Posts", comment: "Comments", story: "Stories" };
export function Admin() {
  const [tab, select] = useState<Tab>("Members");
  const [kind, filter] = useState<keyof typeof kinds>("post");
  const [q, set] = useState(""),
    [page, change] = useState(0);
  const query = "?q=" + encodeURIComponent(q) + "&offset=" + page * 40;
  const { data, error } = useData<Dashboard>(
    "/admin" + (tab === "Members" ? query : ""),
  );
  const content = useData<Content[]>(
    "/admin/content" + query + "&kind=" + kind,
    tab === "Content",
  );
  const { run, pending, notice } = useAction();
  function act(action: string, id: string, label: string) {
    if (confirm(label + "?")) run("/admin/" + action + "/" + id);
  }
  function reset() {
    set("");
    change(0);
  }
  const stats = data?.stats;
  const count = tab === "Members" ? data?.users.length : content.data?.length;
  return (
    <section className="adminBoard panel">
      <div className="adminHeading">
        <ShieldCheck />
        <h3>Administration</h3>
      </div>
      {stats && (
        <div className="adminStats">
          {Object.entries(stats).map(([label, total]) => (
            <div key={label}>
              <strong>{total.toLocaleString()}</strong>
              {label}
            </div>
          ))}
        </div>
      )}
      <nav aria-label="Administration" className="adminNav">
        {(Object.keys(sections) as Tab[]).map((t) => {
          const Icon = sections[t];
          return (
            <button
              key={t}
              aria-pressed={tab === t}
              onClick={() => {
                select(t);
                reset();
              }}
            >
              <Icon />
              {t}
            </button>
          );
        })}
      </nav>
      {notice}
      {(tab === "Members" || tab === "Content") && (
        <>
          {tab === "Content" && (
            <div className="row wrap">
              <strong>Public content</strong>
              {(Object.keys(kinds) as (keyof typeof kinds)[]).map((k) => (
                <button
                  key={k}
                  aria-pressed={k === kind}
                  onClick={() => {
                    filter(k);
                    reset();
                  }}
                >
                  {kinds[k]}
                </button>
              ))}
            </div>
          )}
          <form
            key={tab + kind}
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              set(String(new FormData(e.currentTarget).get("q")).trim());
              change(0);
            }}
          >
            <input
              name="q"
              aria-label="Search"
              placeholder={
                tab === "Members" ? "Name or @username" : "Text or @username"
              }
            />
            <button className="accent">
              <Search />
              Search
            </button>
          </form>
        </>
      )}
      {!data ? (
        <State error={error} />
      ) : (
        <>
          {tab === "Members" &&
            data.users.map((u) => (
              <div className="adminEntry" key={u.id}>
                <div>
                  <strong>
                    {u.name}
                    <Badge user={u} />
                  </strong>
                  <small>
                    @{u.username} · {u.role} · {u.status}
                  </small>
                </div>
                <div className="row wrap">
                  {(u.verified || u.status === "active") && (
                    <button
                      disabled={pending}
                      className="badgeAction"
                      onClick={() =>
                        act(
                          u.verified ? "unverify" : "verify",
                          u.id,
                          (u.verified
                            ? "Remove verified badge from @"
                            : "Give a verified badge to @") + u.username,
                        )
                      }
                    >
                      <BadgeCheck />
                      {u.verified ? "Remove badge" : "Verify"}
                    </button>
                  )}
                  {u.role !== "admin" &&
                    ["active", "suspended"].includes(u.status) && (
                      <button
                        disabled={pending}
                        onClick={() =>
                          act(
                            u.status === "active" ? "suspend" : "restore",
                            u.id,
                            (u.status === "active"
                              ? "Suspend @"
                              : "Restore @") + u.username,
                          )
                        }
                      >
                        {u.status === "active" ? "Suspend" : "Restore"}
                      </button>
                    )}
                </div>
              </div>
            ))}
          {tab === "Content" &&
            (!content.data ? (
              <State error={content.error} />
            ) : (
              content.data.map((c) => (
                <div className="adminContent" key={c.id}>
                  <b>@{c.username}</b> · {when(c.created_at)}
                  <p>{c.body}</p>
                  {c.photo && (
                    <img
                      src={base + "/stories/" + c.id + "/photo"}
                      loading="lazy"
                      crossOrigin="use-credentials"
                      alt="Story"
                    />
                  )}
                  {c.images.map((id) => (
                    <img
                      key={id}
                      src={media(id)}
                      loading="lazy"
                      crossOrigin="use-credentials"
                      alt="Attachment"
                    />
                  ))}
                  <div className="row spread">
                    {c.post_id && (
                      <Link to={"/post/" + c.post_id}>View post</Link>
                    )}
                    <button
                      disabled={pending}
                      className="danger"
                      onClick={() => {
                        if (
                          confirm(
                            "Remove this " +
                              kind +
                              (kind === "comment" ? " and its replies" : "") +
                              " by @" +
                              c.username +
                              "?",
                          )
                        )
                          run("/admin/content/" + kind + "/" + c.id, "DELETE");
                      }}
                    >
                      <Trash2 />
                      Remove {kind}
                    </button>
                  </div>
                </div>
              ))
            ))}
          {(tab === "Members" || tab === "Content") && (
            <>
              {count === 0 && <p>No results on this page.</p>}
              <div className="row spread">
                {page > 0 && (
                  <button onClick={() => change(page - 1)}>Previous</button>
                )}
                {count === 40 && (
                  <button onClick={() => change(page + 1)}>Next</button>
                )}
              </div>
            </>
          )}
          {tab === "Reports" && (
            <>
              {data.reports.length === 0 && <p>No open reports.</p>}
              {data.reports.map((r) => (
                <div className="adminContent" key={r.id}>
                  <b>@{r.username}</b>
                  <p>Reported for {r.reason}</p>
                  <p>{r.body}</p>
                  {r.images.map((id) => (
                    <img
                      key={id}
                      src={media(id)}
                      loading="lazy"
                      crossOrigin="use-credentials"
                      alt="Reported content"
                    />
                  ))}
                  <div className="row wrap">
                    {r.post_id && (
                      <button
                        disabled={pending}
                        onClick={() =>
                          act("remove", r.id, "Remove reported post")
                        }
                      >
                        Remove post
                      </button>
                    )}
                    <button
                      disabled={pending}
                      onClick={() =>
                        act("suspend", r.subject, "Suspend @" + r.username)
                      }
                    >
                      Suspend
                    </button>
                    <button
                      className="accent"
                      disabled={pending}
                      onClick={() => act("resolve", r.id, "Resolve report")}
                    >
                      Resolve
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}
          {tab === "History" &&
            (["history", "audit"] as const).map((k) => (
              <details key={k} open={k === "history"}>
                <summary>
                  {k === "history" ? "Moderation history" : "Audit log"}
                </summary>
                {data[k].length === 0 && <p>No events yet.</p>}
                {data[k].map((l, i) => (
                  <div className="adminContent" key={i}>
                    <b>{l.event || l.action}</b> · {when(l.created_at)}
                    <small>
                      {l.actor || l.admin} {l.subject && " → " + l.subject}
                    </small>
                  </div>
                ))}
              </details>
            ))}
        </>
      )}
    </section>
  );
}
