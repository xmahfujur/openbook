# OpenMessage 2.0

## Start a conversation

Open Messages. The inbox shows the latest message or an attachment label. Previews are decrypted on your device and do not mark messages as read.

Sign in on a second device normally. On the first upgrade, keep OpenBook open on a browser that can read your old chats until the new device shows them. A session from before the update may need to sign in again to receive a key. Once a password sign-in has saved the encrypted backup, later password sign-ins work with the other devices offline. A new passkey-only device needs an active device or a recovery key.

Use the key icon to save your private recovery key in a password manager. Keep it secret. If a historical key is missing, use **Recover earlier messages** to import a matching saved key. Only reset a lost key as a last resort. Resetting does not delete messages or recover a key you no longer have.

- Choose a friend or select New group and pick 2–15 friends. All members must open the updated app at least once to register a public key. To change the group roster, start another group. Leaving removes access. Blocking someone also removes you from groups you share with them.
- On a non-friend's profile, choose Message request. The recipient can accept or ignore it in Messages → Requests. This follows their friend request privacy setting. Acceptance enables messages and calls.
- Select the three dots on a message to reply, react, edit your own text or unsend your message. Tap the reply count to open the thread. The thread shows replies in the loaded history.
- Use the microphone to record, stop and review a voice note. Use the photo or document button to attach a file. Tap a received attachment to decrypt it locally. Only open documents you trust.
- Chat settings control your pin, theme and wallpaper. The disappearing timer applies to everyone for new messages sent after the change. Choose one minute, one hour, one day or one week. Expiry starts at send time. The API excludes expired items and files, then removes stored expired rows when the room list is fetched. Unsend and expiry cannot erase screenshots, downloads or backups.

## Call audio

OpenBook asks to use the microphone when you start or answer a voice call or record a voice note. Video calls and live broadcasts also request the camera. No access is requested when opening the inbox. Check both the browser's site permissions and your device's app permissions if access was denied.

- If you see **Enable sound**, tap it to start playback. Check your call or media volume and connected headphones.
- If your microphone is interrupted, select **Reconnect microphone**. OpenBook requests a new microphone track for the current call and preserves your mute setting.
- Ending a call releases its tracks. The browser controls whether to remember permissions.

## Privacy and recovery

Each browser keeps account keys in IndexedDB. Logging out leaves local chat keys for the next sign-in. Clearing site data removes them. Keep a recovery copy and enable two-factor authentication. Review active sessions in Settings and revoke unfamiliar ones. Revocation stops new API access but cannot erase keys or content already copied.

A successful password or passkey sign-in binds a fresh Curve25519 transport public key to that session. An unlocked browser sends an encrypted copy of the account key to each pending active session through the authenticated directory. Each packet uses an ephemeral TweetNaCl box key and nonce. The receiving browser checks that the recovered private key derives the registered account public key. Password sign-ins also create or use an AES-256-GCM backup with a random 96-bit IV. The browser derives its wrapping key with PBKDF2-HMAC-SHA256, 600,000 iterations and an account-specific salt. Changing or resetting the password clears this backup and revokes sessions. Sign in again on a browser with the key to rebuild it.

This convenience trusts the login service and device directory. An attacker who controls either can add devices, and the login server receives the account password. A stolen encrypted backup permits offline password guessing. This is not independent device verification or protection against a malicious server. Choose a strong, unique password. The API does not store plaintext message previews or raw chat private keys.

The client uses [TweetNaCl.js](https://github.com/dchest/tweetnacl-js) to encrypt each new message with a random secretbox key. It wraps that key for each participant with box and a fresh nonce. The authenticated content includes the room, author and message or call context. Attachments use a separate random key inside the encrypted message. The API checks the recipient key list against registered participants. Device changes keep the same account public key. Password-confirmed account key resets record prior public keys. The client accepts a rotation when the server lists its pinned key as a predecessor, and stops on an unexplained mismatch. Compare account keys over a separate trusted channel under Chat settings → Members and keys if in doubt. An unlocked client can rewrap available older keys to the current account key. No client can reconstruct a lost private key from a public key.

This protocol has no forward secrecy for stored messages and has not had an independent security audit. The server sees metadata including group names, participants, timestamps, reply references, reactions, read state, presence, typing and call events. Legacy messages remain unencrypted in the earlier history section. Local drafts are unencrypted. A compromised browser or web application can expose keys and content.

## Operations

1. Run `alembic upgrade head` before starting the new backend. Use HTTPS and WSS. WebSocket delivery and presence currently require a single API process. A multi-instance deployment needs shared signaling and presence.
2. New encrypted attachments are stored in PostgreSQL. The client limits individual files to 4 MiB. The server limits live encoded attachment data to 64 MB per sender. Monitor database space. New chat photos bypass ImgBB.
3. Both parties must have OpenBook open for a one-to-one call. Allow microphone access and, for video, camera access. WebRTC uses encrypted media and encrypted session descriptions. Direct connections can expose a peer's IP address. The default uses STUN. On networks where peers cannot connect directly, [configure a TURN relay](https://webrtc.org/getting-started/turn-server).
4. Set `CHAT_TURN_URL` to your TURN service URI, for example `turns:relay.example.org:443?transport=tcp`, and `CHAT_TURN_SECRET` to the matching coturn shared secret on the API only. The API issues one-hour credentials. Override `CHAT_STUN_URL` to change the STUN provider. Allow blob media in the frontend content security policy. Test calls between Wi-Fi and mobile data after configuring the relay.
