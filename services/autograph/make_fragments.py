"""
Turn a video into two signed versions that a browser can put together without ffmpeg.

Both versions are fragmented MP4 files with 64 fragments of the same length. A buyer's file is the
shared header plus, for every bit of their ID, that fragment of version A (0) or B (1). Copying the
bytes one after the other is all it takes.

    uv run python make_fragments.py master.mov output-folder
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

from video_ab import (
    DCT_DELTA,
    NUM_SEGMENTS,
    _apply_ab_pair_to_frame,
    _measure_frame_polarity,
    _probe_video,
)

DELTA = DCT_DELTA
CRF = "30"
# Where in each slice the reader looks. Away from the edges, so neighbours don't bleed in.
LOOK_AT = (0.35, 0.65)


def boxes(data: bytes) -> list[tuple[str, int, int]]:
    """Type, start and end of every top-level MP4 box."""
    found = []
    at = 0
    while at < len(data):
        size = int.from_bytes(data[at : at + 4], "big")
        found.append((data[at + 4 : at + 8].decode("ascii"), at, at + size))
        at += size
    return found


def fragments(data: bytes) -> tuple[bytes, list[bytes]]:
    """The header, and each `moof` with its `mdat`."""
    parts = boxes(data)
    starts = [start for kind, start, _ in parts if kind == "moof"]
    end = max(end for kind, _, end in parts if kind == "mdat")
    return data[: starts[0]], [data[a:b] for a, b in zip(starts, [*starts[1:], end])]


def levels(file: Path, width: int, height: int, per_slice: int) -> list[float]:
    """What the reader measures in each slice when a version was not changed at all."""
    size = width * height * 3
    wanted = [int(share * per_slice) for share in LOOK_AT]
    pick = "+".join(f"eq(mod(n,{per_slice}),{i})" for i in wanted)
    raw = subprocess.check_output(
        ["ffmpeg", "-v", "error", "-i", str(file), "-an", "-vf", f"select='{pick}'"]
        + ["-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    )
    frames = np.frombuffer(raw, np.uint8).reshape(NUM_SEGMENTS, len(wanted), height, width, 3)
    return [
        round(sum(map(_measure_frame_polarity, frames[i])) / len(wanted), 4)
        for i in range(NUM_SEGMENTS)
    ]


def main(source: Path, output: Path) -> None:
    width, height, duration = _probe_video(source)
    frame_size = width * height * 3
    raw = subprocess.check_output(
        ["ffmpeg", "-v", "error", "-i", str(source), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    )
    count = len(raw) // frame_size
    if count % NUM_SEGMENTS:
        raise SystemExit(f"{count} frames can't be cut into {NUM_SEGMENTS} equal slices")
    per_slice = count // NUM_SEGMENTS

    with tempfile.TemporaryDirectory() as folder:
        sound = Path(folder) / "sound.m4a"
        subprocess.run(
            ["ffmpeg", "-v", "error", "-i", str(source), "-vn", "-c:a", "aac", "-b:a", "128k", str(sound)],
            check=True,
        )
        files = [Path(folder) / "a.mp4", Path(folder) / "b.mp4"]
        encoders = [
            subprocess.Popen(
                ["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24"]
                + ["-s", f"{width}x{height}", "-r", str(round(count / duration)), "-i", "-"]
                + ["-i", str(sound), "-map", "0:v", "-map", "1:a", "-c:a", "copy"]
                + ["-c:v", "libx264", "-preset", "slow", "-crf", CRF, "-pix_fmt", "yuv420p"]
                + ["-bf", "0", "-g", str(per_slice), "-keyint_min", str(per_slice)]
                + ["-sc_threshold", "0", "-movflags", "+frag_keyframe+empty_moov+default_base_moof"]
                + [str(file)],
                stdin=subprocess.PIPE,
            )
            for file in files
        ]
        for i in range(count):
            frame = np.frombuffer(raw, np.uint8, frame_size, i * frame_size)
            pair = _apply_ab_pair_to_frame(frame.reshape(height, width, 3), DELTA)
            for encoder, signed in zip(encoders, pair):
                encoder.stdin.write(signed.tobytes())
        for encoder in encoders:
            encoder.stdin.close()
            if encoder.wait():
                raise SystemExit("ffmpeg failed")
        with ThreadPoolExecutor() as pool:
            level_a, level_b = pool.map(lambda file: levels(file, width, height, per_slice), files)
        (header, a), (other_header, b) = (fragments(file.read_bytes()) for file in files)

    if header != other_header or len(a) != NUM_SEGMENTS or len(b) != NUM_SEGMENTS:
        raise SystemExit(f"The versions don't fit together: {len(a)} and {len(b)} fragments")
    output.mkdir(parents=True, exist_ok=True)
    (output / "promo-a.bin").write_bytes(header + b"".join(a))
    (output / "promo-b.bin").write_bytes(b"".join(b))
    manifest = {
        "width": width,
        "height": height,
        "seconds": duration,
        "header": len(header),
        "a": [len(part) for part in a],
        "b": [len(part) for part in b],
        "lookAt": LOOK_AT,
        "levelA": level_a,
        "levelB": level_b,
    }
    (output / "promo.json").write_text(json.dumps(manifest) + "\n")
    print(f"{len(header) + sum(map(len, a))} and {sum(map(len, b))} bytes")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
