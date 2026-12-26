"""Deterministic HD Gemini Catgirl sprite normalization & QA pipeline.

Outputs lossless 384x416 RGBA horizontal strips to assets/sprites/<state>.png,
avatar_256.png, manifest.json, and QA artifacts assets/qa/hd_contact_sheet.png
and assets/qa/sprite_qa.json.
"""
from __future__ import annotations

import json
import os
import pathlib
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW_HD = ROOT / "assets" / "raw_hd"
OUT_DIR = ROOT / "assets" / "sprites"
QA_DIR = ROOT / "assets" / "qa"

EXISTING_CHIBI_DECODED = pathlib.Path(
    os.environ.get(
        "AI_GIJINKA_GEMINI_DECODED",
        str(pathlib.Path.home() / ".codex" / "projects" / "ai-gijinka-pets" / "runs" / "gemini" / "decoded"),
    )
)

CELL_W = 384
CELL_H = 416
FOOT_BASELINE_Y = 398

# State specs: (file_in_raw_hd, cols, rows, fps, loop, mode, target_height)
# True 2-head-tall Q-chibi Codex set (NO look_16 cursor eye-tracking)
GENERATED_SHEETS: dict[str, tuple[str, int, int, float, bool, str, int]] = {
    "idle": ("idle_q2.png", 3, 2, 4.5, True, "standing", 352),
    "walk_right": ("walk_right_q2.png", 3, 2, 9.0, True, "standing", 346),
    "walk_left": ("walk_left_q2.png", 3, 2, 9.0, True, "standing", 346),
    "working": ("working_q2.png", 3, 2, 6.0, True, "standing", 350),
    "waiting": ("waiting_q2.png", 3, 2, 6.0, True, "standing", 350),
    "celebrate": ("celebrate_q2.png", 3, 2, 8.0, True, "jump_row", 336),
    "error": ("error_q2.png", 3, 2, 7.0, True, "standing", 348),
    "drag_dangle": ("drag_dangle_q2.png", 2, 2, 7.0, True, "dangle", 346),
}


def _zero_transparent_rgb(arr: np.ndarray) -> np.ndarray:
    out = arr.copy()
    mask = out[:, :, 3] == 0
    out[mask, 0:3] = 0
    return out


def _remove_small_specks(arr: np.ndarray, min_area: int = 28) -> np.ndarray:
    alpha = (arr[:, :, 3] > 24).astype(np.uint8)
    num, labels, stats, _ = cv2.connectedComponentsWithStats(alpha, connectivity=8)
    if num <= 2:
        return arr
    # Keep components >= min_area OR >= 0.4% of largest component
    areas = stats[1:, cv2.CC_STAT_AREA]
    max_area = int(areas.max()) if len(areas) else 0
    thresh = max(min_area, int(max_area * 0.0025))
    keep = np.zeros(num, dtype=bool)
    keep[0] = False
    for idx in range(1, num):
        if stats[idx, cv2.CC_STAT_AREA] >= thresh:
            keep[idx] = True
    out = arr.copy()
    drop_mask = ~keep[labels]
    out[drop_mask, 3] = 0
    return _zero_transparent_rgb(out)


