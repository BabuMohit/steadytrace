"""Open-palm cursor in the demo pen hand's skin tone (DemoSkinMat 0.87, 0.69, 0.57)."""
import math, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import distance_transform_edt

S = 2048            # supersampled canvas
OUT = 512
SKIN = np.array([0.87, 0.69, 0.57]) * 255
EDGE = np.array([0.55, 0.36, 0.27]) * 255
CREASE = np.array([0.66, 0.46, 0.36]) * 255


def capsule(draw, x0, y0, x1, y1, r, fill=255):
    """Rounded stroke from (x0,y0) to (x1,y1) with radius r."""
    draw.line([(x0, y0), (x1, y1)], fill=fill, width=int(2 * r))
    draw.ellipse([x0 - r, y0 - r, x0 + r, y0 + r], fill=fill)
    draw.ellipse([x1 - r, y1 - r, x1 + r, y1 + r], fill=fill)


def finger_line(base, angle_deg, length):
    a = math.radians(angle_deg)
    return base[0] + math.sin(a) * length, base[1] - math.cos(a) * length


# Palm (slightly tapered toward the wrist) + four fingers + thumb.
fingers = [  # base (x, y), tilt (deg, + = right), length, radius
    ((700, 900), -9, 560, 112),    # index
    ((930, 860), -2, 640, 118),    # middle
    ((1160, 890), 6, 590, 112),    # ring
    ((1370, 980), 15, 450, 98),    # little
]
thumb = ((700, 1420), -44, 520, 126)

mask = Image.new("L", (S, S), 0)
d = ImageDraw.Draw(mask)
d.rounded_rectangle([560, 860, 1480, 1700], radius=330, fill=255)
d.polygon([(600, 1450), (1470, 1450), (1330, 1820), (1290, 2040), (800, 2040), (760, 1820)], fill=255)  # heel + wrist
tips = []
for (bx, by), ang, ln, r in fingers + [thumb]:
    tx, ty = finger_line((bx, by), ang, ln)
    capsule(d, bx, by, tx, ty, r)
    tips.append((tx, ty, r, ang))

# Separate the fingers: carve thin gaps between neighbours above the knuckle line.
gaps = Image.new("L", (S, S), 0)
g = ImageDraw.Draw(gaps)
for i in range(3):
    (b0, a0, l0, r0), (b1, a1, l1, r1) = fingers[i], fingers[i + 1]
    top = min(l0, l1)
    for t in np.linspace(0.30, 1.05, 40):
        p0 = finger_line(b0, a0, top * t)
        p1 = finger_line(b1, a1, top * t)
        cx, cy = (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2
        g.ellipse([cx - 9, cy - 9, cx + 9, cy + 9], fill=255)
mask = mask.filter(ImageFilter.GaussianBlur(28)).point(lambda v: 255 if v > 127 else 0)  # round every corner
m = np.array(mask, dtype=np.float32) / 255
m = np.clip(m - np.array(gaps.filter(ImageFilter.GaussianBlur(3)), dtype=np.float32) / 255, 0, 1)
m = (m > 0.5).astype(np.float32)

# Shading: rounder toward the middle of each shape (distance from the edge), warm light from top-left.
dist = distance_transform_edt(m)
body = np.clip(dist / 140.0, 0, 1) ** 0.6
yy, xx = np.mgrid[0:S, 0:S]
light = 1.0 - 0.10 * ((xx + yy) / (2 * S))
shade = (0.78 + 0.22 * body) * light
rgb = SKIN[None, None, :] * shade[..., None]

# Fingertip pads and palm mound highlights.
hl = Image.new("L", (S, S), 0)
h = ImageDraw.Draw(hl)
for tx, ty, r, ang in tips:
    h.ellipse([tx - r * 0.55, ty - r * 0.35, tx + r * 0.55, ty + r * 0.75], fill=90)
h.ellipse([760, 1080, 1300, 1480], fill=55)
h.ellipse([620, 1250, 860, 1560], fill=60)   # thumb mound
hl = np.array(hl.filter(ImageFilter.GaussianBlur(60)), dtype=np.float32) / 255
rgb = rgb + (255 - rgb) * hl[..., None] * 0.55

# Creases: knuckle lines on each finger + three palm lines.
cr = Image.new("L", (S, S), 0)
c = ImageDraw.Draw(cr)
for (bx, by), ang, ln, r in fingers:
    for frac in (0.42, 0.72):
        cx, cy = finger_line((bx, by), ang, ln * frac)
        a = math.radians(ang)
        ux, uy = math.cos(a), math.sin(a)
        w = r * 0.55
        c.line([(cx - ux * w, cy - uy * w), (cx + ux * w, cy + uy * w)], fill=200, width=14)
tb, ta, tl, trr = thumb
tx, ty = finger_line(tb, ta, tl * 0.62)
a = math.radians(ta)
c.line([(tx - math.cos(a) * 60, ty - math.sin(a) * 60), (tx + math.cos(a) * 60, ty + math.sin(a) * 60)], fill=200, width=14)
c.arc([600, 980, 1500, 1320], 200, 340, fill=200, width=16)      # heart line
c.arc([640, 1120, 1380, 1440], 195, 320, fill=180, width=15)     # head line
c.arc([700, 1150, 1180, 1880], 95, 190, fill=190, width=16)      # life line around the thumb mound
c.line([(1020, 1350), (980, 1820)], fill=110, width=12)          # fate line, faint
cr = np.array(cr.filter(ImageFilter.GaussianBlur(5)), dtype=np.float32) / 255 * m
rgb = rgb * (1 - cr[..., None] * 0.55) + CREASE[None, None, :] * cr[..., None] * 0.55

# Darker skin edge so it reads on any background.
edge = (m > 0) & (dist < 22)
edge_f = np.clip(1 - dist / 22.0, 0, 1) * m
rgb = rgb * (1 - edge_f[..., None] * 0.85) + EDGE[None, None, :] * edge_f[..., None] * 0.85

alpha = np.array(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.5)))
img = np.dstack([np.clip(rgb, 0, 255).astype(np.uint8), alpha])
full = Image.fromarray(img, "RGBA")
# Soft drop shadow for depth on bright scenes.
sh = Image.new("RGBA", (S, S), (0, 0, 0, 0))
sa = Image.fromarray((m * 120).astype(np.uint8)).filter(ImageFilter.GaussianBlur(28))
sh.putalpha(sa)
canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
canvas.alpha_composite(sh, (18, 30))
canvas.alpha_composite(full)
canvas.resize((OUT, OUT), Image.LANCZOS).save(sys.argv[1])
print("saved", sys.argv[1])
