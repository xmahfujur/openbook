import { useEffect, useRef, useState } from "react";
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff, X } from "lucide-react";
import { api } from "./api";
import { Avatar, useMe } from "./common";
import { tr } from "./translate";
import {
  type Room,
  type Signal,
  type Identity,
  encrypt,
  decrypt,
} from "./secureChat";

type Offer = { video: boolean; description: RTCSessionDescriptionInit };
type Call = {
  id: string;
  room: Room;
  video: boolean;
  offer?: Offer;
  pc?: RTCPeerConnection;
  local?: MediaStream;
  other?: MediaStream;
  timer?: number;
  ended?: boolean;
};
export const startCall = (room: Room, video: boolean) =>
  window.dispatchEvent(
    new CustomEvent("om:start", { detail: { room, video } }),
  );
function stop(c: Call) {
  c.ended = true;
  clearTimeout(c.timer);
  c.local?.getTracks().forEach((t) => t.stop());
  c.other?.getTracks().forEach((t) => t.stop());
  c.pc?.close();
}
function Media({
  stream,
  local = false,
}: {
  stream: MediaStream;
  local?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.srcObject = stream;
    void el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [stream]);
  return (
    <video
      controls={!local}
      muted={local}
      playsInline
      autoPlay
      className={local ? "myCamera" : "theirCamera"}
      ref={ref}
    />
  );
}
async function relay(c: Call, kind: Signal["kind"], key?: Identity) {
  const envelope = key
    ? encrypt(key, c.room, kind + ":" + c.id, {
        video: c.video,
        description: c.pc!.localDescription!.toJSON(),
      })
    : undefined;
  await api("/chat/" + c.room.id + "/signal", "POST", {
    kind,
    session: c.id,
    envelope,
  });
}
async function describe(pc: RTCPeerConnection) {
  if (pc.iceGatheringState === "complete") return;
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const timer = window.setTimeout(done, 5500);
    function check() {
      if (pc.iceGatheringState === "complete") done();
    }
    pc.addEventListener("icegatheringstatechange", check);
  });
}
export function Calls({ self }: { self: Identity }) {
  const uid = useMe().person.id;
  const current = useRef<Call | undefined>(undefined);
  const [phase, set] = useState(""),
    [warning, warn] = useState("");
  const [muted, mute] = useState(false),
    [hidden, hide] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    function finish(c: Call, kind?: "end" | "decline", notice = "") {
      if (c !== current.current) return;
      current.current = undefined;
      if (kind) void relay(c, kind).catch(() => {});
      stop(c);
      set("");
      warn(notice);
    }
    function show(c: Call, status: string) {
      current.current = c;
      c.timer = window.setTimeout(
        () => finish(c, "end", tr("Call timed out.")),
        60000,
      );
      set(status);
      warn("");
      mute(false);
      hide(false);
    }
    async function connect(c: Call) {
      try {
        set("Connecting…");
        if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection)
          throw Error(
            tr(
              "Calls need camera or microphone access in a supported browser.",
            ),
          );
        const local = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: c.video
            ? { facingMode: "user", width: { ideal: 640 } }
            : false,
        });
        if (c.ended) {
          local.getTracks().forEach((t) => t.stop());
          return;
        }
        c.local = local;
        const iceServers = await api<RTCIceServer[]>("/chat/ice");
        if (c.ended) return;
        const pc = (c.pc = new RTCPeerConnection({ iceServers }));
        pc.ontrack = (e) => {
          if (!c.ended) {
            c.other = e.streams[0];
            set("Connecting…");
          }
        };
        pc.onconnectionstatechange = () => {
          if (c.ended) return;
          if (pc.connectionState === "connected") {
            clearTimeout(c.timer);
            set("Connected");
          }
          if (pc.connectionState === "failed")
            finish(c, "end", tr("Could not connect on this network."));
          if (pc.connectionState === "disconnected") {
            set("Reconnecting…");
            clearTimeout(c.timer);
            c.timer = window.setTimeout(
              () => finish(c, "end", tr("Call disconnected.")),
              15000,
            );
          }
        };
        local.getTracks().forEach((t) => pc.addTrack(t, local));
        if (c.offer) await pc.setRemoteDescription(c.offer.description);
        await pc.setLocalDescription(
          c.offer ? await pc.createAnswer() : await pc.createOffer(),
        );
        await describe(pc);
        if (c.ended) return;
        set(c.offer ? "Connecting…" : "Calling…");
        await relay(c, c.offer ? "answer" : "offer", self);
      } catch (e) {
        finish(c, "end", (e as Error).message);
      }
    }
    const start = (e: Event) => {
      if (current.current) return;
      const { video, room } = (e as CustomEvent).detail;
      if (room.title || room.state === "pending") return;
      const c = { room, video, id: crypto.randomUUID() };
      show(c, "Connecting…");
      void connect(c);
    };
    async function handle(e: Event) {
      const s = (e as CustomEvent<Signal>).detail;
      if (s.kind === "typing") return;
      const call = current.current;
      try {
        if (s.kind === "offer" && s.envelope) {
          const rooms = await api<Room[]>("/chat/rooms");
          const room = rooms.find(
            (r) =>
              r.id === s.room &&
              !r.title &&
              r.state !== "pending" &&
              r.users.some((u) => u.id === s.source),
          );
          if (!room) return;
          const offer = decrypt<Offer>(
            self,
            room,
            "offer:" + s.session,
            s.source,
            s.envelope,
          );
          if (offer.description.type !== "offer") return;
          const c = { id: s.session, room, video: !!offer.video, offer };
          if (current.current) {
            void relay(c, "decline").catch(() => {});
            return;
          }
          show(c, "Incoming call");
        } else if (call && call.id === s.session && call.room.id === s.room) {
          if (s.kind === "answer" && s.envelope && call.pc && !call.offer) {
            const answer = decrypt<Offer>(
              self,
              call.room,
              "answer:" + call.id,
              s.source,
              s.envelope,
            );
            if (answer.description.type === "answer")
              await call.pc.setRemoteDescription(answer.description);
          } else if (s.kind === "end" || s.kind === "decline")
            finish(
              call,
              undefined,
              s.kind === "decline" ? tr("Call declined.") : "",
            );
        }
      } catch (e) {
        if (call && call.id === s.session)
          finish(call, "end", (e as Error).message);
        else warn(tr("Cannot verify this call."));
      }
    }
    const action = (e: Event) => {
      const c = current.current;
      if (!c) return;
      const a = (e as CustomEvent).detail;
      if (a === "accept") {
        void connect(c);
        return;
      }
      finish(c, a === "decline" ? "decline" : "end");
    };
    const leave = () => {
      if (current.current) finish(current.current, "end");
    };
    window.addEventListener("om:start", start);
    window.addEventListener("om:signal", handle);
    window.addEventListener("om:call", action);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("om:start", start);
      window.removeEventListener("om:signal", handle);
      window.removeEventListener("om:call", action);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [self.public, self.account, !!self.secret]);
  const c = current.current;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
  }, [c]);
  const act = (detail: string) =>
    window.dispatchEvent(new CustomEvent("om:call", { detail }));
  if (!c)
    return warning ? (
      <div className="callWarning" role="alert">
        {warning}
        <button onClick={() => warn("")} aria-label={tr("Close")}>
          <X />
        </button>
      </div>
    ) : null;
  const peer = c.room.users.find((x) => x.id !== uid)!;
  const incoming = phase === "Incoming call";
  return (
    <dialog
      ref={ref}
      className="omCall"
      aria-label={tr("Call")}
      onCancel={(e) => {
        e.preventDefault();
        act(incoming ? "decline" : "end");
      }}
    >
      <div className="callStage" data-video={c.video}>
        {c.other && <Media stream={c.other} />}
        {c.video && c.local && !hidden && <Media stream={c.local} local />}
        <div className="caller">
          {(!c.video || !c.other) && <Avatar user={peer} />}
          <strong>{peer.name}</strong>
          <small>
            {tr(c.video ? "Video call" : "Voice call")} · {tr(phase)}
          </small>
        </div>
        <div className="callButtons">
          {incoming ? (
            <button aria-label={tr("Answer")} onClick={() => act("accept")}>
              {c.video ? <Video /> : <Phone />}
            </button>
          ) : (
            <>
              <button
                disabled={!c.local}
                aria-label={tr(muted ? "Unmute" : "Mute")}
                onClick={() => {
                  c.local?.getAudioTracks().forEach((t) => (t.enabled = muted));
                  mute(!muted);
                }}
              >
                {muted ? <MicOff /> : <Mic />}
              </button>
              {c.video && (
                <button
                  disabled={!c.local}
                  aria-label={tr("Toggle camera")}
                  onClick={() => {
                    c.local
                      ?.getVideoTracks()
                      .forEach((t) => (t.enabled = hidden));
                    hide(!hidden);
                  }}
                >
                  {hidden ? <VideoOff /> : <Video />}
                </button>
              )}
            </>
          )}
          <button
            aria-label={tr(incoming ? "Decline" : "Hang up")}
            onClick={() => act(incoming ? "decline" : "end")}
          >
            <PhoneOff />
          </button>
        </div>
      </div>
    </dialog>
  );
}
