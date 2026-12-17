# Deploy OpenBook on Render and Neon

Use a standalone GitHub repository with `render.yaml`, `backend` and `frontend` at its root. The Blueprint declares two Render services. The database and media are external. No persistent Render disk, worker, Redis, or keep-alive is required.

## 1. Prepare GitHub

Connect Render to [xmahfujur/openbook](https://github.com/xmahfujur/openbook) or a fork you control. Use the main branch. To work on a local copy, run the following commands.

```sh
git clone https://github.com/xmahfujur/openbook.git
cd openbook
```

Check GitHub Actions before deploying. The workflow uses a disposable PostgreSQL service for backend tests and builds the frontend. Production secrets belong in Render's backend environment. Keep private .env files out of commits.

## 2. Create the PostgreSQL database

1. Sign in at [Neon](https://console.neon.tech/). Create a Free project, select a region close to the Render service and choose PostgreSQL 17 if available.
2. Open the project and choose **Connect**. Select the intended branch, database and role. Use an empty database dedicated to OpenBook. Copy the **connection string**. Preserve its SSL parameters, password escaping and query string. Do not include a shell command or surrounding quotes.
3. Use the pooled URL for the API. OpenBook derives the direct hostname for Alembic, keeping the database, role, password and TLS options unchanged. See [Neon connection pooling](https://neon.com/docs/connect/connection-pooling). The API uses a local pool of three connections and at most two overflow connections. It disables psycopg automatic prepared statements.
4. Store URLs in a secrets manager. Use a separate database or branch for tests. Configure backups and review the current storage and compute quotas before admitting users.

## 3. Apply the migration before serving traffic

Use a trusted local terminal with backend requirements installed. Save the Neon connection string as DATABASE_URL in the private file `backend/.env.neon`. This file is excluded from Git and Docker. The explicit Alembic target reads only the DATABASE_URL in that file and refuses to fall back to the default database. Verify the intended database and branch in Neon before upgrading. If the reported revision is already at head, skip the upgrade. Never run the development API against the production database.

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
alembic -x target=neon current
alembic -x target=neon upgrade head
alembic -x target=neon check
```

The baseline revision is 970d1458690d. Free services do not have Render's paid pre-deploy command. Apply new revisions through a trusted terminal before deploying dependent changes. Use compatible, incremental migrations and a backup. Coordinate deploys when schema changes are incompatible. Read [Render deploy commands](https://render.com/docs/deploys). The health route is a process check only.

## 4. Connect Render and configure both services

From the [Render Dashboard](https://dashboard.render.com/), choose **New → Blueprint**, connect GitHub, allow access to the selected repository, choose main and select render.yaml. Review the plan and supply the prompted values. Use the actual origins assigned by Render. If the names receive unique suffixes, correct both origin variables and redeploy before testing. If you prefer knowing both URLs before configuring email, use the manual path below.

The Blueprint uses auto-deploy on commits. It generates SESSION_SECRET once. Keep this stable across releases. Rotation invalidates outstanding links and login sessions. The frontend origin contains only the scheme and host. Omit the trailing slash on both origins. The URL prefix /api/v1 is added by the frontend client.

Render has no access to the private local file. Set the pooled DATABASE_URL in the API service environment. When rotating the database password, update this variable and the DATABASE_URL line in backend/.env.neon and restart any affected clients. Confirm the new connection using the migration check above.

### Manual alternative

1. **New → Static Site**. Select the repository and branch. Set root directory to frontend, build command to `npm ci && npm run build`, publish directory to `dist`, and NODE_VERSION to 22. Obtain its assigned HTTPS origin. Under Redirects/Rewrites create a Rewrite from `/*` to `/index.html` for React Router. Add the security headers listed in render.yaml. The initial build needs a second deploy once the API origin is known.
2. **New → Web Service**. Select the same repository and branch, root directory backend, runtime Python, instance Free, build command `pip install -r requirements.txt`, start command `uvicorn app.main:app --host 0.0.0.0 --port $PORT`, health path `/health`. Set the backend variables below. Use one worker. Deploy and note the actual API origin.
3. Set VITE_API_ORIGIN on the static site to the API's HTTPS origin. Rebuild the static site. Confirm FRONTEND_ORIGIN on the API matches the browser URL exactly. Enable automatic deploys on the selected branch. Check deployment logs for startup errors. See the [Blueprint reference](https://render.com/docs/blueprint-spec) and [static rewrites](https://render.com/docs/redirects-rewrites).

| API variable | Value |
| --- | --- |
| APP_ENV | production |
| PYTHON_VERSION | 3.12.10 as configured in the Blueprint |
| DATABASE_URL | Neon pooled or direct PostgreSQL connection string |
| SESSION_SECRET | Render-generated or independent random 32-byte hex secret |
| FRONTEND_ORIGIN | Exact HTTPS Static Site origin |
| CROSS_SITE | true for separate onrender.com sites, false for same-site custom subdomains |
| MIN_AGE | Set to the applicable minimum for your audience. The code defaults to 13 and permits higher thresholds. |
| EMAIL_PROVIDER_API_KEY, EMAIL_FROM | Verified sending configuration from step 5 |

Production uses Secure, HttpOnly, host-only cookies. For separate sites CROSS_SITE=true requests SameSite=None and Partitioned cookies. Test on your target browsers. Policies that block cross-site cookies can still prevent authentication. For broader compatibility use two HTTPS subdomains of the same registrable domain and set CROSS_SITE=false for SameSite=Lax. Update both origin variables and rebuild. Never remove the CSRF or Origin checks to work around cookie issues. See [Set-Cookie attributes](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie).

## 5. Configure email verification

The default integration uses [Resend's HTTPS email API](https://resend.com/docs/api-reference/emails/send-email). Create an account, add a domain you control, publish the DNS records requested by the provider, and wait for domain verification. Create a sending-only API key. In the web service Environment panel add EMAIL_PROVIDER_API_KEY and a valid sender address as EMAIL_FROM. Save and redeploy. For an alternative provider with the same bearer-authenticated JSON contract set EMAIL_PROVIDER_URL to its HTTPS endpoint. Different contracts require an adapter in app/providers.py.

Unconfigured production mail leaves new accounts pending and reports service unavailability. Configured registration checks the provider's HTTP result. A successful API response does not guarantee inbox delivery. Check the provider delivery dashboard for rejections and bounces. Recovery requests use generic responses to protect account privacy. Verification and recovery links are single-use. Development previews are disabled in production. A separate email plan or domain can incur costs.

## 6. Enable optional image storage

Set `IMGBB_API_KEY` on the Render API service and apply the latest Alembic revision before deploying. Never put it in Vite settings. Use [ImgBB's API page](https://api.imgbb.com/) to manage the key. New uploads use ImgBB when configured. The frontend needs `blob:` in its image policy for local previews. Test by changing a profile picture and opening it from another permitted account.

ImgBB direct links can be viewed outside OpenBook. Keep provider URLs and removal links private. Removing images in OpenBook changes app visibility only. For provider removal, an authorized operator can use the private `media_assets.delete_url` confirmation page for that asset. Account deletion puts these links into pending `imgbb.remove` events in `outbox_events` for manual removal. Only mark events processed after confirming removal. The S3 cleanup command does not process ImgBB events.

For private storage leave the ImgBB key unset and create a private S3-compatible bucket. Disable public access. Create bucket-scoped credentials allowing object read, write and delete in the uploads/ prefix. Add MEDIA_STORAGE_ENDPOINT (HTTPS service endpoint), MEDIA_STORAGE_BUCKET, MEDIA_STORAGE_ACCESS_KEY, MEDIA_STORAGE_SECRET_KEY and, if required, MEDIA_STORAGE_REGION. The default region is auto. Redeploy the API. No browser credentials or bucket CORS rules are needed because the backend streams authorized images. Configure retention for abandoned files and monitor bandwidth. If storage is omitted, publishing text works and the Photo action explains the missing configuration.

## 7. Verify the deployed service

1. Open the API's /health path and expect a JSON status of ok. Open the site directly at /register and refresh it to check the rewrite.
2. Create an account with an inbox you control. Confirm login is blocked pending verification. Check the actual email and ensure its link points to the Static Site. Click **Verify email**, then sign in. A reused link should fail.
3. Check password reset, revocation from Security settings, remember-me persistence and logout. If CSRF fails, inspect the exact Origin, credentials mode, HTTPS, cookie acceptance and CROSS_SITE.
4. With a second test account in another browser profile, exercise a request, acceptance, public and friends-only visibility, unfriending, private posts, comments, reactions and blocking. Try an image if configured. Confirm a blocked viewer loses image access.
5. To promote the initial admin, temporarily set ADMIN_EMAIL to the verified admin address in a trusted backend shell with the intended database configuration. Run `python -m app.admin` and clear ADMIN_EMAIL. Log in again and review a test report. Verify another member is denied access to /api/v1/admin.
6. Check provider logs, audit records, database usage, cold starts and deployment notifications. Review consent text and account age before public registration.

## Free hosting boundaries

[Render's free service documentation](https://render.com/docs/free) describes spin-down after 15 idle minutes, startup delays around a minute, ephemeral local files, usage allowances and scaling limits. Free Render PostgreSQL expires after 30 days. OpenBook uses Neon instead. Free hosting is intended for evaluation and small pilots. Monitor independent provider quotas and costs. Do not promise continuous availability. The frontend allows 95 seconds for requests and exposes loading and retry states. No periodic pings are sent.

## OpenReels

Set CLOUDINARY_URL on the Render **API web service** and redeploy. Use the Cloudinary environment format `cloudinary://API_KEY:API_SECRET@CLOUD_NAME`. Keep it out of Git, logs and the static frontend. Rotate exposed credentials in Cloudinary and update the Render value. Keep IMGBB_API_KEY for primary photo hosting.

New reels use Cloudinary. For photos, the API sanitizes the image before upload. It uses Cloudinary when ImgBB is unconfigured or fails to store the photo. No duplicate upload occurs on ImgBB success. Existing assets stay on their original provider. Cloudinary objects under openbook/reels, openbook/stories and openbook/uploads require authentication. Playback URLs expire after five minutes. Schedule python -m app.stories for expired stories even when nobody is posting.

S3-compatible storage is optional with Cloudinary. Keep its settings for older S3 uploads or use it alone without Cloudinary.

- MEDIA_STORAGE_ENDPOINT is the HTTPS endpoint of a private S3-compatible bucket.
- MEDIA_STORAGE_BUCKET is the bucket name.
- MEDIA_STORAGE_ACCESS_KEY and MEDIA_STORAGE_SECRET_KEY need read, write and delete access to the reels/ prefix. Include other media prefixes if sharing a bucket.
- MEDIA_STORAGE_REGION defaults to auto. Use the region required by your provider.
- GROQ_API_KEY enables optional captions via [Groq speech to text](https://console.groq.com/docs/speech-to-text). Only the trimmed audio is sent when a creator opts in. Provider fees may apply.

Uploads allow 50 MB and 60 seconds per reel. The API runs one FFmpeg transcode per worker at a time using temporary files. Output is 540 × 960 fast-start H.264 MP4 with AAC when sound is present. After checking access, the API issues a five-minute signed playback URL. Keep bucket access private and support byte range requests. Run python -m app.cleanup periodically to retry deletions. Monitor CPU, disk, bandwidth and timeouts. Development and test fall back to backend/.private-media. Production disables video publishing until Cloudinary or a bucket is configured.

Test with a short Only me clip. Check playback, audio, seeking and deletion. Verify a second account cannot view it.
