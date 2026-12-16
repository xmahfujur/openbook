import {
  cleanup,
  render,
  screen,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CallSound } from "./Calls";
import { capture } from "./capture";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function audio() {
  const track = Object.assign(new EventTarget(), {
    kind: "audio",
    readyState: "live",
    muted: false,
    stop: vi.fn(),
  });
  const stream = {
    getAudioTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream;
  return { track, stream };
}
it("offers a user gesture to resume blocked playback and releases the player on hang-up", async () => {
  const { stream } = audio();
  const play = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockRejectedValueOnce(new DOMException("Blocked", "NotAllowedError"))
    .mockResolvedValue(undefined);
  const pause = vi
    .spyOn(HTMLMediaElement.prototype, "pause")
    .mockImplementation(() => {});
  const ui = render(<CallSound stream={stream} />);
  const player = ui.container.querySelector("audio")!;
  expect(player.srcObject).toBe(stream);
  fireEvent.click(await screen.findByRole("button", { name: "Enable sound" }));
  await waitFor(() => expect(screen.queryByText("Enable sound")).toBeNull());
  expect(play).toHaveBeenCalledTimes(2);
  expect(player.muted).toBe(false);
  fireEvent.pause(player);
  expect(screen.getByText("Enable sound")).toBeTruthy();
  ui.unmount();
  expect(pause).toHaveBeenCalled();
  expect(player.srcObject).toBeNull();
});
it("requests only the selected devices and explains blocked permissions", async () => {
  const { stream } = audio();
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  expect(await capture()).toBe(stream);
  expect(getUserMedia.mock.calls[0][0].video).toBe(false);
  expect(getUserMedia.mock.calls[0][0].audio.echoCancellation.ideal).toBe(true);
  getUserMedia.mockRejectedValue(
    new DOMException("Blocked", "NotAllowedError"),
  );
  await expect(capture()).rejects.toThrow(/Allow microphone access/);
  await expect(capture({ facingMode: "user" })).rejects.toThrow(
    /microphone and camera/,
  );
});
it("stops other captured tracks if no live microphone was returned", async () => {
  const { stream, track } = audio();
  track.readyState = "ended";
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: async () => stream },
  });
  await expect(capture()).rejects.toThrow(/No microphone/);
  expect(track.stop).toHaveBeenCalled();
});
