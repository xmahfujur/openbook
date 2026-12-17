import { SearchPage, FindPeople } from "./SearchPage";
import { Reels } from "./Reels";
import { Updates } from "./Signals";
import { Hub } from "./Hub";
import { Studio } from "./Studio";
import "./next.css";
import { tr } from "./translate";
import { readDraft, draftKey } from "./drafts";
import { PullRefresh } from "./Experience";
import { useDevice } from "./device";
import { flushSync } from "react-dom";
import { CreateContext, type Draft } from "./createContext";
import { Creation, Scheduled } from "./Creation";
import { useEffect, useState, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Routes,
  Route,
  Link,
  NavLink,
  useParams,
  useNavigate,
  useLocation,
  Navigate,
} from "react-router-dom";
import {
  House,
  Users,
  Bell,
  Settings,
  LogOut,
  Bookmark,
  Clapperboard,
  UserRoundPlus,
  Shield,
  Search,
  Plus,
  SquarePen,
  CirclePlus,
  Layers,
  X,
  PanelsTopLeft,
  MessageCircle,
} from "lucide-react";
import { Brand } from "./Auth";
import { ProfileSetup, InterestPrompt } from "./Setup";
import {
  State,
  By,
  Avatar,
  AccountContext,
  useData,
  type Account,
} from "./common";
import { People, ProfilePage, Notifications } from "./People";
import { SpaceBar, Spaces } from "./Spaces";
import { SettingsPage, logout } from "./Settings";
import { Feed } from "./Feed";
import { Stories, Sheet } from "./Stories";
import { base } from "./api";
import "./social.css";
import { DeviceAlerts } from "./DeviceAlerts";
import { CallLayer, OpenMessage, useMessages } from "./OpenMessage";

function Single() {
  return <Feed item={useParams().id} />;
}

function useSocialUpdates(signedIn: boolean, locationKey: string) {
  const client = useQueryClient();
  const saving = useDevice("saver") === "on";
  useEffect(() => {
    if (!signedIn || saving) return;
    let lastActivity = Date.now();
    function refresh() {
      if (
        document.hidden ||
        !navigator.onLine ||
        Date.now() - lastActivity > 120_000
      )
        return;
      // Only refresh mounted social views. Keep drafts, page position and
      // any current pagination or mutation-driven requests intact.
      void client.refetchQueries(
        {
          type: "active",
          fetchStatus: "idle",
          predicate: ({ queryKey: [path], state }) =>
            typeof path === "string" &&
            /^\/(spaces\/(preferences|questions|collab)|stories\?|feed\?|notifications\?|people\/|profile\/|posts\/)/.test(
              path,
            ) &&
            Date.now() - state.dataUpdatedAt > 5_000,
        },
        { cancelRefetch: false },
      );
    }
    function active() {
      const idle = Date.now() - lastActivity > 120_000;
      lastActivity = Date.now();
      if (idle) refresh();
    }
    const events = ["pointerdown", "keydown", "scroll", "visibilitychange"];
    events.forEach((event) => document.addEventListener(event, active));
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => {
      window.clearInterval(timer);
      events.forEach((event) => document.removeEventListener(event, active));
    };
  }, [client, signedIn, locationKey, saving]);
}