def _chroma_key_green_screen(rgb_img: Image.Image) -> np.ndarray:
    """Studio-grade green-screen extraction + iterative edge despill."""
    rgb = np.array(rgb_img.convert("RGB"), dtype=np.float32)
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]

    # Sample border corners to get exact screen green
    corners = np.concatenate([
        rgb[0:6, 0:6].reshape(-1, 3),
        rgb[0:6, -6:].reshape(-1, 3),
        rgb[-6:, 0:6].reshape(-1, 3),
        rgb[-6:, -6:].reshape(-1, 3),
    ], axis=0)
    bg_med = np.median(corners, axis=0)
    # Green dominance score: how far green exceeds max(R, B)
    max_rb = np.maximum(r, b)
    g_excess = g - max_rb
    dist_bg = np.linalg.norm(rgb - bg_med[None, None, :], axis=2)

    # Smooth alpha matte using both green excess & color distance from bg
    # Pure screen pixels have g_excess > 110 and dist_bg < 90
    alpha_excess = 1.0 - np.clip((g_excess - 26.0) / 58.0, 0.0, 1.0)
    alpha_dist = np.clip((dist_bg - 35.0) / 70.0, 0.0, 1.0)
    alpha = np.minimum(alpha_excess, np.where(g_excess > 18.0, alpha_dist, 1.0))

    # Border flood-fill protects interior green highlights if any
    bg_candidate = ((g_excess > 40.0) & (dist_bg < 140.0)).astype(np.uint8)
    # Ensure corners are seedable
    h, w = bg_candidate.shape
    ff = bg_candidate.copy()
    mask = np.zeros((h + 2, w + 2), np.uint8)
    for sx, sy in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]:
        if ff[sy, sx] == 1:
            cv2.floodFill(ff, mask, (sx, sy), 2)
    exterior = ff == 2
    # Slightly soften exterior alpha boundary
    ext_dil = cv2.dilate(exterior.astype(np.uint8), np.ones((3, 3), np.uint8), iterations=1)
    # Keep high alpha for interior non-green pixels
    alpha_u8 = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)
    alpha_u8 = np.where((ext_dil == 0) & (g_excess < 60.0), np.maximum(alpha_u8, 250), alpha_u8)
    alpha_u8 = np.where(exterior, 0, alpha_u8)

    # Clean thin fringe via slight median smoothing on boundary pixels only
    blurred_a = cv2.GaussianBlur(alpha_u8, (3, 3), 0.7)
    edge_band = (alpha_u8 > 0) & (alpha_u8 < 252)
    alpha_u8 = np.where(edge_band, blurred_a, alpha_u8)
    alpha_u8[alpha_u8 < 18] = 0
    alpha_u8[alpha_u8 > 242] = 255

    # Despill green overflow on semi-transparent edge and near-edge band
    near_bg = cv2.dilate((alpha_u8 == 0).astype(np.uint8), np.ones((7, 7), np.uint8), iterations=1) > 0
    despill_limit = 0.52 * r + 0.48 * b
    g_out = g.copy()
    r_out = r.copy()
    b_out = b.copy()
    spill = np.maximum(0.0, g - despill_limit)
    strength = np.where(near_bg | (g_excess > 12.0), 1.0, 0.35)
    g_out = g - spill * strength
    # Subtle neutral brightness compensation on edge violet/pink hair
    b_out = np.where(near_bg & (spill > 10.0), np.minimum(255.0, b + spill * 0.14), b)
    r_out = np.where(near_bg & (spill > 10.0), np.minimum(255.0, r + spill * 0.08), r)

    rgba = np.stack([
        np.clip(r_out, 0, 255).astype(np.uint8),
        np.clip(g_out, 0, 255).astype(np.uint8),
        np.clip(b_out, 0, 255).astype(np.uint8),
        alpha_u8,
    ], axis=2)
    return _zero_transparent_rgb(_remove_small_specks(rgba))


