# OpenMessage 2.0

## Start a conversation

Open Messages. Use the key icon to reveal your private recovery key and store it in a password manager. Keep it secret. To use another browser, sign in, open the same panel and restore the key. Resetting a lost key requires your account password and cannot recover old messages.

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

Each browser keeps a private Curve25519 key in IndexedDB per account. Use trusted devices. Logging out leaves the chat key in browser storage so you can sign in again. Clearing site data removes it. Losing both the browser data and the recovery key loses access to the encrypted history. A compromised key puts past traffic at risk. If you suspect a compromise, reset the key on a clean browser and tell your contacts to check the new public key.

The client uses [TweetNaCl.js](https://github.com/dchest/tweetnacl-js) to encrypt each new message with a random secretbox key. It wraps that key for each participant with box and a fresh nonce. The authenticated content includes the room, author and message or call context. Attachments use a separate random key inside the encrypted message. The API checks the recipient key list against registered participants. First use relies on the server's key directory. Compare public keys over a separate trusted channel under Chat settings → Members and keys, particularly after a key change. Verify each device separately.

This protocol has no forward secrecy for stored messages and has not had an independent security audit. The server sees metadata including group names, participants, timestamps, reply references, reactions, read state, presence, typing and call events. Legacy messages remain unencrypted in the earlier history section. Local drafts are unencrypted. A compromised browser or web application can expose keys and content.

## Operations

1. Run `alembic upgrade head` before starting the new backend. Use HTTPS and WSS. WebSocket delivery and presence currently require a single API process. A multi-instance deployment needs shared signaling and presence.
2. New encrypted attachments are stored in PostgreSQL. The client limits individual files to 4 MiB. The server limits live encoded attachment data to 64 MB per sender. Monitor database space. New chat photos bypass ImgBB.
3. Both parties must have OpenBook open for a one-to-one call. Allow microphone access and, for video, camera access. WebRTC uses encrypted media and encrypted session descriptions. Direct connections can expose a peer's IP address. The default uses STUN. On networks where peers cannot connect directly, [configure a TURN relay](https://webrtc.org/getting-started/turn-server).
4. Set `CHAT_TURN_URL` to your TURN service URI, for example `turns:relay.example.org:443?transport=tcp`, and `CHAT_TURN_SECRET` to the matching coturn shared secret on the API only. The API issues one-hour credentials. Override `CHAT_STUN_URL` to change the STUN provider. Allow blob media in the frontend content security policy. Test calls between Wi-Fi and mobile data after configuring the relay.
