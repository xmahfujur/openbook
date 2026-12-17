# OpenBook

[![OpenBook checks](https://github.com/xmahfujur/openbook/actions/workflows/checks.yml/badge.svg)](https://github.com/xmahfujur/openbook/actions/workflows/checks.yml)

OpenBook is a React and FastAPI social network backed by PostgreSQL. Open [registration](http://localhost:5173/register) after starting the development servers. The local UI supports an email preview without external credentials. Live verification requires a configured email provider.

- [Deployment guide](docs/DEPLOY.md) covers Neon, GitHub, Render, mail, storage and smoke tests.
- [Implementation plan](PLAN.md) and [verification record](docs/VERIFICATION.md) describe the phases and tests.
- [Generated SQL](docs/schema.sql) shows the PostgreSQL baseline. Alembic migrations are authoritative. Run migrations once per database. Do not apply both the SQL and the migration.
- [Local API explorer](http://localhost:8000/docs) and [health check](http://localhost:8000/health).

## Stories and mobile navigation

Phones have Home, Reels, requests, messages, search and profile shortcuts. The plus button opens reel, post and story editors. Profile includes Settings and the full account menu. Appearance follows the system by default and stores an override on the device.

Home and OpenMessage show eligible stories. Stories start on Public. Close Friends uses an OpenCircle and requires current friendship. Stories support polls, questions, reactions and countdowns. Public reposts require permission and expire with the original. Authors can keep up to 20 active stories.

Stories leave the tray after 24 hours. Saving to the private archive retains the story for the author. Highlights can feature archived public and friends-only stories for their original audience. Unarchived ImgBB photos expire after 24 hours. Archived photos and highlights use persistent hosting. Direct provider links may outlive deletion.

Cloudinary is the primary reel host and serves as a fallback for new photo uploads when ImgBB is unavailable. OpenReels supports full-screen vertical videos, trimming, color filters, music and sounds, optional automatic subtitles and likes. See [video configuration](docs/DEPLOY.md#openreels).

Non-archived story rows and associated views are pruned in batches after publication. For periodic cleanup even when no one is posting, run `python -m app.stories` from the backend on a schedule. Each run prunes up to 100 expired stories and retries private bucket deletions when configured. Expired stories are inaccessible through OpenBook independently of cleanup.

## Run locally with Docker Compose

Start in the OpenBook directory. Use Docker with Compose v2. Keep local development on loopback. Do not expose its test email previews to other people.

1. Copy `.env.example` to `.env` in this directory. Use two independently generated random hex values for `SESSION_SECRET` and `POSTGRES_PASSWORD`. Generate each with `python -c "import secrets; print(secrets.token_hex(32))"`. Leave DATABASE_URL blank for Compose. It constructs the internal URL. Leave the optional provider fields empty for text-only development.
2. Run `docker compose up --build`. PostgreSQL 17 stores its data in the pgdata volume. The API waits for the database and applies Alembic. Open [OpenBook](http://localhost:5173). Use localhost consistently throughout.
3. Use **Create new account**, enter a unique username and email, complete the second step and accept the terms. Choose **Open local email preview**, then **Verify email**. Sign in using the username or email. A second browser profile can register a second account for testing friends and privacy.
4. Stop with `docker compose down`. Rebuild after changes. The database volume survives this command.

## Native setup

Use Python 3.12, Node 22.12+ and PostgreSQL 17. Create an empty UTF-8 database owned by the app role and another disposable database whose name ends in `_test`. Use real connection strings from your PostgreSQL administrator or the Neon Connect dialog.

In `backend`, copy the root `.env.example` to `backend/.env` **only if it does not exist**. Set DATABASE_URL and a random SESSION_SECRET. Use APP_ENV=development, FRONTEND_ORIGIN=http://localhost:5173 and CROSS_SITE=false. Configure MIN_AGE for the audience you serve. Local defaults use 13. Provider fields are optional. The API reads environment variables before this file.

```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-dev.txt
alembic upgrade head
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

On macOS or Linux, use `python3.12 -m venv .venv` then `source .venv/bin/activate`. A uv-created environment can use `uv pip install -r requirements-dev.txt` instead of pip.

In a second terminal from the OpenBook directory:

```powershell
cd frontend
npm ci
npm run dev -- --port 5173 --strictPort
```

Only the public API origin belongs in `frontend/.env`. The default is http://localhost:8000. Never put secrets in VITE variables. Do not share production databases with development.

## Production database

For Neon, create a private `backend/.env.neon` with the pooled Neon DATABASE_URL and a separate SESSION_SECRET. This file is excluded from Git, the Docker context and the source ZIP. Default local development still uses `backend/.env`. Never copy a production URL into that development file or run pytest against the production branch.

From `backend` with the virtual environment active, run `alembic -x target=neon current` to inspect the deployed version or `alembic -x target=neon check` to compare the schema to the models. These commands use the direct endpoint automatically. For initial setup and subsequent upgrades, use `alembic -x target=neon upgrade head` after reviewing migration changes.

For a production launch set APP_ENV=production in the process environment. The backend then reads the private .env.neon file if present, with environment variables taking precedence. Set FRONTEND_ORIGIN to the actual HTTPS frontend origin. Configure EMAIL_FROM and EMAIL_PROVIDER_API_KEY for real signups. On Render set all secrets in the web service environment as described in the [deployment guide](docs/DEPLOY.md). Only the public API origin is needed by Vite.

## Tests

Backend tests **truncate data** in the named disposable Postgres database. The test harness requires APP_ENV=test and an explicit DATABASE_URL ending in a database name with the suffix `_test`. Never use production credentials for tests. In a separate backend terminal with the environment active, override DATABASE_URL using your test database URL. Use PowerShell 7 for the masked connection string prompt below.

```powershell
$env:APP_ENV='test'
$env:DATABASE_URL=Read-Host 'Disposable PostgreSQL test URL' -MaskInput
python -c "from app.db import engine; assert engine.url.database.endswith('_test'), 'Test database required'"
if ($LASTEXITCODE -ne 0) { throw 'Check the database name.' }
alembic upgrade head
alembic check
python -m pytest -q
```

Ensure SESSION_SECRET and FRONTEND_ORIGIN are also set. Close the test shell afterwards. Run `npm test`, `npm run typecheck` and `npm run build` in frontend. Vite writes to `frontend/dist`. The GitHub workflow runs these checks for a repository rooted at OpenBook.

## How the application works

| Module | Responsibility |
| --- | --- |
| backend/app/models.py, db.py, migrations | 24 tables, UUIDs, constraints, PostgreSQL sessions and migrations |
| auth.py, security.py, providers.py | Validation, Argon2id, HMAC token digests, rate limits, email and cookies |
| access.py, community.py | Profile privacy, blocking, relationships and notification preferences |
| posts.py, feed.py | Posts, discussions, reports and batched cursor-based feed reads |
| media.py, cache.py, cleanup.py | ImgBB, Cloudinary and private S3 object handling, authorized reads, bounded byte cache and deletion retries |
| admin.py | Verified-account promotion and role-protected moderation |
| frontend/src | React Router screens, fetch client, TanStack Query, Tailwind and Lucide |

The API lives under `/api/v1`. Fetch `GET /api/v1/auth/bootstrap` with credentials before writing. Include the returned csrf value in X-CSRF-Token, send credentials and use the configured Origin. Cookies are HttpOnly. The browser holds no session token in local storage. Login rotates the session. The default lifetime is 12 hours, with a persistent 30-day option. Password changes and recovery invalidate other sessions and outstanding links. Verification expires in 24 hours and password recovery in 30 minutes. Links carry secrets in fragments. Keep request bodies and provider payloads out of logs.

Registration requires 3–30 lowercase ASCII letters, numbers or underscores for usernames. Passwords use 12–128 characters with upper and lowercase, a number and a symbol. Phone numbers use an international plus prefix. Phone and gender are optional and private. Phone verification is not enabled. A future provider can supply the SmsProvider protocol and configure SMS_PROVIDER as module:factory. No code is simulated.

**Visibility.** Public means all signed-in members who are not blocked. Profiles keep a minimal identity card visible to support existing interactions. Search discoverability controls username search and suggestions. Profile visibility controls biography, location, website, cover and profile details. Friends list visibility is separate. Default audience affects new posts. Shared posts require permission to see both the share and its original. Users can change existing post audiences individually. Blocking removes friendship, follows and pending requests in both directions.

**Feeds and interests.** Home ranks posts from you, friends, followed accounts and other public accounts by default. Choose topics at signup or in Settings → Interests. Accounts with no selections get a prompt when opening the app. Saved posts and profile pages stay chronological. See [How feed ranking works](docs/RANKING.md) for details.

**[OpenBook Spaces](docs/SPACES.md)** opens under Stories on Home. Explore local trends, set a mood, adjust recommendations, create friend circles, collaborate on posts, answer anonymous questions, revisit memories or unlock your private vault.

**Mobile and desktop preferences.** Settings → General lets members select English or বাংলা, enable Data saver on this device, and save a profile theme and accent color to their account. Data saver pauses periodic feed refreshes, hides story previews and waits for a tap to load galleries. Pull down at the top of Home, Discover or Saved posts to refresh. Double-tap a post photo to add Love to the post. The viewer's Like button still applies to the individual photo. Swipe across the chat history to switch conversations.

**Drafts.** Unsent new posts and messages are stored locally per account and conversation. The browser uses local storage for text and IndexedDB for attachments. Drafts are not encrypted like OpenVault entries. They do not sync across devices. Sending, discarding, logging out or clearing site data removes drafts. If browser storage is unavailable, drafts may only survive until the page closes.

**Administration.** Register and verify the administrator normally. Set ADMIN_EMAIL temporarily in a trusted backend terminal connected to the intended database. Run `python -m app.admin`, unset the variable and sign in again. There is no role field in registration. Open the [dedicated console](docs/CONSOLE.md) from the Admin console link in OpenBook. The workspace runs at the backend origin. It has platform totals, team access, official publishing, promotion controls, verification, moderation and audit logs. The Content tab lets administrators search and remove visible public posts, comments and live stories. Removing a comment also removes its replies. The member Verify action requires an active account with a confirmed email. Email confirmation alone never grants the public badge. Suspension revokes sessions. Self-deactivation is reversible at login. Permanent account deletion requires the current password and explicit UI confirmation.

**Discussions and galleries.** Apply `alembic upgrade head` before deploying the API. A feed card shows up to two visible top-level comments, prioritizing friends, replies and likes, with newer comments breaking ties. Select Comment or the count to open a post, change the sort order or expand a thread. Replies load separately in pages of 30. Multi-photo posts default to Collage. Choose Carousel before publishing or edit a post to switch layouts. The viewer can swipe, use arrows or choose a position below the photo.

**Profile picture and cover updates.** The camera menu offers View, Replace, Crop and Remove. Saving a new photo creates one update using the selected post audience, initially the account default. The update and full-screen viewer share reactions and comments. Profile picture visibility remains separate. Cover posts also respect profile visibility. Removing a photo from the header keeps published updates. Deleting a photo update removes the matching current photo. On a rolling deployment from the previous release, upgrade to `ca28d5518a0a`, deploy the new API to all instances, then upgrade to head to attach discussions to existing photos without adding them to timelines.

**Photo viewer and sharing.** Tap a post photo to open its full-screen viewer. Likes belong to the individual photo, and comments belong to the post. Removing a photo clears its likes. Reordering preserves them. Share on your profile reposts the original post. Copy link, OpenMessage and external apps link to the selected photo when opened from the viewer. Links require sign-in and follow the post audience. The device share picker appears in browsers with Web Share support.

**Photos** in new OpenMessage chats use encrypted file storage. The following applies to photos on profiles, covers, posts, comments and Stories. Set `IMGBB_API_KEY` in the backend environment only. Users can crop, rotate and zoom locally. The browser checks the actual file contents, including selections from cloud photo pickers without reliable MIME labels. It accepts JPEG, PNG, WebP, HEIC/HEIF, AVIF, GIF and BMP stills up to 32 MiB and 64 megapixels, downsizes large inputs, and sends at most 5 MiB per photo. Animated images become still photos. When needed, the browser loads [heic-to 1.6.7](https://www.npmjs.com/package/heic-to/v/1.6.7) for local conversion ([LGPL license](frontend/public/heic-to-license.txt)). A custom Content Security Policy should allow `worker-src 'self' blob:` for this converter. If the picker cannot read a cloud-only file, download the photo and select its local copy. The API validates resolution, strips metadata, re-encodes as WebP and enforces visibility before accessing cached or remote bytes. Posts support up to six photos. The profile Photos tab shows only visible posts.

**Storage and removal**. ImgBB files are accessible to anyone who obtains their direct URLs. OpenBook keeps the URLs server-side and returns asset IDs to browsers. Removing a photo in the app does not automatically delete the hosted copy. Review the private removal links and pending account removal events as described in [deployment instructions](docs/DEPLOY.md). Existing private S3 assets continue to use their bucket. Run `python -m app.cleanup` to retry up to 50 S3 deletions. Plan retention for abandoned uploads, deleted posts, audit records and transactional events.

**Install and alerts**. In Android Chrome, use Add to Home screen and select Install. Open Notifications to enable Web Push and send a test on each signed-in device. The service worker displays generic alerts and an offline navigation fallback. Messages and activity require connectivity. Logging out removes the session subscription. The API derives its VAPID key from the stable session secret. After rotating that secret, sign in and re-enable alerts. Push delivery runs as a best-effort background task.

**[OpenMessage 2.0](docs/OPENMESSAGE.md)** supports encrypted direct and group conversations, calls, voice notes and file sharing. Signed-in devices sync chat keys automatically. For older accounts, open a device that can read your messages during the first sync. Save a private recovery key from the key icon in `/messages` as a fallback. Earlier chat history remains unencrypted. Run `alembic upgrade head` before deploying the API.

The signed-in client listens on `/api/v1/messages/ws` for a change signal. Message contents go through the session-protected HTTP API, with CSRF checks on writes. The client catches up after reconnecting and checks every ten seconds while visible if sockets are unavailable. Allow the API's secure WebSocket origin in any custom content security policy. Use one Uvicorn worker on one instance for live delivery. Multiple workers would require a shared change broadcaster.

Email notifications and recovery email use best-effort in-process delivery. There is no durable retry worker. The user can request a replacement verification or reset link. Notification reads are database-backed. Review local age requirements, terms, privacy wording, moderation processes, backups and operational security before opening a public service.
See [the discovery, profiles, community and security guide](docs/NEXT.md) for Feed Control, Profile studio, OpenLive, self-service promotions, two-factor authentication and console rollouts.
