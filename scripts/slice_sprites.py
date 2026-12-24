"""Extract 18 animated sprite frames (6 animals x 3 poses: run1, run2, fly) at 192x192 RGBA.

Uses perimeter BFS flood-fill against sampled corner background colors so dark
outlines protect interior whites (fur, teeth, sneakers, eye highlights, panda face).
All 18 frames pack cleanly into a single 1024x1024 Cocos Creator Auto Atlas.
"""

from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / "apps" / "client" / "assets" / "resources" / "racers"
CONTACT_SHEET_PATH = Path(
    r"C:\Users\Administrator\.gemini\antigravity\brain\b2ac4745-d3a6-4297-afd8-5d6c2086d9c4\scratch\racers_anim_contact_sheet.png"
)

SHEET_1_RUN1 = Path(
    r"C:\Users\Administrator\.gemini\antigravity\brain\b2ac4745-d3a6-4297-afd8-5d6c2086d9c4\.user_uploaded\media_1798095314805_5ea1e87f.jpg"
)
SHEET_2_RUN1 = Path(
    r"C:\Users\Administrator\.gemini\antigravity\brain\b2ac4745-d3a6-4297-afd8-5d6c2086d9c4\jetpack_racers_trio_sheet_1798095641367.jpg"
)
SHEET_1_STRIDE2 = Path(
    r"C:\Users\Administrator\.gemini\antigravity\brain\b2ac4745-d3a6-4297-afd8-5d6c2086d9c4\racers_top_row_stride2_1798112684517.jpg"
)
SHEET_1_FLY = Path(
    r"C:\Users\Administrator\.gemini\antigravity\brain\b2ac4745-d3a6-4297-afd8-5d6c2086d9c4\top_row_jetpack_flight_sprites_1798112675970.jpg"
)
SHEET_2_FLY = Path(
    r"C:\Users\Administrator\.gemini\antigravity\brain\b2ac4745-d3a6-4297-afd8-5d6c2086d9c4\jetpack_racers_trio_flight_sheet_v2_1798112817870.jpg"
)

SPRITE_SIZE = 192

# (out_name, sheet_path, norm_box_frac (x0, y0, x1, y1), flip_h, threshold, remove_shadow, rotate_deg)
SPRITE_SPECS = [
    # --- Frame 1: run1 (extended stride) ---
    ("jet-bunny", SHEET_1_RUN1, (0.04, 0.31, 0.373, 0.713), True, 34.0, True, 0.0),
    ("rocket-bear", SHEET_1_RUN1, (0.343, 0.35, 0.68, 0.713), False, 34.0, True, 0.0),
    ("sparky-cat", SHEET_1_RUN1, (0.623, 0.35, 0.973, 0.713), False, 34.0, True, 0.0),
    ("turbo-fox", SHEET_2_RUN1, (0.02, 0.10, 0.35, 0.92), False, 32.0, False, 0.0),
    ("astro-frog", SHEET_2_RUN1, (0.33, 0.12, 0.665, 0.92), False, 32.0, False, 0.0),
    ("dash-panda", SHEET_2_RUN1, (0.645, 0.12, 0.98, 0.92), False, 32.0, False, 0.0),
    # --- Frame 2: run2 (distinct mid-stride / opposite arm-leg swing) ---
    ("jet-bunny-run2", SHEET_1_FLY, (0.02, 0.10, 0.34, 0.92), False, 32.0, False, 14.0),
    ("rocket-bear-run2", SHEET_1_STRIDE2, (0.33, 0.14, 0.665, 0.92), False, 32.0, False, 0.0),
    ("sparky-cat-run2", SHEET_1_FLY, (0.65, 0.12, 0.985, 0.92), False, 32.0, False, 14.0),
    ("turbo-fox-run2", SHEET_2_FLY, (0.02, 0.10, 0.365, 0.92), False, 32.0, False, 13.0),
    ("astro-frog-run2", SHEET_2_FLY, (0.34, 0.12, 0.675, 0.92), False, 32.0, False, 13.0),
    ("dash-panda-run2", SHEET_2_FLY, (0.65, 0.12, 0.985, 0.92), False, 32.0, False, 13.0),
    # --- Frame 3: fly (superhero jetpack jump/flight pose) ---
    ("jet-bunny-fly", SHEET_1_FLY, (0.02, 0.10, 0.34, 0.92), False, 32.0, False, 0.0),
    ("rocket-bear-fly", SHEET_1_FLY, (0.33, 0.12, 0.665, 0.92), False, 32.0, False, 0.0),
    ("sparky-cat-fly", SHEET_1_FLY, (0.65, 0.12, 0.985, 0.92), False, 32.0, False, 0.0),
    ("turbo-fox-fly", SHEET_2_FLY, (0.02, 0.10, 0.365, 0.92), False, 32.0, False, 0.0),
    ("astro-frog-fly", SHEET_2_FLY, (0.34, 0.12, 0.675, 0.92), False, 32.0, False, 0.0),
    ("dash-panda-fly", SHEET_2_FLY, (0.65, 0.12, 0.985, 0.92), False, 32.0, False, 0.0),
]


