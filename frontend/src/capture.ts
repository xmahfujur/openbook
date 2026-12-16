import { tr } from "./translate";

// Invoke from the user gesture that starts recording, broadcasts or answers a call.
export async function capture(video: MediaTrackConstraints | false = false) {
  if (!navigator.mediaDevices?.getUserMedia)
    throw Error(
      tr(
        "Open OpenBook over HTTPS in Chrome or Safari to use your microphone.",
      ),
    );
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: { ideal: true },
        noiseSuppression: { ideal: true },
        autoGainControl: { ideal: true },
      },
      video,
    });
  } catch (error) {
    const name = (error as Error).name;
    if (name === "NotAllowedError" || name === "SecurityError") {
      throw Error(
        tr(
          video
            ? "Allow microphone and camera access for OpenBook in your browser’s site settings and device permissions, then try again."
            : "Allow microphone access for OpenBook in your browser’s site settings and device permissions, then try again.",
        ),
      );
    }
    if (name === "NotFoundError" || name === "OverconstrainedError")
      throw Error(
        tr(
          video
            ? "Check that your microphone and camera are connected."
            : "No microphone found. Connect a microphone and try again.",
        ),
      );
    if (name === "NotReadableError" || name === "AbortError")
      throw Error(
        tr(
          "Your device may be busy. Close other calls or recordings and try again.",
        ),
      );
    throw error;
  }
  if (!stream.getAudioTracks().some((track) => track.readyState === "live")) {
    stream.getTracks().forEach((t) => t.stop());
    throw Error(tr("No microphone found. Connect a microphone and try again."));
  }
  return stream;
}
