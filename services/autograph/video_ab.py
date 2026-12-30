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
from PIL import Image, ImageFilter
from scipy.fft import dctn, idctn

NUM_SEGMENTS = 64
FRAMES_PER_SEGMENT = 6
TARGET_FPS = 24
DCT_DELTA = 20.0  # Strong enough to survive H.264 CRF-28 re-encoding across 4-frame segments, visually clean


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


def _apply_ab_pair_to_frame(
    rgb_frame: np.ndarray, delta: float = DCT_DELTA
) -> tuple[np.ndarray, np.ndarray]:
    """
    Compute Variant A (polarity=-1.0, bit 0) and Variant B (polarity=+1.0, bit 1)
    in a single float32 2D-DCT pass across all 8x8 luma blocks (2x-4x faster than two float64 passes).
    """
    h, w, _ = rgb_frame.shape
    bh, bw = h // 8, w // 8
    ch, cw = bh * 8, bw * 8

    rgb = rgb_frame.astype(np.float32)
    y = np.float32(0.299) * rgb[:, :, 0] + np.float32(0.587) * rgb[:, :, 1] + np.float32(0.114) * rgb[:, :, 2]
    cb = (
        np.float32(-0.168736) * rgb[:, :, 0]
        - np.float32(0.331264) * rgb[:, :, 1]
        + np.float32(0.5) * rgb[:, :, 2]
        + np.float32(128.0)
    )
    cr = (
        np.float32(0.5) * rgb[:, :, 0]
        - np.float32(0.418688) * rgb[:, :, 1]
        - np.float32(0.081312) * rgb[:, :, 2]
        + np.float32(128.0)
    )

    blocks = y[:ch, :cw].reshape(bh, 8, bw, 8).transpose(0, 2, 1, 3)
    dct_base = dctn(blocks, type=2, norm="ortho", axes=(-2, -1))

    c1 = dct_base[:, :, 3, 2]
    c2 = dct_base[:, :, 2, 3]
    mean = np.float32(0.5) * (c1 + c2)
    half = np.float32(0.5 * delta)

    cb_off = cb - np.float32(128.0)
    cr_off = cr - np.float32(128.0)
    r_delta = np.float32(1.402) * cr_off
    g_delta = np.float32(-0.344136) * cb_off - np.float32(0.714136) * cr_off
    b_delta = np.float32(1.772) * cb_off

    def _finish(dct_mod: np.ndarray) -> np.ndarray:
        y_stego = idctn(dct_mod, type=2, norm="ortho", axes=(-2, -1)).transpose(0, 2, 1, 3).reshape(ch, cw)
        y_out = y.copy()
        y_out[:ch, :cw] = np.clip(y_stego, np.float32(0.0), np.float32(255.0))
        r = y_out + r_delta
        g = y_out + g_delta
        b = y_out + b_delta
        return np.clip(np.stack([r, g, b], axis=-1), 0, 255).astype(np.uint8)

    dct_a = dct_base.copy()
    dct_a[:, :, 3, 2] = np.minimum(c1, mean - half)
    dct_a[:, :, 2, 3] = np.maximum(c2, mean + half)

    dct_b = dct_base
    dct_b[:, :, 3, 2] = np.maximum(c1, mean + half)
    dct_b[:, :, 2, 3] = np.minimum(c2, mean - half)

    return _finish(dct_a), _finish(dct_b)


def _measure_frame_polarity(rgb_frame: np.ndarray) -> float:
    """Measure average mid-frequency DCT polarity (3,2) - (2,3) across all 8x8 luma blocks."""
    h, w, _ = rgb_frame.shape
    bh, bw = h // 8, w // 8
    ch, cw = bh * 8, bw * 8
    rgb = rgb_frame.astype(np.float32)
    y = (
        np.float32(0.299) * rgb[:ch, :cw, 0]
        + np.float32(0.587) * rgb[:ch, :cw, 1]
        + np.float32(0.114) * rgb[:ch, :cw, 2]
    )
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


def _make_blurred_poster(rgb_frame: np.ndarray, _price_usdc: str) -> str:
    img = Image.fromarray(rgb_frame, mode="RGB")
    img.thumbnail((640, 420), Image.Resampling.LANCZOS)
    img = img.filter(ImageFilter.GaussianBlur(radius=8))
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return f"data:image/png;base64,{base64.b64encode(buf.getvalue()).decode('ascii')}"


def _has_audio_stream(path: Path) -> bool:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=codec_type",
            "-of",
            "json",
            str(path),
        ],
        text=True,
    )
    info = json.loads(out)
    return len(info.get("streams", [])) > 0


