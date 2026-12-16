import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  Activity,
  Orbit,
  Images,
  Sun,
  MessageCircleQuestion,
  LockKeyhole,
  UsersRound,
  SlidersHorizontal,
  ChevronRight,
  LayoutGrid,
  MapPin,
  CalendarDays,
} from "lucide-react";
import {
  State,
  useAction,
  useData,
  useMe,
  media,
  when,
  Avatar,
  type Person,
} from "./common";
import { Circles } from "./Circles";
import { QuestionsPanel } from "./Questions";
import { Vault } from "./Vault";

const tools = [
  {
    slug: "pulse",
    icon: Activity,
    name: "OpenPulse",
    line: "What’s trending this week",
  },
  {
    slug: "circles",
    icon: Orbit,
    name: "OpenCircles",
    line: "Private groups of friends",
  },
  {
    slug: "memories",
    icon: Images,
    name: "OpenMemories",
    line: "Your month and year in posts",
  },
  {
    slug: "mood",
    icon: Sun,
    name: "OpenMood",
    line: "A different mix for today",
  },
  {
    slug: "questions",
    icon: MessageCircleQuestion,
    name: "OpenAnonymous",
    line: "Questions and answers",
  },
  {
    slug: "vault",
    icon: LockKeyhole,
    name: "OpenVault",
    line: "Encrypted photos and notes",
  },
  {
    slug: "collab",
    icon: UsersRound,
    name: "OpenCollab",
    line: "Invites and shared posts",
  },
  {
    slug: "control",
    icon: SlidersHorizontal,
    name: "Feed Control",
    line: "Fine-tune your Home feed",
  },
];
type Prefs = {
  mix: { friends: number; creators: number; recommended: number };
  mood: string;
  until?: string;
  invites: number;
  inbox: number;
};
const prefPath = "/spaces/preferences";
export function SpaceBar() {
  const { data } = useData<Prefs>(prefPath);
  const count = (data?.invites || 0) + (data?.inbox || 0);
  return (
    <nav className="spaceBar" aria-label="OpenBook spaces">
      <Link to="/open/pulse">
        <Activity />
        Pulse
      </Link>
      <Link to="/open/mood">
        <Sun />
        {data?.mood && data.mood !== "normal" ? data.mood : "Mood"}
      </Link>
      <Link to="/open/circles">
        <Orbit />
        Circles
      </Link>
      <Link to="/open">
        <LayoutGrid />
        Spaces{count > 0 && <b>{count}</b>}
      </Link>
    </nav>
  );
}
export function Spaces() {
  const { tool } = useParams();
  const current = tools.find((t) => t.slug === tool);
  const { data } = useData<Prefs>(prefPath);
  if (!current)
    return (
      <section className="panel openSpace">
        <h3>OpenBook spaces</h3>
        <div className="spaceGrid">
          {tools.map((t) => {
            const count =
              t.slug === "questions"
                ? data?.inbox
                : t.slug === "collab"
                  ? data?.invites
                  : 0;
            return (
              <Link to={"/open/" + t.slug} key={t.slug}>
                <span className={"spaceIcon " + t.slug}>
                  <t.icon />
                </span>
                <strong>
                  {t.name} {count ? <em>{count}</em> : null}
                </strong>
                <small>{t.line}</small>
              </Link>
            );
          })}
        </div>
      </section>
    );
  return (
    <section className="panel openSpace">
      <Link className="crumbSpace" to="/open">
        Spaces <ChevronRight /> {current.name}
      </Link>
      <div className="row">
        <span className={"spaceIcon " + current.slug}>
          <current.icon />
        </span>
        <h3>{current.name}</h3>
      </div>
      {tool === "pulse" && <Pulse />}
      {tool === "memories" && <Memories />}
      {tool === "circles" && <Circles />}
      {tool === "collab" && <Collabs />}
      {tool === "questions" && <QuestionsPanel />}
      {tool === "vault" && <Vault />}
      {(tool === "control" || tool === "mood") && (
        <Preferences mood={tool === "mood"} />
      )}
    </section>
  );
}
const moods = [
  ["normal", "Balanced", "Your usual feed"],
  ["calm", "Calm", "Nature, books and photography"],
  ["curious", "Curious", "Technology, science and education"],
  ["creative", "Creative", "Design, music, photography and fashion"],
  ["energized", "Energized", "Sports, fitness and travel"],
  ["playful", "Playful", "Games, movies, music and food"],
];
function Preferences({ mood }: { mood: boolean }) {
  const { data, error } = useData<Prefs>(prefPath);
  const { run, pending, notice } = useAction();
  const [mix, set] = useState<Prefs["mix"]>();
  const [saved, show] = useState(false);
  if (!data?.mix) return <State error={error} />;
  const weights = mix || data.mix;
  return (
    <>
      {mood ? (
        <>
          <p>
            Pick a mood for the next 24 hours. We’ll move matching topics higher
            in Home and Discover.
          </p>
          {moods.map(([id, name, desc]) => (
            <button
              className="moodChoice"
              key={id}
              disabled={pending}
              aria-pressed={id === data.mood}
              onClick={() =>
                run(prefPath, "PUT", { mood: id }, () => show(true))
              }
            >
              <span>
                <b>{name}</b>
                <small>{desc}</small>
              </span>
              <i />
            </button>
          ))}
          {data.until && (
            <small>Returns to Balanced on {when(data.until)}.</small>
          )}
          <Link to="/open/control">Adjust feed sources</Link>
        </>
      ) : (
        <>
          <p>
            Set how much weight each source gets in Home. Zero hides that
            source. The sliders set priorities. Your own posts and sponsored
            placements are separate.
          </p>
          {(["friends", "creators", "recommended"] as const).map((k) => (
            <label className="rangeLabel" key={k}>
              <div className="row spread">
                <b>
                  {
                    {
                      friends: "Friends",
                      creators: "Creators you follow",
                      recommended: "Recommended public posts",
                    }[k]
                  }
                </b>
                <output>{weights[k] || "Off"}</output>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={weights[k]}
                onChange={(e) => {
                  set({ ...weights, [k]: Number(e.target.value) });
                  show(false);
                }}
              />
            </label>
          ))}
          <div className="row wrap">
            <button
              className="accent"
              disabled={pending}
              onClick={() =>
                run(prefPath, "PUT", { mix: weights }, () => show(true))
              }
            >
              Save feed
            </button>
            <button
              onClick={() => {
                set({ friends: 50, creators: 50, recommended: 0 });
                show(false);
              }}
            >
              Reset sliders
            </button>
          </div>
          <Link to="/settings/interests">Change interests</Link>
        </>
      )}
      {notice}
      {saved && (
        <Link to="/feed" role="status">
          Saved · View Home
        </Link>
      )}
    </>
  );
}

