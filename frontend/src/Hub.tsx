import { useState, type FormEvent } from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import { api, cache } from "./api";
import { useData, useAction, useMe, media, State, when } from "./common";
import { usePhotos } from "./Photos";
import { OpenLive } from "./OpenLive";
import type { Editor } from "./Studio";
import {
  Users,
  Store,
  CalendarDays,
  Radio,
  ShoppingBag,
  Briefcase,
  ChartNoAxesCombined,
  Megaphone,
  ArrowLeft,
  Plus,
  MapPin,
  Lock,
  ArrowUpRight,
  Search,
} from "lucide-react";
const areas = [
  [
    "groups",
    "OpenGroups",
    "Meet over shared interests",
    Users,
    "Create group",
    "Join group",
    "Members",
  ],
  [
    "pages",
    "OpenPages",
    "Follow businesses and organizations",
    Store,
    "Create page",
    "Follow page",
    "Followers",
  ],
  [
    "market",
    "OpenMarket",
    "Buy and sell in your area",
    ShoppingBag,
    "List an item",
    "I'm interested",
    "Interested people",
  ],
  [
    "events",
    "OpenEvents",
    "Plan your next gathering",
    CalendarDays,
    "Plan event",
    "Going",
    "Guests",
  ],
  [
    "jobs",
    "OpenJobs",
    "Find work and connect",
    Briefcase,
    "Post a job",
    "Apply with profile",
    "Applicants",
  ],
  [
    "live",
    "OpenLive",
    "Broadcast to a small audience",
    Radio,
    "Create live room",
    "Follow",
    "Followers",
  ],
  [
    "creators",
    "OpenCreators",
    "Understand your audience",
    ChartNoAxesCombined,
    "",
    "",
    "",
  ],
  [
    "ads",
    "OpenAds",
    "Promote a public post",
    Megaphone,
    "New campaign",
    "",
    "",
  ],
] as const;
type Area = (typeof areas)[number];
type Listing = {
  id: string;
  kind: string;
  title: string;
  area: string;
  role: string;
  owner: string;
  state: string;
  details?: string;
  image?: string;
  link?: string;
  price?: number;
  starts?: string;
  private: boolean;
  post_id?: string;
  reach?: number;
  clicks?: number;
  members?: { name: string; state: string }[];
  entries?: { by: string; id: string; body: string; at: string }[];
};
const path = (b: Listing) => "/hub/" + b.kind + "/" + b.id;
export function Hub() {
  const { kind, bid } = useParams();
  const area = areas.find((a) => a[0] === kind);
  if (!area)
    return (
      <section className="panel obStack">
        <h3>Communities & business</h3>
        <div className="obGrid">
          {areas.map(([k, title, line, Icon]) => (
            <Link key={k} to={"/hub/" + k}>
              <i>
                <Icon />
              </i>
              <strong>{title}</strong>
              <small>{line}</small>
            </Link>
          ))}
        </div>
      </section>
    );
  const Icon = area[3];
  return (
    <div className="obStack" key={kind + String(bid)}>
      <section className="panel obStack">
        <Link to={bid ? "/hub/" + kind : "/hub"}>
          <ArrowLeft /> {bid ? area[1] : "Communities"}
        </Link>
        <h3>
          <Icon /> {area[1]}
        </h3>
        <p>{area[2]}</p>
      </section>
      {kind === "creators" ? (
        <Analytics />
      ) : bid === "new" ? (
        <Create area={area} />
      ) : bid ? (
        <Detail id={bid} area={area} />
      ) : (
        <Directory area={area} />
      )}
    </div>
  );
}
function Analytics() {
  const { data, error } = useData<
    {
      id: string;
      body: string;
      reach: number;
      reactions: number;
      comments: number;
    }[]
  >("/hub/analytics");
  if (!data) return <State error={error} />;
  return (
    <section className="panel obStack">
      <h4>Your last 30 posts</h4>
      <small>
        Reach counts unique members who allow view measurement. It begins with
        this release.
      </small>
      <div className="obStats">
        {(["reach", "reactions", "comments"] as const).map((k) => (
          <div key={k}>
            <strong>{data.reduce((sum, r) => sum + r[k], 0)}</strong>
            <small>{k === "reach" ? "Post views" : k}</small>
          </div>
        ))}
      </div>
      {data.map((p) => (
        <Link className="obBox" key={p.id} to={"/post/" + p.id}>
          {p.body || "Photo or share"}
          <small>
            {p.reach} reached · {p.reactions} reactions · {p.comments} comments
          </small>
        </Link>
      ))}
      <h4>Creator support</h4>
      <p>
        Add an external tip or membership link to your profile. Your chosen
        provider handles payments.
      </p>
      <Link to="/studio">
        Set up support <ArrowUpRight />
      </Link>
    </section>
  );
}
function Facts({ b }: { b: Listing }) {
  return (
    <>
      {b.image && <img className="obFull" src={media(b.image)} alt={b.title} />}
      <h4>
        {b.private && <Lock />} {b.title}
      </h4>
      <div className="row wrap">
        <small>@{b.owner}</small>
        {b.area && (
          <small>
            <MapPin /> {b.area}
          </small>
        )}
        {b.price != null && <strong>৳{b.price.toLocaleString()}</strong>}
        {b.starts && (
          <small>
            {b.kind === "ads" ? "Ends " : ""}
            {when(b.starts)}
          </small>
        )}
        {b.kind === "ads" && (
          <span className="obTag">
            {b.starts && Date.parse(b.starts) < Date.now() ? "Ended" : b.state}
          </span>
        )}
      </div>
    </>
  );
}
function Directory({ area }: { area: Area }) {
  const [q, enter] = useState(""),
    [search, filter] = useState(""),
    [mine, set] = useState(false),
    [joined, showJoined] = useState(false),
    [offset, page] = useState(0);
  const { data, error } = useData<Listing[]>(
    "/hub?kind=" +
      area[0] +
      "&mine=" +
      mine +
      "&joined=" +
      joined +
      "&q=" +
      encodeURIComponent(search) +
      "&offset=" +
      offset,
  );
  return (
    <>
      <section className="panel obStack">
        <div className="row spread">
          <Link className="obCta" to="new">
            <Plus /> {area[4]}
          </Link>
          {area[0] !== "ads" && (
            <button
              aria-pressed={mine}
              onClick={() => {
                set(!mine);
                showJoined(false);
                page(0);
              }}
            >
              {mine ? "Show all" : "My listings"}
            </button>
          )}
        </div>
        {!["ads", "live"].includes(area[0]) && (
          <button
            aria-pressed={joined}
            onClick={() => {
              showJoined(!joined);
              set(false);
              page(0);
            }}
          >
            {joined
              ? "View all listings"
              : (
                  {
                    groups: "Groups I joined",
                    pages: "Pages I follow",
                    market: "My interests",
                    events: "Invitations & RSVPs",
                    jobs: "My applications",
                  } as Record<string, string>
                )[area[0]]}
          </button>
        )}
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            page(0);
            filter(q);
          }}
        >
          <input
            type="search"
            aria-label="Search listings"
            placeholder="Search by name or location"
            value={q}
            onChange={(e) => enter(e.target.value)}
          />
          <button aria-label="Search listings">
            <Search />
          </button>
        </form>
      </section>
      {!data ? (
        <State error={error} />
      ) : !data.length ? (
        <div className="panel empty">No listings here yet.</div>
      ) : (
        data.map((b) => (
          <Link key={b.id} className="panel obStack obListing" to={path(b)}>
            <Facts b={b} />
            <p>
              {b.details?.slice(0, 160) ||
                (b.private ? "Request membership to view this group." : "")}
            </p>
            <strong>
              View details <ArrowUpRight />
            </strong>
          </Link>
        ))
      )}
      <div className="row">
        {!!offset && (
          <button onClick={() => page(offset - 16)}>Previous</button>
        )}
        {data?.length === 16 && (
          <button onClick={() => page(offset + 16)}>Next</button>
        )}
      </div>
    </>
  );
}
function Create({ area }: { area: Area }) {
  const kind = area[0],
    ad = kind === "ads",
    live = kind === "live";
  const photos = usePhotos(),
    [closed, hide] = useState(false);
  const { data } = useData<Editor>("/studio", ad);
  const [error, warn] = useState(""),
    [busy, lock] = useState(false);
  const nav = useNavigate();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const d = Object.fromEntries(new FormData(e.currentTarget)) as Record<
      string,
      string
    >;
    lock(true);
    warn("");
    try {
      const image =
        !closed && photos.photos.length ? (await photos.upload())[0] : null;
      const r = await api<{ id: string }>("/hub", "POST", {
        kind,
        title: d.title,
        details: d.details || "",
        area: d.area || "",
        link: d.link || null,
        price: d.price ? Number(d.price) : null,
        starts: d.starts ? new Date(d.starts).toISOString() : null,
        private: closed,
        image,
        post_id: d.post || null,
      });
      void cache.invalidateQueries({
        predicate: (q) => String(q.queryKey[0]).startsWith("/hub"),
      });
      nav("/hub/" + kind + "/" + r.id, { replace: true });
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <form className="panel obStack" onSubmit={submit}>
      <h4>{area[4]}</h4>
      <label>
        Title
        <input name="title" required minLength={2} maxLength={100} />
      </label>
      {kind === "groups" && (
        <label className="obCheck">
          <input
            type="checkbox"
            checked={closed}
            onChange={(e) => hide(e.target.checked)}
          />{" "}
          Private · approve each member
        </label>
      )}
      {ad ? (
        <>
          <label>
            Public original post
            <select required name="post">
              <option value="">Choose a public post</option>
              {data?.posts.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.body || when(p.date)}
                </option>
              ))}
            </select>
          </label>
          <small>
            Publisher approval is required. This pilot has no charge and no
            guaranteed placement.
          </small>
        </>
      ) : (
        <>
          <label>
            Description
            <textarea name="details" required={!live} maxLength={1800} />
          </label>
          <label>
            Location
            <input name="area" maxLength={100} required={kind === "market"} />
          </label>
        </>
      )}
      {kind === "market" && (
        <label>
          Price in taka
          <input type="number" name="price" min="0" required />
        </label>
      )}
      {(ad || kind === "events") && (
        <label>
          {ad ? "End date" : "Start time"}
          <input name="starts" type="datetime-local" required />
        </label>
      )}
      {!live && !closed && (
        <label>
          {ad ? "Campaign destination" : "Website or contact link"}
          <input name="link" type="url" required={ad} />
        </label>
      )}
      {!ad && !live && !closed && (
        <>
          {photos.pick(busy, "Add cover photo")}
          {photos.tray(busy)}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="accent" disabled={busy || photos.preparing}>
        {busy ? "Saving…" : area[4]}
      </button>
    </form>
  );
}
function Detail({ id, area }: { id: string; area: Area }) {
  const { data: b, error } = useData<Listing>("/hub/" + id);
  const { person } = useMe(),
    { run, notice, pending } = useAction();
  const nav = useNavigate();
  const [text, set] = useState("");
  if (!b) return <State error={error} />;
  if (b.kind !== area[0]) return <Link to={path(b)}>Open listing</Link>;
  const owner = b.role === "owner",
    ad = b.kind === "ads";
  const act = (action: string, name = "", body = "") =>
    run("/hub/" + id + "/action", "POST", { action, name, text: body }, () => {
      if (action === "publish") set("");
      if (action === "close") nav("/hub/" + area[0], { replace: true });
    });
  return (
    <>
      <section className="panel obStack">
        <Facts b={b} />
        <p className="bodyText">{b.details}</p>
        <div className="row wrap">
          <Link to={"/u/" + b.owner}>
            @{b.owner} <ArrowUpRight />
          </Link>
          {b.link && (
            <a target="_blank" rel="noopener noreferrer nofollow" href={b.link}>
              {new URL(b.link).hostname}
              <ArrowUpRight />
            </a>
          )}
          {b.post_id && <Link to={"/post/" + b.post_id}>View post</Link>}
        </div>
        {ad && (
          <>
            <div className="obStats">
              <div>
                <strong>{b.reach}</strong>
                <small>Unique impressions</small>
              </div>
              <div>
                <strong>{b.clicks}</strong>
                <small>Unique clicks</small>
              </div>
            </div>
            {["active", "paused"].includes(b.state) && (
              <button
                disabled={pending}
                onClick={() => act(b.state === "paused" ? "resume" : "pause")}
              >
                {b.state === "paused"
                  ? "Resubmit for review"
                  : "Pause campaign"}
              </button>
            )}
          </>
        )}
        {!owner && b.kind !== "live" && (
          <button
            className="accent"
            disabled={pending}
            onClick={() =>
              act(["joined", "pending"].includes(b.role) ? "leave" : "join")
            }
          >
            {b.role === "pending"
              ? "Cancel join request"
              : b.role === "joined"
                ? (
                    {
                      groups: "Leave group",
                      jobs: "Withdraw application",
                      events: "Cancel attendance",
                      market: "Withdraw interest",
                      pages: "Unfollow",
                    } as Record<string, string>
                  )[b.kind]
                : b.private
                  ? "Request to join"
                  : area[5]}
          </button>
        )}
        {b.kind === "live" && <OpenLive id={id} owner={b.owner} host={owner} />}
        {owner && b.kind === "events" && (
          <button
            onClick={() => {
              const n = prompt("Friend's username")?.replace(/^@/, "");
              if (n) act("invite", n);
            }}
          >
            Invite a friend
          </button>
        )}
        {owner && !ad && b.kind !== "live" && (
          <details>
            <summary>
              {area[6]} · {b.members?.length}
            </summary>
            {b.members?.map((m) => (
              <div key={m.name} className="row wrap">
                <Link to={"/u/" + m.name}>@{m.name}</Link>
                <small>{m.state}</small>
                {m.state === "pending" && (
                  <button onClick={() => act("approve", m.name)}>
                    Approve
                  </button>
                )}
                <button onClick={() => act("remove", m.name)}>Remove</button>
              </div>
            ))}
          </details>
        )}
        {owner && (
          <button
            className="danger"
            disabled={pending}
            onClick={() =>
              confirm("Delete this listing and its updates?") && act("close")
            }
          >
            Delete listing
          </button>
        )}
        {notice}
      </section>
      {!ad && (owner || (b.kind === "groups" && b.role === "joined")) && (
        <section className="panel obStack">
          <label>
            Share an update
            <textarea
              value={text}
              onChange={(e) => set(e.target.value)}
              maxLength={1500}
            />
          </label>
          <button
            disabled={!text.trim() || pending}
            onClick={() => act("publish", "", text)}
          >
            Publish
          </button>
        </section>
      )}
      {b.entries?.map((x) => (
        <section key={x.id} className="panel obStack">
          <div className="row spread">
            <Link to={"/u/" + x.by}>@{x.by}</Link>
            <small>{when(x.at)}</small>
          </div>
          <p>{x.body}</p>
          {(owner || x.by === person.username) && (
            <button
              onClick={() =>
                confirm("Delete update?") && act("delete", "", x.id)
              }
            >
              Delete
            </button>
          )}
        </section>
      ))}
    </>
  );
}
