import { useState, useRef, useEffect } from "react";
import { api } from "./api";
import { Radio } from "lucide-react";
type Signal = { kind: "watch" | "offer" | "answer"; by: string; sdp: string };
export function OpenLive({
  id,
  owner,
  host,
}: {
  id: string;
  owner: string;
  host: boolean;
}) {
  const [status, set] = useState(""),
    [on, toggle] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!on) return;
    let stopped = false,
      timer = 0,
      stream: MediaStream | undefined;
    const peers = new Map<string, RTCPeerConnection>();
    const path = "/hub/" + id + "/stream";
    const end = () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      peers.forEach((p) => p.close());
      if (video.current) video.current.srcObject = null;
    };
    const fail = (e: unknown) => {
      if (!stopped) {
        end();
        toggle(false);
        set((e as Error).message);
      }
    };
    async function start() {
      if (host) {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: {
            width: { ideal: 640 },
            height: { ideal: 360 },
            frameRate: { ideal: 20 },
          },
        });
        if (stopped) return end();
        video.current!.srcObject = stream;
      }
      const iceServers = await api<RTCIceServer[]>("/chat/ice");
      if (stopped) return;
      set(host ? "Live · waiting for viewers" : "Connecting to host…");
      let requesting = !host,
        until = Date.now() + 35000;
      const packet = async (kind: string, to = "", sdp = "") =>
        api<Signal[]>(path, "POST", { kind, to, sdp });
      async function handle(s: Signal) {
        if (stopped) return;
        const existing = peers.get(s.by);
        if (s.kind === "answer" && host) {
          if (existing?.signalingState === "have-local-offer")
            await existing.setRemoteDescription({ type: "answer", sdp: s.sdp });
          return;
        }
        if (host ? s.kind !== "watch" : s.kind !== "offer" || s.by !== owner)
          return;
        if (!existing && peers.size >= 6) return;
        existing?.close();
        const pc = new RTCPeerConnection({ iceServers });
        peers.set(s.by, pc);
        pc.onconnectionstatechange = () => {
          if (stopped || peers.get(s.by) !== pc) return;
          if (
            ["closed", "failed", "disconnected"].includes(pc.connectionState)
          ) {
            peers.delete(s.by);
            pc.close();
            if (!host) fail(Error("Stream ended or disconnected."));
          }
          if (host)
            set(
              "Live · " +
                Array.from(peers.values()).filter(
                  (p) => p.connectionState === "connected",
                ).length +
                " watching",
            );
          else if (pc.connectionState === "connected") set("Watching live");
        };
        if (host) stream!.getTracks().forEach((t) => pc.addTrack(t, stream!));
        else {
          pc.ontrack = (e) => {
            if (!stopped && video.current)
              video.current.srcObject = e.streams[0];
          };
          await pc.setRemoteDescription({ type: "offer", sdp: s.sdp });
        }
        await pc.setLocalDescription(
          host ? await pc.createOffer() : await pc.createAnswer(),
        );
        if (pc.iceGatheringState !== "complete")
          await new Promise<void>((done) => {
            const timeout = setTimeout(done, 5000);
            pc.onicegatheringstatechange = () => {
              if (pc.iceGatheringState === "complete") {
                clearTimeout(timeout);
                done();
              }
            };
          });
        if (stopped || !pc.localDescription) return;
        for (const msg of await packet(
          host ? "offer" : "answer",
          s.by,
          pc.localDescription.sdp,
        ))
          await handle(msg);
      }
      async function poll() {
        if (stopped) return;
        if (
          !host &&
          Date.now() > until &&
          peers.get(owner)?.connectionState !== "connected"
        )
          throw Error("Host unavailable or stream full. Try again later.");
        const pending = await packet(
          requesting ? "watch" : "poll",
          requesting ? owner : "",
        );
        requesting = false;
        for (const s of pending) await handle(s);
        if (!stopped)
          timer = window.setTimeout(
            () => poll().catch(fail),
            host
              ? 2200
              : peers.get(owner)?.connectionState === "connected"
                ? 12000
                : 1800,
          );
      }
      await poll();
    }
    void start().catch(fail);
    return end;
  }, [on, id, host, owner]);
  return (
    <div className="obStack">
      {on && (
        <video
          ref={video}
          autoPlay
          playsInline
          muted={host}
          controls
          className="obFull"
        />
      )}
      <button
        className={on ? "danger" : "accent"}
        onClick={() => {
          set("");
          toggle(!on);
        }}
      >
        <Radio />
        {on ? "Disconnect" : host ? "Start broadcasting" : "Watch live"}
      </button>
      <small>
        {status ||
          "Small live room · up to six viewers. Direct connections may reveal your IP address. Keep this page open."}
      </small>
    </div>
  );
}
