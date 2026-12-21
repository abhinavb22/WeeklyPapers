# Makes the app icons from a square artwork image. Run from the project folder:
#   python3 Artwork/make_icon.py Artwork/AppIcon-books.webp App/Assets.xcassets/AppIcon.appiconset Widget/Assets.xcassets/AppIcon.appiconset
# Use Artwork/AppIcon-dark.png or Artwork/AppIcon-light.webp instead to go back to an older icon.

import os
import sys
from PIL import Image, ImageDraw

# Crop box per artwork (centre x, centre y, half-width), so the subject
# fills a good share of the icon instead of floating in its own padding.
CROPS = {
    "AppIcon-books.webp": (626, 636, 461),
    "AppIcon-dark.png":   (635, 690, 550),
    "AppIcon-light.webp": (635, 690, 550),
}

src_path = sys.argv[1]
src = Image.open(src_path).convert("RGB")
cx, cy, half = CROPS[os.path.basename(src_path)]
art = src.crop((cx - half, cy - half, cx + half, cy + half))

def mac_master():
    S, inset, r = 1024, 100, 185          # Apple's macOS icon grid: 824 pt body, rounded corners
    body = S - 2*inset
    big = 4                               # draw the mask large, then shrink, for smooth edges
    mask = Image.new("L", (body*big, body*big), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, body*big-1, body*big-1), r*big, fill=255)
    mask = mask.resize((body, body), Image.LANCZOS)
    out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    out.paste(art.resize((body, body), Image.LANCZOS), (inset, inset), mask)
    return out

mac = mac_master()
for d in sys.argv[2:]:
    for pt in (16, 32, 128, 256, 512):
        for sc in (1, 2):
            mac.resize((pt*sc, pt*sc), Image.LANCZOS).save(f"{d}/icon_{pt}x{pt}@{sc}x.png")
# iOS/iPadOS: full square, no transparency (App Store rule).
art.resize((1024, 1024), Image.LANCZOS).save(f"{sys.argv[2]}/icon_ios_1024.png")
