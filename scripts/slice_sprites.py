"""Extract 6 cute animal jetpack racer sprites into 256x256 transparent PNGs.

Uses perimeter BFS flood-fill against sampled corner background colors so dark
outlines protect interior whites (fur, teeth, sneakers, eye highlights, panda face).
Also removes the soft ground shadow ellipse on sheet 1 and flips Jet Bunny to face RIGHT.
"""

from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / "apps" / "client" / "assets" / "resources" / "racers"
CONTACT_SHEET_PATH = Path(
    r"C:\Users\Administrator\.gemini\antigravity\brain\b2ac4745-d3a6-4297-afd8-5d6c2086d9c4\scratch\racers_contact_sheet.png"
)

SHEET_1 = Path(
    r"C:\Users\Administrator\.gemini\antigravity\brain\b2ac4745-d3a6-4297-afd8-5d6c2086d9c4\.user_uploaded\media_1798095314805_5ea1e87f.jpg"
)
SHEET_2 = Path(
    r"C:\Users\Administrator\.gemini\antigravity\brain\b2ac4745-d3a6-4297-afd8-5d6c2086d9c4\jetpack_racers_trio_sheet_1798095641367.jpg"
)

# (output_name, sheet_path, crop_box (left, top, right, bottom), flip_h, bg_threshold, remove_shadow)
SPRITE_SPECS = [
    ("jet-bunny", SHEET_1, (60, 620, 560, 1425), True, 34.0, True),
    ("rocket-bear", SHEET_1, (515, 700, 1020, 1425), False, 34.0, True),
    ("sparky-cat", SHEET_1, (935, 700, 1460, 1425), False, 34.0, True),
    ("turbo-fox", SHEET_2, (30, 80, 470, 690), False, 32.0, False),
    ("astro-frog", SHEET_2, (445, 95, 890, 690), False, 32.0, False),
    ("dash-panda", SHEET_2, (865, 95, 1315, 690), False, 32.0, False),
]


def color_dist(c1: tuple[int, int, int], c2: tuple[int, int, int]) -> float:
    dr = c1[0] - c2[0]
    dg = c1[1] - c2[1]
    db = c1[2] - c2[2]
    return (dr * dr + dg * dg + db * db) ** 0.5


def is_soft_shadow(rgb: tuple[int, int, int], bg: tuple[int, int, int]) -> bool:
    """Detect cool light-gray ground shadow ellipse pixels (high luma, low chroma)."""
    r, g, b = rgb
    spread = max(r, g, b) - min(r, g, b)
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    bg_luma = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]
    # Ground shadows are cool desaturated blue-gray slightly darker than the backdrop.
    return spread <= 30 and luma >= 170 and luma <= bg_luma + 10 and b >= r - 6


def is_background_candidate(
    rgb: tuple[int, int, int],
    bg: tuple[int, int, int],
    threshold: float,
    allow_shadow: bool,
) -> bool:
    if color_dist(rgb, bg) <= threshold:
        return True
    if allow_shadow and is_soft_shadow(rgb, bg):
        return True
    return False


