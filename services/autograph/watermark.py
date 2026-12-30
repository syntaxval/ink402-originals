"""
Perceptual image watermark for ink402 Autographs.

Every 8x8 block of the picture carries one bit: whether its DCT coefficient (2, 3) is larger or
smaller than (3, 2). A 10x8 tile of blocks holds the 64-bit autograph_id and a 16-bit CRC, and the
tile repeats across the whole picture. The reader adds up all the copies of a bit, so a crop or
strong JPEG compression costs some of them but not the ID.

`apps/web/src/showcase/watermark.ts` is the same algorithm for the browser. Change both together.
"""

from __future__ import annotations

import hashlib
import io
import zlib
from dataclasses import dataclass

import numpy as np
from PIL import Image
from scipy.fft import dctn, idctn

# 64-bit autograph_id (16 hex chars) + 16-bit CRC = 80 bits total
PAYLOAD_HEX_LEN = 16
ID_BITS = 64
CRC_BITS = 16
TOTAL_BITS = ID_BITS + CRC_BITS

# Two coefficients that JPEG quantizes about equally
COEF_A = (2, 3)
COEF_B = (3, 2)
DEFAULT_STRENGTH = 26.0

TILE_W = 10
TILE_H = 8
# One block with a hard edge must not outvote many quiet ones.
VOTE_CLIP = 20.0
# 5120 offsets are tried and the CRC has 16 bits, so a match alone can be luck.
MIN_CONFIDENCE = 0.6
# Searching for a shifted grid only looks at the middle of very large pictures.
SEARCH_SIZE = 2048


def _pattern() -> np.ndarray:
    coefficients = np.zeros((8, 8))
    coefficients[COEF_A] = 1.0
    coefficients[COEF_B] = -1.0
    return idctn(coefficients, norm="ortho")


# The dot product of a block with this is coefficient A minus coefficient B.
PATTERN = _pattern()


@dataclass(frozen=True)
class EmbedResult:
    image_bytes: bytes
    autograph_id: str
    original_sha256: str
    autographed_sha256: str
    psnr_db: float
    blocks_used: int


@dataclass(frozen=True)
class ExtractResult:
    detected: bool
    autograph_id: str | None
    confidence: float
    crc_valid: bool
    blocks_sampled: int


def _crc16(data: bytes) -> int:
    return zlib.crc32(data) & 0xFFFF


def _id_to_bits(autograph_id: str) -> list[int]:
    clean = autograph_id.strip().lower()
    if len(clean) != PAYLOAD_HEX_LEN:
        raise ValueError(f"autograph_id must be exactly {PAYLOAD_HEX_LEN} hex characters")
    raw = bytes.fromhex(clean)
    crc = _crc16(raw)
    full = raw + crc.to_bytes(2, "big")
    bits: list[int] = []
    for byte in full:
        for shift in range(7, -1, -1):
            bits.append((byte >> shift) & 1)
    return bits


def _bits_to_id(bits: list[int]) -> tuple[str, bool]:
    if len(bits) != TOTAL_BITS:
        raise ValueError(f"Expected {TOTAL_BITS} bits, got {len(bits)}")
    raw_bytes = bytearray()
    for i in range(0, TOTAL_BITS, 8):
        val = 0
        for b in bits[i : i + 8]:
            val = (val << 1) | (1 if b else 0)
        raw_bytes.append(val)
    id_bytes = bytes(raw_bytes[:8])
    crc_read = int.from_bytes(raw_bytes[8:10], "big")
    return id_bytes.hex(), crc_read == _crc16(id_bytes)


def _luma(rgb: np.ndarray) -> np.ndarray:
    return rgb[..., 0] * 0.299 + rgb[..., 1] * 0.587 + rgb[..., 2] * 0.114


def _differences(luma: np.ndarray) -> np.ndarray:
    blocks_y, blocks_x = luma.shape[0] // 8, luma.shape[1] // 8
    blocks = luma[: blocks_y * 8, : blocks_x * 8].reshape(blocks_y, 8, blocks_x, 8)
    return np.einsum("aibj,ij->ab", blocks, PATTERN)


def _tally(differences: np.ndarray) -> tuple[np.ndarray, float]:
    """Add up all copies of each bit. Confidence is how much the copies agree."""
    votes = np.clip(differences, -VOTE_CLIP, VOTE_CLIP)
    sums = np.zeros((TILE_H, TILE_W))
    sizes = np.zeros((TILE_H, TILE_W))
    for row in range(TILE_H):
        for column in range(TILE_W):
            copies = votes[row::TILE_H, column::TILE_W]
            sums[row, column] = copies.sum()
            sizes[row, column] = np.abs(copies).sum()
    return sums, float(np.mean(np.abs(sums) / np.maximum(sizes, 1e-6)))


