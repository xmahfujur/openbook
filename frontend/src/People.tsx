import { Showcase } from "./Studio";
import { locale } from "./device";
import { tr } from "./translate";
import { useState } from "react";
import {
  Link,
  NavLink,
  useParams,
  useSearchParams,
  useNavigate,
} from "react-router-dom";
import { MapPin, CalendarDays, Link2, Menu } from "lucide-react";
import {
  useMe,
  Badge,
  State,
  By,
  Report,
  when,
  useAction,
  useData,
  type Person,
} from "./common";
import { ProfilePhotos } from "./ProfilePhotos";
import { Feed } from "./Feed";
import { ProfileQuestions } from "./Questions";

type Profile = {
  person: Person;
  restricted: boolean;
  relation: string;
  following: boolean;
  canRequest: boolean;
  showFriends: boolean;
  friends?: number;
  followers: number;
  posts: number;
  bio: string;
  website: string;
  location: string;
  cover: string;
  accent?: string;
  profile_theme?: string;
  joined: string;
};
type Activity = {
  id: string;
  actor: Person;
  kind: string;
  post_id: string | null;
  read: boolean;
  created_at: string;
};

function Connect({ user, kind }: { user: Person; kind: string }) {
  const { run, notice } = useAction();
  const nav = useNavigate();
  const choices: Record<string, string[]> = {
    received: ["accept", "reject"],
    sent: ["cancel"],
    blocked: ["unblock"],
    friends: ["remove"],
    none: ["request"],
    following: ["unfollow"],
    follow: ["follow"],
    block: ["block"],
  };
  const labels: Record<string, string> = {
    accept: tr("Accept"),
    reject: tr("Decline"),
    cancel: tr("Cancel request"),
    remove: tr("Unfriend"),
    request: tr("Add friend"),
    follow: tr("Follow"),
    unfollow: tr("Unfollow"),
    block: tr("Block"),
    unblock: tr("Unblock"),
  };
  return (
    <>
      {kind !== "friends" &&
        ["none", "sent", "received"].includes(kind) &&
        !user.official && (
          <button
            onClick={() =>
              run(
                "/chat/direct/" + user.id + "?request=true",
                "POST",
                undefined,
                () => nav("/messages/" + user.id),
              )
            }
          >
            {tr("Message request")}
          </button>
        )}
      {kind === "friends" && (
        <Link to={"/messages/" + user.id}>{tr("Message")}</Link>
      )}
      {choices[kind]?.map((action) => (
        <button
          key={action}
          className={["request", "accept"].includes(action) ? "accent" : ""}
          onClick={() => {
            if (
              ["remove", "block"].includes(action) &&
              !confirm(labels[action] + " " + user.name + "?")
            )
              return;
            run(
              "/connections/" + user.id + "/" + action,
              "POST",
              undefined,
              () => {
                if (action === "block") nav("/friends/blocked");
              },
            );
          }}
        >
          {labels[action]}
        </button>
      ))}
      {notice}
    </>
  );
}

export function People({
  small = false,
  owner = "",
  kind: override,
}: {
  small?: boolean;
  owner?: string;
  kind?: string;
}) {
  const { tab } = useParams(),
    [params, setParams] = useSearchParams(),
    [page, set] = useState(0);
  const kind = override || tab || "friends";
  const q = params.get("q") || "";
  const { data, error } = useData<Person[]>(
    "/people/" +
      kind +
      "?q=" +
      encodeURIComponent(small ? "" : q) +
      "&username=" +
      owner +
      "&offset=" +
      page * 40,
  );
  const tabs: Record<string, string> = {
    friends: tr("My friends"),
    received: tr("Requests"),
    sent: tr("Sent"),
    following: tr("Following"),
    discover: tr("Find people"),
    blocked: tr("Blocked"),
  };
  return (
    <section className="panel">
      <div className="row spread">
        <h4>
          {small
            ? tr("People you may know")
            : owner
              ? tr("Friends")
              : tr("People")}
        </h4>
        {small && <Link to="/friends/discover">{tr("See all")}</Link>}
      </div>
      {!small && !owner && (
        <>
          <nav className="tabs">
            {Object.entries(tabs).map(([k, t]) => (
              <NavLink key={k} onClick={() => set(0)} to={"/friends/" + k}>
                {t}
              </NavLink>
            ))}
          </nav>
          {kind === "discover" && (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                set(0);
                setParams({
                  q: String(new FormData(e.currentTarget).get("q") || ""),
                });
              }}
            >
              <input
                name="q"
                defaultValue={q}
                placeholder={tr("Search by username")}
              />
              <button>{tr("Search")}</button>
            </form>
          )}
        </>
      )}
      {!data ? (
        <State error={error} />
      ) : data.length === 0 ? (
        <p>{tr("No members to show.")}</p>
      ) : (
        data.slice(0, small ? 4 : 40).map((u) => (
          <div key={u.id} className="entryRow">
            {kind === "blocked" ? (
              <span>
                {u.name} · @{u.username}
              </span>
            ) : (
              <By user={u} />
            )}
            {!small && !owner && (
              <div className="row wrap">
                {kind === "discover" ? (
                  <Link to={"/u/" + u.username}>{tr("View profile")}</Link>
                ) : (
                  <Connect user={u} kind={kind} />
                )}
              </div>
            )}
          </div>
        ))
      )}
      {!small && (
        <div className="row">
          {page > 0 && (
            <button onClick={() => set(page - 1)}>{tr("Previous")}</button>
          )}
          {data?.length === 40 && (
            <button onClick={() => set(page + 1)}>{tr("Next")}</button>
          )}
        </div>
      )}
    </section>
  );
}