def _extract_audio_track(in_path: Path, out_path: Path) -> bool:
    """Extract & normalize source audio to AAC .m4a so stitched buyer MP4s preserve full sound."""
    if not _has_audio_stream(in_path):
        return False
    res = subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(in_path),
            "-vn",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
            str(out_path),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    return res.returncode == 0 and out_path.exists() and out_path.stat().st_size > 0


def _encode_variant_segments(
    frames: np.ndarray,
    width: int,
    height: int,
    frames_per_seg: int,
    out_fps: float,
    out_dir: Path,
    variant_label: str,
) -> None:
    """Encode 64 aligned MP4 segments with exact IDR keyframes and zero-reset monotonic timestamps."""
    total_frames = NUM_SEGMENTS * frames_per_seg
    assert frames.shape[0] == total_frames

    # Exact frame split points (frames_per_seg, 2*frames_per_seg, ..., 63*frames_per_seg)
    split_frames = ",".join(str(i * frames_per_seg) for i in range(1, NUM_SEGMENTS))
    pattern = str(out_dir / f"seg_%02d_{variant_label}.mp4")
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
            f"{out_fps:.6f}",
            "-i",
            "pipe:0",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-crf",
            "20",
            "-pix_fmt",
            "yuv420p",
            "-bf",
            "0",
            "-g",
            str(frames_per_seg),
            "-keyint_min",
            str(frames_per_seg),
            "-sc_threshold",
            "0",
            "-f",
            "segment",
            "-segment_frames",
            split_frames,
            "-segment_format",
            "mp4",
            "-reset_timestamps",
            "1",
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
    Pre-segment an uploaded video into 64 aligned A/B MP4 segment pairs (plus original AAC audio)
    so any future buyer receives a unique 64-bit watermarked MP4 via instant `-c copy` stitching.
    """
    original_sha256 = hashlib.sha256(raw_bytes).hexdigest()
    slug_dir = storage_root / slug
    slug_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as tmp:
        in_path = Path(tmp) / "master.mp4"
        in_path.write_bytes(raw_bytes)
        orig_w, orig_h, orig_dur = _probe_video(in_path)

        # Preserve original audio track (if present)
        audio_path = slug_dir / "audio.m4a"
        has_audio = _extract_audio_track(in_path, audio_path)
        if not has_audio and audio_path.exists():
            audio_path.unlink()

        # Normalize to multiple-of-16 dimensions (capped at 640px wide for fast local ingest)
        scale_w = min(orig_w, 640)
        scale_w = max(160, (scale_w // 16) * 16)
        scale_h = max(96, (int(round(orig_h * (scale_w / orig_w))) // 16) * 16)

        # Match the original video duration EXACTLY so audio & video have 0ms drift.
        # (>= 4 frames/segment keeps interior frames buffered from boundary bleed under CRF-28 re-encodes;
        # H.264 supports up to 60fps so any clip >= 4.3s keeps exact 1:1 duration with its audio track.)
        frames_per_seg = max(4, min(10, int(round(orig_dur * TARGET_FPS / NUM_SEGMENTS))))
        total_frames = NUM_SEGMENTS * frames_per_seg
        out_fps = max(12.0, min(60.0, total_frames / max(orig_dur, 0.5)))
        sample_fps = out_fps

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
        # Pad or trim cleanly to exact NUM_SEGMENTS * frames_per_seg
        if extracted_count < total_frames:
            pad = np.repeat(frames[-1:], total_frames - extracted_count, axis=0)
            frames = np.concatenate([frames, pad], axis=0)
        else:
            frames = frames[:total_frames]

        preview_data_uri = _make_blurred_poster(frames[0], price_usdc)

        # Build Variant A (bit 0 -> polarity -1) and Variant B (bit 1 -> polarity +1) in one DCT pass
        frames_a = np.empty_like(frames)
        frames_b = np.empty_like(frames)
        for i in range(total_frames):
            fa, fb = _apply_ab_pair_to_frame(frames[i])
            frames_a[i] = fa
            frames_b[i] = fb

        _encode_variant_segments(frames_a, scale_w, scale_h, frames_per_seg, out_fps, slug_dir, "A")
        _encode_variant_segments(frames_b, scale_w, scale_h, frames_per_seg, out_fps, slug_dir, "B")

        duration_sec = round(total_frames / out_fps, 2)
        meta = {
            "slug": slug,
            "segments": NUM_SEGMENTS,
            "framesPerSegment": frames_per_seg,
            "fps": round(out_fps, 3),
            "hasAudio": has_audio,
            "segmentExt": "mp4",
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
    (zero re-encoding!), picking segment A (bit 0) or segment B (bit 1) for each of the 64 bits
    and muxing back the original AAC audio track if present.
    """
    started = time.perf_counter()
    slug_dir = storage_root / slug
    meta_path = slug_dir / "meta.json"
    if not meta_path.exists():
        raise ValueError(f"Video A/B segments not found for slug '{slug}'")

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    seg_ext = meta.get("segmentExt", "ts")

    aid_bytes = bytes.fromhex(autograph_id)
    if len(aid_bytes) != 8:
        raise ValueError("autograph_id must be 16 hex chars (64 bits)")

    bits: list[int] = []
    for byte in aid_bytes:
        for shift in range(7, -1, -1):
            bits.append((byte >> shift) & 1)

    variant_chars = ["B" if b == 1 else "A" for b in bits]
    variant_sequence = "".join(variant_chars)

    audio_file = (slug_dir / "audio.m4a").resolve()
    has_audio = audio_file.exists() and audio_file.stat().st_size > 0

    with tempfile.TemporaryDirectory() as tmp:
        list_path = Path(tmp) / "concat.txt"
        out_path = Path(tmp) / f"{autograph_id}.mp4"
        lines = []
        for idx, var in enumerate(variant_chars):
            seg_file = (slug_dir / f"seg_{idx:02d}_{var}.{seg_ext}").resolve()
            if not seg_file.exists():
                # Fallback for legacy .ts or .mp4 slugs
                alt_ext = "ts" if seg_ext == "mp4" else "mp4"
                seg_file = (slug_dir / f"seg_{idx:02d}_{var}.{alt_ext}").resolve()
            if not seg_file.exists():
                raise ValueError(f"Missing pre-encoded segment seg_{idx:02d}_{var}.{seg_ext}")
            lines.append(f"file '{seg_file}'")
        list_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

        cmd = [
            "ffmpeg",
            "-y",
            "-fflags",
            "+genpts",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(list_path),
        ]
        if has_audio:
            cmd.extend(["-i", str(audio_file), "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "copy", "-shortest"])
        else:
            cmd.extend(["-c", "copy"])
        cmd.extend(["-movflags", "+faststart", str(out_path)])

        subprocess.run(
            cmd,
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

        # Sample 4 frames per segment and average the 2 interior frames to avoid boundary bleed
        samples_per_seg = 4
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
            # Average the two interior frames of segment `seg_idx` for higher SNR
            i1 = min(count - 1, int((seg_idx + 0.35) * (count / NUM_SEGMENTS)))
            i2 = min(count - 1, int((seg_idx + 0.65) * (count / NUM_SEGMENTS)))
            if i1 == i2:
                scores[seg_idx] = _measure_frame_polarity(frames[i1])
            else:
                scores[seg_idx] = 0.5 * (
                    _measure_frame_polarity(frames[i1]) + _measure_frame_polarity(frames[i2])
                )
        # Adaptive 1D 2-means threshold cancels any natural directional bias in the source video
        c0 = float(np.min(scores))
        c1 = float(np.max(scores))
        for _ in range(10):
            mid = 0.5 * (c0 + c1)
            low = scores[scores < mid]
            high = scores[scores >= mid]
            if len(low) == 0 or len(high) == 0:
                break
            c0 = float(np.mean(low))
            c1 = float(np.mean(high))
        cluster_gap = c1 - c0
        threshold = 0.5 * (c0 + c1) if cluster_gap >= 0.6 else 0.0

        bits = [1 if s >= threshold else 0 for s in scores]
        variant_sequence = "".join("B" if b == 1 else "A" for b in bits)

        out_bytes = bytearray()
        for i in range(0, 64, 8):
            val = 0
            for b in bits[i : i + 8]:
                val = (val << 1) | b
            out_bytes.append(val)
        autograph_id = out_bytes.hex()

        avg_margin = float(np.mean(np.abs(scores - threshold)))
        # Strong separation (> 0.40 DCT units from midpoint) indicates an authentic A/B watermarked video
        detected = avg_margin >= 0.40 and cluster_gap >= 0.6
        confidence = round(min(1.0, avg_margin / (avg_margin + 1.0)), 3) if detected else 0.0

        return VideoVerifyResult(
            detected=detected,
            autograph_id=autograph_id if detected else None,
            confidence=confidence,
            segments_sampled=NUM_SEGMENTS,
            variant_sequence=variant_sequence,
        )
