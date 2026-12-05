"""Vectorized FFT mid-band spread-spectrum 64-bit (+16-bit CRC) audio watermarking."""

from __future__ import annotations

import hashlib
import io
import subprocess
import tempfile
import wave
from dataclasses import dataclass
from pathlib import Path

import numpy as np


def _crc16_ccitt(data: bytes) -> int:
    crc = 0xFFFF
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if (crc & 0x8000) else (crc << 1) & 0xFFFF
    return crc


def _hex_to_bits(hex_str: str) -> list[int]:
    raw = bytes.fromhex(hex_str)
    return [(b >> shift) & 1 for b in raw for shift in range(7, -1, -1)]


def _bits_to_hex(bits: list[int]) -> str:
    out = bytearray()
    for i in range(0, len(bits), 8):
        val = 0
        for b in bits[i : i + 8]:
            val = (val << 1) | b
        out.append(val)
    return out.hex()

FRAME_SIZE = 2048
BAND_START = 70   # ~1.5 kHz at 44.1 kHz
BAND_END = 260    # ~5.6 kHz at 44.1 kHz
BAND_LEN = BAND_END - BAND_START
TOTAL_BITS = 80   # 64-bit autograph_id + 16-bit CRC-16
EMBED_ALPHA = 0.22  # Robust to 192k AAC (.m4a) & MP3 (.mp3) psychoacoustic compression


def _pn_sequence(seed: int = 40201) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return rng.choice(np.array([-1.0, 1.0], dtype=np.float64), size=BAND_LEN)


PN_SEQ = _pn_sequence()


@dataclass(frozen=True)
class AudioEmbedResult:
    audio_bytes: bytes
    mime_type: str
    autograph_id: str
    original_sha256: str
    autographed_sha256: str
    snr_db: float
    frames_used: int
    duration_sec: float


@dataclass(frozen=True)
class AudioExtractResult:
    detected: bool
    autograph_id: str | None
    confidence: float
    crc_valid: bool
    frames_sampled: int


def _decode_to_pcm16(raw_bytes: bytes, filename: str = "audio.wav") -> tuple[np.ndarray, int, int]:
    """Decode WAV natively or any other audio format via ffmpeg into (samples[N, C], sr, channels)."""
    if raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WAVE":
        with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
            channels = wf.getnchannels()
            sample_width = wf.getsampwidth()
            sr = wf.getframerate()
            frames = wf.readframes(wf.getnframes())
            if sample_width == 2:
                pcm = np.frombuffer(frames, dtype=np.int16).astype(np.float64) / 32768.0
                return pcm.reshape(-1, channels), sr, channels

    with tempfile.TemporaryDirectory() as tmp:
        in_path = Path(tmp) / f"in{Path(filename).suffix or '.bin'}"
        out_path = Path(tmp) / "out.wav"
        in_path.write_bytes(raw_bytes)
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(in_path),
                "-acodec",
                "pcm_s16le",
                "-ar",
                "44100",
                "-ac",
                "1",
                str(out_path),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        return _decode_to_pcm16(out_path.read_bytes(), "out.wav")


def _encode_pcm16_wav(samples: np.ndarray, sr: int, channels: int) -> bytes:
    clipped = np.clip(samples, -1.0, 1.0)
    int16 = np.round(clipped * 32767.0).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(int16.tobytes())
    return buf.getvalue()


def _encode_compressed_audio(
    wav_bytes: bytes,
    output_format: str = "m4a",
) -> tuple[bytes, str]:
    """Encode watermarked PCM WAV into compact .m4a (AAC 192k) or .mp3 (LAME 192k)."""
    fmt = output_format.lower().lstrip(".")
    if fmt == "wav":
        return wav_bytes, "audio/wav"

    with tempfile.TemporaryDirectory() as tmp:
        in_path = Path(tmp) / "stego.wav"
        in_path.write_bytes(wav_bytes)
        if fmt == "mp3":
            out_path = Path(tmp) / "stego.mp3"
            cmd = [
                "ffmpeg",
                "-y",
                "-i",
                str(in_path),
                "-c:a",
                "libmp3lame",
                "-b:a",
                "192k",
                str(out_path),
            ]
            mime = "audio/mpeg"
        else:
            out_path = Path(tmp) / "stego.m4a"
            cmd = [
                "ffmpeg",
                "-y",
                "-i",
                str(in_path),
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-movflags",
                "+faststart",
                str(out_path),
            ]
            mime = "audio/mp4"

        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        return out_path.read_bytes(), mime


