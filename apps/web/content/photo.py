"""
Put a photo into the demo shop: a copy without metadata, and a blurred preview.

    ../../services/autograph/.venv/bin/python content/photo.py path/to/photo.jpg name
"""

import sys
from pathlib import Path

from PIL import Image, ImageFilter, ImageOps

OUTPUT = Path(__file__).parent.parent / "public" / "showcase"

source, name = sys.argv[1:]
photo = ImageOps.exif_transpose(Image.open(source)).convert("RGB")
photo.thumbnail((1920, 1920), Image.Resampling.LANCZOS)
# Copy only the pixels. The file from the camera can say where and when it was taken.
clean = Image.frombytes("RGB", photo.size, photo.tobytes())
clean.save(OUTPUT / f"{name}.jpg", quality=92, subsampling=0)

preview = ImageOps.fit(clean, (640, 400)).filter(ImageFilter.GaussianBlur(9))
preview.save(OUTPUT / f"{name}-preview.webp", quality=80)
print(clean.size)
