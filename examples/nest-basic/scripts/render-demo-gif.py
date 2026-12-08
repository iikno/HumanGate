"""Renders assets/readme/demo.gif from the REAL output of `node dist/demo.js` (no invented text).

    node dist/demo.js > demo.txt
    python scripts/render-demo-gif.py demo.txt ../../assets/readme/demo.gif [frames-dir]

Needs Pillow and a monospace font (Consolas on Windows, DejaVu Sans Mono on Linux).
"""
import re
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

BG, PANEL, BORDER = "#0E1116", "#151A22", "#2A323E"
TEXT, MUTED, AMBER, GREEN, BLUE = "#E8EDF2", "#8B96A5", "#F5B544", "#4FD18B", "#7FB0FF"
W, FONT_PX, LINE_H, PAD, BAR_H = 900, 14, 21, 28, 38

FONTS = ["C:/Windows/Fonts/consola.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", "/Library/Fonts/Menlo.ttc"]
font = next(ImageFont.truetype(f, FONT_PX) for f in FONTS if Path(f).exists())
CHAR_W = font.getlength("M")

# (regex, color), first match wins per character. Amber = gate/pending, green = approved/executed.
RULES = [
    (r"^\[\d\]", TEXT), (r"AGENT", BLUE), (r"HUMAN", GREEN), (r"AUDIT", MUTED),
    (r"pending_approval|proposal\.created", AMBER),
    (r"EXECUTED|proposal\.approved|tool\.executed|\b201\b|alice|approvedBy", GREEN),
    (r"->", MUTED),
]


def colors(line: str):
    out = [TEXT] * len(line)
    seen = [False] * len(line)
    for rx, col in RULES:
        for m in re.finditer(rx, line):
            for i in range(m.start(), m.end()):
                if not seen[i]:
                    out[i], seen[i] = col, True
    return out


src = Path(sys.argv[1]).read_text(encoding="utf-8").splitlines()
lines = [l.rstrip() for l in src if not l.startswith("$") and l.strip() != "Done."]
while lines and not lines[0]:
    lines.pop(0)
while lines and not lines[-1]:
    lines.pop()

H = BAR_H + PAD + LINE_H * (len(lines) + 2) + PAD
frames_dir = Path(sys.argv[3]) if len(sys.argv) > 3 else None
if frames_dir:
    frames_dir.mkdir(parents=True, exist_ok=True)


def render(shown: list[str], prompt: str, cursor: bool) -> Image.Image:
    im = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((0, 0, W - 1, H - 1), 12, fill=PANEL, outline=BORDER)
    d.line((0, BAR_H, W, BAR_H), fill=BORDER)
    for i, c in enumerate(("#FF6B6B", AMBER, GREEN)):
        d.ellipse((18 + i * 20, 13, 30 + i * 20, 25), fill=c)
    d.text((W / 2, BAR_H / 2), "examples/nest-basic", font=font, fill=MUTED, anchor="mm")
    y = BAR_H + PAD
    d.text((PAD, y), "$ ", font=font, fill=GREEN)
    d.text((PAD + CHAR_W * 2, y), prompt + ("\u2588" if cursor else ""), font=font, fill=TEXT)
    for line in shown:
        y += LINE_H
        x = PAD
        for ch, col in zip(line, colors(line)):
            d.text((x, y), ch, font=font, fill=col)
            x += CHAR_W
    return im


# Timeline: type the command, then reveal one step block at a time. Holds: longer on the two key beats.
frames: list[tuple[Image.Image, int]] = []
for n in range(len("pnpm demo") + 1):
    frames.append((render([], "pnpm demo"[:n], True), 90))
frames.append((render([], "pnpm demo", False), 500))

blocks: list[list[str]] = [[]]
for l in lines:
    if not l and blocks[-1]:
        blocks.append([])
    elif l:
        blocks[-1].append(l)
shown: list[str] = []
for b in blocks:
    for l in b:
        shown = shown + ([""] if l.startswith("[") and shown else []) + [l]
        hold = 650
        if "pending_approval" in l or "EXECUTED" in l:
            hold = 2200  # the two beats the viewer must read
        elif l.startswith("[") or "->" in l or "sees:" in l:
            hold = 450
        else:
            hold = 380
        frames.append((render(shown, "pnpm demo", False), hold))
frames[-1] = (frames[-1][0], 4500)  # hold on the audit trail, then loop

if frames_dir:
    for i, (im, _) in enumerate(frames):
        im.save(frames_dir / f"frame_{i:03d}.png")

ref = frames[-1][0].quantize(colors=48, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)  # one shared palette: no color flicker
pal = [im.quantize(palette=ref, dither=Image.Dither.NONE) for im, _ in frames]
out = Path(sys.argv[2])
pal[0].save(out, save_all=True, append_images=pal[1:], duration=[d for _, d in frames], loop=0, optimize=True, disposal=1)
total = sum(d for _, d in frames) / 1000
print(f"{out}: {out.stat().st_size / 1024:.0f} KB, {W}x{H}, {len(frames)} frames, {total:.1f}s")