def embed_audio(
    raw_bytes: bytes,
    autograph_id: str,
    filename: str = "audio.m4a",
    output_format: str = "m4a",
) -> AudioEmbedResult:
    original_sha256 = hashlib.sha256(raw_bytes).hexdigest()
    samples, sr, channels = _decode_to_pcm16(raw_bytes, filename)
    n_samples = samples.shape[0]
    n_frames = n_samples // FRAME_SIZE
    if n_frames < TOTAL_BITS:
        raise ValueError(
            f"Audio too short for 64-bit forensic autograph (need at least {TOTAL_BITS * FRAME_SIZE / sr:.1f}s)."
        )

    id_bytes = bytes.fromhex(autograph_id)
    crc = _crc16_ccitt(id_bytes)
    payload_bits = _hex_to_bits(autograph_id) + [((crc >> i) & 1) for i in range(15, -1, -1)]
    signs = np.array([1.0 if payload_bits[i % TOTAL_BITS] == 1 else -1.0 for i in range(n_frames)])

    # Embed on channel 0 using vectorized rfft across all frames
    usable = n_frames * FRAME_SIZE
    ch0 = samples[:usable, 0].copy()
    frames = ch0.reshape(n_frames, FRAME_SIZE)
    spec = np.fft.rfft(frames, axis=1)

    mag = np.abs(spec[:, BAND_START:BAND_END])
    phase = np.angle(spec[:, BAND_START:BAND_END])
    # Pairwise adjacent-bin differential embedding (invariant to tonal spikes!)
    even = mag[:, 0::2]
    odd = mag[:, 1::2]
    pair_mean = np.maximum(0.5 * (even + odd), 0.02)
    delta = EMBED_ALPHA * pair_mean
    pos = signs[:, None] > 0
    new_even = np.where(pos, np.maximum(even, pair_mean + delta), np.minimum(even, np.maximum(0.0, pair_mean - delta)))
    new_odd = np.where(pos, np.minimum(odd, np.maximum(0.0, pair_mean - delta)), np.maximum(odd, pair_mean + delta))
    mod = np.empty_like(mag)
    mod[:, 0::2] = new_even
    mod[:, 1::2] = new_odd
    spec[:, BAND_START:BAND_END] = mod * np.exp(1j * phase)

    stego_frames = np.fft.irfft(spec, n=FRAME_SIZE, axis=1)
    out_samples = samples.copy()
    out_samples[:usable, 0] = stego_frames.reshape(-1)

    # Compute SNR in dB
    noise = out_samples[:usable, 0] - ch0
    sig_pow = float(np.mean(ch0**2)) + 1e-12
    noise_pow = float(np.mean(noise**2)) + 1e-12
    snr_db = round(float(10.0 * np.log10(sig_pow / noise_pow)), 2)

    wav_bytes = _encode_pcm16_wav(out_samples, sr, channels)
    out_bytes, mime_type = _encode_compressed_audio(wav_bytes, output_format=output_format)
    autographed_sha256 = hashlib.sha256(out_bytes).hexdigest()

    return AudioEmbedResult(
        audio_bytes=out_bytes,
        mime_type=mime_type,
        autograph_id=autograph_id.lower(),
        original_sha256=original_sha256,
        autographed_sha256=autographed_sha256,
        snr_db=snr_db,
        frames_used=n_frames,
        duration_sec=round(n_samples / sr, 2),
    )


def _try_extract_at_offset(ch0: np.ndarray, offset: int) -> AudioExtractResult:
    shifted = ch0[offset:]
    n_frames = shifted.shape[0] // FRAME_SIZE
    if n_frames < TOTAL_BITS:
        return AudioExtractResult(
            detected=False,
            autograph_id=None,
            confidence=0.0,
            crc_valid=False,
            frames_sampled=n_frames,
        )

    usable = n_frames * FRAME_SIZE
    frames = shifted[:usable].reshape(n_frames, FRAME_SIZE)
    spec = np.fft.rfft(frames, axis=1)
    mag = np.abs(spec[:, BAND_START:BAND_END])
    even = mag[:, 0::2]
    odd = mag[:, 1::2]
    pair_diff = np.sign(even - odd)
    corr = np.mean(pair_diff, axis=1)

    votes = np.zeros(TOTAL_BITS, dtype=np.float64)
    counts = np.zeros(TOTAL_BITS, dtype=np.float64)
    for idx in range(n_frames):
        slot = idx % TOTAL_BITS
        votes[slot] += corr[idx]
        counts[slot] += 1.0

    avg_votes = votes / np.maximum(counts, 1.0)
    recovered_bits = [1 if v >= 0.0 else 0 for v in avg_votes]
    id_hex = _bits_to_hex(recovered_bits[:64])
    expected_crc = _crc16_ccitt(bytes.fromhex(id_hex))
    recovered_crc = 0
    for b in recovered_bits[64:]:
        recovered_crc = (recovered_crc << 1) | b
    crc_valid = recovered_crc == expected_crc

    strength = float(np.mean(np.abs(avg_votes)))
    confidence = round(min(1.0, strength / (strength + 0.05)), 3) if crc_valid else 0.0

    return AudioExtractResult(
        detected=crc_valid,
        autograph_id=id_hex if crc_valid else None,
        confidence=confidence,
        crc_valid=crc_valid,
        frames_sampled=n_frames,
    )


def extract_audio(raw_bytes: bytes, filename: str = "audio.m4a") -> AudioExtractResult:
    samples, _sr, _channels = _decode_to_pcm16(raw_bytes, filename)
    ch0 = samples[:, 0]
    n_frames = ch0.shape[0] // FRAME_SIZE
    if n_frames < TOTAL_BITS:
        return AudioExtractResult(
            detected=False,
            autograph_id=None,
            confidence=0.0,
            crc_valid=False,
            frames_sampled=n_frames,
        )

    # Try offset 0 first (lossless WAV), then scan sub-frame + priming offsets (AAC/MP3)
    # Lock onto the first alignment that passes the 16-bit CRC-16 integrity check!
    offsets = [0] + list(range(128, FRAME_SIZE * 2, 128))
    best = AudioExtractResult(
        detected=False,
        autograph_id=None,
        confidence=0.0,
        crc_valid=False,
        frames_sampled=n_frames,
    )
    for off in offsets:
        res = _try_extract_at_offset(ch0, off)
        if res.crc_valid and res.confidence > best.confidence:
            best = res
            if best.confidence >= 0.7:
                return best
    return best
