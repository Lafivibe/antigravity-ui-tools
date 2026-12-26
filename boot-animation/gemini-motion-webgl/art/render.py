"""Render the deterministic Antigravity × Gemini catgirl scene to BT.709 H.264 MP4."""
from __future__ import annotations

import argparse
import base64
import functools
import http.server
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import quote, urlencode


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def browser_path(requested: str | None) -> str | None:
    if requested:
        path = Path(requested).resolve()
        if not path.is_file():
            raise ValueError(f"Browser executable does not exist: {path}")
        return str(path)
    for folder, relative in [
        ("PROGRAMFILES", "Google/Chrome/Application/chrome.exe"),
        ("PROGRAMFILES(X86)", "Microsoft/Edge/Application/msedge.exe"),
        ("LOCALAPPDATA", "Google/Chrome/Application/chrome.exe"),
    ]:
        root = os.environ.get(folder)
        if root and (path := Path(root) / relative).is_file():
            return str(path)
    return None


def verify_video(path: Path, ffprobe: str, args, frame_count: int, has_audio: bool) -> dict:
    result = subprocess.run(
        [ffprobe, "-v", "error", "-show_streams", "-of", "json", str(path)],
        capture_output=True,
        text=True,
        check=True,
    )
    streams = json.loads(result.stdout)["streams"]
    videos = [s for s in streams if s["codec_type"] == "video"]
    audios = [s for s in streams if s["codec_type"] == "audio"]
    if len(videos) != 1:
        raise RuntimeError(f"Expected 1 video stream, got {len(videos)}")
    if has_audio and len(audios) != 1:
        raise RuntimeError(f"Expected 1 audio stream, got {len(audios)}")
    if not has_audio and len(audios) != 0:
        raise RuntimeError(f"Expected no audio stream, got {len(audios)}")
    video = videos[0]
    expected = {
        "width": args.width,
        "height": args.height,
        "codec_name": "h264",
        "pix_fmt": "yuv420p",
        "nb_frames": str(frame_count),
        "r_frame_rate": f"{args.fps}/1",
        "color_space": "bt709",
        "color_transfer": "bt709",
        "color_primaries": "bt709",
    }
    for key, value in expected.items():
        if video.get(key) != value:
            raise RuntimeError(f"Video validation failed for {key}: {video.get(key)!r} != {value!r}")
    if abs(float(video["duration"]) - frame_count / args.fps) > 0.02:
        raise RuntimeError(f"Video duration mismatch: {video['duration']}")
    return {
        "width": args.width,
        "height": args.height,
        "frames": frame_count,
        "fps": args.fps,
        "duration": float(video["duration"]),
        "has_audio": has_audio,
    }


