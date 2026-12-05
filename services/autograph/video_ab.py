"""64-bit A/B Pre-Segmented Video Watermarking, Instant `-c copy` Re-Stitching & Leak Verification."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import subprocess
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.fft import dctn, idctn

NUM_SEGMENTS = 64
FRAMES_PER_SEGMENT = 6
TARGET_FPS = 24
DCT_DELTA = 18.0  # Strong enough to survive H.264 CRF-28 re-encoding, visually clean


@dataclass(frozen=True)
class VideoIngestResult:
    slug: str
    segments: int
    width: int
    height: int
    duration_sec: float
    original_sha256: str
    preview_data_uri: str


@dataclass(frozen=True)
class VideoStitchResult:
    video_bytes: bytes
    autograph_id: str
    autographed_sha256: str
    stitch_ms: int
    variant_sequence: str


@dataclass(frozen=True)
class VideoVerifyResult:
    detected: bool
    autograph_id: str | None
    confidence: float
    segments_sampled: int
    variant_sequence: str


def _apply_ab_polarity_to_frame(rgb_frame: np.ndarray, polarity: float) -> np.ndarray:
    """
    Embed Variant A (polarity=-1.0, bit 0) or Variant B (polarity=+1.0, bit 1)
    across all 8x8 luma DCT blocks of a frame by biasing (3,2) vs (2,3) mid-frequency pairs.
    """
    h, w, _ = rgb_frame.shape
    bh, bw = h // 8, w // 8
    ch, cw = bh * 8, bw * 8

    rgb = rgb_frame.astype(np.float64)
    y = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    cb = -0.168736 * rgb[:, :, 0] - 0.331264 * rgb[:, :, 1] + 0.5 * rgb[:, :, 2] + 128.0
    cr = 0.5 * rgb[:, :, 0] - 0.418688 * rgb[:, :, 1] - 0.081312 * rgb[:, :, 2] + 128.0

    blocks = y[:ch, :cw].reshape(bh, 8, bw, 8).transpose(0, 2, 1, 3)
    dct_blocks = dctn(blocks, type=2, norm="ortho", axes=(-2, -1))

    c1 = dct_blocks[:, :, 3, 2]
    c2 = dct_blocks[:, :, 2, 3]
    mean = 0.5 * (c1 + c2)
    half = 0.5 * DCT_DELTA
    if polarity > 0:
        dct_blocks[:, :, 3, 2] = np.maximum(c1, mean + half)
        dct_blocks[:, :, 2, 3] = np.minimum(c2, mean - half)
    else:
        dct_blocks[:, :, 3, 2] = np.minimum(c1, mean - half)
        dct_blocks[:, :, 2, 3] = np.maximum(c2, mean + half)

    y_stego = idctn(dct_blocks, type=2, norm="ortho", axes=(-2, -1)).transpose(0, 2, 1, 3).reshape(ch, cw)
    y_out = y.copy()
    y_out[:ch, :cw] = np.clip(y_stego, 0.0, 255.0)

    r = y_out + 1.402 * (cr - 128.0)
    g = y_out - 0.344136 * (cb - 128.0) - 0.714136 * (cr - 128.0)
    b = y_out + 1.772 * (cb - 128.0)
    return np.clip(np.stack([r, g, b], axis=-1), 0, 255).astype(np.uint8)


def _measure_frame_polarity(rgb_frame: np.ndarray) -> float:
    """Measure average mid-frequency DCT polarity (3,2) - (2,3) across all 8x8 luma blocks."""
    h, w, _ = rgb_frame.shape
    bh, bw = h // 8, w // 8
    ch, cw = bh * 8, bw * 8
    rgb = rgb_frame.astype(np.float64)
    y = 0.299 * rgb[:ch, :cw, 0] + 0.587 * rgb[:ch, :cw, 1] + 0.114 * rgb[:ch, :cw, 2]
    blocks = y.reshape(bh, 8, bw, 8).transpose(0, 2, 1, 3)
    dct_blocks = dctn(blocks, type=2, norm="ortho", axes=(-2, -1))
    diff = dct_blocks[:, :, 3, 2] - dct_blocks[:, :, 2, 3]
    return float(np.mean(diff))


def _probe_video(path: Path) -> tuple[int, int, float]:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height:format=duration",
            "-of",
            "json",
            str(path),
        ],
        text=True,
    )
    info = json.loads(out)
    stream = info["streams"][0]
    w = int(stream["width"])
    h = int(stream["height"])
    dur = float(info.get("format", {}).get("duration") or 4.0)
    return w, h, dur


def _make_blurred_poster(rgb_frame: np.ndarray, price_usdc: str) -> str:
    img = Image.fromarray(rgb_frame, mode="RGB")
    img.thumbnail((640, 420), Image.Resampling.LANCZOS)
    img = img.filter(ImageFilter.GaussianBlur(radius=6))
    pw, ph = img.size
    draw = ImageDraw.Draw(img, "RGBA")
    band_h = max(44, ph // 5)
    y0 = (ph - band_h) // 2
    draw.rectangle((0, y0, pw, y0 + band_h), fill=(2, 6, 23, 185))
    draw.text(
        (20, y0 + band_h // 2 - 6),
        f"INK402 64-BIT A/B VIDEO  -  UNLOCK FOR {price_usdc} USDC",
        fill=(254, 240, 138, 245),
    )
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return f"data:image/png;base64,{base64.b64encode(buf.getvalue()).decode('ascii')}"


def _encode_variant_segments(
    frames: np.ndarray,
    width: int,
    height: int,
    out_dir: Path,
    variant_label: str,
) -> None:
    """Encode 64 aligned MPEG-TS segments with exact IDR keyframes every FRAMES_PER_SEGMENT."""
    total_frames = NUM_SEGMENTS * FRAMES_PER_SEGMENT
    assert frames.shape[0] == total_frames

    pattern = str(out_dir / f"seg_%02d_{variant_label}.ts")
    proc = subprocess.Popen(
        [
            "ffmpeg",
            "-y",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            f"{width}x{height}",
            "-r",
            str(TARGET_FPS),
            "-i",
            "pipe:0",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-crf",
            "22",
            "-pix_fmt",
            "yuv420p",
            "-g",
            str(FRAMES_PER_SEGMENT),
            "-keyint_min",
            str(FRAMES_PER_SEGMENT),
            "-sc_threshold",
            "0",
            "-f",
            "segment",
            "-segment_time",
            f"{FRAMES_PER_SEGMENT / TARGET_FPS:.6f}",
            "-segment_format",
            "mpegts",
            "-reset_timestamps",
            "0",
            pattern,
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    assert proc.stdin is not None
    proc.stdin.write(frames.tobytes())
    proc.stdin.close()
    stderr = proc.stderr.read() if proc.stderr else b""
    if proc.wait() != 0:
        raise RuntimeError(f"ffmpeg A/B encode failed: {stderr.decode(errors='ignore')}")


def ingest_video_ab(
    raw_bytes: bytes,
    slug: str,
    price_usdc: str,
    storage_root: Path,
) -> VideoIngestResult:
    """
    Pre-segment an uploaded video into 64 aligned A/B MPEG-TS segment pairs
    so any future buyer receives a unique 64-bit watermarked MP4 via instant `-c copy` stitching.
    """
    original_sha256 = hashlib.sha256(raw_bytes).hexdigest()
    slug_dir = storage_root / slug
    slug_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as tmp:
        in_path = Path(tmp) / "master.mp4"
        in_path.write_bytes(raw_bytes)
        orig_w, orig_h, orig_dur = _probe_video(in_path)

        # Normalize to multiple-of-16 dimensions (capped at 640px wide for fast local ingest)
        scale_w = min(orig_w, 640)
        scale_w = max(160, (scale_w // 16) * 16)
        scale_h = max(96, (int(round(orig_h * (scale_w / orig_w))) // 16) * 16)

        total_frames = NUM_SEGMENTS * FRAMES_PER_SEGMENT
        sample_fps = total_frames / max(orig_dur, 0.5)

        raw_rgb = subprocess.check_output(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(in_path),
                "-vf",
                f"fps={sample_fps:.6f},scale={scale_w}:{scale_h}:flags=lanczos",
                "-frames:v",
                str(total_frames),
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "pipe:1",
            ],
            stderr=subprocess.DEVNULL,
        )

        frame_bytes = scale_w * scale_h * 3
        extracted_count = len(raw_rgb) // frame_bytes
        if extracted_count < 1:
            raise ValueError("Could not decode any video frames from upload")

        frames = np.frombuffer(raw_rgb[: extracted_count * frame_bytes], dtype=np.uint8).reshape(
            extracted_count, scale_h, scale_w, 3
        )
        # Pad or trim cleanly to exact NUM_SEGMENTS * FRAMES_PER_SEGMENT
        if extracted_count < total_frames:
            pad = np.repeat(frames[-1:], total_frames - extracted_count, axis=0)
            frames = np.concatenate([frames, pad], axis=0)
        else:
            frames = frames[:total_frames]

        preview_data_uri = _make_blurred_poster(frames[0], price_usdc)

        # Build Variant A (bit 0 -> polarity -1) and Variant B (bit 1 -> polarity +1)
        frames_a = np.empty_like(frames)
        frames_b = np.empty_like(frames)
        for i in range(total_frames):
            frames_a[i] = _apply_ab_polarity_to_frame(frames[i], -1.0)
            frames_b[i] = _apply_ab_polarity_to_frame(frames[i], +1.0)

        _encode_variant_segments(frames_a, scale_w, scale_h, slug_dir, "A")
        _encode_variant_segments(frames_b, scale_w, scale_h, slug_dir, "B")

        duration_sec = round(total_frames / TARGET_FPS, 2)
        meta = {
            "slug": slug,
            "segments": NUM_SEGMENTS,
            "width": scale_w,
            "height": scale_h,
            "durationSec": duration_sec,
            "originalSha256": original_sha256,
        }
        (slug_dir / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")

        return VideoIngestResult(
            slug=slug,
            segments=NUM_SEGMENTS,
            width=scale_w,
            height=scale_h,
            duration_sec=duration_sec,
            original_sha256=original_sha256,
            preview_data_uri=preview_data_uri,
        )


def stitch_video_ab(slug: str, autograph_id: str, storage_root: Path) -> VideoStitchResult:
    """
    Re-stitch a unique 64-bit watermarked MP4 for a buyer in milliseconds using `-c copy`
    (zero re-encoding!), picking segment A (bit 0) or segment B (bit 1) for each of the 64 bits.
    """
    started = time.perf_counter()
    slug_dir = storage_root / slug
    if not (slug_dir / "meta.json").exists():
        raise ValueError(f"Video A/B segments not found for slug '{slug}'")

    aid_bytes = bytes.fromhex(autograph_id)
    if len(aid_bytes) != 8:
        raise ValueError("autograph_id must be 16 hex chars (64 bits)")

    bits: list[int] = []
    for byte in aid_bytes:
        for shift in range(7, -1, -1):
            bits.append((byte >> shift) & 1)

    variant_chars = ["B" if b == 1 else "A" for b in bits]
    variant_sequence = "".join(variant_chars)

    with tempfile.TemporaryDirectory() as tmp:
        list_path = Path(tmp) / "concat.txt"
        out_path = Path(tmp) / f"{autograph_id}.mp4"
        lines = []
        for idx, var in enumerate(variant_chars):
            seg_file = (slug_dir / f"seg_{idx:02d}_{var}.ts").resolve()
            if not seg_file.exists():
                raise ValueError(f"Missing pre-encoded segment {seg_file.name}")
            lines.append(f"file '{seg_file}'")
        list_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                str(list_path),
                "-c",
                "copy",
                "-movflags",
                "+faststart",
                str(out_path),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        video_bytes = out_path.read_bytes()

    stitch_ms = max(1, int((time.perf_counter() - started) * 1000))
    autographed_sha256 = hashlib.sha256(video_bytes).hexdigest()

    return VideoStitchResult(
        video_bytes=video_bytes,
        autograph_id=autograph_id.lower(),
        autographed_sha256=autographed_sha256,
        stitch_ms=stitch_ms,
        variant_sequence=variant_sequence,
    )


def verify_video_ab(raw_bytes: bytes) -> VideoVerifyResult:
    """
    Forensically extract the 64-bit A/B autograph_id from a leaked MP4 video
    by measuring the mid-frequency DCT polarity of each of the 64 segment midpoints.
    """
    with tempfile.TemporaryDirectory() as tmp:
        in_path = Path(tmp) / "leaked.mp4"
        in_path.write_bytes(raw_bytes)
        w, h, dur = _probe_video(in_path)

        # Sample 3 frames per segment and take the center frame of each segment to avoid boundary bleed
        samples_per_seg = 3
        total_samples = NUM_SEGMENTS * samples_per_seg
        sample_fps = total_samples / max(dur, 0.5)
        raw_rgb = subprocess.check_output(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(in_path),
                "-vf",
                f"fps={sample_fps:.6f}",
                "-frames:v",
                str(total_samples),
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "pipe:1",
            ],
            stderr=subprocess.DEVNULL,
        )

        frame_bytes = w * h * 3
        count = len(raw_rgb) // frame_bytes
        if count < NUM_SEGMENTS:
            return VideoVerifyResult(
                detected=False,
                autograph_id=None,
                confidence=0.0,
                segments_sampled=count,
                variant_sequence="",
            )

        frames = np.frombuffer(raw_rgb[: count * frame_bytes], dtype=np.uint8).reshape(
            count, h, w, 3
        )
        scores = np.zeros(NUM_SEGMENTS, dtype=np.float64)
        for seg_idx in range(NUM_SEGMENTS):
            # Pick the interior frame of segment `seg_idx`
            center = min(count - 1, int(round((seg_idx + 0.5) * (count / NUM_SEGMENTS))))
            scores[seg_idx] = _measure_frame_polarity(frames[center])
        bits = [1 if s >= 0.0 else 0 for s in scores]
        variant_sequence = "".join("B" if b == 1 else "A" for b in bits)

        out_bytes = bytearray()
        for i in range(0, 64, 8):
            val = 0
            for b in bits[i : i + 8]:
                val = (val << 1) | b
            out_bytes.append(val)
        autograph_id = out_bytes.hex()

        avg_margin = float(np.mean(np.abs(scores)))
        # Strong margin (> 0.45 DCT units) indicates an authentic A/B watermarked video
        detected = avg_margin >= 0.45
        confidence = round(min(1.0, avg_margin / (avg_margin + 1.0)), 3) if detected else 0.0

        return VideoVerifyResult(
            detected=detected,
            autograph_id=autograph_id if detected else None,
            confidence=confidence,
            segments_sampled=NUM_SEGMENTS,
            variant_sequence=variant_sequence,
        )