def _ensure_transparent_rgba(img: Image.Image) -> np.ndarray:
    arr = np.array(img.convert("RGBA"))
    border = np.concatenate([
        arr[0, :, 3], arr[-1, :, 3], arr[:, 0, 3], arr[:, -1, 3]
    ])
    if float(np.mean(border < 20)) >= 0.70:
        # Already cleanly transparent!
        return _zero_transparent_rgb(_remove_small_specks(arr))
    # Fallback solid background removal via corner flood fill
    rgb = img.convert("RGB")
    corners = np.concatenate([
        np.array(rgb)[0:6, 0:6].reshape(-1, 3),
        np.array(rgb)[0:6, -6:].reshape(-1, 3),
        np.array(rgb)[-6:, 0:6].reshape(-1, 3),
        np.array(rgb)[-6:, -6:].reshape(-1, 3),
    ], axis=0)
    bg_med = np.median(corners, axis=0)
    if bg_med[1] > max(bg_med[0], bg_med[2]) + 60:
        return _chroma_key_green_screen(rgb)
    # Generic flat background removal
    rgb_f = np.array(rgb, dtype=np.float32)
    dist = np.linalg.norm(rgb_f - bg_med[None, None, :], axis=2)
    ff = (dist < 28.0).astype(np.uint8)
    h, w = ff.shape
    mask = np.zeros((h + 2, w + 2), np.uint8)
    for sx, sy in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]:
        if ff[sy, sx] == 1:
            cv2.floodFill(ff, mask, (sx, sy), 2)
    ext = ff == 2
    alpha = np.where(ext, 0, np.clip((dist - 16.0) * 10.0, 0, 255)).astype(np.uint8)
    out = np.dstack([np.array(rgb), alpha])
    return _zero_transparent_rgb(_remove_small_specks(out))


def _slice_grid_cells(rgba: np.ndarray, cols: int, rows: int) -> list[np.ndarray]:
    """Slice sheet into cols*rows frames, snapping cell cuts to empty vertical/horizontal valleys."""
    h, w = rgba.shape[:2]
    alpha = (rgba[:, :, 3] > 24).astype(np.float32)

    def _find_cuts(profile: np.ndarray, count: int, total: int) -> list[int]:
        cuts = [0]
        for i in range(1, count):
            ideal = int(round(total * i / count))
            search = max(24, int(total * 0.08 / count) + int(total * 0.05))
            lo = max(cuts[-1] + 20, ideal - search)
            hi = min(total - 20, ideal + search)
            if hi <= lo:
                cuts.append(ideal)
            else:
                window = profile[lo:hi]
                min_val = window.min()
                # Prefer cut closest to ideal among minimal-ink columns/rows
                mins = np.where(window <= min_val + 0.5)[0] + lo
                best = int(mins[np.argmin(np.abs(mins - ideal))])
                cuts.append(best)
        cuts.append(total)
        return cuts

    col_proj = alpha.sum(axis=0)
    row_proj = alpha.sum(axis=1)
    y_cuts = _find_cuts(row_proj, rows, h)
    frames: list[np.ndarray] = []
    for r in range(rows):
        y0, y1 = y_cuts[r], y_cuts[r + 1]
        band_proj = alpha[y0:y1, :].sum(axis=0)
        # If band has clear separation, use per-row cuts; else global
        x_cuts = _find_cuts(band_proj if band_proj.min() <= 2 else col_proj, cols, w)
        for c in range(cols):
            x0, x1 = x_cuts[c], x_cuts[c + 1]
            cell = rgba[y0:y1, x0:x1].copy()
            cell = _remove_small_specks(cell, min_area=32)
            frames.append(cell)
    return frames


def _bbox_of(arr: np.ndarray, thresh: int = 24) -> tuple[int, int, int, int] | None:
    ys, xs = np.where(arr[:, :, 3] > thresh)
    if len(xs) == 0:
        return None
    return (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)


