"""Bounded MP4/WebM processing. Only generated filenames reach FFmpeg."""

import io
import math
import struct
import subprocess
import wave
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore

import httpx
from imageio_ffmpeg import get_ffmpeg_exe

from .config import settings
from .security import fail

# Original eight-beat loops, shared by preview and final audio mix.
LOOPS = {
    "Morning light": (330, 392, 494, 587, 523, 494, 392, 294),
    "Night train": (220, 330, 440, 523, 494, 330, 294, 330),
    "Soft bells": (660, 0, 0, 0, 880, 0, 0, 0),
    "Heartbeat": (75, 65, 0, 0, 75, 65, 0, 0),
}
FILTERS = {
    "Natural": "null",
    "Mono": "hue=s=0",
    "Golden": "colorbalance=rs=.14:bs=-.09",
    "Vivid": "eq=saturation=1.4:contrast=1.08",
}
SLOT = BoundedSemaphore(1)
MAX_BYTES = 50 * 1024**2


@lru_cache(maxsize=4)
def sound(name):
    if name not in LOOPS:
        fail()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setparams((1, 2, 24000, 0, "NONE", ""))
        for freq in LOOPS[name]:
            samples = bytearray()
            for i in range(12000):
                t = i / 24000
                env = min(t * 90, 1) * math.exp(-8 * t) * min(1, (0.5 - t) * 80)
                phase = math.tau * freq * t
                samples.extend(
                    struct.pack(
                        "<h",
                        int(
                            12500 * env * (math.sin(phase) + 0.25 * math.sin(2 * phase))
                        ),
                    )
                )
            w.writeframes(samples)
    return buf.getvalue()


def run(args):
    try:
        return subprocess.run(
            [
                get_ffmpeg_exe(),
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-filter_threads",
                "1",
                *args,
            ],
            timeout=110,
            capture_output=True,
            check=True,
        )
    except (subprocess.SubprocessError, OSError):
        fail(
            "Could not process this clip. Try a shorter MP4 with a valid video track.",
            422,
        )


def transcribe(path):
    try:
        r = httpx.post(
            "https://api.groq.com/openai/v1/audio/transcriptions",
            headers={"Authorization": "Bearer " + settings.groq_api_key},
            files={"file": ("speech.wav", path.read_bytes(), "audio/wav")},
            data={"model": "whisper-large-v3-turbo", "response_format": "verbose_json"},
            timeout=35,
        )
        r.raise_for_status()
        return [
            {
                "start": float(s["start"]),
                "end": float(s["end"]),
                "text": s["text"].strip()[:500],
            }
            for s in r.json()["segments"]
            if s["text"].strip()
        ]
    except (httpx.HTTPError, KeyError, TypeError, ValueError):
        fail("Captioning failed. Retry, or turn off automatic captions.", 502)


def render(file, start, duration, look, track, mute, captions, save):
    if look not in FILTERS or (track and track not in LOOPS):
        fail("Unknown effect or sound.", 422)
    if captions and (mute or not settings.groq_api_key):
        fail(
            "Automatic captions need original sound and a configured caption service.",
            422,
        )
    if not SLOT.acquire(blocking=False):
        fail("Another video is processing. Please retry shortly.", 429)
    try:
        with TemporaryDirectory() as work:
            folder = Path(work)
            raw = folder / "source"
            head = file.read(16)
            if head[4:8] == b"ftyp":
                fmt = "mov"
            elif head[:4] == bytes.fromhex("1a45dfa3"):
                fmt = "matroska"
            else:
                fail("Choose an MP4, MOV or WebM video.", 422)
            with raw.open("wb") as dst:
                dst.write(head)
                while chunk := file.read(1024**2):
                    if dst.tell() + len(chunk) > MAX_BYTES:
                        fail("Maximum reel size is 50 MB.", 413)
                    dst.write(chunk)
            source = [
                "-protocol_whitelist",
                "file",
                "-f",
                fmt,
                "-threads",
                "1",
                "-max_pixels",
                "9000000",
                "-ss",
                str(start),
                "-t",
                str(duration),
                "-i",
                str(raw),
            ]
            clip = folder / "clip.mp4"
            vf = (
                "fps=24,crop=min(iw\\,ih*9/16):min(ih\\,iw*16/9),scale=540:960,setsar=1,"
                + FILTERS[look]
            )
            run(
                [
                    *source,
                    "-map",
                    "0:V:0",
                    "-map",
                    "0:a:0?",
                    "-map_metadata",
                    "-1",
                    "-map_chapters",
                    "-1",
                    "-vf",
                    vf,
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "24",
                    "-threads",
                    "1",
                    "-pix_fmt",
                    "yuv420p",
                    "-ac",
                    "2",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "112k",
                    *(["-an"] if mute else []),
                    "-t",
                    str(duration),
                    "-movflags",
                    "+faststart",
                    str(clip),
                ]
            )
            # Check for a decoded frame even if the requested start exceeded EOF.
            if not run(
                [
                    "-i",
                    str(clip),
                    "-frames:v",
                    "1",
                    "-s",
                    "1x1",
                    "-pix_fmt",
                    "gray",
                    "-f",
                    "rawvideo",
                    "pipe:1",
                ]
            ).stdout:
                fail("Choose a start time inside your clip.", 422)
            speech = folder / "speech.wav"
            subs = []
            if track or captions:
                has_audio = (
                    b"a,"
                    in run(
                        [
                            "-i",
                            str(clip),
                            "-map",
                            "0",
                            "-c",
                            "copy",
                            "-f",
                            "streamhash",
                            "-",
                        ]
                    ).stdout
                )
                if captions:
                    if not has_audio:
                        fail("This clip has no audio for captions.", 422)
                    run(
                        [
                            "-i",
                            str(clip),
                            "-vn",
                            "-ac",
                            "1",
                            "-ar",
                            "16000",
                            str(speech),
                        ]
                    )
                    subs = transcribe(speech)
                if track:
                    song = folder / "loop.wav"
                    song.write_bytes(sound(track))
                    mixed = folder / "mix.mp4"
                    mix = (
                        [
                            "-filter_complex",
                            "[1:a]volume=0.45[m];[0:a][m]amix=inputs=2:duration=longest:normalize=0[a]",
                            "-map",
                            "[a]",
                        ]
                        if has_audio
                        else ["-map", "1:a"]
                    )
                    run(
                        [
                            "-i",
                            str(clip),
                            "-stream_loop",
                            "-1",
                            "-i",
                            str(song),
                            "-map",
                            "0:v",
                            *mix,
                            "-c:v",
                            "copy",
                            "-c:a",
                            "aac",
                            "-shortest",
                            "-t",
                            str(duration),
                            "-movflags",
                            "+faststart",
                            str(mixed),
                        ]
                    )
                    clip = mixed
            save(clip)
            return subs
    finally:
        SLOT.release()