type Summary = {
  id: string;
  author: Person;
  body: string;
  created_at: string;
  photo?: string;
};
type Trending = {
  items: Summary[];
  location: boolean;
  topics: [string, number][];
};
function Cards({ items }: { items: Summary[] }) {
  return (
    <div className="spaceCards">
      {items.map((p) => (
        <Link key={p.id} to={"/post/" + p.id}>
          {p.photo ? (
            <img
              loading="lazy"
              crossOrigin="use-credentials"
              src={media(p.photo)}
              alt="Post photo"
            />
          ) : (
            <div className="excerpt">
              {p.body.slice(0, 120) || "Shared post"}
            </div>
          )}
          <div>
            <b>{p.author.name}</b>
            <small>{when(p.created_at)}</small>
          </div>
        </Link>
      ))}
    </div>
  );
}
function Pulse() {
  const [local, near] = useState(false),
    [photos, pictures] = useState(false),
    [topic, filter] = useState("");
  const { data, error } = useData<Trending>(
    "/spaces/pulse?local=" +
      local +
      "&photos=" +
      photos +
      "&topic=" +
      encodeURIComponent(topic),
  );
  return (
    <>
      <p>
        Popular public posts from the past week, ranked by recent activity.
        Nearby uses the city in your profile location.
      </p>
      <div className="row wrap">
        <button
          aria-pressed={local}
          onClick={() => {
            near(!local);
            filter("");
          }}
        >
          <MapPin />
          Nearby
        </button>
        <button
          aria-pressed={photos}
          onClick={() => {
            pictures(!photos);
            filter("");
          }}
        >
          <Images />
          Photos
        </button>
      </div>
      {!data ? (
        <State error={error} />
      ) : local && !data.location ? (
        <Link to="/settings">
          Add a profile location, such as Dhaka, Bangladesh
        </Link>
      ) : (
        <>
          <div className="row wrap spaceTopics">
            {!!topic && <button onClick={() => filter("")}>All topics</button>}
            {data.topics.map(([t, n]) => (
              <button
                key={t}
                aria-pressed={t === topic}
                onClick={() => filter(t === topic ? "" : t)}
              >
                {t} · {n}
              </button>
            ))}
          </div>
          {!data.items.length ? (
            <p>No matching posts this week.</p>
          ) : (
            <Cards items={data.items} />
          )}
        </>
      )}
    </>
  );
}
function Memories() {
  const { data, error } =
    useData<{ period: string; total: number }[]>("/spaces/memories");
  const [period, select] = useState("");
  const [year, month] = (period || data?.[0]?.period.slice(0, 4) || "").split(
    "-",
  );
  const [offset, move] = useState(0);
  const entries = useData<Summary[]>(
    "/spaces/memories?year=" +
      year +
      (month ? "&month=" + Number(month) : "") +
      "&offset=" +
      offset,
    !!year,
  );
  if (!data) return <State error={error} />;
  const years = [...new Set(data.map((r) => r.period.slice(0, 4)))];
  const selected = year || years[0];
  function pick(s: string) {
    select(s);
    move(0);
  }
  return (
    <>
      <p>
        Browse your published posts by month or year. This collection is just
        for you. Each post keeps its original audience.
      </p>
      {!data.length ? (
        <small>Your first post will start a collection.</small>
      ) : (
        <>
          <div className="row wrap">
            {years.map((y) => (
              <button
                key={y}
                aria-pressed={selected === y && !month}
                onClick={() => pick(y)}
              >
                <CalendarDays />
                {y}
              </button>
            ))}
          </div>
          <div className="row wrap spaceTopics">
            {data
              .filter((r) => r.period.startsWith(selected))
              .map((r) => (
                <button
                  key={r.period}
                  aria-pressed={r.period === period}
                  onClick={() => pick(r.period)}
                >
                  {new Date(r.period + "-01T00:00Z").toLocaleDateString(
                    undefined,
                    { month: "long", timeZone: "UTC" },
                  )}{" "}
                  · {r.total}
                </button>
              ))}
          </div>
          {!entries.data ? (
            <State error={entries.error} />
          ) : (
            <>
              <Cards items={entries.data} />
              <Pager
                offset={offset}
                move={move}
                size={24}
                length={entries.data.length}
              />
            </>
          )}
        </>
      )}
    </>
  );
}
function Pager({
  offset,
  move,
  size,
  length,
}: {
  offset: number;
  move: (v: number) => void;
  size: number;
  length: number;
}) {
  return (
    <div className="row">
      {offset > 0 && (
        <button onClick={() => move(offset - size)}>Previous</button>
      )}
      {length === size && (
        <button onClick={() => move(offset + size)}>Next page</button>
      )}
    </div>
  );
}

