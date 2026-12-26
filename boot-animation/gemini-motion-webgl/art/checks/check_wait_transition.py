"""Verify the boot-to-wait transition and encoded loop seam."""
import base64
import functools
import hashlib
import http.server
import io
import json
import subprocess
import sys
import threading
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

ART = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ART))
from render import QuietHandler, browser_path


def difference(first, second):
    values = np.abs(first.astype(np.float32) - second.astype(np.float32))
    return {"mean_rgb_difference": float(values.mean()), "max_channel_difference": int(values.max())}


def video_frames(path):
    command = [
        "ffmpeg", "-v", "error", "-i", str(path), "-vf",
        "select=eq(n\\,0)+eq(n\\,1)+eq(n\\,598)+eq(n\\,599)",
        "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
    ]
    raw = subprocess.run(command, capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.uint8).reshape(4, 1080, 1920, 3)


def main():
    server = http.server.ThreadingHTTPServer(
        ("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(ART))
    )
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    report = {}
    captures = {}
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                headless=True, executable_path=browser_path(None),
                args=["--enable-webgl", "--ignore-gpu-blocklist"],
            )
            page = browser.new_page(viewport={"width": 1920, "height": 1080})
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            for mode, times in [("boot", [10]), ("wallpaper", [0, 10])]:
                page.goto(f"http://127.0.0.1:{server.server_port}/index.html?mode={mode}&export=1")
                page.evaluate("async () => { await window.sceneReady; await document.fonts.ready; }")
                for time in times:
                    data = page.evaluate("t => { window.renderAt(t); return document.getElementById('stage').toDataURL('image/png').split(',')[1]; }", time)
                    captures[f"{mode}_{time}"] = np.array(Image.open(io.BytesIO(base64.b64decode(data))))[:, :, :3]
            browser.close()
            if errors:
                raise RuntimeError(errors)
    finally:
        server.shutdown()
        server.server_close()
        worker.join()

    report["raw_boot_end_to_wait_start"] = difference(captures["boot_10"], captures["wallpaper_0"])
    report["raw_wait_loop"] = difference(captures["wallpaper_0"], captures["wallpaper_10"])
    assert report["raw_boot_end_to_wait_start"]["mean_rgb_difference"] < 0.02
    assert report["raw_wait_loop"]["max_channel_difference"] == 0

    boot = video_frames(ART.parent / "Gemini-Startup.mp4")
    wait = video_frames(ART.parent / "Gemini-Wait.mp4")
    report["encoded_boot_to_wait"] = difference(boot[-1], wait[0])
    report["encoded_wait_loop"] = difference(wait[-1], wait[0])
    report["encoded_wait_adjacent_start"] = difference(wait[0], wait[1])
    report["encoded_wait_adjacent_end"] = difference(wait[-2], wait[-1])
    assert report["encoded_boot_to_wait"]["mean_rgb_difference"] < 3.0
    assert report["encoded_wait_loop"]["mean_rgb_difference"] < 3.0

    for filename in ["Gemini-Startup.mp4", "Gemini-Wait.mp4"]:
        path = ART.parent / filename
        subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "null", "-"], check=True)
        report[filename] = {
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "full_decode": "passed",
            "bytes": path.stat().st_size,
        }
    Image.fromarray(wait[0]).save(ART / "checks" / "wait-preview.jpg", quality=95)
    Image.fromarray(boot[-1]).save(ART.parent / "Gemini-Preview.jpg", quality=95)
    (ART / "checks" / "wait-transition-validation.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
