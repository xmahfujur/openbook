# OpenBook discovery, communities and account protection

## Navigation

- Feed Control at `/open/control` saves the choice of personalized or newest-first order per account on this device. Newest first uses the member's network on Home and the public timeline on Discover. Post options explain the leading reason on personalized feeds and offer more or less feedback.
- Profile studio at `/studio` lets members build an intro, choose a mode, add education, work and relationship information, link a music track or support provider and organize existing posts. The picker shows the latest 120 posts. Each collection respects post visibility. A highlight copies an active story to the profile with its audience. A photo highlight requires permanent hosting and removing it revokes the highlight in the app. Direct third-party image links can remain available.
- Privacy settings let members disable viewing signals, hide counts, filter new comments and lock the profile. Locking limits profile details, posts and stories to friends or the existing narrower audience. Community listings, activity, names and avatars may still be visible. Restricting someone hides their feed posts and prevents them from commenting on your posts. Existing comments, private messages and friendships remain.
- From Privacy, a teen can invite an adult friend. Both see approximate daily activity after acceptance. Guardians can set break reminders. Either can disconnect. The age check uses the account birthday. No private message access, identity verification or device-level enforcement is provided.
- Settings → Account provides a password-confirmed JSON export of member data. Encrypted messages remain ciphertext. It excludes raw media and secret keys.

## Communities

Open `/hub` from Communities or Spaces. Public means signed-in members. Private group titles and area are discoverable. Owners approve membership to read details and updates. Pages and groups support owner updates. Group members can also post. Marketplace listings are in BDT. Sellers and hiring teams can see interested members and open their profiles. Events accept invitations and RSVPs. Transactions, applicant screening, shipping and contracts happen outside OpenBook.

OpenLive streams directly between browsers using WebRTC. The host starts a live room and grants microphone and camera access. Up to six simultaneous viewers are supported by the host client. Keep the tab open. Listings time out after 55 seconds without a host heartbeat. Signaling packets are consumed on delivery and stale packets are discarded during streaming. Direct connections can expose IP addresses. Use the same TURN configuration as [OpenMessage](OPENMESSAGE.md) for restrictive networks. Larger audiences require a media server.

OpenCreators shows unique measured reach on each of the latest 30 posts, reactions and comments. Creator support uses an external payment or membership URL. OpenAds is a free pilot for public original posts with a destination and end date. A different publisher must approve before delivery. Editing the post returns an active campaign to review. Reach and clicks count unique participating accounts per post. There is no automated billing or payout service.

## Account security

Open `/settings/security` to enroll a time-based authenticator and store the eight single-use recovery codes offline. Enrollment revokes other sessions. Login requires a new code each time for enrolled accounts, including team accounts. Passkeys require HTTPS or localhost, the configured frontend origin and user verification. Register using your password and a current second factor when enabled. Registration and login challenges expire after four minutes and are single use. The admin console uses password plus the enrolled second factor. Enroll all staff accounts individually.

Keep SESSION_SECRET stable and backed up in secure secret storage. It protects the authenticator encryption key and recovery code digests. Plan a key migration before rotation. A lost secret can lock out enrolled users. Login alerts use unfamiliar browser or expired session heuristics and are also sent by email when mail is available. Automated moderation uses repeated text and excessive links. A numerical handle combined with spam flags on a recent account is a prompt for human review only.

## Operations

Use Alembic through revision `b383f266b1da` before deploying the API. The console is served at the API root. Audience & traffic refreshes every 15 seconds. Traffic relies on signed-in browser heartbeats about once per visible minute, with online status covering the last 95 seconds. Daily activity uses UTC. Monthly activity is a rolling 30-day count. Retention compares consecutive seven-day windows. Statistics build from release day. Locations are self-reported profile locations with at least five active members per displayed value. Daily counters are pruned after 70 days.

Platform controls → Site pauses signed-in member access for maintenance while staff retain access. The individual community switches support a stable account percentage with staff previews. Pausing a feature takes precedence. Use Warnings & appeals for moderator reviews and Campaign review for publisher decisions and announcements. Review audit trails and test with disposable accounts before expanding access.