export function Social() {
  const saving = useDevice("saver") === "on";
  const { data: me, error } = useData<Account>("/me");
  const [menu, set] = useState(false);
  const [prompted, markPrompted] = useState<string>();
  const location = useLocation();
  const navigate = useNavigate();
  const [creating, create] = useState<{
    kind: "choose" | "post" | "story";
    draft?: Draft;
  }>();
  const picker = useRef<HTMLInputElement>(null);
  function launch(kind: "post" | "story", seed?: Draft) {
    // Mount the input inside the active dialog before the tap loses user activation.
    flushSync(() => {
      create({ kind, draft: seed });
    });
    if (
      !seed?.review &&
      (kind === "story" || !me || !readDraft(draftKey(me.person.id)).media)
    )
      picker.current?.click();
  }
  useEffect(() => {
    set(false);
    create(undefined);
  }, [location.key]);
  useSocialUpdates(!!me, location.key);
  const messaging = location.pathname.split("/")[1] === "messages";
  const { unread, live } = useMessages(me?.person.id);
  const { data: activity } = useData<number>("/notifications/unread", !!me);
  const alerts = Number(activity) || 0;
  useEffect(() => {
    const count = alerts + Number(unread);
    document.title = count ? "(" + count + ") OpenBook" : "OpenBook";
    if (navigator.setAppBadge)
      void (
        count ? navigator.setAppBadge(count) : navigator.clearAppBadge()
      ).catch(() => {});
    return () => {
      document.title = "OpenBook";
    };
  }, [alerts, unread]);
  if (!me)
    return (
      <div className="p-10">
        <State error={error} />
      </div>
    );
  if (me.setup_pending)
    return (
      <AccountContext.Provider value={me}>
        <ProfileSetup key={me.person.id} />
      </AccountContext.Provider>
    );
  if (
    me.has_interests === false &&
    prompted !== me.person.id &&
    !location.pathname.startsWith("/settings")
  ) {
    return <InterestPrompt done={() => markPrompted(me.person.id)} />;
  }
  return (
    <AccountContext.Provider value={me}>
      <CreateContext.Provider
        value={{
          post: (seed) => launch("post", seed),
          story: () => launch("story"),
        }}
      >
        <div className="social">
          <CallLayer />
          <Updates silent />
          <header>
            <div className="bar">
              <button
                className="newContent"
                aria-label={tr("Create")}
                onClick={() => create({ kind: "choose" })}
              >
                <Plus />
              </button>
              <Brand />
              <form
                action="/friends/discover"
                className="search"
                onSubmit={(e) => {
                  e.preventDefault();
                  navigate(
                    "/friends/discover?q=" +
                      encodeURIComponent(
                        String(new FormData(e.currentTarget).get("q") || ""),
                      ),
                  );
                }}
              >
                <Search />
                <input
                  aria-label={tr("Search people")}
                  placeholder={tr("Search people")}
                  name="q"
                />
              </form>
              <div className="row ml-auto">
                <NavLink aria-label={tr("Home")} to="/feed">
                  <House />
                </NavLink>
                <NavLink aria-label={tr("Friends")} to="/friends/friends">
                  <Users />
                </NavLink>
                <NavLink
                  className="messageLink"
                  aria-label={
                    unread
                      ? "OpenMessage, " + unread + tr(" unread")
                      : "OpenMessage"
                  }
                  to="/messages"
                >
                  <MessageCircle />
                  {unread > 0 && (
                    <span key={unread} className="messageCount">
                      {unread > 99 ? "99+" : unread}
                    </span>
                  )}
                </NavLink>
                <NavLink
                  className="messageLink alerts"
                  aria-label={
                    alerts
                      ? tr("Notifications, ") + alerts + tr(" unread")
                      : tr("Notifications")
                  }
                  to="/notifications"
                >
                  <Bell />
                  {alerts > 0 && (
                    <span key={alerts} className="messageCount">
                      {alerts > 99 ? "99+" : alerts}
                    </span>
                  )}
                </NavLink>
                <Link to={"/u/" + me.person.username}>
                  <Avatar user={me.person} />
                </Link>
              </div>
            </div>
          </header>
          <nav className="bottomBar" aria-label={tr("Mobile navigation")}>
            <NavLink to="/feed">
              <House />
              <span>{tr("Home")}</span>
            </NavLink>
            <NavLink to="/reels">
              <Clapperboard />
              <span>{tr("Reels")}</span>
            </NavLink>
            <NavLink to="/friends/received" aria-label={tr("Friend requests")}>
              <UserRoundPlus />
              <span>{tr("Requests")}</span>
            </NavLink>
            <NavLink
              to="/messages"
              aria-label={
                unread
                  ? tr("Messages, ") + unread + tr(" unread")
                  : tr("Messages")
              }
            >
              <span className="messageLink">
                <MessageCircle />
                {unread > 0 && (
                  <span key={unread} className="messageCount">
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </span>
              <span>{tr("Messages")}</span>
            </NavLink>
            <NavLink to="/search">
              <Search />
              <span>{tr("Search")}</span>
            </NavLink>
            <NavLink aria-label={tr("Profile")} to={"/u/" + me.person.username}>
              <Avatar user={me.person} />
              <span>{tr("Profile")}</span>
            </NavLink>
          </nav>
          {creating?.kind === "choose" && (
            <Sheet title={tr("Create")} close={() => create(undefined)}>
              <div className="createOptions">
                <button
                  onClick={() => {
                    create(undefined);
                    navigate("/reels?create=1");
                  }}
                >
                  <Clapperboard />
                  <span>
                    Reel<small>Share a vertical video</small>
                  </span>
                </button>
                <button onClick={() => launch("story")}>
                  <CirclePlus />
                  <span>
                    {tr("Story")}{" "}
                    <small>{tr("Share a moment for 24 hours")}</small>
                  </span>
                </button>
                <button onClick={() => launch("post")}>
                  <SquarePen />
                  <span>
                    {tr("Post")}{" "}
                    <small>{tr("Publish text or photos to your feed")}</small>
                  </span>
                </button>
              </div>
              <Scheduled />
            </Sheet>
          )}
          {(creating?.kind === "post" || creating?.kind === "story") && (
            <Creation
              story={creating?.kind === "story"}
              picker={picker}
              draft={creating.draft}
              close={() => create(undefined)}
            />
          )}
          <main
            className={
              messaging
                ? "columns messaging"
                : saving
                  ? "columns slimColumns"
                  : "columns"
            }
          >
            {menu && (
              <button
                className="menuShade"
                aria-label={tr("Dismiss menu")}
                onClick={() => set(false)}
              />
            )}
            <aside
              className={"side " + (menu ? "open" : "")}
              onClick={() => set(false)}
            >
              {menu && (
                <button className="ml-auto" aria-label={tr("Close menu")}>
                  <X />
                </button>
              )}
              <By user={me.person} />
              <nav>
                <NavLink to="/feed">
                  <House />
                  {tr("Home")}
                </NavLink>
                <NavLink to="/reels">
                  <Clapperboard />
                  OpenReels
                </NavLink>
                <NavLink className="mobileOnly" to="/friends/friends">
                  <Users />
                  {tr("Friends")}
                </NavLink>
                <NavLink className="mobileOnly" to="/messages">
                  <MessageCircle />
                  OpenMessage
                </NavLink>
                <NavLink to="/friends/received">
                  <PanelsTopLeft />
                  {tr("Friend requests")}
                </NavLink>
                <NavLink to="/open">
                  <Layers />
                  {tr("OpenBook spaces")}
                </NavLink>
                <NavLink to="/hub">
                  <Users />
                  Communities
                </NavLink>
                <NavLink to="/saved">
                  <Bookmark />
                  {tr("Saved posts")}
                </NavLink>
                <NavLink to="/notifications">
                  <Bell />
                  {tr("Notifications")}
                </NavLink>
                <NavLink to="/settings">
                  <Settings />
                  {tr("Settings")}
                </NavLink>
                {(me.role === "admin" || me.staff_role) && (
                  <a
                    href={new URL("/", base).href}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Shield />
                    {tr("Admin console")}
                  </a>
                )}
                <button onClick={logout}>
                  <LogOut />
                  {tr("Log out")}
                </button>
              </nav>
            </aside>
            <div
              className="center"
              key={
                location.pathname === "/search"
                  ? "/search"
                  : location.pathname + location.search
              }
            >
              {["/feed", "/discover", "/saved"].includes(location.pathname) && (
                <PullRefresh />
              )}
              <Routes>
                <Route
                  path="feed"
                  element={
                    <>
                      <Updates />
                      <Stories zone="home" />
                      <SpaceBar />
                      <Feed />
                    </>
                  }
                />
                <Route path="studio" element={<Studio />} />
                <Route path="hub/:kind?/:bid?" element={<Hub />} />
                <Route path="open/:tool?" element={<Spaces />} />
                <Route path="saved" element={<Feed kind="saved" />} />
                <Route
                  path="discover"
                  element={<Navigate to="/feed" replace />}
                />
                <Route path="reels" element={<Reels />} />
                <Route path="post/:id" element={<Single />} />
                <Route path="search" element={<SearchPage />} />
                <Route path="friends/discover" element={<FindPeople />} />
                <Route path="friends/:tab?" element={<People />} />
                <Route
                  path="notifications"
                  element={
                    <>
                      <Updates full />
                      <DeviceAlerts />
                      <Notifications />
                    </>
                  }
                />
                <Route
                  path="messages/:id?"
                  element={<OpenMessage live={live} />}
                />
                <Route
                  path="u/:name"
                  element={<ProfilePage openMenu={() => set(true)} />}
                />
                <Route path="settings/:part?" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/feed" replace />} />
              </Routes>
            </div>
            {!messaging && !saving && (
              <aside className="right">
                <People small kind="discover" />
                <Notifications small />
              </aside>
            )}
          </main>
        </div>
      </CreateContext.Provider>
    </AccountContext.Provider>
  );
}