def render(args) -> None:
    from playwright.sync_api import sync_playwright

    source = args.html.resolve()
    output = args.output.resolve()
    if not source.is_file():
        raise ValueError(f"HTML file does not exist: {source}")
    if output.suffix.lower() != ".mp4":
        raise ValueError("Output must use .mp4 extension")
    if output.exists() and not args.force:
        raise ValueError(f"Output already exists. Pass --force to replace: {output}")
    ffmpeg, ffprobe = shutil.which("ffmpeg"), shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        raise ValueError("Both ffmpeg and ffprobe must be on PATH")
    audio_path = args.audio.resolve() if args.audio else None
    if audio_path and not audio_path.is_file():
        raise ValueError(f"Audio file does not exist: {audio_path}")

    executable = browser_path(args.browser)
    output.parent.mkdir(parents=True, exist_ok=True)
    frame_count = math.ceil(args.duration * args.fps)
    handler = functools.partial(QuietHandler, directory=str(source.parent))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()
    started = time.perf_counter()
    try:
        with tempfile.TemporaryDirectory(prefix=".render-", dir=output.parent) as tmp_dir, sync_playwright() as pw:
            tmp = Path(tmp_dir)
            silent_video = tmp / "silent.mp4"
            final_video = tmp / "final.mp4"
            browser = pw.chromium.launch(
                headless=True,
                executable_path=executable,
                args=["--enable-webgl", "--ignore-gpu-blocklist", "--disable-background-timer-throttling"],
            )
            try:
                page = browser.new_page(viewport={"width": args.width, "height": args.height}, device_scale_factor=1)
                errors: list[str] = []
                page.on("pageerror", lambda err: errors.append(str(err)))
                query = urlencode({"export": 1, "mode": args.mode, "layout": args.layout, "w": args.width, "h": args.height})
                page.goto(f"http://127.0.0.1:{server.server_port}/{quote(source.name)}?{query}", wait_until="load")
                page.evaluate(
                    """async () => {
                        await Promise.all([window.sceneReady, document.fonts.ready]);
                        if (typeof window.renderAt !== 'function') throw new Error('Missing window.renderAt');
                    }"""
                )
                command = [
                    ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
                    "-f", "image2pipe",
                    "-vcodec", "mjpeg" if args.image_format == "jpeg" else "png",
                    "-framerate", str(args.fps), "-i", "pipe:0", "-an",
                    "-vf", "scale=in_range=full:out_range=tv:out_color_matrix=bt709",
                    "-c:v", "libx264", "-crf", str(args.crf), "-preset", args.preset,
                    "-x264-params", "colorprim=bt709:transfer=bt709:colormatrix=bt709",
                    "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709",
                    "-color_primaries", "bt709", "-color_trc", "bt709",
                    "-frames:v", str(frame_count), "-movflags", "+faststart", str(silent_video),
                ]
                capture = """async ({t, format, quality}) => {
                    await window.renderAt(t);
                    return document.getElementById('stage').toDataURL(`image/${format}`, quality).split(',')[1];
                }"""
                print(f"Rendering {args.mode} | {args.width}x{args.height} | {args.fps} fps | {frame_count} frames", flush=True)
                with (tmp / "ffmpeg.log").open("w+b") as log:
                    proc = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=log)
                    try:
                        for frame in range(frame_count):
                            encoded = page.evaluate(
                                capture,
                                {
                                    "t": args.start + frame / args.fps,
                                    "format": args.image_format,
                                    "quality": args.jpeg_quality / 100.0,
                                },
                            )
                            if errors:
                                raise RuntimeError("Browser error: " + errors[0])
                            proc.stdin.write(base64.b64decode(encoded))
                            if (frame + 1) % max(args.fps * 2, 1) == 0 or frame + 1 == frame_count:
                                elapsed = time.perf_counter() - started
                                print(f"{frame + 1}/{frame_count} frames | {(frame + 1) / elapsed:.1f} fps | {elapsed:.1f}s", flush=True)
                        proc.stdin.close()
                        code = proc.wait(timeout=300)
                        if code != 0:
                            raise RuntimeError(f"FFmpeg exited with code {code}")
                    except BaseException:
                        if proc.poll() is None:
                            proc.kill()
                            proc.wait()
                        log.seek(0)
                        sys.stderr.write(log.read().decode("utf-8", errors="replace")[-3000:])
                        raise
                target_tmp = silent_video
                if audio_path:
                    subprocess.run(
                        [
                            ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
                            "-i", str(silent_video), "-i", str(audio_path),
                            "-map", "0:v:0", "-map", "1:a:0",
                            "-c:v", "copy", "-c:a", "aac", "-b:a", "160k",
                            "-movflags", "+faststart", "-t", str(args.duration), str(final_video),
                        ],
                        check=True,
                    )
                    target_tmp = final_video
                info = verify_video(target_tmp, ffprobe, args, frame_count, bool(audio_path))
                os.replace(target_tmp, output)
                print("Verified:", json.dumps(info, ensure_ascii=False), flush=True)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
        server_thread.join()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("html", type=Path, nargs="?", default=Path(__file__).parent / "index.html")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--audio", type=Path, help="Optional WAV cue to mux")
    parser.add_argument("--mode", choices=["boot", "wallpaper"], default="boot")
    parser.add_argument("--layout", choices=["wide", "compact"], default="wide")
    parser.add_argument("--duration", type=float, default=10.0)
    parser.add_argument("--start", type=float, default=0.0)
    parser.add_argument("--fps", type=int, default=60)
    parser.add_argument("--width", type=int, default=1920)
    parser.add_argument("--height", type=int, default=1080)
    parser.add_argument("--jpeg-quality", type=int, default=97)
    parser.add_argument("--image-format", choices=["jpeg", "png"], default="jpeg")
    parser.add_argument("--crf", type=int, default=16)
    parser.add_argument("--preset", default="fast")
    parser.add_argument("--browser", default=None)
    parser.add_argument("--force", action="store_true")
    render(parser.parse_args())


if __name__ == "__main__":
    main()