def _center(luma: np.ndarray) -> np.ndarray:
    top = max(0, (luma.shape[0] - SEARCH_SIZE) // 2)
    left = max(0, (luma.shape[1] - SEARCH_SIZE) // 2)
    return luma[top : top + SEARCH_SIZE, left : left + SEARCH_SIZE]


def _compute_psnr(orig: np.ndarray, mod: np.ndarray) -> float:
    mse = float(np.mean((orig.astype(np.float64) - mod.astype(np.float64)) ** 2))
    if mse <= 1e-10:
        return 99.0
    return float(20.0 * np.log10(255.0 / np.sqrt(mse)))


class DctWatermarkEngine:
    """Writes and reads the watermark."""

    def __init__(self, strength: float = DEFAULT_STRENGTH) -> None:
        self.strength = strength

    def embed(
        self,
        image_bytes: bytes,
        autograph_id: str,
        output_format: str = "PNG",
    ) -> EmbedResult:
        original_sha256 = hashlib.sha256(image_bytes).hexdigest()
        bits = _id_to_bits(autograph_id)

        rgb = np.array(Image.open(io.BytesIO(image_bytes)).convert("RGB"), dtype=np.float64)
        luma = _luma(rgb)
        if min(luma.shape) < 80:
            raise ValueError("Image too small for robust perceptual watermarking (min 80x80)")

        differences = _differences(luma)
        blocks_y, blocks_x = differences.shape
        total_blocks = blocks_y * blocks_x
        rows = np.arange(blocks_y)[:, None] % TILE_H
        columns = np.arange(blocks_x)[None, :] % TILE_W
        signs = np.array(bits)[rows * TILE_W + columns] * 2.0 - 1.0
        push = np.maximum(0.0, self.strength - signs * differences) * 0.5 * signs

        # The same change in red, green and blue moves only the brightness.
        change = np.einsum("ab,ij->aibj", push, PATTERN).reshape(blocks_y * 8, blocks_x * 8)
        rgb[: blocks_y * 8, : blocks_x * 8] += change[..., None]
        marked = np.clip(np.round(rgb), 0, 255).astype(np.uint8)
        psnr_db = _compute_psnr(luma, _luma(marked.astype(np.float64)))
        out_img = Image.fromarray(marked)

        buf = io.BytesIO()
        fmt = output_format.upper()
        if fmt in ("JPG", "JPEG"):
            out_img.save(buf, format="JPEG", quality=92, subsampling=0)
        else:
            out_img.save(buf, format="PNG", optimize=True)

        out_bytes = buf.getvalue()
        autographed_sha256 = hashlib.sha256(out_bytes).hexdigest()

        return EmbedResult(
            image_bytes=out_bytes,
            autograph_id=autograph_id.lower(),
            original_sha256=original_sha256,
            autographed_sha256=autographed_sha256,
            psnr_db=round(psnr_db, 2),
            blocks_used=total_blocks,
        )

    def extract(self, image_bytes: bytes) -> ExtractResult:
        img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        luma = _center(_luma(np.array(img, dtype=np.float32)))
        best = ExtractResult(False, None, 0.0, False, (luma.shape[0] // 8) * (luma.shape[1] // 8))
        if best.blocks_sampled < TOTAL_BITS or min(luma.shape) < 88:
            return self._extract_v1(image_bytes)

        for shift_y in range(8):
            for shift_x in range(8):
                sums, confidence = _tally(_differences(luma[shift_y:, shift_x:]))
                if confidence <= max(best.confidence, MIN_CONFIDENCE):
                    continue
                for row in range(TILE_H):
                    for column in range(TILE_W):
                        tile = np.roll(sums, (-row, -column), axis=(0, 1)).ravel()
                        autograph_id, crc_valid = _bits_to_id([int(v > 0) for v in tile])
                        if crc_valid:
                            best = ExtractResult(
                                detected=True,
                                autograph_id=autograph_id,
                                confidence=round(confidence, 4),
                                crc_valid=True,
                                blocks_sampled=best.blocks_sampled,
                            )
        return best if best.detected else self._extract_v1(image_bytes)

    def _extract_v1(self, image_bytes: bytes) -> ExtractResult:
        """Read marks from before the tiles, when the bits ran on from row to row."""
        img = Image.open(io.BytesIO(image_bytes)).convert("YCbCr")
        y = np.array(img, dtype=np.float32)[:, :, 0]

        h, w = y.shape
        blocks_y = h // 8
        blocks_x = w // 8
        total_blocks = blocks_y * blocks_x
        if total_blocks < TOTAL_BITS:
            return ExtractResult(
                detected=False,
                autograph_id=None,
                confidence=0.0,
                crc_valid=False,
                blocks_sampled=total_blocks,
            )

        bh = blocks_y * 8
        bw = blocks_x * 8
        cropped = y[:bh, :bw] - 128.0
        blocks = cropped.reshape(blocks_y, 8, blocks_x, 8).transpose(0, 2, 1, 3)
        dct_blocks = dctn(blocks, type=2, norm="ortho", axes=(-2, -1))

        is_one = (
            dct_blocks[:, :, COEF_A[0], COEF_A[1]] > dct_blocks[:, :, COEF_B[0], COEF_B[1]]
        ).ravel()
        slot_indices = np.arange(total_blocks) % TOTAL_BITS

        votes_one = np.bincount(slot_indices, weights=is_one.astype(np.int64), minlength=TOTAL_BITS)
        votes_total = np.bincount(slot_indices, minlength=TOTAL_BITS)

        bits: list[int] = []
        agreements: list[float] = []
        for i in range(TOTAL_BITS):
            tot = int(votes_total[i])
            ones = int(votes_one[i])
            bit = 1 if ones * 2 >= tot else 0
            bits.append(bit)
            majority = ones if bit == 1 else (tot - ones)
            agreements.append(majority / tot if tot > 0 else 0.5)

        autograph_id, crc_valid = _bits_to_id(bits)
        confidence = float(np.mean(agreements))

        return ExtractResult(
            detected=crc_valid and confidence >= 0.55,
            autograph_id=autograph_id if crc_valid else None,
            confidence=round(confidence, 4),
            crc_valid=crc_valid,
            blocks_sampled=total_blocks,
        )