def _normalize_frames(frames: list[np.ndarray], mode: str, target_h: int) -> tuple[list[np.ndarray], list[dict[str, Any]]]:
    """Scale and align frames cleanly onto 384x416 RGBA canvases with foot/seat/jump locking."""
    bboxes = [_bbox_of(f) for f in frames]
    valid = [b for b in bboxes if b is not None]
    if not valid:
        raise ValueError("No non-empty frames found")

    heights = [b[3] - b[1] for b in valid]
    widths = [b[2] - b[0] for b in valid]
    median_h = float(np.median(heights))
    max_w = float(np.max(widths))
    max_y1 = float(np.max([b[3] for b in valid]))

    # Shared scale for jump_row so air height is preserved faithfully
    shared_scale = min(target_h / max(1.0, median_h), (CELL_W - 24) / max(1.0, max_w))

    # Also compute global ground baseline for jump_row
    out_frames: list[np.ndarray] = []
    qa_list: list[dict[str, Any]] = []
    for idx, (f, bb) in enumerate(zip(frames, bboxes)):
        canvas = np.zeros((CELL_H, CELL_W, 4), dtype=np.uint8)
        if bb is None:
            out_frames.append(canvas)
            qa_list.append({"frame": idx, "empty": True})
            continue
        x0, y0, x1, y1 = bb
        crop = f[y0:y1, x0:x1]
        cw, ch = x1 - x0, y1 - y0

        if mode == "jump_row":
            scale = shared_scale
        else:
            # Blend slight per-frame normalization with shared scale so micro-squashes stay expressive
            per_scale = min(target_h / max(1.0, ch), (CELL_W - 22) / max(1.0, cw))
            scale = 0.65 * shared_scale + 0.35 * per_scale
            # Hard safety cap to prevent clipping
            scale = min(scale, (CELL_W - 18) / max(1.0, cw), (CELL_H - 22) / max(1.0, ch))

        nw = max(1, int(round(cw * scale)))
        nh = max(1, int(round(ch * scale)))
        # Premultiplied-alpha LANCZOS resize + interior solid-alpha snap (eliminates ringing & semi-transparent pinholes)
        src_f = crop.astype(np.float32)
        src_a = np.clip(src_f[:, :, 3:4] / 255.0, 0.0, 1.0)
        src_a = np.where(src_a >= (232.0 / 255.0), 1.0, np.where(src_a <= (12.0 / 255.0), 0.0, src_a))
        premul = np.concatenate([src_f[:, :, :3] * src_a, src_a * 255.0], axis=2)
        # Resize each channel cleanly with Lanczos via float32 cv2.INTER_AREA (when downscaling) or PIL
        interp = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_CUBIC
        res_f = cv2.resize(premul, (nw, nh), interpolation=interp)
        res_a = np.clip(res_f[:, :, 3:4] / 255.0, 0.0, 1.0)
        safe_a = np.where(res_a > 1e-4, res_a, 1.0)
        res_rgb = np.where(res_a > 1e-4, res_f[:, :, :3] / safe_a, 0.0)
        out_a_u8 = np.clip(np.round(res_a[:, :, 0] * 255.0), 0, 255).astype(np.uint8)
        out_a_u8[out_a_u8 >= 238] = 255
        out_a_u8[out_a_u8 <= 10] = 0
        resized = np.dstack([
            np.clip(np.round(res_rgb), 0, 255).astype(np.uint8),
            out_a_u8,
        ])
        resized = _zero_transparent_rgb(resized)

        # Horizontal anchor: center of bounding box (stable for walking/idle)
        dx = (CELL_W - nw) // 2
        if mode == "jump_row":
            # Keep vertical offset relative to lowest baseline in the row!
            dist_from_floor = max(0.0, max_y1 - y1) * scale
            dy = int(round(FOOT_BASELINE_Y - nh - dist_from_floor))
            dy = max(8, min(CELL_H - nh - 8, dy))
        elif mode == "dangle":
            dy = max(12, min(CELL_H - nh - 12, 30))
        else:
            dy = max(8, min(CELL_H - nh - 8, FOOT_BASELINE_Y - nh))

        # Paste cleanly
        px0, py0 = max(0, dx), max(0, dy)
        px1, py1 = min(CELL_W, dx + nw), min(CELL_H, dy + nh)
        canvas[py0:py1, px0:px1] = resized[py0 - dy:py1 - dy, px0 - dx:px1 - dx]

        # Check clipping & zero alpha invariant
        clipped = bool(
            np.any(canvas[0, :, 3] > 20)
            or np.any(canvas[-1, :, 3] > 20)
            or np.any(canvas[:, 0, 3] > 20)
            or np.any(canvas[:, -1, 3] > 20)
        )
        canvas = _zero_transparent_rgb(canvas)
        out_frames.append(canvas)
        qa_list.append({
            "frame": idx,
            "empty": False,
            "w": nw,
            "h": nh,
            "dx": dx,
            "dy": dy,
            "clipped": clipped,
            "opaque_ratio": round(float(np.mean(canvas[:, :, 3] > 20)), 4),
        })
    return out_frames, qa_list