export function ProfilePage({ openMenu }: { openMenu?: () => void }) {
  const [photos, setPhotos] = useState(false);
  const { name } = useParams(),
    me = useMe(),
    [list, set] = useState(false);
  const { data: p, error } = useData<Profile>("/profile/" + name);
  if (!p) return <State error={error} />;
  const mine = p.person.id === me.person.id;
  return (
    <>
      {mine && (
        <div className="profileTools">
          <strong>@{name}</strong>
          <Link to="/settings">{tr("Settings")}</Link>
          <button aria-label={tr("Menu")} onClick={openMenu}>
            <Menu />
          </button>
        </div>
      )}
      <section
        className="panel profile styledProfile"
        data-pattern={p.profile_theme}
        data-accent={p.accent}
      >
        <ProfilePhotos person={p.person} cover={p.cover} />
        <h3>
          {p.person.name}
          <Badge user={p.person} />
        </h3>
        <p>
          @{name}
          {p.person.official && " · Official OpenBook account"}
        </p>
        {p.restricted ? (
          <p>{tr("Profile details are private.")}</p>
        ) : (
          <>
            <p className="bodyText">{p.bio}</p>
            <div className="row wrap meta">
              {p.location && (
                <>
                  <MapPin />
                  {p.location}
                </>
              )}
              {p.website && (
                <a
                  href={p.website}
                  className="row"
                  target="_blank"
                  rel="noreferrer"
                >
                  <Link2 />
                  {tr("Website")}
                </a>
              )}
              <CalendarDays /> {tr("Joined")}{" "}
              {new Date(p.joined).toLocaleDateString(locale())}
            </div>
          </>
        )}
        <div className="row wrap">
          {p.showFriends && (
            <button onClick={() => set(!list)}>
              {p.friends} {tr("friends")}
            </button>
          )}
          {!p.restricted && (
            <>
              <span>
                {p.followers} {tr("followers")}
              </span>
              <span>
                {p.posts} {tr("posts")}
              </span>
            </>
          )}
        </div>
        <div className="row wrap">
          {mine ? (
            <Link to="/settings">{tr("Edit profile")}</Link>
          ) : (
            <>
              {(p.canRequest || p.relation !== "none") && (
                <Connect user={p.person} kind={p.relation} />
              )}
              <Connect
                user={p.person}
                kind={p.following ? "following" : "follow"}
              />
              <Connect user={p.person} kind="block" />
              <Report path={"user/" + p.person.id} />
            </>
          )}
        </div>
        <Showcase key={name} name={p.person.username} mine={mine} />
      </section>
      {!p.restricted && !p.person.official && (
        <ProfileQuestions uid={p.person.id} mine={mine} />
      )}
      {list && p.showFriends && <People owner={name} kind="friends" />}
      <div className="row panel photoTabs">
        <button
          aria-pressed={!photos}
          className={!photos ? "selected" : ""}
          onClick={() => setPhotos(false)}
        >
          {tr("Posts")}
        </button>
        <button
          aria-pressed={photos}
          className={photos ? "selected" : ""}
          onClick={() => setPhotos(true)}
        >
          {tr("Photos")}
        </button>
      </div>
      <Feed author={p.person.id} photosOnly={photos} />
    </>
  );
}

export function Notifications({ small = false }: { small?: boolean }) {
  const [page, set] = useState(0);
  const { data, error } = useData<Activity[]>(
      "/notifications?offset=" + page * 40,
    ),
    { run, notice } = useAction();
  return (
    <section className="panel">
      <div className="row spread">
        <h4>{small ? tr("Recent activity") : tr("Notifications")}</h4>
        {small ? (
          <Link to="/notifications">{tr("See all")}</Link>
        ) : (
          <button onClick={() => run("/notifications/read")}>
            {tr("Mark all read")}
          </button>
        )}
      </div>
      {notice}
      {!data ? (
        <State error={error} />
      ) : !data.length ? (
        <p>{tr("You’re all caught up.")}</p>
      ) : (
        data.slice(0, small ? 4 : 40).map((n) => (
          <div key={n.id} className={"entryRow " + (!n.read ? "unread" : "")}>
            <Link
              to={n.post_id ? "/post/" + n.post_id : "/u/" + n.actor.username}
              onClick={() => {
                if (!n.read) run("/notifications/read?item=" + n.id);
              }}
            >
              {n.actor.name}
              <Badge user={n.actor} /> {tr(n.kind)}
              <small>{when(n.created_at)}</small>
            </Link>
            {!small && !n.read && (
              <button onClick={() => run("/notifications/read?item=" + n.id)}>
                {tr("Mark read")}
              </button>
            )}
          </div>
        ))
      )}
      {!small && (
        <>
          {page > 0 && (
            <button onClick={() => set(page - 1)}>{tr("Previous")}</button>
          )}
          {data?.length === 40 && (
            <button onClick={() => set(page + 1)}>{tr("Next")}</button>
          )}
        </>
      )}
    </section>
  );
}
