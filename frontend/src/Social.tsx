import { useState } from "react";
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

function Single() {
  return <Feed item={useParams().id} />;
}
export function Social() {
  const { data: me, error } = useData<Account>("/me");
  const [menu, set] = useState(false);
  const location = useLocation();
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
              <NavLink aria-label="Notifications" to="/notifications">
                <Bell />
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
        <main className="columns">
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
              <Route path="notifications" element={<Notifications />} />
              <Route path="u/:name" element={<ProfilePage />} />
              <Route path="settings/:part?" element={<SettingsPage />} />
              {me.role === "admin" && (
                <Route path="admin" element={<Admin />} />
              )}
              <Route path="*" element={<Navigate to="/feed" replace />} />
            </Routes>
          </div>
          <aside className="right">
            <People small kind="discover" />
            <Notifications small />
          </aside>
        </main>
      </div>
    </AccountContext.Provider>
  );
}
