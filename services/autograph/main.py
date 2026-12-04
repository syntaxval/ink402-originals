"""FastAPI sidecar for ink402 Two-Layer Autograph stamping & forensic extraction."""

from __future__ import annotations

import base64
import io
import secrets

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, ImageDraw, ImageFilter
from pydantic import BaseModel

from watermark import DctWatermarkEngine

app = FastAPI(title="ink402-autograph", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

engine = DctWatermarkEngine()


class EmbedJsonResponse(BaseModel):
    autographId: str
    originalSha256: str
    autographedSha256: str
    psnrDb: float
    blocksUsed: int
    mimeType: str
    imageBase64: str


class ExtractResponse(BaseModel):
    detected: bool
    autographId: str | None
    confidence: float
    crcValid: bool
    blocksSampled: int


class PreviewResponse(BaseModel):
    previewDataUri: str
    width: int
    height: int


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "ink402-autograph", "engine": "dct-ycbcr-64bit-crc16"}


@app.post("/autograph/image", response_model=EmbedJsonResponse)
async def autograph_image(
    file: UploadFile = File(...),
    autograph_id: str | None = Form(default=None),
    output_format: str = Form(default="PNG"),
) -> EmbedJsonResponse:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty file upload")

    aid = (autograph_id or secrets.token_hex(8)).strip().lower()
    try:
        res = engine.embed(raw, aid, output_format=output_format)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    mime = "image/jpeg" if output_format.upper() in ("JPG", "JPEG") else "image/png"
    return EmbedJsonResponse(
        autographId=res.autograph_id,
        originalSha256=res.original_sha256,
        autographedSha256=res.autographed_sha256,
        psnrDb=res.psnr_db,
        blocksUsed=res.blocks_used,
        mimeType=mime,
        imageBase64=base64.b64encode(res.image_bytes).decode("ascii"),
    )


@app.post("/verify/image", response_model=ExtractResponse)
async def verify_image(file: UploadFile = File(...)) -> ExtractResponse:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty file upload")

    try:
        res = engine.extract(raw)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not decode image: {exc}") from exc

    return ExtractResponse(
        detected=res.detected,
        autographId=res.autograph_id,
        confidence=res.confidence,
        crcValid=res.crc_valid,
        blocksSampled=res.blocks_sampled,
    )


@app.post("/preview/image", response_model=PreviewResponse)
async def generate_preview(
    file: UploadFile = File(...),
    price_usdc: str = Form(default="0.50"),
) -> PreviewResponse:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty file upload")
    try:
        img = Image.open(io.BytesIO(raw)).convert("RGB")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image: {exc}") from exc

    orig_w, orig_h = img.size
    preview = img.copy()
    preview.thumbnail((640, 420), Image.Resampling.LANCZOS)
    preview = preview.filter(ImageFilter.GaussianBlur(radius=6))
    pw, ph = preview.size
    draw = ImageDraw.Draw(preview, "RGBA")
    band_h = max(44, ph // 5)
    y0 = (ph - band_h) // 2
    draw.rectangle((0, y0, pw, y0 + band_h), fill=(2, 6, 23, 175))
    draw.text(
        (24, y0 + band_h // 2 - 6),
        f"INK402 PREVIEW  -  UNLOCK MASTER FOR {price_usdc} USDC",
        fill=(254, 240, 138, 245),
    )

    buf = io.BytesIO()
    preview.save(buf, format="PNG", optimize=True)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return PreviewResponse(
        previewDataUri=f"data:image/png;base64,{b64}",
        width=orig_w,
        height=orig_h,
    )
