# OpenBook Console

Open the backend origin in its own tab. On Render this is [OpenBook Console](https://openbook-api-0ts4.onrender.com/). Staff can also use **Admin console** in the OpenBook menu. The social site no longer serves an admin page. The console uses the existing OpenBook email or username and password. A browser may keep sign-in separate between the two sites.

## Team access

The first verified administrator is the owner. Use **Team access**, search by username and confirm the exact account before assigning a role with your own password. Access changes sign the affected person out. Choose **Manage** and **Revoke access** to remove access. This does not transfer ownership or provide the ability to sign in as other members.

| Role | Access |
| --- | --- |
| Owner | All controls, team assignments and account audit events |
| Manager | Moderation, badges, official profile management, publishing, promotions and team activity |
| Moderator | Member suspensions and restoration, reports and public content moderation |
| Publisher | Official posts, scheduling and promotions on all managed profiles |
| Developer | Aggregate overview and platform switches. Changes require password confirmation. |

The platform controls pause new registrations, member posting, commenting, messaging, stories, uploads or Home promotions. Pauses do not erase existing content. Official announcements remain available during a pause on member posts. A scheduled publication that was already accepted still becomes visible at its publication time.

## Publishing

**Official profiles** manages the verified @openbook profile and channels with handles starting with @openbook_. They have no email identity, password or personal inbox sign-in. Members can follow or block them. Public posts and photos belong to the selected official profile. The activity log records which team member published them.

Choose **New post**, select a profile, enter text or add photos and review the settings. Use **Post library** to edit the caption or cancel a scheduled post. The schedule uses the browser’s local time.

**Promotions** provides internal distribution for one to 90 days. The first page of ranked Home can show one extra sponsored update from a non-followed official profile. Blocks and “show less” choices are honored. Followers already receive the profile’s public posts through the regular feed. Pausing or ending a promotion stops extra placement. The public post keeps its disclosure. Remove the post to take it down. Counts show reactions and comments. This release has no payments, advertiser accounts or impression tracking.

## Deployment

The FastAPI package serves the console assets under `app/console`. No second frontend build is needed. For a new installation run `python -m alembic upgrade head`, then `python -m app.office` in the configured backend environment. This last command safely provisions the primary official profile and refuses to convert an existing personal handle. Bootstrap the owner as documented in the README.

For local development open `http://localhost:8000`. For a custom hostname set `CONSOLE_ORIGIN` to the exact HTTPS origin serving the API and console. Render's external URL is used by default on Render. Keep `FRONTEND_ORIGIN` pointed at the social app. Avoid changing either URL to a wildcard.

The local icon sprite is derived from Lucide. Plus Jakarta Sans and Lucide license files are included with the console assets.