def remove_background_flood_fill(
    img: Image.Image,
    threshold: float,
    remove_shadow: bool,
) -> Image.Image:
    rgba = img.convert("RGBA")
    w, h = rgba.size
    pixels = rgba.load()
    assert pixels is not None

    # Sample average background color from the four corners.
    corner_samples = [
        pixels[x, y][:3]
        for x in (0, 2, w - 3, w - 1)
        for y in (0, 2, h - 3, h - 1)
    ]
    bg = (
        round(sum(c[0] for c in corner_samples) / len(corner_samples)),
        round(sum(c[1] for c in corner_samples) / len(corner_samples)),
        round(sum(c[2] for c in corner_samples) / len(corner_samples)),
    )

    visited = bytearray(w * h)
    removed = bytearray(w * h)
    queue: deque[tuple[int, int]] = deque()

    def try_seed(x: int, y: int) -> None:
        idx = y * w + x
        if visited[idx]:
            return
        visited[idx] = 1
        rgb = pixels[x, y][:3]
        allow_shadow = remove_shadow and y >= int(h * 0.78)
        if is_background_candidate(rgb, bg, threshold, allow_shadow):
            removed[idx] = 1
            queue.append((x, y))

    for x in range(w):
        try_seed(x, 0)
        try_seed(x, h - 1)
    for y in range(h):
        try_seed(0, y)
        try_seed(w - 1, y)

    while queue:
        cx, cy = queue.popleft()
        allow_shadow = remove_shadow and cy >= int(h * 0.78)
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                nidx = ny * w + nx
                if visited[nidx]:
                    continue
                visited[nidx] = 1
                rgb = pixels[nx, ny][:3]
                if is_background_candidate(rgb, bg, threshold, allow_shadow or (remove_shadow and ny >= int(h * 0.78))):
                    removed[nidx] = 1
                    queue.append((nx, ny))

    # Remove small isolated stray dark/light components that may be clipped neighbor edges.
    # First apply transparency mask.
    for y in range(h):
        row = y * w
        for x in range(w):
            if removed[row + x]:
                pixels[x, y] = (0, 0, 0, 0)

    # Keep only the largest foreground connected component (drops stray neighbor tips).
    fg_seen = bytearray(w * h)
    components: list[list[int]] = []
    for y in range(h):
        row = y * w
        for x in range(w):
            idx = row + x
            if removed[idx] or fg_seen[idx]:
                continue
            comp: list[int] = []
            q: deque[tuple[int, int]] = deque([(x, y)])
            fg_seen[idx] = 1
            while q:
                cx, cy = q.popleft()
                comp.append(cy * w + cx)
                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if 0 <= nx < w and 0 <= ny < h:
                        nidx = ny * w + nx
                        if not removed[nidx] and not fg_seen[nidx]:
                            fg_seen[nidx] = 1
                            q.append((nx, ny))
            components.append(comp)

    if components:
        largest_len = max(len(c) for c in components)
        for comp in components:
            if len(comp) < largest_len:
                for idx in comp:
                    removed[idx] = 1
                    pixels[idx % w, idx // w] = (0, 0, 0, 0)

    # Gentle 1px edge halo cleanup on opaque pixels touching transparent background.
    for y in range(1, h - 1):
        row = y * w
        for x in range(1, w - 1):
            idx = row + x
            if removed[idx]:
                continue
            touches_bg = (
                removed[idx - 1]
                or removed[idx + 1]
                or removed[idx - w]
                or removed[idx + w]
            )
            if not touches_bg:
                continue
            r, g, b, a = pixels[x, y]
            dist = color_dist((r, g, b), bg)
            if dist < threshold * 1.45:
                alpha = int(max(0, min(255, ((dist / (threshold * 1.45)) ** 1.6) * 255)))
                pixels[x, y] = (r, g, b, alpha)
            else:
                pixels[x, y] = (r, g, b, a)

    return rgba


def normalize_sprite(rgba: Image.Image, size: int = 256) -> Image.Image:
    bbox = rgba.getbbox()
    if bbox is None:
        return Image.new("RGBA", (size, size), (0, 0, 0, 0))
    trimmed = rgba.crop(bbox)
    tw, th = trimmed.size
    max_inner = size - 24  # 12px margin
    scale = min(max_inner / tw, max_inner / th)
    nw = max(1, round(tw * scale))
    nh = max(1, round(th * scale))
    resized = trimmed.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    paste_x = (size - nw) // 2
    baseline_y = 246
    paste_y = max(4, baseline_y - nh)
    canvas.paste(resized, (paste_x, paste_y), resized)
    return canvas


def build_contact_sheet(sprites: list[tuple[str, Image.Image]]) -> None:
    CONTACT_SHEET_PATH.parent.mkdir(parents=True, exist_ok=True)
    cell_w, cell_h = 256, 290
    cols, rows = 3, 2
    sheet = Image.new("RGBA", (cols * cell_w, rows * cell_h), (125, 211, 252, 255))
    draw = ImageDraw.Draw(sheet)

    # Checkerboard backdrop on alternating cells to verify true alpha transparency.
    for idx, (name, sprite) in enumerate(sprites):
        cx = (idx % cols) * cell_w
        cy = (idx // cols) * cell_h
        for by in range(0, 256, 16):
            for bx in range(0, 256, 16):
                if ((bx // 16) + (by // 16)) % 2 == 0:
                    color = (186, 230, 253, 255) if idx % 2 == 0 else (254, 243, 199, 255)
                else:
                    color = (125, 211, 252, 255) if idx % 2 == 0 else (253, 230, 138, 255)
                draw.rectangle([cx + bx, cy + by, cx + bx + 15, cy + by + 15], fill=color)

        # Ground baseline reference line at y=246.
        draw.line([(cx, cy + 246), (cx + cell_w, cy + 246)], fill=(239, 68, 68, 255), width=2)
        sheet.paste(sprite, (cx, cy), sprite)

        # Label bar
        draw.rectangle([cx, cy + 256, cx + cell_w, cy + cell_h], fill=(30, 41, 59, 255))
        draw.text((cx + 12, cy + 266), name, fill=(255, 255, 255, 255), font=ImageFont.load_default())

    sheet.save(CONTACT_SHEET_PATH)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    sheet_cache: dict[Path, Image.Image] = {}
    exported: list[tuple[str, Image.Image]] = []

    for name, sheet_path, box, flip_h, threshold, remove_shadow in SPRITE_SPECS:
        if sheet_path not in sheet_cache:
            sheet_cache[sheet_path] = Image.open(sheet_path).convert("RGB")
        crop = sheet_cache[sheet_path].crop(box)
        if flip_h:
            crop = crop.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        cleaned = remove_background_flood_fill(crop, threshold=threshold, remove_shadow=remove_shadow)
        sprite = normalize_sprite(cleaned, size=256)
        out_path = OUT_DIR / f"{name}.png"
        sprite.save(out_path, optimize=True)
        size_kb = out_path.stat().st_size / 1024
        print(f"Exported {out_path.name}: 256x256 RGBA ({size_kb:.1f} KB)")
        exported.append((name, sprite))

    build_contact_sheet(exported)
    print(f"Saved contact sheet: {CONTACT_SHEET_PATH}")


if __name__ == "__main__":
    main()
