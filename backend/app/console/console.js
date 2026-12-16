const $ = (s) => document.querySelector(s),
  app = $("#app"),
  dialog = $("#dialog");
const api = "/api/v1";
let summary,
  section,
  page = 0,
  search = "",
  kind = "post",
  author = "",
  data,
  channels = [],
  ticket = 0,
  timer,
  saving = false;
// Only templates constructed here are trusted. Escape all member-provided text.
class Markup {
  constructor(value) {
    this.value = value;
  }
}
function escape(v) {
  if (v instanceof Markup) return v.value;
  if (Array.isArray(v)) return v.map(escape).join("");
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
const h = (parts, ...args) =>
  new Markup(
    parts.reduce((s, p, i) => s + (i ? escape(args[i - 1]) : "") + p, ""),
  );
const icon = (id) =>
  h`<svg class="ico" aria-hidden="true"><use href="/workspace/icons.svg#${id}"></use></svg>`;
const logo = h`<img class="logo" alt="" src="/workspace/mark.svg">`;
const brand = h`<div class="brand">${logo}<div>OpenBook <small>Admin console</small></div></div>`;
const stamp = (s) =>
  new Date(s).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
const title = (s) =>
  s.charAt(0).toUpperCase() + s.slice(1).replaceAll("_", " ");
const roles = {
  manager:
    "Manage members, badges, moderation, official profiles and promotions.",
  moderator: "Review reports, remove public content and suspend members.",
  publisher: "Publish and edit official posts and run promotions.",
  developer: "Check platform status and change feature availability.",
};
const nav = {
  insights: ["Audience & traffic", "Radio", "Analytics"],
  safety: ["Warnings & appeals", "ShieldCheck", "Trust", "moderator manager"],
  campaigns: ["Campaign review", "Megaphone", "Trust", "publisher manager"],
  overview: ["Overview", "LayoutDashboard", "Workspace"],
  members: ["Members", "UsersRound", "Community", "manager moderator"],
  content: ["Content", "Files", "Community", "manager moderator"],
  reports: ["Reports", "Flag", "Community", "manager moderator"],
  profiles: [
    "Official profiles",
    "BadgeCheck",
    "Publishing",
    "manager publisher",
  ],
  posts: ["Post library", "Newspaper", "Publishing", "manager publisher"],
  promotions: ["Promotions", "Megaphone", "Publishing", "manager publisher"],
  team: ["Team access", "UserRoundCog", "Administration", "owner"],
  settings: [
    "Platform controls",
    "SlidersHorizontal",
    "Administration",
    "developer",
  ],
  history: ["Activity log", "History", "Administration", "manager"],
  audit: ["Audit log", "ShieldCheck", "Administration", "owner"],
};
const has = (k) =>
  summary.me.role === "owner" ||
  !nav[k][3] ||
  nav[k][3].split(" ").includes(summary.me.role);
const profileUrl = (name) => summary.origin + "/u/" + name;
const postUrl = (id) => summary.origin + "/post/" + id;
const link = (url, label) =>
  h`<a class="link" href="${url}" target="_blank" rel="noopener noreferrer">${label} ${icon("ArrowUpRight")}</a>`;
const pill = (label, variant = "") =>
  h`<span class="pill ${variant}">${label}</span>`;
const avatar = (u) =>
  u.avatar
    ? h`<img class="avatar" src="${api}/media/${u.avatar}" alt="">`
    : u.official
      ? logo
      : h`<span class="initial">${u.name.substring(0, 1).toUpperCase()}</span>`;
const person = (u) =>
  h`<div class="person">${avatar(u)}<div><b>${u.name} ${u.verified ? icon("BadgeCheck") : ""}</b>${link(profileUrl(u.username), "@" + u.username)}</div></div>`;
const button = (action, label, id = "", variant = "", glyph = "") =>
  h`<button type="button" data-action="${action}" data-id="${id}" class="${variant}">${glyph ? icon(glyph) : ""}${label}</button>`;
const closeBtn = button("close", "Close", "", "ghost", "X");
const empty = (s) => h`<div class="blank">${icon("CircleCheck")}${s}</div>`;
const switchPage = (name, text) =>
  h`<a href="#${name}" class="link">${text} ${icon("ArrowRight")}</a>`;
function toast(msg) {
  clearTimeout(timer);
  $("#toast").textContent = msg;
  $("#toast").hidden = false;
  timer = setTimeout(() => ($("#toast").hidden = true), 4000);
}
async function call(path, method = "GET", payload) {
  const headers = {};
  if (method !== "GET")
    headers["X-CSRF-Token"] = (await call("/auth/bootstrap")).csrf;
  if (payload && !(payload instanceof FormData))
    headers["Content-Type"] = "application/json";
  const r = await fetch(api + path, {
    method,
    headers,
    body: payload instanceof FormData ? payload : JSON.stringify(payload),
  });
  const json = await r.json().catch(() => null);
  if (!r.ok) {
    if ([401, 403].includes(r.status) && !path.startsWith("/auth/"))
      login(
        r.status === 403
          ? "This account does not have the required access."
          : "",
      );
    throw new Error(json?.detail || "Could not complete this request.");
  }
  return json;
}
function login(message = "") {
  ticket++;
  summary = null;
  data = null;
  channels = [];
  dialog.close();
  dialog.innerHTML = "";
  document.body.className = "";
  app.innerHTML = h`<main class="sign"><div class="signcard">${brand}
 <h1>Team sign in</h1><p>Use your OpenBook account to access your workspace.</p>
 <form id="signin"><label>Email or username<input required name="identifier" autocomplete="username" maxlength="254"></label>
 <label>Password<input required type="password" name="password" autocomplete="current-password" maxlength="128"></label>
 <label>Authenticator or recovery code (if enabled)<input name="code" autocomplete="one-time-code" maxlength="64"></label>
 <p class="error" role="alert">${message}</p><button class="primary">Sign in ${icon("ArrowRight")}</button></form>
 <div class="foot">${icon("ShieldCheck")} Restricted to authorized team members</div></div></main>`.value;
}
function shell() {
  const { me, stats, origin } = summary;
  let group = "";
  const links = Object.entries(nav)
    .filter(([k]) => has(k))
    .map(([k, [label, i, g]]) => {
      const category = g !== group ? h`<div class="group">${g}</div>` : "";
      group = g;
      return h`${category}<a href="#${k}" class="${k === section ? "selected" : ""}">${icon(i)}${label}${k === "reports" && stats.reports ? pill(stats.reports, "warn") : ""}</a>`;
    });
  app.innerHTML =
    h`<button class="shade" aria-label="Close navigation" data-action="menu"></button>
 <aside>${brand}<nav>${links}</nav><div class="who">${avatar(me)}<div><b>${me.name}</b><small>${title(me.role)}</small></div><button class="ghost" data-action="logout" aria-label="Sign out" title="Sign out">${icon("LogOut")}</button></div></aside>
 <div class="workspace"><header><button data-action="menu" class="ghost menu" aria-label="Menu">${icon("Menu")}</button><div class="crumb">${nav[section][2]} ${icon("ChevronRight")} <b>${nav[section][0]}</b></div>
 <div class="right">${link(origin + "/feed", "OpenBook")}<button class="ghost" data-action="refresh" aria-label="Refresh" title="Refresh">${icon("RefreshCw")}</button></div></header>
 <main><div class="headline"><div><h1>${section === "overview" ? "Platform overview" : nav[section][0]}</h1><small>${descriptions[section]}</small></div>${section === "profiles" && has("history") ? button("newPage", "New profile", "", "primary", "Plus") : has("posts") && ["overview", "posts", "promotions", "profiles"].includes(section) ? button("newPost", section === "promotions" ? "New promotion" : "New post", author, "primary", "Plus") : ""}</div><div id="view"><p role="status">Loading…</p></div></main></div>`.value;
}
const descriptions = {
  insights: "Signed-in activity · traffic refreshes every 15 seconds",
  safety: "Review automatic flags, issue warnings and resolve member appeals.",
  campaigns: "Review destinations and promoted posts before they enter Home.",
  overview: "A live snapshot of your OpenBook community.",
  members: "Manage account status and verification.",
  reports: "Review open reports, oldest first.",
  content: "Review publicly visible posts, comments and stories.",
  profiles: "Manage the main OpenBook profile and its channels.",
  posts: "Public updates and scheduled posts from official profiles.",
  promotions:
    "Sponsored placements in the Home feed. No billing or paid targeting.",
  team: "Grant access to confirmed members using their own sign-in.",
  settings: "Pause or resume features across OpenBook.",
  history: "Recent team actions, newest first.",
  audit: "Account and security events, newest first.",
};
function chart() {
  const a = summary.activity,
    scale = Math.max(
      4,
      Math.ceil(Math.max(...a.flatMap((d) => [d.posts, d.members])) / 4) * 4,
    );
  const x = (i) => 34 + (502 * i) / 13,
    y = (n) => 171 - (152 * n) / scale;
  const line = (k) => a.map((d, i) => x(i) + "," + y(d[k])).join(" ");
  return h`<div class="card chart"><div class="between"><h2>Community activity</h2><small>Last 14 days · UTC</small></div>
 <div class="legend"><span>New members</span><span>Posts</span></div>
 <svg viewBox="0 0 556 211" role="img" aria-label="Posts and new members by day">
 ${[0, 1, 2, 3, 4].map((i) => h`<path d="M34 ${19 + i * 38} H536" stroke="#e7edf5" stroke-dasharray="4 4"/><text x="23" text-anchor="end" y="${23 + i * 38}">${(scale * (4 - i)) / 4}</text>`)}
 ${["members", "posts"].map((k, j) => h`<polygon points="34,171 ${line(k)} 536,171" fill="${j ? "#16ad99" : "#1768fa"}" opacity=".07"/><polyline points="${line(k)}" fill="none" stroke="${j ? "#10a38c" : "#1768fa"}" stroke-width="2.7" stroke-linejoin="round"/>`)}
 ${a.map((d, i) => h`${i % 3 === 0 ? h`<text x="${x(i)}" text-anchor="middle" y="197">${new Date(d.day).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" })}</text>` : ""}<rect x="${x(i) - 18}" width="36" y="7" height="170" fill="transparent"><title>${d.day} · ${d.members} new members · ${d.posts} posts</title></rect>`)}
 </svg><details><summary>Daily breakdown</summary>${a
   .slice()
   .reverse()
   .map(
     (d) =>
       h`<div class="between"><small>${d.day}</small>${d.members} joined · ${d.posts} posts</div>`,
   )}</details></div>`;
}
function overview() {
  const { stats, services, paused } = summary;
  const cards = [
    ["members", "Active members", "UsersRound", "blue"],
    ["posts", "Published posts", "Newspaper", "violet"],
    ["stories", "Live stories", "Radio", "green"],
    ["reports", "Open reports", "Flag", "orange"],
  ];
  return h`<div class="metrics">${cards.map(([k, label, i, c]) => h`<div class="card metric"><span class="tile ${c}">${icon(i)}</span><div><small>${label}</small><strong>${stats[k].toLocaleString()}</strong></div></div>`)}</div>
 <div class="wide">${chart()}<section class="card"><h2>Platform status</h2>
 ${Object.entries(services).map(([name, on], i) => h`<div class="stat">${icon(["Database", "Images", "Mail"][i])}${name}${pill(on ? (i ? "Configured" : "Connected") : "Off", on ? "good" : "")}</div>`)}
 <div class="stat">${icon("SlidersHorizontal")}Features ${pill(paused.length ? paused.length + " paused" : "Enabled", paused.length ? "warn" : "good")}</div>
 ${has("settings") ? switchPage("settings", "Manage controls") : ""}</section></div>
 <div class="wide"><section class="card"><h2>Community totals</h2>
 ${[
   ["verified", "Verified members"],
   ["comments", "Comments"],
   ["suspended", "Suspended accounts"],
   ["profiles", "Official profiles"],
   ["sessions", "Active sessions"],
 ].map(
   ([k, v]) =>
     h`<div class="stat">${v}<b>${stats[k].toLocaleString()}</b></div>`,
 )}</section>
 <section class="card"><h2>Quick links</h2>${[
   "reports",
   "profiles",
   "team",
   "history",
   "settings",
   "content",
   "posts",
 ]
   .filter(has)
   .slice(0, 4)
   .map(
     (k) =>
       h`<a href="#${k}" class="stat">${icon(nav[k][1])} ${nav[k][0]} ${icon("ChevronRight")}</a>`,
   )}
 </section></div><small>Updated ${stamp(summary.updated)}</small>`;
}

const features = {
  site: "Pause member access for maintenance. Staff keep access to restore service.",
  groups: "OpenGroups membership and discussions.",
  pages: "Member-managed business pages.",
  market: "Local marketplace listings.",
  events: "Event invitations and attendance.",
  jobs: "Job listings and applications.",
  ads: "Self-service campaign delivery and submissions.",
  live: "Live broadcast signaling.",
  registration: "Allow people to create new accounts.",
  posting: "Allow members to publish posts and reshare content.",
  comments: "Allow new comments and replies.",
  stories: "Allow new photo and text stories.",
  messaging: "Allow sending new messages in OpenMessage.",
  uploads: "Allow new photo uploads, including official profiles.",
  promotions: "Show extra sponsored placements in Home.",
};
const searchForm = (hPlaceholder) =>
  h`<form id="search" class="tools">${icon("Search")}<input name="q" aria-label="Search" placeholder="${hPlaceholder}" value="${search}" maxlength="150"><button>Search</button>${search ? button("clear", "Clear") : ""}</form>`;
const pager = (n, limit = 40) =>
  page || n === limit
    ? h`<div class="between pages">${page ? button("prev", "Previous") : ""}<small>Page ${page + 1}</small>${n === limit ? button("next", "Next") : ""}</div>`
    : "";
const photos = (r) =>
  h`<div class="attachments">${(r.images || []).map((id) => h`<a href="${api}/media/${id}" target="_blank" rel="noopener"><img loading="lazy" src="${api}/media/${id}" alt="Attachment"></a>`)}${r.photo ? h`<img src="${api}/stories/${r.id}/photo" alt="Story">` : ""}</div>`;
const list = (rows, render, msg = "No results on this page.", limit = 40) =>
  h`<div class="card rows">${rows.length ? rows.map(render) : empty(msg)}${limit ? pager(rows.length, limit) : ""}</div>`;
function accounts() {
  const team = section === "team",
    rows = team ? data : data.users;
  return h`${searchForm(team ? "Find a member by username" : "Name or @username")}
 ${team ? h`<h2>${search ? "Search results" : "Current team"}</h2>` : ""}
 ${list(
   rows,
   (u) => h`<article class="between">${person(u)}<div class="actions">
 ${pill(u.official ? "Official" : u.staff_role || (team ? u.role : null) || u.status, u.status === "active" ? "good" : "warn")}
 ${
   team
     ? u.role !== "owner"
       ? button(
           "grant",
           u.role ? "Manage" : "Grant access",
           u.id,
           "",
           "ShieldCheck",
         )
       : ""
     : u.official
       ? ""
       : h`
 ${has("history") && (!u.staff_role || summary.me.role === "owner") && u.status === "active" ? button(u.verified ? "unverify" : "verify", u.verified ? "Remove badge" : "Verify", u.id, "", "BadgeCheck") : ""}
 ${!u.staff_role && ["active", "suspended"].includes(u.status) ? (u.status === "active" ? button("suspend", "Suspend", u.id, "danger") : button("restore", "Restore", u.id)) : ""}`
 }</div></article>`,
   undefined,
   team ? 0 : 40,
 )}
 ${team ? h`<section class="card"><h2>Access levels</h2>${Object.entries(roles).map(([r, d]) => h`<div class="description"><b>${title(r)}</b><small>${d}</small></div>`)}</section>` : ""}`;
}
function moderation() {
  const reports = section === "reports";
  return h`${reports ? "" : h`<div class="actions tabs">${["post", "comment", "story"].map((k) => button("kind", k === "story" ? "Stories" : title(k) + "s", k, k === kind ? "selected" : ""))}</div>${searchForm("Search text or @username")}`}
 ${list(
   reports ? data.reports : data,
   (r) => h`<article>
 <div class="between">${link(profileUrl(r.username), "@" + r.username)}${reports ? pill(r.post_id ? "Post report" : "Profile report", "warn") : h`<small>${stamp(r.created_at)}</small>`}</div>
 ${reports ? h`<p><b>Reason</b> · ${r.reason}</p>` : ""}<p class="body">${r.body}</p>${photos(r)}
 <div class="actions">${r.post_id ? link(postUrl(r.post_id), "View post") : ""}
 ${reports ? h`${r.post_id ? button("remove", "Remove post", r.id, "danger") : ""}${button("suspend", "Suspend", r.subject, "danger")}${button("resolve", "Resolve", r.id, "primary", "Check")}` : button("deleteContent", "Remove " + kind, r.id, "danger", "Trash2")}</div>
 </article>`,
   reports ? "No open reports." : "No public content found.",
   reports ? 0 : 40,
 )}`;
}
function profiles() {
  return h`<div class="profiles">${data.map(
    (
      u,
    ) => h`<article class="card">${person({ ...u, verified: true, official: true })}
 <p>${u.bio || "No bio yet."}</p>
 <small>${u.followers} followers · ${u.posts} published posts</small>
 <div class="actions">${button("newPost", "New post", u.id, "primary", "Plus")}${has("history") ? button("editPage", "Edit profile", u.id, "", "SquarePen") : ""}</div></article>`,
  )}</div>`;
}
const channelOptions = (id) =>
  channels.map(
    (c) =>
      h`<option value="${c.id}" ${id === c.id ? "selected" : ""}>${c.name} (@${c.username})</option>`,
  );
function library() {
  return h`<div class="tools"><select id="filter" aria-label="Official profile"><option value="">All official profiles</option>${channelOptions(author)}</select></div>
 ${list(
   data,
   (r) => {
     const future = Date.parse(r.created_at) > Date.now(),
       expired = Date.parse(r.sponsor_until) <= Date.now(),
       paused = r.sponsor_paused;
     const status = expired
       ? "Ended"
       : paused
         ? "Paused"
         : future
           ? "Scheduled"
           : summary.paused.includes("promotions")
             ? "Placements paused"
             : "Running";
     return h`<article>
 <div class="between"><b>@${r.username}</b><div class="actions">${r.sponsor_until ? pill("Sponsored · " + status, status === "Running" ? "good" : "warn") : pill(future ? "Scheduled" : "Published", future ? "" : "good")}</div></div>
 <p class="body">${r.body}</p><small>${stamp(r.created_at)}${r.sponsor_until ? " → " + stamp(r.sponsor_until) : ""}</small>
 <div class="between"><small>${r.photos} photos · ${r.reactions} reactions · ${r.comments} comments</small>
 <div class="actions">${future ? "" : link(postUrl(r.id), "View post")}${r.sponsor_until && !expired ? button(paused ? "resume" : "pause", paused ? "Resume" : "Pause", r.id, "", paused ? "Play" : "Pause") : ""}${button("editPost", "Edit", r.id)}${button("removePost", future ? "Cancel post" : "Remove", r.id, "danger")}</div></div>
 </article>`;
   },
   "No official posts here yet.",
 )}`;
}
function audience() {
  const rows = [
    ["Online now", data.online],
    ["Active today", data.daily],
    ["30-day active", data.monthly],
    ["Joined this week", data.new],
  ];
  return h`<div class="metrics">${rows.map(([title, value]) => h`<div class="card metric"><div><small>${title}</small><strong>${value}</strong></div></div>`)}</div>
 <div class="wide"><section class="card"><h2>Weekly retention</h2><p>${data.cohort ? Math.round((data.retained * 100) / data.cohort) + "% returned" : "Collecting activity"}</p><small>${data.retained} of ${data.cohort} people active in the previous seven-day period returned in the last seven days. Active today uses UTC. Online counts members seen in the last 95 seconds.</small></section>
 <section class="card"><h2>Profile locations</h2>${data.places.map((p) => h`<div class="stat">${p.area}<b>${p.total}</b></div>`)}<small>Self-reported locations with five or more monthly active members.</small></section></div>
 <section class="card"><h2>Campaign performance</h2><small>Unique measured viewers and clicks per promoted post.</small>${data.ads.map((b) => h`<article><b>${b.title} · @${b.user}</b><small>${b.state} · ${b.reach} impressions · ${b.clicks} clicks · ${b.reach ? ((b.clicks / b.reach) * 100).toFixed(1) : 0}% CTR</small></article>`)} </section>
 <section class="card"><h2>Console security</h2>${pill(data.mfa ? "Two-factor enabled" : "Two-factor off", data.mfa ? "good" : "warn")} ${link(summary.origin + "/settings/security", "Manage two-factor authentication")}</section>`;
}
setInterval(async () => {
  if (!summary || section !== "insights" || document.hidden || dialog.open)
    return;
  const seq = ticket;
  try {
    const result = await call("/office/insights");
    if (seq === ticket && section === "insights" && summary) {
      data = result;
      $("#view").innerHTML = audience().value;
    }
  } catch {}
}, 15000);
function render() {
  switch (section) {
    case "insights":
      return audience();
    case "safety":
      return h`<section class="card"><div class="actions">${button("warnMember", "Issue warning", "", "primary")}${has("campaigns") ? button("announce", "New announcement") : ""}</div><h2>Automatic review · last seven days</h2>
 <small>Duplicate text and excessive links are stopped before publishing. Numeric handles with spam flags are marked for human review.</small>
 ${data.flags.map((f) => h`<article>@${f.name} · ${f.total} flags ${data.suspected.includes(f.name) ? pill("Check account authenticity", "warn") : ""}</article>`)}</section>
 <section class="card"><h2>Review queue</h2>${data.rows.map((n) => h`<article><b>${n.kind} · ${n.user ? "@" + n.user : "Everyone"}</b><p>${n.body}</p>${n.appeal ? h`<p>Appeal · ${n.appeal}</p>${n.decision || button("decide", "Respond", n.id)}` : ""}${n.kind === "announcement" && n.active ? button("withdraw", "Withdraw", n.id) : ""}</article>`)}</section>`;
    case "campaigns":
      return h`<section class="card"><div class="actions">${button("announce", "New announcement", "", "primary")}</div><h2>Campaigns</h2>${data.length ? data.map((b) => h`<article><b>${b.title} · @${b.user}</b> ${pill(b.state)}<p>${b.body}</p><small>Ends ${stamp(b.until)}</small>${link(postUrl(b.post), "Inspect post")} · ${link(b.link, b.link)}<div class="actions">${button("approveAd", "Approve", b.id)}${button("denyAd", "Decline", b.id)}</div></article>`) : empty("No current submissions")}</section>`;
    case "overview":
      return overview();
    case "members":
    case "team":
      return accounts();
    case "content":
    case "reports":
      return moderation();
    case "profiles":
      return profiles();
    case "posts":
    case "promotions":
      return library();
    case "settings":
      return list(Object.keys(features), (f) => {
        const paused = summary.paused.includes(f);
        return h`<article class="between"><div><b>${title(f)}</b><small>${features[f]}</small></div><div class="actions">${pill(paused ? "Paused" : "Enabled", paused ? "warn" : "good")}${["groups", "events", "jobs", "market", "pages", "live", "ads"].includes(f) ? button("rollout", (summary.rollouts?.[f] ?? 100) + "% rollout", f) : ""}${button("toggle", paused ? "Resume" : "Pause", f, "", paused ? "Play" : "Pause")}</div></article>`;
      });
    case "audit":
      return list(
        data,
        (l) =>
          h`<article class="between"><div><b>${title(l.event.replaceAll(".", " "))}</b><small>@${l.by}</small></div><small>${stamp(l.created_at)}</small></article>`,
        "No events yet.",
        50,
      );
    case "history":
      return list(
        data,
        (l) =>
          h`<article class="between"><div><b>${title(l.action)}</b><small>${l.by ? "@" + l.by : "Deleted user"} → ${l.target ? "@" + l.target : "Deleted user"}</small></div><small>${stamp(l.created_at)}</small></article>`,
        "No team actions yet.",
        50,
      );
  }
}
async function load(reset = false) {
  const seq = ++ticket;
  document.body.className = "";
  if (reset) {
    page = 0;
    search = "";
    kind = "post";
    author = "";
    window.scrollTo(0, 0);
  }
  try {
    const res = await call("/office/overview");
    if (seq !== ticket) return;
    summary = res;
    const key = location.hash.slice(1);
    section = Object.hasOwn(nav, key) && has(key) ? key : "overview";
    shell();
    const q = encodeURIComponent(search);
    const paths = {
      insights: "/office/insights",
      safety: "/office/safety",
      campaigns: "/office/campaigns",
      members: "/admin?q=" + q + "&offset=" + page * 40,
      content:
        "/admin/content?q=" + q + "&offset=" + page * 40 + "&kind=" + kind,
      reports: "/admin",
      team: "/office/team?q=" + q,
      profiles: "/office/pages",
      history: "/office/history?offset=" + page * 50,
      audit: "/office/audit?offset=" + page * 50,
    };
    if (["posts", "promotions"].includes(section)) {
      const [p, c] = await Promise.all([
        call(
          "/office/posts?offset=" +
            page * 40 +
            "&sponsored=" +
            (section === "promotions") +
            (author ? "&author=" + author : ""),
        ),
        call("/office/pages"),
      ]);
      if (seq !== ticket) return;
      channels = c;
      data = p;
    } else {
      const p = paths[section] ? await call(paths[section]) : null;
      if (seq !== ticket) return;
      data = p;
      if (section === "profiles") channels = p;
    }
    $("#view").innerHTML = render().value;
  } catch (e) {
    if (ticket !== seq) return;
    if (!summary) {
      login(e.message);
      return;
    }
    $("#view").innerHTML =
      h`<p role="alert">${e.message}</p>${button("refresh", "Try again")}`.value;
  }
}

const password = h`<label>Your password<input required name="password" type="password" autocomplete="current-password" maxlength="128"></label>`;
let submitAction;
function modal(heading, body, cta, fn) {
  submitAction = fn;
  dialog.innerHTML =
    h`<form id="action"><div class="between"><h2>${heading}</h2>${closeBtn}</div>${body}<p role="alert" class="error"></p><button class="primary">${cta}</button></form>`.value;
  dialog.showModal();
}
async function upload(uid, file) {
  if (file.size > 5242880) throw Error("Choose an image up to 5 MB.");
  const form = new FormData();
  form.set("file", file);
  return (await call("/office/pages/" + uid + "/media", "POST", form)).id;
}
async function compose(uid) {
  if (!channels.length) channels = await call("/office/pages");
  if (!channels.length) {
    toast("Create an official profile first.");
    return;
  }
  const promo = section === "promotions";
  modal(
    promo ? "New promotion" : "New official post",
    h`
 <label>Publish as<select required name="uid">${channelOptions(uid)}</select></label>
 <label>Post text<textarea name="body" maxlength="5000" rows="4" placeholder="What’s new on OpenBook?"></textarea></label>
 <label>Photos<input type="file" accept="image/jpeg,image/png,image/webp" multiple name="photos"><small>Up to 6 public images, 5 MB each. JPEG, PNG or WebP.</small></label>
 <div class="attachments" id="preview"></div>
 <label>Publish at<input type="datetime-local" name="time"><small>Local time. Leave empty to publish now.</small></label>
 <label>Promotion<select name="days">${promo ? "" : h`<option value="0">Organic post</option>`}${[1, 3, 7, 14, 30, 60, 90].map((n) => h`<option value="${n}">Sponsored · ${n} ${n === 1 ? "day" : "days"}</option>`)}</select></label>
 <small>Sponsored posts can appear in Home beyond your followers. Pausing or ending promotion keeps the public post online.</small>
 <div class="actions"><label class="check"><input name="comments" type="checkbox" checked> Allow comments</label><label class="check"><input type="checkbox" name="ai"> Add AI label</label></div>
 <label class="check"><input required type="checkbox"> I’ve reviewed this public post and its settings.</label>`,
    "Publish or schedule",
    async (d) => {
      const id = d.get("uid"),
        body = d.get("body").trim(),
        files = d.getAll("photos").filter((f) => f.name),
        images = [];
      const time = d.get("time");
      if (time && Date.parse(time) <= Date.now())
        throw Error("Choose a future date.");
      if (!body && !files.length)
        throw Error("Write something or choose a photo.");
      if (files.length > 6) throw Error("Select up to 6 photos.");
      for (const f of files) images.push(await upload(id, f));
      await call("/office/pages/" + id + "/posts", "POST", {
        body,
        images,
        days: +d.get("days"),
        comments: d.has("comments"),
        ai_label: d.has("ai"),
        publish_at: time ? new Date(time).toISOString() : null,
      });
      if (!["posts", "promotions"].includes(section)) location.hash = "posts";
      page = 0;
      author = id;
      return time ? "Post scheduled." : "Post published.";
    },
  );
}
function pageForm(id) {
  const u = channels.find((u) => u.id === id);
  modal(
    u ? "Edit official profile" : "New official profile",
    h`
 ${!u ? h`<label>Handle after @openbook_<input name="handle" required pattern="[a-z0-9_]{3,21}" maxlength="21" placeholder="news"></label>` : ""}
 <label>Display name<input name="name" required maxlength="50" value="${u?.name}" ${u?.username === "openbook" ? "readonly" : ""}></label>
 <label>Bio<textarea name="bio" rows="3" maxlength="300">${u?.bio}</textarea></label>
 ${
   u
     ? h`<label>Website<input name="website" type="url" maxlength="500" value="${u.website}"></label>
 ${["avatar", "cover"].map((k) => h`<label>${title(k)}<input type="file" name="${k}" accept="image/jpeg,image/png,image/webp"></label>${u[k] ? h`<label class="check"><input type="checkbox" name="clear${k}">Remove current ${k}</label>` : ""}`)}<small>Images are public. Use JPEG, PNG or WebP up to 5 MB.</small>`
     : h`<small>This creates a verified public OpenBook account. Only the publishing team can post from it.</small>`
 }`,
    u ? "Save profile" : "Create profile",
    async (d) => {
      const body = { name: d.get("name"), bio: d.get("bio") };
      if (!u)
        await call("/office/pages", "POST", {
          ...body,
          handle: d.get("handle"),
        });
      else {
        body.website = d.get("website");
        for (const k of ["avatar", "cover"]) {
          const f = d.get(k);
          if (f.name) body[k] = await upload(id, f);
          else if (d.has("clear" + k)) body[k] = null;
        }
        await call("/office/pages/" + id, "PUT", body);
      }
    },
  );
}
function manage(action, id) {
  if (action === "rollout")
    return modal(
      "Release " + id,
      h`<p>Members stay in the same cohort as access expands. Staff keep preview access.</p><label>Percentage of members<input name="percent" required type="number" min="0" max="100" value="${summary.rollouts[id] ?? 100}"></label>${password}`,
      "Save rollout",
      (d) =>
        call("/office/rollouts/" + id, "PUT", {
          password: d.get("password"),
          percent: Number(d.get("percent")),
        }),
    );
  if (["warnMember", "announce", "decide", "withdraw"].includes(action)) {
    const issue = action === "warnMember",
      announce = action === "announce",
      remove = action === "withdraw";
    return modal(
      issue
        ? "Issue warning"
        : announce
          ? "New announcement"
          : remove
            ? "Withdraw announcement?"
            : "Respond to appeal",
      h`${issue ? h`<label>Username<input name="name" required maxlength="30"></label>` : ""}${remove ? "Remove this notice from all feeds." : h`<label>Message<textarea required minlength="2" maxlength="700" name="text"></textarea></label>`}`,
      remove ? "Withdraw" : "Send",
      (d) =>
        call(
          "/office/" +
            (issue ? "warnings" : announce ? "announcements" : "notices/" + id),
          issue || announce ? "POST" : "PUT",
          {
            text: d.get("text") || "withdraw",
            ...(issue ? { name: d.get("name").replace(/^@/, "") } : {}),
          },
        ),
    );
  }
  if (["approveAd", "denyAd"].includes(action))
    return modal(
      action === "approveAd" ? "Approve campaign?" : "Decline campaign?",
      h`<p>Confirm your review of the post and destination.</p>`,
      "Confirm",
      () =>
        call(
          "/office/campaigns/" + id + "?approve=" + (action === "approveAd"),
          "PUT",
        ),
    );

  if (action === "grant") {
    const u = data.find((r) => r.id === id);
    return modal(
      "Team access",
      h`${person(u)}
 <label>Access level<select required name="role"><option value="">Choose a role</option>${Object.keys(roles).map((k) => h`<option value="${k}">${title(k)}</option>`)}${u.role ? h`<option value="none">Revoke access</option>` : ""}</select></label>
 <small id="roleinfo">Changing access signs this member out of all sessions.</small>${password}`,
      "Confirm access",
      (d) =>
        call("/office/team/" + id, "PUT", {
          password: d.get("password"),
          role: d.get("role") === "none" ? null : d.get("role"),
        }),
    );
  }
  if (action === "toggle") {
    const paused = !summary.paused.includes(id);
    return modal(
      (paused ? "Pause " : "Resume ") + id,
      h`<p>This change affects the whole platform.</p>${password}`,
      "Confirm change",
      (d) =>
        call("/office/features/" + id, "PUT", {
          paused,
          password: d.get("password"),
        }),
    );
  }
  if (action === "editPost") {
    const r = data.find((v) => v.id === id);
    return modal(
      "Edit official post",
      h`<label>Caption<textarea rows="6" name="body" maxlength="5000">${r.body}</textarea></label>`,
      "Save changes",
      (d) =>
        call("/office/posts/" + id + "/edit", "PUT", { body: d.get("body") }),
    );
  }
  const official = ["pause", "resume", "removePost"].includes(action);
  const target =
    (data?.users || []).find((v) => v.id === id) ||
    (data?.reports || []).find((v) => v.id === id || v.subject === id) ||
    (Array.isArray(data) && data.find((v) => v.id === id));
  const label =
    {
      unverify: "Remove badge",
      verify: "Grant verified badge",
      remove: "Remove reported post",
      removePost: "Remove official post",
      deleteContent: "Remove " + kind,
      resolve: "Resolve report",
      pause: "Pause promotion",
      resume: "Resume promotion",
    }[action] || title(action);
  const url = official
    ? "/office/posts/" +
      id +
      "/" +
      (action === "removePost" ? "remove" : action)
    : action === "deleteContent"
      ? "/admin/content/" + kind + "/" + id
      : "/admin/" + action + "/" + id;
  modal(
    label,
    h`<p>Confirm this action for @${target?.username}. It will be recorded in the activity log.</p>${target?.body ? h`<p class="body">${target.body.slice(0, 180)}</p>` : ""}`,
    label,
    () =>
      call(
        url,
        official ? "PUT" : action === "deleteContent" ? "DELETE" : "POST",
      ),
  );
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-action]");
  if (e.target.closest("nav a")) document.body.classList.remove("open");
  if (!b || saving) return;
  const { action, id } = b.dataset;
  try {
    switch (action) {
      case "menu":
        document.body.classList.toggle("open");
        break;
      case "close":
        dialog.close();
        break;
      case "logout":
        await call("/auth/logout", "POST");
        login();
        break;
      case "refresh":
        await load();
        break;
      case "clear":
        search = "";
        page = 0;
        await load();
        break;
      case "next":
      case "prev":
        page += action === "next" ? 1 : -1;
        await load();
        window.scrollTo(0, 0);
        break;
      case "kind":
        kind = id;
        page = 0;
        search = "";
        await load();
        break;
      case "newPage":
      case "editPage":
        pageForm(id);
        break;
      case "newPost":
        await compose(id);
        break;
      default:
        manage(action, id);
    }
  } catch (err) {
    toast(err.message);
  }
});
let previews = [];
function clearPhotos() {
  previews.forEach((src) => URL.revokeObjectURL(src));
  previews = [];
}
dialog.addEventListener("close", clearPhotos);
dialog.addEventListener("cancel", (e) => {
  if (saving) e.preventDefault();
});
document.addEventListener("change", (e) => {
  const field = e.target;
  if (field.id === "filter") {
    author = field.value;
    page = 0;
    load();
  }
  if (field.name === "role")
    $("#roleinfo").textContent =
      (roles[field.value] || "") +
      " This signs the member out of all sessions.";
  if (field.name === "photos") {
    clearPhotos();
    previews = Array.from(field.files)
      .slice(0, 6)
      .map((f) => URL.createObjectURL(f));
    $("#preview").innerHTML =
      h`${previews.map((src) => h`<img src="${src}" alt="Selected photo">`)}`.value;
  }
});
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (saving) return;
  const form = e.target,
    d = new FormData(form);
  if (form.id === "search") {
    page = 0;
    search = d.get("q").trim();
    return load();
  }
  saving = true;
  const btn = form.querySelector("button.primary");
  btn.disabled = true;
  const original = btn.textContent;
  btn.textContent = "Please wait…";
  try {
    if (form.id === "signin") {
      await call("/auth/login", "POST", {
        identifier: d.get("identifier").replace(/^@/, ""),
        code: d.get("code"),
        password: d.get("password"),
      });
      await load(true);
    } else {
      const msg = await submitAction(d);
      dialog.close();
      toast(typeof msg === "string" ? msg : "Changes saved.");
      await load();
    }
  } catch (err) {
    form.querySelector(".error").textContent = err.message;
  } finally {
    saving = false;
    btn.disabled = false;
    btn.textContent = original;
  }
});
window.addEventListener("hashchange", () => {
  if (saving) return;
  dialog.close();
  if (summary) load(true);
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) load(true);
});
load(true);