def _save_strip(frames: list[np.ndarray], out_path: pathlib.Path) -> None:
    strip = np.zeros((CELL_H, CELL_W * len(frames), 4), dtype=np.uint8)
    for i, f in enumerate(frames):
        strip[:, i * CELL_W:(i + 1) * CELL_W] = f
    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(strip, "RGBA").save(out_path, optimize=True)


def _build_avatar() -> None:
    src = RAW_HD / "canonical-q2-hd.png"
    if not src.exists():
        return
    arr = _ensure_transparent_rgba(Image.open(src))
    bb = _bbox_of(arr)
    if not bb:
        return
    x0, y0, x1, y1 = bb
    h = y1 - y0
    # Bust crop centered on big adorable Q-chibi face & ears (top 62% of height)
    by0 = max(0, y0 - int(h * 0.04))
    by1 = min(arr.shape[0], y0 + int(h * 0.62))
    crop_h = by1 - by0
    cx = (x0 + x1) // 2
    half = int(crop_h * 0.54)
    bx0 = max(0, cx - half)
    bx1 = min(arr.shape[1], cx + half)
    sub = arr[by0:by1, bx0:bx1]
    side = max(sub.shape[0], sub.shape[1])
    sq = np.zeros((side, side, 4), dtype=np.uint8)
    oy = (side - sub.shape[0]) // 2
    ox = (side - sub.shape[1]) // 2
    sq[oy:oy + sub.shape[0], ox:ox + sub.shape[1]] = sub
    avatar = Image.fromarray(sq, "RGBA").resize((256, 256), Image.Resampling.LANCZOS)
    avatar.save(OUT_DIR / "avatar_256.png", optimize=True)


