"""Convert/resize an image for the hero board slot.

Usage: python scripts/img_prep.py <src> <dst> [width]
Writes a progressive JPEG at the source aspect ratio (no cropping).
"""
import sys
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
width = int(sys.argv[3]) if len(sys.argv) > 3 else 1600

im = Image.open(src)
if getattr(im, "is_animated", False):
    im.seek(0)
im = im.convert("RGB")

if im.width != width:
    im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)

im.save(dst, "JPEG", quality=86, optimize=True, progressive=True)
print(f"{dst} -> {im.width}x{im.height}")