def color_dist(c1: tuple[int, int, int], c2: tuple[int, int, int]) -> float:
    dr = c1[0] - c2[0]
    dg = c1[1] - c2[1]
    db = c1[2] - c2[2]
    return (dr * dr + dg * dg + db * db) ** 0.5


def is_soft_shadow(rgb: tuple[int, int, int], bg: tuple[int, int, int]) -> bool:
    r, g, b = rgb
    spread = max(r, g, b) - min(r, g, b)
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    bg_luma = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]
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
                if is_background_candidate(
                    rgb,
                    bg,
                    threshold,
                    allow_shadow or (remove_shadow and ny >= int(h * 0.78)),
                ):
                    removed[nidx] = 1
                    queue.append((nx, ny))

    for y in range(h):
        row = y * w
        for x in range(w):
            if removed[row + x]:
                pixels[x, y] = (0, 0, 0, 0)

    # Keep only the single largest foreground connected component.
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

    # Gentle 1px edge halo cleanup.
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


def normalize_sprite(rgba: Image.Image, size: int = SPRITE_SIZE, rotate_deg: float = 0.0) -> Image.Image:
    if abs(rotate_deg) > 0.1:
        rgba = rgba.rotate(rotate_deg, resample=Image.Resampling.BICUBIC, expand=True)
    bbox = rgba.getbbox()
    if bbox is None:
        return Image.new("RGBA", (size, size), (0, 0, 0, 0))
    trimmed = rgba.crop(bbox)
    tw, th = trimmed.size
    max_inner = size - 18
    scale = min(max_inner / tw, max_inner / th)
    nw = max(1, round(tw * scale))
    nh = max(1, round(th * scale))
    resized = trimmed.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    paste_x = (size - nw) // 2
    baseline_y = size - 8
    paste_y = max(4, baseline_y - nh)
    canvas.paste(resized, (paste_x, paste_y), resized)
    return canvas


def build_contact_sheet(sprites: list[tuple[str, Image.Image]]) -> None:
    CONTACT_SHEET_PATH.parent.mkdir(parents=True, exist_ok=True)
    cell_w, cell_h = SPRITE_SIZE, SPRITE_SIZE + 26
    cols, rows = 6, 3
    sheet = Image.new("RGBA", (cols * cell_w, rows * cell_h), (125, 211, 252, 255))
    draw = ImageDraw.Draw(sheet)

    for idx, (name, sprite) in enumerate(sprites):
        cx = (idx % cols) * cell_w
        cy = (idx // cols) * cell_h
        for by in range(0, SPRITE_SIZE, 16):
            for bx in range(0, SPRITE_SIZE, 16):
                if ((bx // 16) + (by // 16)) % 2 == 0:
                    color = (186, 230, 253, 255) if (idx % 2 == 0) else (254, 243, 199, 255)
                else:
                    color = (125, 211, 252, 255) if (idx % 2 == 0) else (253, 230, 138, 255)
                draw.rectangle([cx + bx, cy + by, cx + bx + 15, cy + by + 15], fill=color)

        draw.line([(cx, cy + SPRITE_SIZE - 8), (cx + cell_w, cy + SPRITE_SIZE - 8)], fill=(239, 68, 68, 255), width=2)
        sheet.paste(sprite, (cx, cy), sprite)
        draw.rectangle([cx, cy + SPRITE_SIZE, cx + cell_w, cy + cell_h], fill=(30, 41, 59, 255))
        draw.text((cx + 8, cy + SPRITE_SIZE + 7), name, fill=(255, 255, 255, 255), font=ImageFont.load_default())

    sheet.save(CONTACT_SHEET_PATH)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    sheet_cache: dict[Path, Image.Image] = {}
    exported: list[tuple[str, Image.Image]] = []

    for name, sheet_path, frac_box, flip_h, threshold, remove_shadow, rot in SPRITE_SPECS:
        if sheet_path not in sheet_cache:
            sheet_cache[sheet_path] = Image.open(sheet_path).convert("RGB")
        src = sheet_cache[sheet_path]
        sw, sh = src.size
        box = (
            int(frac_box[0] * sw),
            int(frac_box[1] * sh),
            int(frac_box[2] * sw),
            int(frac_box[3] * sh),
        )
        crop = src.crop(box)
        if flip_h:
            crop = crop.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        cleaned = remove_background_flood_fill(crop, threshold=threshold, remove_shadow=remove_shadow)
        sprite = normalize_sprite(cleaned, size=SPRITE_SIZE, rotate_deg=rot)
        out_path = OUT_DIR / f"{name}.png"
        sprite.save(out_path, optimize=True)
        size_kb = out_path.stat().st_size / 1024
        print(f"Exported {out_path.name}: {SPRITE_SIZE}x{SPRITE_SIZE} RGBA ({size_kb:.1f} KB)")
        exported.append((name, sprite))

    build_contact_sheet(exported)
    print(f"Saved contact sheet: {CONTACT_SHEET_PATH}")


if __name__ == "__main__":
    main()
