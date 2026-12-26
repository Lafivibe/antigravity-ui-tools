"""Stealth full-desktop floating Gemini Catgirl overlay (1:1 Official Codex Desktop Pet UX).

Owned strictly by sidecars/pet/main.mjs over stdio JSON lines:
- ZERO QSystemTrayIcon, ZERO windowIcon, ZERO standalone taskbar / Alt+Tab / Nexus Dock entry
- Explicit Win32 WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE on every overlay window
- Free movement across the entire 4K desktop & multi-monitor workspace
- Full mode: 4K HD 384x416 catgirl + 16-dir gaze + directional drag walk + Codex shoulder badge
- Mini mode: 50x50 rounded-square frosted glass tile with status corner dot
- Single true Gaussian-shadow pearl-frosted bubble (only real Antigravity states/events)
- Ultra-compact Codex frosted right-click menu
- Exits cleanly on stdin EOF when Antigravity closes
"""
from __future__ import annotations

import argparse
from collections import OrderedDict
import ctypes
import ctypes.wintypes as wt
import json
import math
import pathlib
import sys
import threading
import time
import wave
from typing import Any

import numpy as np
from PIL import Image, ImageFilter
from PySide6.QtCore import QObject, QPointF, QRectF, Qt, QTimer, QUrl, Signal
from PySide6.QtGui import (
    QColor,
    QCursor,
    QFont,
    QFontMetrics,
    QGuiApplication,
    QImage,
    QLinearGradient,
    QMouseEvent,
    QPainter,
    QPainterPath,
    QPen,
    QPixmap,
    QRadialGradient,
)
from PySide6.QtMultimedia import QSoundEffect
from PySide6.QtWidgets import QApplication, QWidget

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
PLUGIN_ROOT = SCRIPT_DIR.parent
SPRITES_DIR = PLUGIN_ROOT / "assets" / "sprites"
SPRITES_HD_ROOT = PLUGIN_ROOT / "assets" / "sprites_hd"
DATA_DIR = pathlib.Path.home() / ".gemini" / "antigravity" / "plugin_data" / "gemini-catgirl-pet"
SOUNDS_DIR = DATA_DIR / "sounds"
CODEX_PETS_DIR = pathlib.Path.home() / ".codex" / "pets"
PRISM_MASCOTS_DIR = pathlib.Path.home() / ".gemini" / "config" / "plugins" / "obsidian-prism" / "assets" / "custom-mascots"

DEFAULT_CHARACTER_ID = "gemini"
CHARACTER_SPECS: dict[str, dict[str, str]] = {
    "grok-q": {"codex_id": "grok-q", "label": "Grok 金发娘", "prism_file": "grok-q.webp"},
    "kimi-q": {"codex_id": "kimi-q", "label": "Kimi 月娘", "prism_file": "kimi-q.webp"},
    "qwen-q": {"codex_id": "qwen-q", "label": "Qwen 千问娘", "prism_file": "qwen-q.webp"},
    "xuelong-dragon": {"codex_id": "xuelong-dragon", "label": "GPT 白龙娘", "prism_file": "gpt-xuelong.webp"},
    "claude-q": {"codex_id": "claude-q", "label": "Claude 橙娘", "prism_file": "claude-orange.webp"},
    "gemini": {"codex_id": "gemini", "label": "Gemini 猫娘", "prism_file": "gemini-neko.webp"},
    "deepseek-whale-chan": {"codex_id": "deepseek-whale-chan", "label": "DeepSeek 鲸鱼娘", "prism_file": "deepseek-whale-chan.webp"},
    "glm-q": {"codex_id": "glm-q", "label": "GLM 狐娘", "prism_file": "glm-q.webp"},
    "hunyuan-q": {"codex_id": "hunyuan-q", "label": "混元娘", "prism_file": "hunyuan-q.webp"},
    "minimax-q": {"codex_id": "minimax-q", "label": "MiniMax 海螺娘", "prism_file": "minimax-q.webp"},
}

# --- Win32 Stealth Tool-Window & Reliable Focus Constants ---
GWL_EXSTYLE = -20
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000
WS_EX_NOACTIVATE = 0x08000000
SWP_NOMOVE = 0x0002
SWP_NOSIZE = 0x0001
SWP_NOZORDER = 0x0004
SWP_FRAMECHANGED = 0x0020
SW_RESTORE = 9
SW_SHOW = 5
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
VK_LBUTTON = 0x01
VK_RBUTTON = 0x02

# --- Locked Visual Tokens ---
SIZE_HEIGHTS = {"sm": 124.0, "md": 156.0, "lg": 194.0}
TEXT_PRIMARY = "#18181B"
TEXT_SECONDARY = "#595962"
TEXT_MUTED = "#6E6E78"
ACCENT = "#6258B8"
BORDER_HAIRLINE = QColor(24, 24, 27, 22)
DOT_COLORS = {
    "running": QColor("#6258B8"),
    "working": QColor("#6258B8"),
    "review": QColor("#5468A8"),
    "waiting": QColor("#C28222"),
    "completed": QColor("#3B8D68"),
    "error": QColor("#C44B5A"),
    "idle": QColor("#A1A1AA"),
}
# Exact agy-powertools "aurora" 6-stop expansion (#29E09E -> #26BDFA -> #7561FA -> #DB70FA)
AURORA_STOPS: tuple[tuple[float, tuple[int, int, int]], ...] = (
    (0.12, (41, 224, 158)),   # #29E09E emerald mint
    (0.28, (39, 203, 229)),   # #27CBE5 aqua cyan
    (0.44, (54, 170, 250)),   # #36AAFA sky blue
    (0.60, (101, 115, 250)),  # #6573FA indigo periwinkle
    (0.76, (158, 103, 250)),  # #9E67FA luminous violet
    (0.88, (219, 112, 250)),  # #DB70FA orchid magenta
)
AURORA_PLUME_STOPS: tuple[tuple[float, tuple[int, int, int]], ...] = (
    (0.16, (41, 224, 158)),
    (0.34, (38, 189, 250)),
    (0.52, (101, 115, 250)),
    (0.70, (158, 103, 250)),
    (0.84, (219, 112, 250)),
)
UI_FONT = "Microsoft YaHei UI"
MONO_FONT = "Cascadia Mono"

_SHADOW_CACHE: OrderedDict[tuple, QPixmap] = OrderedDict()


def ui_font(px: float, weight: QFont.Weight = QFont.Normal) -> QFont:
    f = QFont(UI_FONT)
    f.setPixelSize(max(9, int(round(px))))
    f.setWeight(weight)
    f.setStyleStrategy(QFont.PreferAntialias)
    return f


def mono_font(px: float, weight: QFont.Weight = QFont.Medium) -> QFont:
    f = QFont(MONO_FONT)
    f.setStyleHint(QFont.Monospace)
    f.setPixelSize(max(9, int(round(px))))
    f.setWeight(weight)
    return f


def fmt_duration(sec: int) -> str:
    s = max(0, int(sec))
    m, r = divmod(s, 60)
    h, m = divmod(m, 60)
    if h > 0:
        return f"{h}:{m:02d}:{r:02d}"
    return f"{m:02d}:{r:02d}"


