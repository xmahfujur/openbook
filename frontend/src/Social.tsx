import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Routes,
  Route,
  Link,
  NavLink,
  useParams,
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
  Compass,
  Shield,
  Search,
  Menu,
  PanelsTopLeft,
  MessageCircle,
} from "lucide-react";
import { Brand } from "./Auth";
import {
  State,
  By,
  Avatar,
  AccountContext,
  useData,
  type Account,
} from "./common";
import { People, ProfilePage, Notifications } from "./People";
import { SettingsPage, logout } from "./Settings";
import { Feed } from "./Feed";
import { Admin } from "./Admin";
import "./social.css";
import { DeviceAlerts } from "./DeviceAlerts";
import { OpenMessage, useMessages } from "./OpenMessage";

function Single() {
  return <Feed item={useParams().id} />;
}

function useSocialUpdates(signedIn: boolean, locationKey: string) {
  const client = useQueryClient();
  useEffect(() => {
    if (!signedIn) return;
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
            /^\/(feed\?|notifications\?|people\/|profile\/|posts\/)/.test(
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
  }, [client, signedIn, locationKey]);
}

export function Social() {
  const { data: me, error } = useData<Account>("/me");
  const [menu, set] = useState(false);
  const location = useLocation();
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
  return (
    <AccountContext.Provider value={me}>
      <div className="social">
        <header>
          <div className="bar">
            <Brand />
            <form action="/friends/discover" className="search">
              <Search />
              <input
                aria-label="Search people"
                placeholder="Search people"
                name="q"
              />
            </form>
            <div className="row ml-auto">
              <NavLink aria-label="Home" to="/feed">
                <House />
              </NavLink>
              <NavLink aria-label="Friends" to="/friends/friends">
                <Users />
              </NavLink>
              <NavLink
                className="messageLink"
                aria-label={
                  unread ? "OpenMessage, " + unread + " unread" : "OpenMessage"
                }
                to="/messages"
              >
                <MessageCircle />
                {unread > 0 && (
                  <span className="messageCount">
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </NavLink>
              <NavLink
                className="messageLink"
                aria-label={
                  alerts
                    ? "Notifications, " + alerts + " unread"
                    : "Notifications"
                }
                to="/notifications"
              >
                <Bell />
                {alerts > 0 && (
                  <span className="messageCount">
                    {alerts > 99 ? "99+" : alerts}
                  </span>
                )}
              </NavLink>
              <Link to={"/u/" + me.person.username}>
                <Avatar user={me.person} />
              </Link>
              <button
                aria-label="Menu"
                className="mobileMenu"
                onClick={() => set(!menu)}
              >
                <Menu />
              </button>
            </div>
          </div>
        </header>
        <main className={messaging ? "columns messaging" : "columns"}>
          <aside
            className={"side " + (menu ? "open" : "")}
            onClick={() => set(false)}
          >
            <By user={me.person} />
            <nav>
              <NavLink to="/feed">
                <House />
                Home
              </NavLink>
              <NavLink to="/discover">
                <Compass />
                Discover
              </NavLink>
              <NavLink to="/friends/friends">
                <Users />
                Friends
              </NavLink>
              <NavLink to="/messages">
                <MessageCircle />
                OpenMessage
              </NavLink>
              <NavLink to="/friends/received">
                <PanelsTopLeft />
                Friend requests
              </NavLink>
              <NavLink to="/saved">
                <Bookmark />
                Saved posts
              </NavLink>
              <NavLink to="/notifications">
                <Bell />
                Notifications
              </NavLink>
              <NavLink to="/settings">
                <Settings />
                Settings
              </NavLink>
              {me.role === "admin" && (
                <NavLink to="/admin">
                  <Shield />
                  Admin
                </NavLink>
              )}
              <button onClick={logout}>
                <LogOut />
                Log out
              </button>
            </nav>
          </aside>
          <div className="center" key={location.pathname + location.search}>
            <Routes>
              <Route path="feed" element={<Feed />} />
              <Route path="saved" element={<Feed kind="saved" />} />
              <Route path="discover" element={<Feed kind="public" />} />
              <Route path="post/:id" element={<Single />} />
              <Route path="friends/:tab?" element={<People />} />
              <Route
                path="notifications"
                element={
                  <>
                    <DeviceAlerts />
                    <Notifications />
                  </>
                }
              />
              <Route
                path="messages/:id?"
                element={<OpenMessage live={live} />}
              />
              <Route path="u/:name" element={<ProfilePage />} />
              <Route path="settings/:part?" element={<SettingsPage />} />
              {me.role === "admin" && (
                <Route path="admin" element={<Admin />} />
              )}
              <Route path="*" element={<Navigate to="/feed" replace />} />
            </Routes>
          </div>
          {!messaging && (
            <aside className="right">
              <People small kind="discover" />
              <Notifications small />
            </aside>
          )}
        </main>
      </div>
    </AccountContext.Provider>
  );
}
