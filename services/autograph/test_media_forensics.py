"""Tests for Audio FFT watermarking and Video 64-bit A/B pre-segmented re-stitching."""

from __future__ import annotations

import io
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np

from audio_watermark import embed_audio, extract_audio
from video_ab import ingest_video_ab, stitch_video_ab, verify_video_ab


def _make_test_wav(duration_sec: float = 5.0, sr: int = 44100) -> bytes:
    t = np.linspace(0, duration_sec, int(sr * duration_sec), endpoint=False)
    sig = 0.25 * np.sin(2 * np.pi * 440 * t) + 0.15 * np.sin(2 * np.pi * 2200 * t)
    pcm = np.round(sig * 32767).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    return buf.getvalue()


def _make_test_mp4(tmp: Path) -> bytes:
    out = tmp / "sample.mp4"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=duration=4:size=320x240:rate=24",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            str(out),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return out.read_bytes()


def test_audio_64bit_embed_and_extract_m4a_and_mp3() -> None:
    wav_bytes = _make_test_wav(duration_sec=8.0)
    aid = "deadbeefcafebabe"

    # 1. Compact .m4a (AAC 192 kbps) — ~8x smaller than WAV!
    m4a = embed_audio(wav_bytes, aid, output_format="m4a")
    assert m4a.mime_type == "audio/mp4"
    assert len(m4a.audio_bytes) < len(wav_bytes) // 3
    ext_m4a = extract_audio(m4a.audio_bytes, filename="leaked.m4a")
    assert ext_m4a.detected is True
    assert ext_m4a.crc_valid is True
    assert ext_m4a.autograph_id == aid

    # 2. Compact .mp3 (LAME 192 kbps)
    mp3 = embed_audio(wav_bytes, aid, output_format="mp3")
    assert mp3.mime_type == "audio/mpeg"
    assert len(mp3.audio_bytes) < len(wav_bytes) // 3
    ext_mp3 = extract_audio(mp3.audio_bytes, filename="leaked.mp3")
    assert ext_mp3.detected is True
    assert ext_mp3.crc_valid is True
    assert ext_mp3.autograph_id == aid


def test_video_64bit_ab_ingest_instant_stitch_and_leak_verify() -> None:
    with tempfile.TemporaryDirectory() as tmp_str:
        tmp = Path(tmp_str)
        mp4_bytes = _make_test_mp4(tmp)

        ingested = ingest_video_ab(mp4_bytes, "test-clip", "1.00", tmp / "ab_store")
        assert ingested.segments == 64
        assert ingested.preview_data_uri.startswith("data:image/png;base64,")

        # Stitch unique copies for Buyer 1 and Buyer 2 via instant `-c copy`
        buyer1_id = "0123456789abcdef"
        buyer2_id = "fedcba9876543210"
        stitched1 = stitch_video_ab("test-clip", buyer1_id, tmp / "ab_store")
        stitched2 = stitch_video_ab("test-clip", buyer2_id, tmp / "ab_store")

        assert stitched1.autographed_sha256 != stitched2.autographed_sha256
        assert stitched1.variant_sequence != stitched2.variant_sequence
        assert len(stitched1.variant_sequence) == 64

        # Verify Buyer 1 direct copy
        v1 = verify_video_ab(stitched1.video_bytes)
        assert v1.detected is True
        assert v1.autograph_id == buyer1_id

        # Simulate a harsh social-media H.264 CRF-28 re-encode leak of Buyer 2's video!
        in_leak = tmp / "buyer2.mp4"
        reenc_leak = tmp / "buyer2_leaked_reencoded.mp4"
        in_leak.write_bytes(stitched2.video_bytes)
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(in_leak),
                "-c:v",
                "libx264",
                "-crf",
                "28",
                "-pix_fmt",
                "yuv420p",
                str(reenc_leak),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        v2 = verify_video_ab(reenc_leak.read_bytes())
        assert v2.detected is True
        assert v2.autograph_id == buyer2_id