def enforce_stealth_tool_window(widget: QWidget) -> None:
    """Guarantee zero presence in Windows Taskbar, Alt+Tab, System Tray, and Nexus Dock."""
    if sys.platform != "win32":
        return
    try:
        hwnd = int(widget.winId())
        if not hwnd:
            return
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        get_long = getattr(user32, "GetWindowLongPtrW", user32.GetWindowLongW)
        set_long = getattr(user32, "SetWindowLongPtrW", user32.SetWindowLongW)
        get_long.argtypes = [wt.HWND, ctypes.c_int]
        get_long.restype = ctypes.c_ssize_t
        set_long.argtypes = [wt.HWND, ctypes.c_int, ctypes.c_ssize_t]
        set_long.restype = ctypes.c_ssize_t
        ex = int(get_long(hwnd, GWL_EXSTYLE))
        new_ex = (ex & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE
        if new_ex != ex:
            set_long(hwnd, GWL_EXSTYLE, new_ex)
            user32.SetWindowPos(hwnd, 0, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED)
    except Exception:
        pass


def emit_action(action: str, **kwargs: Any) -> None:
    try:
        payload = {"action": action, **kwargs}
        sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
        sys.stdout.flush()
    except Exception:
        pass


# --- True Gaussian Shadow & Continuous Squircle Glass Engine ---
def squircle_path(rect: QRectF, radius: float) -> QPainterPath:
    x, y, w, h = rect.x(), rect.y(), rect.width(), rect.height()
    r = max(0.0, min(float(radius), w * 0.5, h * 0.5))
    sh = min(r * 1.18, w * 0.5, h * 0.5)
    c = sh * 0.52
    p = QPainterPath()
    p.moveTo(x + sh, y)
    p.lineTo(x + w - sh, y)
    p.cubicTo(x + w - sh + c, y, x + w, y + sh - c, x + w, y + sh)
    p.lineTo(x + w, y + h - sh)
    p.cubicTo(x + w, y + h - sh + c, x + w - sh + c, y + h, x + w - sh, y + h)
    p.lineTo(x + sh, y + h)
    p.cubicTo(x + sh - c, y + h, x, y + h - sh + c, x, y + h - sh)
    p.lineTo(x, y + sh)
    p.cubicTo(x, y + sh - c, x + sh - c, y, x + sh, y)
    p.closeSubpath()
    return p


def speech_bubble_path(rect: QRectF, radius: float, tail_x: float | None = None, tail_h: float = 7.5, tail_w: float = 16.0) -> QPainterPath:
    if rect.width() < 46.0:
        return squircle_path(rect, radius)
    x, y, w, h = rect.x(), rect.y(), rect.width(), rect.height()
    r = max(0.0, min(float(radius), w * 0.5, h * 0.5))
    sh = min(r * 1.18, w * 0.5, h * 0.5)
    c = sh * 0.52
    tx = rect.center().x() if tail_x is None else float(tail_x)
    htw = tail_w * 0.5
    s_min = x + sh + htw + 2.0
    s_max = x + w - sh - htw - 2.0
    if s_max <= s_min:
        return squircle_path(rect, radius)
    tx = max(s_min, min(s_max, tx))
    tip_y = y + h + tail_h
    tip_rx = 2.0

    p = QPainterPath()
    p.moveTo(x + sh, y)
    p.lineTo(x + w - sh, y)
    p.cubicTo(x + w - sh + c, y, x + w, y + sh - c, x + w, y + sh)
    p.lineTo(x + w, y + h - sh)
    p.cubicTo(x + w, y + h - sh + c, x + w - sh + c, y + h, x + w - sh, y + h)
    p.lineTo(tx + htw, y + h)
    p.cubicTo(tx + htw * 0.52, y + h, tx + tip_rx * 1.55, tip_y - tail_h * 0.34, tx + tip_rx * 0.55, tip_y - 0.55)
    p.quadTo(tx, tip_y + 0.85, tx - tip_rx * 0.55, tip_y - 0.55)
    p.cubicTo(tx - tip_rx * 1.55, tip_y - tail_h * 0.34, tx - htw * 0.52, y + h, tx - htw, y + h)
    p.lineTo(x + sh, y + h)
    p.cubicTo(x + sh - c, y + h, x, y + h - sh + c, x, y + h - sh)
    p.lineTo(x, y + sh)
    p.cubicTo(x, y + sh - c, x + sh - c, y, x + sh, y)
    p.closeSubpath()
    return p


def _shadow_pixmap(key: tuple, local_path: QPainterPath, bw: float, bh: float, pad: int, dpr: float, elev: str) -> QPixmap:
    cached = _SHADOW_CACHE.get(key)
    if cached is not None:
        _SHADOW_CACHE.move_to_end(key)
        return cached
    amb_b, amb_oy, amb_a, con_b, con_oy, con_a = (
        (9.5, 5.5, 0.125, 2.6, 1.4, 0.06) if elev == "lg" else (8.0, 4.2, 0.11, 2.2, 1.2, 0.055)
    )
    pw = max(4, int(math.ceil((bw + pad * 2) * dpr)))
    ph = max(4, int(math.ceil((bh + pad * 2) * dpr)))
    mask = QImage(pw, ph, QImage.Format_Grayscale8)
    mask.fill(0)
    mp = QPainter(mask)
    mp.setRenderHint(QPainter.Antialiasing, True)
    mp.scale(dpr, dpr)
    mp.translate(pad, pad)
    mp.setPen(Qt.NoPen)
    mp.setBrush(QColor(255, 255, 255))
    mp.drawPath(local_path)
    mp.end()
    bpl = mask.bytesPerLine()
    arr = np.frombuffer(bytes(mask.bits()), dtype=np.uint8).reshape((ph, bpl))[:, :pw].copy()
    pil = Image.fromarray(arr, mode="L")
    amb_base = Image.new("L", (pw, ph), 0)
    amb_base.paste(pil, (0, int(round(amb_oy * dpr))))
    amb = np.array(amb_base.filter(ImageFilter.GaussianBlur(radius=max(1.0, amb_b * dpr))), dtype=np.float32) * amb_a
    con_base = Image.new("L", (pw, ph), 0)
    con_base.paste(pil, (0, int(round(con_oy * dpr))))
    con = np.array(con_base.filter(ImageFilter.GaussianBlur(radius=max(0.6, con_b * dpr))), dtype=np.float32) * con_a
    alpha = np.clip(amb + con, 0.0, 255.0).astype(np.uint8)
    rgba = np.zeros((ph, pw, 4), dtype=np.uint8)
    rgba[:, :, 0] = 26
    rgba[:, :, 1] = 24
    rgba[:, :, 2] = 46
    rgba[:, :, 3] = alpha
    qout = QImage(rgba.data, pw, ph, pw * 4, QImage.Format_RGBA8888).copy()
    qout.setDevicePixelRatio(dpr)
    pix = QPixmap.fromImage(qout)
    _SHADOW_CACHE[key] = pix
    while len(_SHADOW_CACHE) > 64:
        _SHADOW_CACHE.popitem(last=False)
    return pix


def draw_pearl_glass(
    p: QPainter,
    rect: QRectF,
    *,
    radius: float = 16.0,
    has_tail: bool = False,
    tail_x: float | None = None,
    tail_h: float = 7.5,
    tail_w: float = 16.0,
    pad: int = 22,
    elev: str = "md",
    accent_glow: bool = False,
) -> None:
    p.save()
    p.setRenderHint(QPainter.Antialiasing, True)
    dev = p.device()
    dpr = max(1.0, float(dev.devicePixelRatioF())) if dev is not None else 1.0
    qw = round(rect.width() * 2.0) / 2.0
    qh = round(rect.height() * 2.0) / 2.0
    qr = round(radius * 2.0) / 2.0
    toff = round((tail_x - rect.x()) * 2.0) / 2.0 if (has_tail and tail_x is not None) else None
    lp = speech_bubble_path(QRectF(0, 0, qw, qh), qr, toff, tail_h, tail_w) if has_tail else squircle_path(QRectF(0, 0, qw, qh), qr)
    key = ("b" if has_tail else "s", int(qw * 2), int(qh * 2), int(qr * 2), int(toff * 2) if toff is not None else -1, pad, elev, round(dpr, 2))
    shad = _shadow_pixmap(key, lp, qw, qh + (tail_h + 1.5 if has_tail else 0.0), pad, dpr, elev)
    p.drawPixmap(QPointF(rect.x() - pad, rect.y() - pad), shad)

    shape = speech_bubble_path(rect, radius, tail_x, tail_h, tail_w) if has_tail else squircle_path(rect, radius)
    grad = QLinearGradient(rect.left(), rect.top(), rect.left(), rect.bottom() + (tail_h if has_tail else 0.0))
    grad.setColorAt(0.0, QColor(255, 255, 255, 244))
    grad.setColorAt(0.55, QColor(251, 250, 248, 236))
    grad.setColorAt(1.0, QColor(246, 245, 241, 230))
    p.setPen(Qt.NoPen)
    p.setBrush(grad)
    p.drawPath(shape)

    if accent_glow:
        p.save()
        p.setClipPath(shape)
        glow = QRadialGradient(rect.left() + rect.width() * 0.16, rect.top() + 8.0, rect.width() * 0.62)
        glow.setColorAt(0.0, QColor(98, 88, 184, 18))
        glow.setColorAt(1.0, QColor(98, 88, 184, 0))
        p.setBrush(glow)
        p.drawRect(rect.adjusted(-2, -2, 2, 12))
        p.restore()

    p.save()
    p.setClipPath(shape)
    rim = QLinearGradient(rect.left(), rect.top(), rect.left(), rect.bottom())
    rim.setColorAt(0.0, QColor(255, 255, 255, 235))
    rim.setColorAt(0.4, QColor(255, 255, 255, 100))
    rim.setColorAt(1.0, QColor(255, 255, 255, 30))
    p.setBrush(Qt.NoBrush)
    p.setPen(QPen(rim, 2.0))
    p.drawPath(shape)
    p.restore()

    p.setBrush(Qt.NoBrush)
    p.setPen(QPen(BORDER_HAIRLINE, 0.85))
    p.drawPath(shape)
    p.restore()


def draw_aurora_progress_beam(p: QPainter, br: QRectF, shape: QPainterPath, t: float) -> None:
    """Render agy-powertools 'sweep' + 'aurora' luminous bottom rim beam and soft upward plume."""
    phase = (t / 2.8) % 1.0
    sweep_alpha = max(0.0, min(1.0, phase / 0.10, (1.0 - phase) / 0.10))
    if sweep_alpha <= 0.005 or br.width() <= 8.0:
        return
    slide_frac = -0.56 + 1.60 * phase
    base_op = p.opacity()

    # Layer 1: Soft upward aurora mist bloom clipped cleanly inside bubble shape
    p.save()
    p.setClipPath(shape)
    pw = max(108.0, br.width() * 0.56)
    px = br.left() + br.width() * slide_frac
    rx = pw * 0.25
    ry = 19.0
    p.setPen(Qt.NoPen)
    edge_zone = max(12.0, br.width() * 0.14)
    for stop_pos, (r, g, b) in AURORA_PLUME_STOPS:
        bx = px + pw * stop_pos
        edge_fade = min(1.0, max(0.0, (bx - br.left()) / edge_zone), max(0.0, (br.right() - bx) / edge_zone))
        a = int(round(58.0 * sweep_alpha * (0.25 + 0.75 * edge_fade)))
        if a <= 0:
            continue
        p.save()
        p.translate(bx, br.bottom() + 2.0)
        p.scale(1.0, ry / max(1.0, rx))
        rg = QRadialGradient(0.0, 0.0, rx)
        rg.setColorAt(0.0, QColor(r, g, b, a))
        rg.setColorAt(0.52, QColor(r, g, b, int(a * 0.42)))
        rg.setColorAt(1.0, QColor(r, g, b, 0))
        p.setBrush(rg)
        p.drawEllipse(QPointF(0.0, 0.0), rx, rx)
        p.restore()
    p.restore()

    # Layer 2: Crisp luminous aurora rim beam hugging the exact rounded bottom border
    ew = max(116.0, br.width() * 0.62)
    ex = br.left() + br.width() * slide_frac - 4.0
    edge_grad = QLinearGradient(ex, br.bottom(), ex + ew, br.bottom())
    edge_grad.setColorAt(0.0, QColor(41, 224, 158, 0))
    for stop_pos, (r, g, b) in AURORA_STOPS:
        edge_grad.setColorAt(stop_pos, QColor(r, g, b, int(round(242.0 * sweep_alpha))))
    edge_grad.setColorAt(1.0, QColor(219, 112, 250, 0))

    p.save()
    p.setClipPath(shape)
    p.setClipRect(QRectF(br.left(), br.bottom() - 6.0, br.width(), 8.0), Qt.IntersectClip)
    p.setBrush(Qt.NoBrush)
    p.setOpacity(base_op * 0.42)
    p.setPen(QPen(edge_grad, 3.6, Qt.SolidLine, Qt.RoundCap, Qt.RoundJoin))
    p.drawPath(shape)
    p.setOpacity(base_op * 0.96)
    p.setPen(QPen(edge_grad, 2.0, Qt.SolidLine, Qt.RoundCap, Qt.RoundJoin))
    p.drawPath(shape)
    p.restore()


def draw_orb(p: QPainter, cx: float, cy: float, kind: str, t: float, radius: float = 8.5) -> None:
    col = QColor(DOT_COLORS.get(kind, DOT_COLORS["idle"]))
    p.save()
    p.setRenderHint(QPainter.Antialiasing, True)
    pulse = (math.sin(t * 2.8) + 1.0) * 0.5 if kind in ("running", "working", "review", "waiting") else 0.0

    if kind in ("running", "working", "review"):
        hr = radius + 1.0 + pulse * 0.6
        hg = QRadialGradient(cx, cy, hr)
        hg.setColorAt(0.0, QColor(66, 133, 244, int(round(24.0 + 14.0 * pulse))))
        hg.setColorAt(0.68, QColor(66, 133, 244, int(round(10.0 + 6.0 * pulse))))
        hg.setColorAt(1.0, QColor(66, 133, 244, 0))
        p.setPen(Qt.NoPen)
        p.setBrush(hg)
        p.drawEllipse(QPointF(cx, cy), hr, hr)

        s = radius * (0.72 + 0.08 * pulse)
        p.save()
        p.translate(cx, cy)
        p.rotate(math.sin(t * 1.4) * 10.0 if kind in ("running", "working") else 0.0)
        inn = s * 0.22
        sp = QPainterPath()
        sp.moveTo(0.0, -s)
        sp.cubicTo(inn * 0.35, -inn * 1.45, inn * 1.45, -inn * 0.35, s, 0.0)
        sp.cubicTo(inn * 1.45, inn * 0.35, inn * 0.35, inn * 1.45, 0.0, s)
        sp.cubicTo(-inn * 0.35, inn * 1.45, -inn * 1.45, inn * 0.35, -s, 0.0)
        sp.cubicTo(-inn * 1.45, -inn * 0.35, -inn * 0.35, -inn * 1.45, 0.0, -s)
        sp.closeSubpath()

        k = s / 10.8

        def _pt(vx: float, vy: float) -> QPointF:
            return QPointF((vx - 12.0) * k, (vy - 12.0) * k)

        p.setClipPath(sp)
        box = QRectF(-s - 1.0, -s - 1.0, (s + 1.0) * 2.0, (s + 1.0) * 2.0)
        p.setPen(Qt.NoPen)
        # Official Google Gemini 4-color layered gradients (matches OFFICIAL_GEMINI_COLOR_SVG)
        p.fillRect(box, QColor("#3186FF"))

        g_green = QLinearGradient(_pt(7.0, 15.5), _pt(11.0, 12.0))
        g_green.setColorAt(0.0, QColor(8, 185, 98, 255))
        g_green.setColorAt(1.0, QColor(8, 185, 98, 0))
        p.fillRect(box, g_green)

        g_red = QLinearGradient(_pt(8.0, 5.5), _pt(11.5, 11.0))
        g_red.setColorAt(0.0, QColor(249, 69, 67, 255))
        g_red.setColorAt(1.0, QColor(249, 69, 67, 0))
        p.fillRect(box, g_red)

        g_yellow = QLinearGradient(_pt(3.5, 13.5), _pt(17.5, 12.0))
        g_yellow.setColorAt(0.0, QColor(250, 188, 18, 255))
        g_yellow.setColorAt(0.48, QColor(250, 188, 18, 0))
        g_yellow.setColorAt(1.0, QColor(250, 188, 18, 0))
        p.fillRect(box, g_yellow)
        p.restore()
        p.restore()
        return

    halo = QColor(col)
    halo.setAlphaF(0.12 + 0.07 * pulse)
    p.setPen(Qt.NoPen)
    p.setBrush(halo)
    p.drawEllipse(QPointF(cx, cy), radius + pulse * 0.8, radius + pulse * 0.8)

    if kind == "completed":
        pen = QPen(col, 1.8, Qt.SolidLine, Qt.RoundCap, Qt.RoundJoin)
        p.setPen(pen)
        p.setBrush(Qt.NoBrush)
        p.drawLine(QPointF(cx - 3.6, cy + 0.2), QPointF(cx - 0.9, cy + 2.9))
        p.drawLine(QPointF(cx - 0.9, cy + 2.9), QPointF(cx + 3.8, cy - 2.6))
    else:
        r = radius * (0.40 + 0.08 * pulse)
        p.setBrush(col)
        p.drawEllipse(QPointF(cx, cy), r, r)
    p.restore()


# --- Minimal 3-Sound Synthesizer & Player ---
def _ensure_chimes() -> dict[str, pathlib.Path]:
    SOUNDS_DIR.mkdir(parents=True, exist_ok=True)
    sr = 44100

    def _bell(freq: float, dur: float, decay: float = 5.2, ots: tuple = ((1.0, 1.0), (2.0, 0.22))) -> np.ndarray:
        t = np.linspace(0.0, dur, int(sr * dur), endpoint=False)
        s = np.zeros_like(t)
        for m, a in ots:
            s += a * np.sin(2.0 * np.pi * freq * m * t) * np.exp(-decay * (1.0 + 0.3 * (m - 1.0)) * t)
        s *= np.minimum(1.0, t / 0.008)
        fn = int(sr * 0.015)
        s[-fn:] *= np.linspace(1.0, 0.0, fn)
        return s

    def _save(name: str, evs: list[tuple[float, np.ndarray]], total: float) -> pathlib.Path:
        out = SOUNDS_DIR / f"{name}.wav"
        if out.exists():
            return out
        buf = np.zeros(int(sr * total), dtype=np.float64)
        for st, mono in evs:
            i0 = int(st * sr)
            i1 = min(len(buf), i0 + len(mono))
            buf[i0:i1] += mono[: i1 - i0]
        peak = float(np.max(np.abs(buf))) or 1.0
        pcm = np.clip(buf * (0.48 / peak) * 32767.0, -32768, 32767).astype(np.int16)
        with wave.open(str(out), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(pcm.tobytes())
        return out

    return {
        "complete": _save("complete", [(0.0, _bell(523.25, 0.5)), (0.07, _bell(659.25, 0.5)), (0.14, _bell(783.99, 0.5)), (0.21, _bell(1046.5, 0.55))], 0.8),
        "waiting": _save("waiting", [(0.0, _bell(783.99, 0.35, 6.0)), (0.14, _bell(1174.66, 0.42, 5.4))], 0.6),
        "error": _save("error", [(0.0, _bell(659.25, 0.22, 9.0, ((1.0, 1.0),))), (0.13, _bell(554.37, 0.28, 8.2, ((1.0, 1.0),)))], 0.45),
    }


def _premultiply_resize_rgba(arr: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    """Premultiplied-alpha Lanczos resize to prevent dark/colored fringe bleeding."""
    f = arr.astype(np.float32)
    alpha = f[:, :, 3:4] / 255.0
    pm = np.concatenate([f[:, :, :3] * alpha, f[:, :, 3:4]], axis=2)
    ch_imgs = [Image.fromarray(np.clip(pm[:, :, c], 0, 255).astype(np.uint8), mode="L").resize(size, Image.Resampling.LANCZOS) for c in range(4)]
    resized = np.stack([np.array(ci, dtype=np.float32) for ci in ch_imgs], axis=2)
    ra = resized[:, :, 3:4] / 255.0
    out = np.zeros((size[1], size[0], 4), dtype=np.uint8)
    safe = ra[:, :, 0] > 0.004
    rgb = np.zeros_like(resized[:, :, :3])
    rgb[safe] = resized[:, :, :3][safe] / ra[safe]
    out[:, :, :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    out[:, :, 3] = np.clip(resized[:, :, 3], 0, 255).astype(np.uint8)
    out[out[:, :, 3] == 0, :3] = 0
    return out


def _make_avatar_pixmap(cell_arr: np.ndarray, size: int = 128) -> QPixmap:
    ys, xs = np.where(cell_arr[:, :, 3] > 24)
    if len(ys) == 0:
        return QPixmap()
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    bh = max(1, y1 - y0)
    cx = (x0 + x1) * 0.5
    side = max(16, int(round(bh * 0.62)))
    left = int(round(cx - side * 0.5))
    top = max(0, int(round(y0 - bh * 0.05)))
    ch, cw = cell_arr.shape[:2]
    crop = np.zeros((side, side, 4), dtype=np.uint8)
    sx0, sy0 = max(0, left), max(0, top)
    sx1, sy1 = min(cw, left + side), min(ch, top + side)
    if sx1 > sx0 and sy1 > sy0:
        dx0, dy0 = sx0 - left, sy0 - top
        crop[dy0 : dy0 + (sy1 - sy0), dx0 : dx0 + (sx1 - sx0), :] = cell_arr[sy0:sy1, sx0:sx1, :]
    out = _premultiply_resize_rgba(crop, (size, size))
    qi = QImage(out.data, size, size, size * 4, QImage.Format_RGBA8888).copy()
    return QPixmap.fromImage(qi)


class SpriteBank:
    def __init__(self, character_id: str = DEFAULT_CHARACTER_ID) -> None:
        self.character_id = character_id
        self.cell_w = 384
        self.cell_h = 416
        self.foot_y = 398.0
        self.visual_scale = 1.0
        self.meta: dict[str, dict] = {}
        self.frames: dict[str, list[QPixmap]] = {}
        self.avatar = QPixmap()

    @classmethod
    def from_hd_dir(cls, sdir: pathlib.Path, character_id: str = DEFAULT_CHARACTER_ID) -> "SpriteBank":
        bank = cls(character_id=character_id)
        manifest = json.loads((sdir / "manifest.json").read_text(encoding="utf-8"))
        bank.cell_w = int(manifest.get("cell_width", 384))
        bank.cell_h = int(manifest.get("cell_height", 416))
        bank.foot_y = float(manifest.get("foot_baseline_y", 398))
        bank.visual_scale = 1.0
        bank.meta = dict(manifest.get("states", {}))
        bank.avatar = QPixmap(str(sdir / "avatar_256.png"))
        for name in ("idle", "walk_right", "walk_left", "working", "review", "waiting", "celebrate", "error", "drag_dangle"):
            m = bank.meta.get(name)
            if not m:
                continue
            fp = sdir / m["file"]
            if not fp.exists():
                continue
            arr = np.array(Image.open(fp).convert("RGBA"))
            if arr.ndim != 3 or arr.shape[2] != 4 or arr.shape[0] != bank.cell_h or arr.shape[1] < bank.cell_w:
                continue
            cnt = min(int(m.get("frames", 1)), arr.shape[1] // bank.cell_w)
            lst: list[QPixmap] = []
            for i in range(cnt):
                sub = np.ascontiguousarray(arr[:, i * bank.cell_w : (i + 1) * bank.cell_w, :])
                qi = QImage(sub.data, bank.cell_w, bank.cell_h, bank.cell_w * 4, QImage.Format_RGBA8888).copy()
                lst.append(QPixmap.fromImage(qi))
            if lst:
                bank.frames[name] = lst
        return bank

    @classmethod
    def from_codex_sheet(cls, character_id: str, sheet_path: pathlib.Path) -> "SpriteBank":
        bank = cls(character_id=character_id)
        arr = np.array(Image.open(sheet_path).convert("RGBA"))
        arr[arr[:, :, 3] == 0, :3] = 0
        h, w = arr.shape[:2]
        cw, ch = w // 8, h // 11
        bank.cell_w = cw
        bank.cell_h = ch

        def _slice_row(row_idx: int, max_cols: int) -> list[np.ndarray]:
            cells: list[np.ndarray] = []
            for c in range(max_cols):
                sub = np.ascontiguousarray(arr[row_idx * ch : (row_idx + 1) * ch, c * cw : (c + 1) * cw, :])
                if np.any(sub[:, :, 3] > 24):
                    cells.append(sub)
            return cells

        def _to_pixmaps(cells: list[np.ndarray]) -> list[QPixmap]:
            out: list[QPixmap] = []
            for sub in cells:
                qi = QImage(sub.data, cw, ch, cw * 4, QImage.Format_RGBA8888).copy()
                out.append(QPixmap.fromImage(qi))
            return out

        row_specs = [
            ("idle", 0, 6, 4.5, True),
            ("walk_right", 1, 8, 9.0, True),
            ("walk_left", 2, 8, 9.0, True),
            ("celebrate", 4, 5, 8.0, True),
            ("error", 5, 8, 7.0, True),
            ("waiting", 6, 6, 6.0, True),
            ("working", 7, 6, 6.0, True),
            ("review", 8, 6, 5.5, True),
        ]

        idle_cells: list[np.ndarray] = []
        jump_cells: list[np.ndarray] = []
        for state_name, row_idx, max_cols, fps, loop in row_specs:
            cells = _slice_row(row_idx, max_cols)
            if state_name == "idle":
                idle_cells = cells
            elif state_name == "celebrate":
                jump_cells = cells
            if cells:
                bank.frames[state_name] = _to_pixmaps(cells)
                bank.meta[state_name] = {"frames": len(cells), "fps": fps, "loop": loop}

        if jump_cells:
            n_j = len(jump_cells)
            dangle_indices = [min(i, n_j - 1) for i in (1, 2, 3, 2)]
            dangle_cells = [jump_cells[i] for i in dangle_indices]
            bank.frames["drag_dangle"] = _to_pixmaps(dangle_cells)
            bank.meta["drag_dangle"] = {"frames": len(dangle_cells), "fps": 7.0, "loop": True}

        y1s: list[int] = []
        hs: list[int] = []
        for cell in idle_cells:
            ys = np.where(cell[:, :, 3] > 24)[0]
            if len(ys):
                y1s.append(int(ys.max()))
                hs.append(int(ys.max() - ys.min() + 1))
        if y1s:
            bank.foot_y = float(np.median(y1s)) + 1.0
            med_h = float(np.median(hs))
            actual_ratio = med_h / max(1.0, float(ch))
            bank.visual_scale = max(1.0, min(1.18, 0.846 / max(0.35, actual_ratio)))
        else:
            bank.foot_y = float(ch) * 0.952
            bank.visual_scale = 1.0

        if idle_cells:
            bank.avatar = _make_avatar_pixmap(idle_cells[0], 128)
        return bank


class SpriteRegistry:
    MAX_CACHED_BANKS = 3

    def __init__(self, hd_dir: pathlib.Path, codex_dir: pathlib.Path, prism_dir: pathlib.Path) -> None:
        self.hd_dir = hd_dir
        self.hd_root = SPRITES_HD_ROOT
        self.codex_dir = codex_dir
        self.prism_dir = prism_dir
        self._cache: OrderedDict[str, SpriteBank] = OrderedDict()

    def _load_codex_candidates(self, cid: str) -> SpriteBank | None:
        spec = CHARACTER_SPECS[cid]
        codex_sheet = self.codex_dir / spec["codex_id"] / "spritesheet.png"
        prism_sheet = self.prism_dir / spec["prism_file"]
        for candidate in (codex_sheet, prism_sheet):
            if candidate.exists():
                try:
                    bank = SpriteBank.from_codex_sheet(cid, candidate)
                    if bank.frames.get("idle"):
                        return bank
                except Exception:
                    continue
        return None

    def get(self, character_id: str) -> SpriteBank:
        cid = character_id if character_id in CHARACTER_SPECS else DEFAULT_CHARACTER_ID
        if cid in self._cache:
            self._cache.move_to_end(cid)
            return self._cache[cid]
        bank: SpriteBank | None = None
        per_char_hd = self.hd_root / cid
        if (per_char_hd / "manifest.json").is_file():
            try:
                bank = SpriteBank.from_hd_dir(per_char_hd, cid)
                if not bank.frames.get("idle"):
                    bank = None
            except Exception:
                bank = None
        if bank is None and cid == DEFAULT_CHARACTER_ID:
            try:
                bank = SpriteBank.from_hd_dir(self.hd_dir, cid)
                if not bank.frames.get("idle"):
                    bank = None
            except Exception:
                bank = None
            if bank is None:
                bank = self._load_codex_candidates(cid)
        elif bank is None:
            bank = self._load_codex_candidates(cid)
        if bank is None:
            if cid != DEFAULT_CHARACTER_ID:
                fallback = self.get(DEFAULT_CHARACTER_ID)
                self._cache[cid] = fallback
                self._cache.move_to_end(cid)
                while len(self._cache) > self.MAX_CACHED_BANKS:
                    self._cache.popitem(last=False)
                return fallback
            bank = SpriteBank(character_id=DEFAULT_CHARACTER_ID)
        self._cache[cid] = bank
        self._cache.move_to_end(cid)
        while len(self._cache) > self.MAX_CACHED_BANKS:
            self._cache.popitem(last=False)
        return bank


class BubbleWindow(QWidget):
    """Single Codex pearl-frosted status & event notification bubble with corner '-' dismiss button."""

    dismissed = Signal()
    PAD = 22
    TAIL_H = 7.5
    TAIL_W = 16.0

    def __init__(self) -> None:
        super().__init__()
        self.setWindowFlags(Qt.FramelessWindowHint | Qt.Tool | Qt.WindowStaysOnTopHint | Qt.WindowDoesNotAcceptFocus)
        self.setAttribute(Qt.WA_TranslucentBackground, True)
        self.setAttribute(Qt.WA_ShowWithoutActivating, True)
        self.setMouseTracking(True)

        self._snap: dict = {}
        self._anchor = QRectF(1000, 700, 140, 150)
        self._frozen_data: tuple[str, str, str, str, bool, bool] = ("idle", "", "", "", False, False)
        self._alpha = 0.0
        self._target_show = False
        self._pop = 0.92
        self._t = 0.0
        self._last_tick = time.monotonic()
        self._box = QRectF()
        self._minus_hit = QRectF()
        self._minus_hover = False
        self._dismissed_key = ""
        self._layout_dirty = True
        self._shutting_down = False

        self._timer = QTimer(self)
        self._timer.setInterval(16)
        self._timer.timeout.connect(self._tick)

    def showEvent(self, event: object) -> None:
        super().showEvent(event)
        enforce_stealth_tool_window(self)

    def stop_timer(self) -> None:
        self._shutting_down = True
        self._timer.stop()

    def _current_message_key(self) -> str:
        notice = self._snap.get("eventNotice")
        if notice and notice.get("id"):
            return f"notice:{notice['id']}"
        primary = self._snap.get("primaryTask") or {}
        mood = str(self._snap.get("mood", "idle"))
        if mood in ("working", "review", "waiting") and primary:
            return f"active:{mood}:{primary.get('conversationId', '')}"
        return ""

    def restore_if_dismissed(self) -> None:
        if self._dismissed_key:
            self._dismissed_key = ""
            self.update_state(self._snap, self._anchor)

    def dismiss_current(self) -> None:
        key = self._current_message_key()
        if key:
            self._dismissed_key = key
        self._target_show = False
        self._minus_hover = False
        if self._alpha > 0.015 and not self._timer.isActive() and not self._shutting_down:
            self._last_tick = time.monotonic()
            self._timer.start()
        self.dismissed.emit()

    def _compute_content(self) -> tuple[str, str, str, str, bool, bool]:
        """Return (kind, header, timer_str, detail, show_progress, has_tail) or idle."""
        s = self._snap.get("settings") or {}
        if s.get("mode") == "hidden" or not s.get("bubbleEnabled", True):
            return ("idle", "", "", "", False, False)
        key = self._current_message_key()
        if key and key == self._dismissed_key:
            return ("idle", "", "", "", False, False)

        notice = self._snap.get("eventNotice")
        primary = self._snap.get("primaryTask") or {}
        mood = str(self._snap.get("mood", "idle"))

        if notice:
            kind = str(notice.get("kind", "completed"))
            head = str(notice.get("title") or ("已完成" if kind == "completed" else "等你确认" if kind == "waiting" else "执行异常"))
            t_str = fmt_duration(int(primary.get("elapsedSec", 0) or 0)) if (kind == "waiting" and primary.get("elapsedSec")) else ""
            det = str(notice.get("subtitle", "") or "")
            return (kind, head, t_str, det, False, True)

        if s.get("mode") == "full" and mood in ("working", "review", "waiting") and primary:
            kind = "waiting" if mood == "waiting" else ("review" if mood == "review" else "running")
            rc = int(self._snap.get("runningCount", 0) or 0)
            lbl = "等你确认" if mood == "waiting" else ("查阅中" if mood == "review" else "运行中")
            head = f"{lbl} · {rc} 个任务" if (mood != "waiting" and rc > 1) else lbl
            t_str = fmt_duration(int(primary.get("elapsedSec", 0) or 0))
            title = str(primary.get("title", "") or "")
            act = str(primary.get("action", "") or "")
            det = f"{title} · {act}" if (title and act) else (title or act)
            return (kind, head, t_str, det, mood != "waiting", False)

        return ("idle", "", "", "", False, False)

    def update_state(self, snap: dict, anchor: QRectF) -> None:
        self._snap = snap
        self._anchor = anchor
        # Clear dismissed key automatically once a genuinely new message arrives or everything goes idle
        cur_key = self._current_message_key()
        if not cur_key or (self._dismissed_key and cur_key != self._dismissed_key):
            self._dismissed_key = ""
        cur = self._compute_content()
        if cur[0] != "idle":
            if not self._target_show:
                self._pop = 0.92
            self._frozen_data = cur
            self._target_show = True
            self._layout_dirty = True
            self._layout_and_move()
            if not self.isVisible() and not self._shutting_down:
                self.show()
            if not self._timer.isActive() and not self._shutting_down:
                self._last_tick = time.monotonic()
                self._timer.start()
        else:
            self._target_show = False
            if self._alpha > 0.015 and not self._timer.isActive() and not self._shutting_down:
                self._last_tick = time.monotonic()
                self._timer.start()

    def set_anchor(self, anchor: QRectF) -> None:
        self._anchor = anchor
        if self.isVisible():
            self._layout_and_move()

    def _layout_and_move(self) -> None:
        kind, head, t_str, det, has_prog, has_tail = self._frozen_data
        if self._layout_dirty or self._box.isEmpty():
            fm_h = QFontMetrics(ui_font(12, QFont.DemiBold))
            fm_t = QFontMetrics(mono_font(10.5))
            fm_d = QFontMetrics(ui_font(11))
            chip_w = (fm_t.horizontalAdvance(t_str) + 14 + 8) if t_str else 0
            top_w = 38 + fm_h.horizontalAdvance(head) + chip_w + 18
            det_w = (fm_d.horizontalAdvance(det) + 32) if det else 0
            cw = max(188.0, min(304.0, max(top_w, det_w)))
            ch = 56.0 if (det and has_prog) else (52.0 if det else 36.0)
            tw = int(math.ceil(cw + self.PAD * 2))
            th = int(math.ceil(ch + (self.TAIL_H if has_tail else 0.0) + self.PAD * 2))
            self._box = QRectF((tw - cw) * 0.5, float(self.PAD), cw, ch)
            if self.width() != tw or self.height() != th:
                self.setFixedSize(tw, th)
            self._layout_dirty = False

        scr = QGuiApplication.screenAt(self._anchor.center().toPoint()) or QGuiApplication.primaryScreen()
        avail = scr.availableGeometry()
        tx = int(round(self._anchor.center().x() - self.width() * 0.5))
        tx = max(avail.left() + 4, min(avail.right() - self.width() - 4, tx))
        ty = int(round(self._anchor.top() - self.height() + self.PAD + 2))
        if ty < avail.top() - self.PAD + 4:
            ty = int(round(self._anchor.bottom() - self.PAD + 4))
        self.move(tx, ty)

    def _tick(self) -> None:
        if self._shutting_down:
            self._timer.stop()
            return
        now = time.monotonic()
        dt = min(0.05, max(0.001, now - self._last_tick))
        self._last_tick = now
        self._t += dt

        tgt = 1.0 if self._target_show else 0.0
        self._alpha += (tgt - self._alpha) * min(1.0, dt * (12.0 if tgt > self._alpha else 8.5))
        self._pop += (1.0 - self._pop) * min(1.0, dt * 15.0)
        if not self._target_show and self._alpha <= 0.015:
            self._alpha = 0.0
            self.hide()
            self._timer.stop()
            return
        self.update()

    def mouseMoveEvent(self, event: QMouseEvent) -> None:
        hov = self._target_show and self._minus_hit.contains(event.position())
        if hov != self._minus_hover:
            self._minus_hover = hov
            self.setCursor(Qt.PointingHandCursor if hov else Qt.ArrowCursor)
            self.update()

    def leaveEvent(self, event: object) -> None:
        if self._minus_hover:
            self._minus_hover = False
            self.setCursor(Qt.ArrowCursor)
            self.update()

    def mouseReleaseEvent(self, event: QMouseEvent) -> None:
        if event.button() == Qt.LeftButton and self._target_show and self._minus_hit.contains(event.position()):
            self.dismiss_current()

    def paintEvent(self, event: object) -> None:
        if self._alpha <= 0.015 or self._box.isEmpty():
            return
        kind, head, t_str, det, has_prog, has_tail = self._frozen_data
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing, True)
        p.setOpacity(max(0.0, min(1.0, self._alpha)))
        br = self._box
        cx = br.center().x()
        p.translate(cx, br.bottom())
        p.scale(self._pop, self._pop)
        p.translate(-cx, -br.bottom())

        rad = (16.0 if det else br.height() * 0.5)
        tail_x = self._anchor.center().x() - self.x()
        draw_pearl_glass(p, br, radius=rad, has_tail=has_tail, tail_x=tail_x, pad=22, elev="md", accent_glow=(kind == "waiting"))

        if has_prog:
            shape = speech_bubble_path(br, rad, tail_x, self.TAIL_H, self.TAIL_W) if has_tail else squircle_path(br, rad)
            draw_aurora_progress_beam(p, br, shape, self._t)

        lp = 14.0
        top_cy = br.top() + (19.0 if det else br.height() * 0.5)
        draw_orb(p, br.left() + lp + 8.5, top_cy, kind, self._t, radius=8.5)

        rc = br.right() - 18.0
        if t_str:
            fm_t = QFontMetrics(mono_font(10.5))
            cw = fm_t.horizontalAdvance(t_str) + 14.0
            cr = QRectF(rc - cw, top_cy - 9.5, cw, 19.0)
            p.setPen(Qt.NoPen)
            p.setBrush(QColor(236, 234, 227, 215))
            p.drawRoundedRect(cr, 9.5, 9.5)
            p.setFont(mono_font(10.5))
            p.setPen(QColor(TEXT_SECONDARY))
            p.drawText(cr, Qt.AlignCenter, t_str)
            rc = cr.left() - 8.0

        tx = br.left() + lp + 23.0
        p.setFont(ui_font(12, QFont.DemiBold))
        p.setPen(QColor(TEXT_PRIMARY))
        hw = max(24.0, rc - tx)
        el_h = QFontMetrics(p.font()).elidedText(head, Qt.ElideRight, int(hw)).replace("...", "\u2026")
        p.drawText(QRectF(tx, top_cy - 10.0, hw, 20.0), Qt.AlignLeft | Qt.AlignVCenter, el_h)

        if det:
            p.setFont(ui_font(11))
            p.setPen(QColor(TEXT_SECONDARY))
            dw = br.width() - lp * 2.0
            el_d = QFontMetrics(p.font()).elidedText(det, Qt.ElideRight, int(dw)).replace("...", "\u2026")
            p.drawText(QRectF(br.left() + lp, br.top() + 31.0, dw, 16.0), Qt.AlignLeft | Qt.AlignVCenter, el_d)

        # Codex-style crisp circular corner '-' minimize button at top-right edge of bubble
        mcx, mcy = br.right() - 2.0, br.top() + 2.0
        mr = QRectF(mcx - 9.5, mcy - 9.5, 19.0, 19.0)
        self._minus_hit = QRectF(mcx - 13.0, mcy - 13.0, 26.0, 26.0)
        p.setPen(Qt.NoPen)
        p.setBrush(QColor(24, 22, 44, 34))
        p.drawEllipse(mr.translated(0.0, 1.5))
        p.setBrush(QColor("#ECEAE4" if self._minus_hover else "#FFFFFF"))
        p.setPen(QPen(QColor(24, 24, 27, 32 if self._minus_hover else 24), 0.85))
        p.drawEllipse(mr)
        p.setPen(QPen(QColor(TEXT_PRIMARY if self._minus_hover else TEXT_SECONDARY), 1.65, Qt.SolidLine, Qt.RoundCap))
        p.drawLine(QPointF(mcx - 4.0, mcy), QPointF(mcx + 4.0, mcy))
        p.end()


class CodexContextMenu(QWidget):
    """Ultra-compact frosted glass right-click menu matching Codex official pet."""

    action_triggered = Signal(str, object)  # action, payload
    PAD = 22
    MENU_W = 208
    ROW_H = 31

    def __init__(self) -> None:
        super().__init__()
        self.setWindowFlags(Qt.FramelessWindowHint | Qt.Tool | Qt.WindowStaysOnTopHint | Qt.WindowDoesNotAcceptFocus)
        self.setAttribute(Qt.WA_TranslucentBackground, True)
        self.setAttribute(Qt.WA_ShowWithoutActivating, True)
        self.setMouseTracking(True)
        self._items: list[dict] = []
        self._hover_idx = -1
        self._size_key = "md"
        self._sound_on = True
        self._bubble_on = True
        self._mode = "full"
        self._hit_rects: list[tuple[QRectF, str, Any]] = []
        self._outside_timer = QTimer(self)
        self._outside_timer.setInterval(45)
        self._outside_timer.timeout.connect(self._poll_outside_click)
        self._opened_at = 0.0

    def showEvent(self, event: object) -> None:
        super().showEvent(event)
        enforce_stealth_tool_window(self)

    def _poll_outside_click(self) -> None:
        if not self.isVisible() or sys.platform != "win32":
            self._outside_timer.stop()
            return
        if time.monotonic() - self._opened_at < 0.22:
            return
        u32 = ctypes.WinDLL("user32", use_last_error=True)
        if (u32.GetAsyncKeyState(VK_LBUTTON) & 0x8000) or (u32.GetAsyncKeyState(VK_RBUTTON) & 0x8000):
            g = QCursor.pos()
            card = QRectF(self.x() + self.PAD, self.y() + self.PAD, self.MENU_W, self.height() - self.PAD * 2)
            if not card.contains(QPointF(g.x(), g.y())):
                self.close_menu()

    def open_at(self, gx: int, gy: int, snap: dict) -> None:
        s = snap.get("settings") or {}
        self._size_key = str(s.get("size", "md"))
        self._sound_on = bool(s.get("soundEnabled", True))
        self._bubble_on = bool(s.get("bubbleEnabled", True))
        self._mode = str(s.get("mode", "full"))
        active = list(snap.get("activeTasks") or [])[:3]
        unread = snap.get("unreadCompleted")

        rows: list[dict] = []
        if active:
            for t in active:
                rows.append({"kind": "task", "task": t})
            rows.append({"kind": "div"})
        elif unread:
            rows.append({"kind": "task", "task": {"conversationId": unread.get("conversationId", ""), "title": unread.get("title", "已完成任务"), "status": "completed", "elapsedSec": 0}})
            rows.append({"kind": "div"})
        rows.extend([
            {"kind": "size"},
            {"kind": "btn", "label": "展开完整形象" if self._mode == "mini" else "收起为小图标", "act": "toggle_mode", "val": ""},
            {"kind": "toggle", "label": "消息气泡", "act": "toggle_bubble"},
            {"kind": "toggle", "label": "提示音", "act": "toggle_sound"},
            {"kind": "div"},
            {"kind": "btn", "label": "重置位置", "act": "reset_pos", "val": ""},
            {"kind": "btn", "label": "隐藏桌宠", "act": "hide", "val": "", "danger": True},
        ])
        self._items = rows
        self._hover_idx = -1

        total_h = 12
        for r in rows:
            total_h += 9 if r["kind"] == "div" else self.ROW_H
        w = self.MENU_W + self.PAD * 2
        h = total_h + self.PAD * 2
        self.setFixedSize(w, h)

        scr = QGuiApplication.screenAt(QPointF(gx, gy).toPoint()) or QGuiApplication.primaryScreen()
        avail = scr.availableGeometry()
        lx = max(avail.left() + 4, min(avail.right() - w + 4, gx - w + self.PAD + 14))
        ly = max(avail.top() + 4, min(avail.bottom() - h + 4, gy - h + self.PAD + 8))
        self.move(lx, ly)
        self._opened_at = time.monotonic()
        self.show()
        self.raise_()
        self._outside_timer.start()
        self.update()

    def close_menu(self) -> None:
        self._outside_timer.stop()
        self.hide()

    def mouseMoveEvent(self, event: QMouseEvent) -> None:
        pos = event.position()
        idx = -1
        for i, (rc, act, _val) in enumerate(self._hit_rects):
            if act and rc.contains(pos):
                idx = i
                break
        if idx != self._hover_idx:
            self._hover_idx = idx
            self.setCursor(Qt.PointingHandCursor if idx >= 0 else Qt.ArrowCursor)
            self.update()

    def mouseReleaseEvent(self, event: QMouseEvent) -> None:
        if event.button() != Qt.LeftButton:
            return
        pos = event.position()
        for rc, act, val in self._hit_rects:
            if act and rc.contains(pos):
                if act == "toggle_sound":
                    self._sound_on = not self._sound_on
                    self.action_triggered.emit(act, self._sound_on)
                    self.update()
                elif act == "toggle_bubble":
                    self._bubble_on = not self._bubble_on
                    self.action_triggered.emit(act, self._bubble_on)
                    self.update()
                else:
                    self.close_menu()
                    self.action_triggered.emit(act, val)
                return

    def paintEvent(self, event: object) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing, True)
        card = QRectF(self.PAD, self.PAD, self.MENU_W, self.height() - self.PAD * 2)
        draw_pearl_glass(p, card, radius=16.0, has_tail=False, pad=22, elev="lg")
        self._hit_rects = []

        y = card.top() + 6.0
        inner_l = card.left() + 6.0
        inner_w = card.width() - 12.0

        for row in self._items:
            k = row["kind"]
            if k == "div":
                p.setPen(QPen(QColor(24, 24, 27, 18), 1.0))
                p.drawLine(QPointF(inner_l + 6, y + 4.5), QPointF(inner_l + inner_w - 6, y + 4.5))
                y += 9.0
                continue

            rr = QRectF(inner_l, y, inner_w, self.ROW_H)
            if k == "task":
                t = row["task"]
                idx = len(self._hit_rects)
                self._hit_rects.append((rr, "jump", str(t.get("conversationId", ""))))
                if self._hover_idx == idx:
                    p.setPen(Qt.NoPen)
                    p.setBrush(QColor(24, 24, 27, 13))
                    p.drawRoundedRect(rr, 9.0, 9.0)
                col = DOT_COLORS.get(str(t.get("status", "running")), DOT_COLORS["running"])
                p.setPen(Qt.NoPen)
                p.setBrush(col)
                p.drawEllipse(QPointF(rr.left() + 13, rr.center().y()), 3.4, 3.4)
                esec = int(t.get("elapsedSec", 0) or 0)
                tw = 0.0
                if esec > 0:
                    ts = fmt_duration(esec)
                    p.setFont(mono_font(10.5))
                    tw = QFontMetrics(p.font()).horizontalAdvance(ts) + 8
                    p.setPen(QColor(TEXT_SECONDARY))
                    p.drawText(QRectF(rr.right() - tw - 8, rr.top(), tw, rr.height()), Qt.AlignRight | Qt.AlignVCenter, ts)
                p.setFont(ui_font(12))
                p.setPen(QColor(TEXT_PRIMARY))
                aw = max(30.0, rr.width() - 32.0 - tw)
                lbl = QFontMetrics(p.font()).elidedText(str(t.get("title", "")), Qt.ElideRight, int(aw)).replace("...", "\u2026")
                p.drawText(QRectF(rr.left() + 23, rr.top(), aw, rr.height()), Qt.AlignLeft | Qt.AlignVCenter, lbl)

            elif k == "btn":
                idx = len(self._hit_rects)
                self._hit_rects.append((rr, row["act"], row["val"]))
                if self._hover_idx == idx:
                    p.setPen(Qt.NoPen)
                    p.setBrush(QColor(24, 24, 27, 13))
                    p.drawRoundedRect(rr, 9.0, 9.0)
                p.setFont(ui_font(12))
                p.setPen(QColor("#C44B5A" if row.get("danger") else TEXT_PRIMARY))
                p.drawText(QRectF(rr.left() + 10, rr.top(), rr.width() - 20, rr.height()), Qt.AlignLeft | Qt.AlignVCenter, row["label"])

            elif k == "size":
                p.setFont(ui_font(12))
                p.setPen(QColor(TEXT_PRIMARY))
                p.drawText(QRectF(rr.left() + 10, rr.top(), 44, rr.height()), Qt.AlignLeft | Qt.AlignVCenter, "大小")
                seg_box = QRectF(rr.right() - 94, rr.top() + 4.5, 86, 22)
                p.setPen(Qt.NoPen)
                p.setBrush(QColor(236, 234, 227, 220))
                p.drawRoundedRect(seg_box, 7.0, 7.0)
                sw = (seg_box.width() - 4) / 3.0
                for si, (sk, sl) in enumerate([("sm", "小"), ("md", "中"), ("lg", "大")]):
                    sr = QRectF(seg_box.left() + 2 + si * sw, seg_box.top() + 2, sw, 18)
                    self._hit_rects.append((sr, "set_size", sk))
                    if sk == self._size_key:
                        p.setBrush(QColor("#FFFFFF"))
                        p.setPen(QPen(BORDER_HAIRLINE, 0.7))
                        p.drawRoundedRect(sr, 5.5, 5.5)
                        p.setPen(QColor(TEXT_PRIMARY))
                        p.setFont(ui_font(11, QFont.DemiBold))
                    else:
                        p.setPen(QColor(TEXT_SECONDARY))
                        p.setFont(ui_font(11))
                    p.drawText(sr, Qt.AlignCenter, sl)

            elif k == "toggle":
                act = row["act"]
                is_on = self._bubble_on if act == "toggle_bubble" else self._sound_on
                idx = len(self._hit_rects)
                self._hit_rects.append((rr, act, None))
                if self._hover_idx == idx:
                    p.setPen(Qt.NoPen)
                    p.setBrush(QColor(24, 24, 27, 13))
                    p.drawRoundedRect(rr, 9.0, 9.0)
                p.setFont(ui_font(12))
                p.setPen(QColor(TEXT_PRIMARY))
                p.drawText(QRectF(rr.left() + 10, rr.top(), 80, rr.height()), Qt.AlignLeft | Qt.AlignVCenter, row["label"])
                tr = QRectF(rr.right() - 38, rr.center().y() - 8.5, 30, 17)
                p.setPen(Qt.NoPen)
                p.setBrush(QColor(ACCENT if is_on else "#DDDCD5"))
                p.drawRoundedRect(tr, 8.5, 8.5)
                kx = tr.right() - 15 if is_on else tr.left() + 2
                p.setBrush(QColor("#FFFFFF"))
                p.drawEllipse(QRectF(kx, tr.top() + 2, 13, 13))

            y += self.ROW_H
        p.end()


class CatgirlDesktopOverlay(QWidget):
    """Frameless stealth full-desktop Gemini Catgirl (full & mini tile modes)."""

    clicked_open = Signal(str)
    pos_saved = Signal(int, int)
    menu_requested = Signal(int, int)
    anchor_changed = Signal(QRectF)
    mode_expand = Signal()

    PAD_X = 24
    PAD_TOP = 16
    PAD_BOT = 16

    def __init__(self, sprites: SpriteBank) -> None:
        super().__init__()
        self.sprites = sprites
        self.setWindowFlags(Qt.FramelessWindowHint | Qt.Tool | Qt.WindowStaysOnTopHint | Qt.WindowDoesNotAcceptFocus)
        self.setAttribute(Qt.WA_TranslucentBackground, True)
        self.setAttribute(Qt.WA_ShowWithoutActivating, True)
        self.setCursor(Qt.PointingHandCursor)

        self._mode = "full"
        self._size_key = "md"
        self._mood = "idle"
        self._snap: dict = {}
        self._render_state = "idle"
        self._frame_idx = 0
        self._anim_acc = 0.0
        self._last_tick = time.monotonic()
        self._breath_t = 0.0
        self._hop_until = 0.0

        self._dragging = False
        self._moved = False
        self._press_g = QPointF()
        self._press_win = QPointF()
        self._last_drag_x = 0.0
        self._drag_dir = "dangle"
        self._drag_dir_until = 0.0
        self._positioned = False

        self._resize_window()
        self._timer = QTimer(self)
        self._timer.setInterval(16)
        self._timer.timeout.connect(self._tick)
        self._timer.start()

    def showEvent(self, event: object) -> None:
        super().showEvent(event)
        enforce_stealth_tool_window(self)

    def stop_timer(self) -> None:
        self._timer.stop()

    def _draw_size(self) -> tuple[float, float]:
        if self._mode == "mini":
            return (52.0, 52.0)
        h = SIZE_HEIGHTS.get(self._size_key, SIZE_HEIGHTS["md"]) * self.sprites.visual_scale
        w = h * (self.sprites.cell_w / max(1, self.sprites.cell_h))
        return (w, h)

    def _resize_window(self) -> None:
        dw, dh = self._draw_size()
        ww = int(math.ceil(dw + self.PAD_X * 2))
        wh = int(math.ceil(dh + self.PAD_TOP + self.PAD_BOT))
        old_fx = self.x() + self.width() * 0.5
        old_fy = self.y() + self.height() - self.PAD_BOT
        self.setFixedSize(ww, wh)
        if self._positioned:
            self.move(int(round(old_fx - ww * 0.5)), int(round(old_fy - (wh - self.PAD_BOT))))

    def set_sprites(self, sprites: SpriteBank, animate_hop: bool = True) -> None:
        self.sprites = sprites
        self._frame_idx = 0
        self._anim_acc = 0.0
        self._resize_window()
        if animate_hop and self._mode == "full":
            self._hop_until = time.monotonic() + 0.34
        self.anchor_changed.emit(self.sprite_global_rect())
        self.update()

    def sprite_global_rect(self) -> QRectF:
        dw, dh = self._draw_size()
        return QRectF(self.x() + self.PAD_X, self.y() + self.PAD_TOP, dw, dh)

    def apply_state(self, snap: dict) -> None:
        prev_mode = self._mode
        prev_size = self._size_key
        prev_mood = self._mood
        self._snap = snap
        s = snap.get("settings") or {}
        self._mode = str(s.get("mode", "full"))
        self._size_key = str(s.get("size", "md"))
        self._mood = str(snap.get("mood", "idle"))

        if self._mode == "hidden":
            self._timer.stop()
            self.hide()
            return

        if self._mode != prev_mode or self._size_key != prev_size:
            self._resize_window()
        if self._mood == "celebrate" and prev_mood != "celebrate":
            self._hop_until = time.monotonic() + 0.34
        if not self.isVisible():
            self.show()
        if not self._timer.isActive():
            self._last_tick = time.monotonic()
            self._timer.start()
        self.anchor_changed.emit(self.sprite_global_rect())
        self.update()

    def _tick(self) -> None:
        if self._mode == "hidden":
            self._timer.stop()
            return
        now = time.monotonic()
        dt = min(0.05, max(0.001, now - self._last_tick))
        self._last_tick = now
        if self._mode == "mini":
            return

        self._breath_t += dt
        if self._dragging:
            if now > self._drag_dir_until:
                self._drag_dir = "dangle"
            target = "walk_right" if self._drag_dir == "right" else ("walk_left" if self._drag_dir == "left" else "drag_dangle")
        elif self._mood in ("error", "waiting", "review", "working", "celebrate"):
            target = self._mood
        else:
            # Calm stationary idle breathing & blink loop (NO cursor eye-tracking)
            target = "idle"

        if target != self._render_state:
            self._render_state = target
            self._frame_idx = 0
            self._anim_acc = 0.0
        else:
            meta = self.sprites.meta.get(self._render_state) or {}
            fps = float(meta.get("fps", 4.5))
            fl = self.sprites.frames.get(self._render_state) or []
            if fps > 0 and len(fl) > 1:
                self._anim_acc += dt * fps
                if self._anim_acc >= 1.0:
                    st = int(self._anim_acc)
                    self._anim_acc -= st
                    self._frame_idx = (self._frame_idx + st) % len(fl) if meta.get("loop", True) else min(len(fl) - 1, self._frame_idx + st)
        self.update()

    def mousePressEvent(self, event: QMouseEvent) -> None:
        if event.button() == Qt.RightButton:
            g = event.globalPosition().toPoint()
            self.menu_requested.emit(g.x(), g.y())
            return
        if event.button() == Qt.LeftButton:
            self._dragging = True
            self._moved = False
            self._press_g = event.globalPosition()
            self._press_win = QPointF(self.x(), self.y())
            self._last_drag_x = self._press_g.x()
            self._drag_dir = "dangle"
            self.setCursor(Qt.ClosedHandCursor)

    def mouseMoveEvent(self, event: QMouseEvent) -> None:
        if not self._dragging:
            return
        g = event.globalPosition()
        dx = g.x() - self._press_g.x()
        dy = g.y() - self._press_g.y()
        if not self._moved and math.hypot(dx, dy) >= 5.0:
            self._moved = True
        if self._moved:
            step_x = g.x() - self._last_drag_x
            self._last_drag_x = g.x()
            if abs(step_x) >= 1.5:
                self._drag_dir = "right" if step_x > 0 else "left"
                self._drag_dir_until = time.monotonic() + 0.18
            self._positioned = True
            self.move(int(round(self._press_win.x() + dx)), int(round(self._press_win.y() + dy)))
            self.anchor_changed.emit(self.sprite_global_rect())

    def mouseReleaseEvent(self, event: QMouseEvent) -> None:
        if event.button() != Qt.LeftButton or not self._dragging:
            return
        self._dragging = False
        self.setCursor(Qt.PointingHandCursor)
        if self._moved:
            self.pos_saved.emit(self.x(), self.y())
        else:
            if self._mode == "mini":
                self.mode_expand.emit()
            notice = self._snap.get("eventNotice") or {}
            unread = self._snap.get("unreadCompleted") or {}
            primary = self._snap.get("primaryTask") or {}
            cid = str(notice.get("conversationId") or unread.get("conversationId") or primary.get("conversationId") or "")
            self._hop_until = time.monotonic() + 0.24
            self.clicked_open.emit(cid)

    def _badge_spec(self) -> tuple[str, str] | None:
        wc = int(self._snap.get("waitingCount", 0) or 0)
        rc = int(self._snap.get("runningCount", 0) or 0) + (1 if self._snap.get("subagentRunning") and not self._snap.get("runningCount") else 0)
        mood = str(self._snap.get("mood", "idle"))
        if wc > 0 or mood == "waiting":
            return ("waiting", str(wc) if wc > 1 else "!")
        if mood == "error":
            return ("error", "!")
        if rc > 0 or mood in ("working", "review"):
            return ("review" if mood == "review" else "running", str(max(1, rc)))
        if self._snap.get("unreadCompleted"):
            return ("completed", "check")
        return None

    def paintEvent(self, event: object) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing, True)
        p.setRenderHint(QPainter.SmoothPixmapTransform, True)
        dw, dh = self._draw_size()
        badge = self._badge_spec()

        if self._mode == "mini":
            tile = QRectF(self.PAD_X, self.PAD_TOP, dw, dh)
            draw_pearl_glass(p, tile, radius=13.0, has_tail=False, pad=16, elev="md")
            if not self.sprites.avatar.isNull():
                ir = tile.adjusted(6.0, 6.0, -6.0, -6.0)
                clip = QPainterPath()
                clip.addRoundedRect(ir, 8.0, 8.0)
                p.save()
                p.setClipPath(clip)
                p.drawPixmap(ir, self.sprites.avatar, QRectF(0, 0, self.sprites.avatar.width(), self.sprites.avatar.height()))
                p.restore()
            if badge:
                dc = DOT_COLORS.get(badge[0], DOT_COLORS["running"])
                p.setPen(QPen(QColor("#FFFFFF"), 2.0))
                p.setBrush(dc)
                p.drawEllipse(QPointF(tile.right() - 2.0, tile.bottom() - 2.0), 5.0, 5.0)
            p.end()
            return

        fl = self.sprites.frames.get(self._render_state) or self.sprites.frames.get("idle") or []
        if not fl:
            p.end()
            return
        pix = fl[self._frame_idx % len(fl)]
        cx = self.PAD_X + dw * 0.5
        foot_y = self.PAD_TOP + dh * (self.sprites.foot_y / max(1, self.sprites.cell_h))
        hop_left = max(0.0, self._hop_until - time.monotonic())
        hop_y = math.sin((hop_left / 0.34) * math.pi) * 14.0 if hop_left > 0 else 0.0

        # Grounded radial contact shadow
        s_scale = 0.45 if self._dragging else max(0.55, 1.0 - hop_y / 48.0)
        rx = dw * 0.25 * s_scale
        ry = max(2.8, dw * 0.042 * s_scale)
        g = QRadialGradient(0, 0, rx)
        g.setColorAt(0.0, QColor(28, 24, 52, int(62 * s_scale)))
        g.setColorAt(1.0, QColor(28, 24, 52, 0))
        p.save()
        p.translate(cx, foot_y + 1.0)
        p.scale(1.0, ry / max(1.0, rx))
        p.setPen(Qt.NoPen)
        p.setBrush(g)
        p.drawEllipse(QPointF(0, 0), rx, rx)
        p.restore()

        # Gentle breathing
        breath = math.sin(self._breath_t * 2.1) * 0.011 if self._render_state in ("idle", "waiting") else 0.0
        p.save()
        p.translate(cx, foot_y - hop_y)
        p.scale(1.0 - breath * 0.5, 1.0 + breath)
        p.drawPixmap(QRectF(-dw * 0.5, -foot_y + self.PAD_TOP, dw, dh), pix, QRectF(0, 0, pix.width(), pix.height()))
        p.restore()

        # Codex shoulder status badge (top-right corner)
        if badge:
            bkind, btxt = badge
            bc = DOT_COLORS.get(bkind, DOT_COLORS["running"])
            bd = 20.0
            bx = self.PAD_X + dw - bd - 4.0
            by = self.PAD_TOP + 6.0
            br = QRectF(bx, by, bd, bd)
            p.setPen(Qt.NoPen)
            p.setBrush(QColor(24, 22, 44, 48))
            p.drawEllipse(br.translated(0, 2.0))
            p.setBrush(bc)
            p.setPen(QPen(QColor("#FFFFFF"), 2.0))
            p.drawEllipse(br)
            if btxt == "check":
                p.setPen(QPen(QColor("#FFFFFF"), 2.0, Qt.SolidLine, Qt.RoundCap, Qt.RoundJoin))
                p.drawLine(QPointF(br.center().x() - 3.8, br.center().y() + 0.3), QPointF(br.center().x() - 1.0, br.center().y() + 3.0))
                p.drawLine(QPointF(br.center().x() - 1.0, br.center().y() + 3.0), QPointF(br.center().x() + 4.0, br.center().y() - 2.6))
            else:
                p.setPen(QColor("#FFFFFF"))
                p.setFont(mono_font(10.5, QFont.Bold))
                p.drawText(br, Qt.AlignCenter, btxt)
        p.end()


def _read_initial_character() -> str:
    try:
        sp = DATA_DIR / "settings.json"
        if sp.exists():
            data = json.loads(sp.read_text(encoding="utf-8"))
            cid = str(data.get("character") or "")
            if cid in CHARACTER_SPECS:
                return cid
    except Exception:
        pass
    return DEFAULT_CHARACTER_ID


class OverlayApp(QObject):
    state_received = Signal(dict)
    quit_requested = Signal()

    def __init__(self, app: QApplication) -> None:
        super().__init__(app)
        self.app = app
        self.registry = SpriteRegistry(SPRITES_DIR, CODEX_PETS_DIR, PRISM_MASCOTS_DIR)
        self._current_character = _read_initial_character()
        self.sprites = self.registry.get(self._current_character)
        self.pet = CatgirlDesktopOverlay(self.sprites)
        self.bubble = BubbleWindow()
        self.menu = CodexContextMenu()
        self._last_snap: dict = {}
        self._last_notice_id = ""

        # Preload 3 gentle chimes on main Qt thread
        self._effects: dict[str, QSoundEffect] = {}
        try:
            for k, path in _ensure_chimes().items():
                eff = QSoundEffect(self)
                eff.setSource(QUrl.fromLocalFile(str(path)))
                eff.setVolume(0.55)
                self._effects[k] = eff
        except Exception:
            pass

        self.pet.anchor_changed.connect(self.bubble.set_anchor)
        self.pet.clicked_open.connect(self._on_pet_clicked)
        self.pet.mode_expand.connect(lambda: emit_action("updateSettings", patch={"mode": "full"}))
        self.pet.pos_saved.connect(lambda x, y: emit_action("updateSettings", patch={"posX": x, "posY": y}))
        self.pet.menu_requested.connect(lambda gx, gy: self.menu.open_at(gx, gy, self._last_snap))
        self.menu.action_triggered.connect(self._on_menu_action)

        self.state_received.connect(self._on_state)
        self.quit_requested.connect(self.shutdown)

    def place_from_settings(self, s: dict) -> None:
        px, py = s.get("posX"), s.get("posY")
        if isinstance(px, (int, float)) and isinstance(py, (int, float)):
            cx = float(px) + self.pet.width() * 0.5
            cy = float(py) + self.pet.height() * 0.5
            scr = QGuiApplication.screenAt(QPointF(cx, cy).toPoint()) or QGuiApplication.primaryScreen()
            avail = scr.availableGeometry()
            x = max(avail.left(), min(avail.right() - 80, int(px)))
            y = max(avail.top(), min(avail.bottom() - 80, int(py)))
            self.pet.move(x, y)
            self.pet._positioned = True
        else:
            avail = QGuiApplication.primaryScreen().availableGeometry()
            self.pet.move(avail.right() - self.pet.width() - 28, avail.bottom() - self.pet.height() - 18)
            self.pet._positioned = True

    def _on_state(self, snap: dict) -> None:
        first = not bool(self._last_snap)
        prev_pos = (self._last_snap.get("settings") or {}).get("posX")
        self._last_snap = snap
        s = snap.get("settings") or {}
        target_char = str(s.get("character") or DEFAULT_CHARACTER_ID)
        if target_char not in CHARACTER_SPECS:
            target_char = DEFAULT_CHARACTER_ID
        if target_char != self._current_character:
            bank = self.registry.get(target_char)
            self._current_character = target_char
            self.sprites = bank
            self.pet.set_sprites(bank, animate_hop=not first)
        if first or (s.get("posX") is None and prev_pos is not None):
            self.place_from_settings(s)

        self.pet.apply_state(snap)
        self.bubble.update_state(snap, self.pet.sprite_global_rect())

        notice = snap.get("eventNotice") or {}
        nid = str(notice.get("id", ""))
        if nid and nid != self._last_notice_id:
            self._last_notice_id = nid
            snd = str(notice.get("sound", ""))
            if s.get("soundEnabled", True) and snd in self._effects:
                try:
                    self._effects[snd].play()
                except Exception:
                    pass

    def _on_pet_clicked(self, _cid: str) -> None:
        # Never open/focus/close Antigravity; only clear unread badge and restore minimized bubble if dismissed
        emit_action("clearUnread")
        self.bubble.restore_if_dismissed()

    def _on_menu_action(self, act: str, val: Any) -> None:
        if act == "jump":
            self.bubble.restore_if_dismissed()
        elif act == "set_size":
            emit_action("updateSettings", patch={"size": str(val), "mode": "full"})
        elif act == "toggle_mode":
            cur = (self._last_snap.get("settings") or {}).get("mode", "full")
            emit_action("updateSettings", patch={"mode": "full" if cur == "mini" else "mini"})
        elif act == "toggle_bubble":
            emit_action("updateSettings", patch={"bubbleEnabled": bool(val)})
            if val:
                self.bubble.restore_if_dismissed()
        elif act == "toggle_sound":
            emit_action("updateSettings", patch={"soundEnabled": bool(val)})
        elif act == "reset_pos":
            emit_action("resetPos")
        elif act == "hide":
            emit_action("updateSettings", patch={"mode": "hidden"})

    def start_stdin_reader(self) -> None:
        def _reader() -> None:
            try:
                for line in sys.stdin:
                    txt = line.strip()
                    if not txt:
                        continue
                    try:
                        data = json.loads(txt)
                        if isinstance(data, dict):
                            if data.get("_cmd") == "quit":
                                break
                            self.state_received.emit(data)
                    except Exception:
                        continue
            except Exception:
                pass
            self.quit_requested.emit()

        threading.Thread(target=_reader, daemon=True).start()

    def shutdown(self) -> None:
        self.bubble.stop_timer()
        self.pet.stop_timer()
        self.menu.close_menu()
        self.bubble.hide()
        self.pet.hide()
        self.app.quit()


def _export_snapshots(ov: OverlayApp, out_dir: pathlib.Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    snap_base = {
        "mood": "celebrate",
        "runningCount": 0,
        "waitingCount": 0,
        "subagentRunning": 0,
        "unreadCompleted": {"conversationId": "c1", "title": "桌面主题样式同步任务", "detail": "耗时 42s · 点击查看"},
        "primaryTask": None,
        "activeTasks": [{"conversationId": "c1", "title": "桌面主题样式同步任务", "status": "completed", "elapsedSec": 42}],
        "eventNotice": {"id": "qa1", "kind": "completed", "title": "桌面主题样式同步任务", "subtitle": "耗时 42s · 点击查看", "conversationId": "c1"},
        "settings": {"character": "gemini", "mode": "full", "size": "md", "soundEnabled": True, "posX": 400, "posY": 300},
    }

    def _compose(name: str, w: int, h: int, draws: list[tuple[QWidget, int, int]]) -> None:
        dpr = max(1.0, ov.pet.devicePixelRatioF())
        img = QPixmap(int(w * dpr), int(h * dpr))
        img.setDevicePixelRatio(dpr)
        p = QPainter(img)
        bg = QLinearGradient(0, 0, w, h)
        bg.setColorAt(0.0, QColor("#EFEFF5"))
        bg.setColorAt(1.0, QColor("#E9E9F1"))
        p.fillRect(0, 0, w, h, bg)
        for widget, ox, oy in draws:
            widget.show()
            ov.app.processEvents()
            pix = widget.grab()
            p.drawPixmap(ox, oy, widget.width(), widget.height(), pix)
        p.end()
        img.save(str(out_dir / name), "PNG")

    # 1. Full catgirl + green check badge + frosted completion bubble
    ov._on_state(snap_base)
    ov.bubble._alpha = 1.0
    ov.bubble._pop = 1.0
    ov.bubble._layout_and_move()
    _compose("ui_qa_codex_desktop_full.png", 420, 320, [
        (ov.pet, 118, 116),
        (ov.bubble, 40, 14),
    ])

    # 1b. Running state bubble with aurora bottom rim beam + official 4-color Gemini star
    run_snap = {
        "mood": "working",
        "runningCount": 1,
        "waitingCount": 0,
        "subagentRunning": 0,
        "unreadCompleted": None,
        "primaryTask": {
            "conversationId": "c1",
            "title": "界面动效着色器重构",
            "action": "编译本地主题预览资源",
            "status": "running",
            "elapsedSec": 65,
        },
        "activeTasks": [{"conversationId": "c1", "title": "界面动效着色器重构", "status": "running", "elapsedSec": 65}],
        "eventNotice": None,
        "settings": {"character": "gemini", "mode": "full", "size": "md", "soundEnabled": True, "posX": 400, "posY": 300},
    }
    ov._on_state(run_snap)
    ov.bubble._t = 1.4
    ov.bubble._alpha = 1.0
    ov.bubble._pop = 1.0
    ov.bubble._layout_and_move()
    _compose("ui_qa_codex_desktop_running.png", 420, 320, [
        (ov.pet, 118, 116),
        (ov.bubble, 40, 14),
    ])

    # 2. Mini rounded-square frosted tile with green unread dot
    mini_snap = dict(snap_base, eventNotice=None, settings={"mode": "mini", "size": "md", "soundEnabled": True, "posX": 400, "posY": 300})
    ov._on_state(mini_snap)
    ov.bubble.hide()
    _compose("ui_qa_codex_desktop_mini.png", 160, 160, [(ov.pet, 30, 34)])

    # 3. Compact Codex frosted right-click menu
    ov.menu.open_at(290, 290, dict(snap_base, activeTasks=[
        {"conversationId": "c1", "title": "桌面悬浮宠状态联动", "status": "waiting", "elapsedSec": 128},
        {"conversationId": "c2", "title": "同步本地插件预设配置", "status": "running", "elapsedSec": 495},
    ]))
    _compose("ui_qa_codex_desktop_menu.png", 290, 360, [(ov.menu, 20, 14)])

    # 4. Character switch QA grid (4 switched Codex characters + 1 mini avatar tile)
    switch_chars = ["claude-q", "grok-q", "xuelong-dragon", "deepseek-whale-chan"]
    dpr = max(1.0, ov.pet.devicePixelRatioF())
    gw, gh = 780, 260
    grid = QPixmap(int(gw * dpr), int(gh * dpr))
    grid.setDevicePixelRatio(dpr)
    gp = QPainter(grid)
    gp.fillRect(0, 0, gw, gh, QColor("#EFEFF5"))
    baseline_y = 220
    gp.setPen(QPen(QColor(24, 24, 27, 28), 1.0))
    gp.drawLine(18, baseline_y, gw - 18, baseline_y)
    for idx, cid in enumerate(switch_chars):
        sw_snap = dict(snap_base, mood="idle", eventNotice=None, unreadCompleted=None, settings={"character": cid, "mode": "full", "size": "md", "soundEnabled": True, "posX": 400, "posY": 300})
        ov._on_state(sw_snap)
        ov.pet._hop_until = 0.0
        ov.pet.show()
        ov.app.processEvents()
        pix = ov.pet.grab()
        dw, dh = ov.pet._draw_size()
        foot_off = ov.pet.PAD_TOP + dh * (ov.pet.sprites.foot_y / max(1, ov.pet.sprites.cell_h))
        ox = 20 + idx * 165
        oy = int(round(baseline_y - foot_off))
        gp.drawPixmap(ox, oy, ov.pet.width(), ov.pet.height(), pix)
        gp.setPen(QColor(TEXT_SECONDARY))
        gp.setFont(ui_font(11))
        gp.drawText(QRectF(ox, baseline_y + 10, ov.pet.width(), 20), Qt.AlignCenter, CHARACTER_SPECS[cid]["label"])
    # Mini tile preview of Claude
    mini_cl = dict(snap_base, mood="working", runningCount=1, eventNotice=None, unreadCompleted=None, settings={"character": "claude-q", "mode": "mini", "size": "md", "soundEnabled": True, "posX": 400, "posY": 300})
    ov._on_state(mini_cl)
    ov.pet.show()
    ov.app.processEvents()
    mpix = ov.pet.grab()
    gp.drawPixmap(680, baseline_y - ov.pet.height() + 10, ov.pet.width(), ov.pet.height(), mpix)
    gp.setPen(QColor(TEXT_SECONDARY))
    gp.setFont(ui_font(11))
    gp.drawText(QRectF(666, baseline_y + 10, 118, 20), Qt.AlignCenter, "迷你小图标")
    gp.end()
    grid.save(str(out_dir / "ui_qa_character_switch_grid.png"), "PNG")

    ov.shutdown()
    print(f"CODEX_DESKTOP_QA_SAVED: {out_dir}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", type=str, default="")
    args = parser.parse_args()

    QGuiApplication.setHighDpiScaleFactorRoundingPolicy(Qt.HighDpiScaleFactorRoundingPolicy.PassThrough)
    app = QApplication(sys.argv)
    app.setQuitOnLastWindowClosed(False)
    # Intentionally NO setWindowIcon() and NO QSystemTrayIcon!

    ov = OverlayApp(app)
    if args.snapshot:
        _export_snapshots(ov, pathlib.Path(args.snapshot))
        return 0

    ov.start_stdin_reader()
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(main())