def _make_contact_sheet(state_strips: dict[str, list[np.ndarray]], out_path: pathlib.Path) -> None:
    thumb_w, thumb_h = 160, 174
    label_w = 150
    max_cols = 8
    rows_data = list(state_strips.items())
    # Split look_16 into 2 display rows of 8
    expanded: list[tuple[str, list[np.ndarray]]] = []
    for k, fs in rows_data:
        if len(fs) > max_cols:
            for chunk_i in range(0, len(fs), max_cols):
                expanded.append((f"{k}[{chunk_i}:{chunk_i + max_cols}]", fs[chunk_i:chunk_i + max_cols]))
        else:
            expanded.append((k, fs))

    W = label_w + max_cols * thumb_w + 24
    H = len(expanded) * (thumb_h + 10) + 30
    sheet = Image.new("RGBA", (W, H), (246, 245, 241, 255))
    draw = ImageDraw.Draw(sheet)

    # Checkerboard tile for verifying clean transparency + zero green fringe
    def _draw_checker(img: Image.Image, x: int, y: int, w: int, h: int, dark: bool = False) -> None:
        c1 = (54, 54, 62, 255) if dark else (238, 237, 232, 255)
        c2 = (66, 66, 75, 255) if dark else (250, 249, 246, 255)
        step = 16
        for yy in range(0, h, step):
            for xx in range(0, w, step):
                col = c1 if ((xx // step) + (yy // step)) % 2 == 0 else c2
                draw.rectangle([x + xx, y + yy, x + min(w, xx + step), y + min(h, yy + step)], fill=col)

    try:
        font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 16)
    except Exception:
        font = ImageFont.load_default()

    for r_idx, (label, fs) in enumerate(expanded):
        y = 16 + r_idx * (thumb_h + 10)
        draw.text((14, y + thumb_h // 2 - 10), label, fill=(24, 24, 27, 255), font=font)
        for c_idx, f in enumerate(fs):
            x = label_w + c_idx * thumb_w
            # Show last frame of row on dark checker to inspect white/violet fringes!
            is_dark = (c_idx == len(fs) - 1)
            _draw_checker(sheet, x, y, thumb_w - 4, thumb_h - 4, dark=is_dark)
            th = Image.fromarray(f, "RGBA").resize((thumb_w - 4, thumb_h - 4), Image.Resampling.LANCZOS)
            sheet.alpha_composite(th, (x, y))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(out_path, quality=92)


def build_all() -> dict[str, Any]:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    QA_DIR.mkdir(parents=True, exist_ok=True)

    manifest: dict[str, Any] = {
        "character": "Gemini Catgirl (Q-HD)",
        "cell_width": CELL_W,
        "cell_height": CELL_H,
        "foot_baseline_y": FOOT_BASELINE_Y,
        "states": {},
        "hit_zones": {
            "head": [0.16, 0.04, 0.84, 0.34],
            "face": [0.30, 0.25, 0.70, 0.45],
            "tail": [0.04, 0.56, 0.38, 0.88],
            "body": [0.18, 0.36, 0.82, 0.96],
        },
    }
    qa_report: dict[str, Any] = {}
    state_strips: dict[str, list[np.ndarray]] = {}

    # 1. Generated HD sheets
    for state, (fname, cols, rows, fps, loop, mode, target_h) in GENERATED_SHEETS.items():
        path = RAW_HD / fname
        if not path.exists():
            print(f"SKIP missing: {path}")
            continue
        rgba = _ensure_transparent_rgba(Image.open(path))
        raw_frames = _slice_grid_cells(rgba, cols, rows)
        norm_frames, fqa = _normalize_frames(raw_frames, mode, target_h)
        _save_strip(norm_frames, OUT_DIR / f"{state}.png")
        state_strips[state] = norm_frames
        manifest["states"][state] = {
            "file": f"{state}.png",
            "frames": len(norm_frames),
            "fps": fps,
            "loop": loop,
            "pivot_x": 0.5,
            "pivot_y": 0.16 if state == "drag_dangle" else (FOOT_BASELINE_Y / CELL_H),
        }
        qa_report[state] = {"count": len(norm_frames), "clipped": sum(1 for x in fqa if x.get("clipped")), "frames": fqa}
        print(f"BUILT {state:12s} frames={len(norm_frames):2d} clipped={qa_report[state]['clipped']}")

    # 2. Existing HD 2-head-tall Q-chibi review strip (already clean RGBA)
    rev_path = EXISTING_CHIBI_DECODED / "review.png"
    if rev_path.exists():
        rgba = _ensure_transparent_rgba(Image.open(rev_path))
        raw_frames = _slice_grid_cells(rgba, 6, 1)
        norm_frames, fqa = _normalize_frames(raw_frames, "standing", 346)
        _save_strip(norm_frames, OUT_DIR / "review.png")
        state_strips["review"] = norm_frames
        manifest["states"]["review"] = {
            "file": "review.png",
            "frames": len(norm_frames),
            "fps": 5.5,
            "loop": True,
            "pivot_x": 0.5,
            "pivot_y": FOOT_BASELINE_Y / CELL_H,
        }
        qa_report["review"] = {"count": len(norm_frames), "clipped": sum(1 for x in fqa if x.get("clipped")), "frames": fqa}
        print(f"BUILT {'review':12s} frames={len(norm_frames):2d} clipped={qa_report['review']['clipped']}")

    _build_avatar()
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    (QA_DIR / "sprite_qa.json").write_text(json.dumps(qa_report, ensure_ascii=False, indent=2), encoding="utf-8")
    _make_contact_sheet(state_strips, QA_DIR / "hd_contact_sheet.png")
    print(f"CONTACT_SHEET: {QA_DIR / 'hd_contact_sheet.png'}")
    return qa_report


if __name__ == "__main__":
    build_all()