type Collab = {
  post: string;
  author: Person;
  guest: Person;
  accepted: boolean;
  body: string;
};
function Collabs() {
  const [offset, move] = useState(0);
  const me = useMe();
  const { data, error } = useData<Collab[]>("/spaces/collab?offset=" + offset);
  const { pending, notice, run } = useAction();
  return (
    <>
      <p>
        Invite friends from Post settings when publishing a public post.
        Accepted posts appear on both profiles. Collaborators can edit the
        caption. The original author controls photos, audience and deletion.
      </p>
      {notice}
      {!data ? (
        <State error={error} />
      ) : (
        <>
          {!data.length && <small>No collaborations yet.</small>}
          {data.map((c) => {
            const own = c.author.id === me.person.id;
            const partner = own ? c.guest : c.author;
            const send = (action: string, body?: string) =>
              run("/spaces/collab/" + c.post + "/" + c.guest.id, "PUT", {
                action,
                body,
              });
            return (
              <article key={c.post + c.guest.id} className="spaceEntry">
                <div className="row">
                  <Avatar user={partner} />
                  <div>
                    <b>{partner.name}</b>
                    <small>
                      {c.accepted
                        ? "Co-author"
                        : own
                          ? "Invitation sent"
                          : "Invited you"}
                    </small>
                  </div>
                </div>
                <p>{c.body}</p>
                <Link to={"/post/" + c.post}>View post</Link>
                {!own && c.accepted && (
                  <form
                    className="spaceForm"
                    onSubmit={(e) => {
                      e.preventDefault();
                      send(
                        "edit",
                        String(new FormData(e.currentTarget).get("body")),
                      );
                    }}
                  >
                    <textarea
                      key={c.body}
                      name="body"
                      maxLength={5000}
                      aria-label="Shared caption"
                      defaultValue={c.body}
                    />
                    <button className="accent" disabled={pending}>
                      Update caption
                    </button>
                  </form>
                )}
                <div className="row wrap">
                  {!own && !c.accepted && (
                    <button
                      disabled={pending}
                      className="accent"
                      onClick={() => send("accept")}
                    >
                      Accept invitation
                    </button>
                  )}
                  <button
                    disabled={pending}
                    onClick={() => {
                      if (
                        confirm(
                          "End this collaboration? The original author keeps the post.",
                        )
                      )
                        send("leave");
                    }}
                  >
                    {own
                      ? c.accepted
                        ? "Remove collaborator"
                        : "Cancel invitation"
                      : c.accepted
                        ? "Leave"
                        : "Decline"}
                  </button>
                </div>
              </article>
            );
          })}
          <Pager length={data.length} size={30} offset={offset} move={move} />
        </>
      )}
    </>
  );
}
