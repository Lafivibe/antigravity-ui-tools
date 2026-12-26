"""Synthesize a quiet, original 10-second Antigravity × Gemini startup cue.

Usage: python src/sound.py checks/boot-cue.wav --force
Generates stereo PCM WAV, 48 kHz, 16-bit.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfiltfilt

SAMPLE_RATE = 48_000
DURATION = 10.0


def envelope(time: np.ndarray, start: float, end: float, attack: float, release: float) -> np.ndarray:
    fade_in = np.clip((time - start) / attack, 0.0, 1.0)
    fade_out = np.clip((end - time) / release, 0.0, 1.0)
    return np.sin(0.5 * np.pi * fade_in) ** 2 * np.sin(0.5 * np.pi * fade_out) ** 2


def filtered_noise(rng: np.random.Generator, count: int, low: float, high: float) -> np.ndarray:
    noise = rng.standard_normal(count)
    filters = butter(3, [low, high], btype="bandpass", fs=SAMPLE_RATE, output="sos")
    noise = sosfiltfilt(filters, noise)
    return noise / np.sqrt(np.mean(noise * noise))


def make_cue(peak_db: float = -26.0) -> np.ndarray:
    time = np.arange(round(SAMPLE_RATE * DURATION), dtype=np.float64) / SAMPLE_RATE
    rng = np.random.default_rng(20261118)
    left = np.zeros_like(time)
    right = np.zeros_like(time)

    # Soft cosmic air sweep accompanying the diagonal wireframe scan (0.15s - 3.05s).
    scan_env = envelope(time, 0.15, 3.05, 0.70, 1.10)
    scan_motion = 0.82 + 0.18 * np.sin(2.0 * np.pi * (time * 0.22 + 0.08))
    for ch in (left, right):
        ch += 0.12 * filtered_noise(rng, len(time), 380.0, 2100.0) * scan_env * scan_motion

    # Crystalline Lydian starlight chord bloom as pigment & rose eye awaken (1.85s - 5.55s).
    bloom_env = envelope(time, 1.85, 5.55, 1.25, 2.15)
    for freq, amp in ((293.66, 0.19), (440.00, 0.12), (587.33, 0.088), (880.00, 0.036)):
        phase = 2.0 * np.pi * freq * time + 0.05 * np.sin(2.0 * np.pi * 0.26 * time)
        left += amp * np.sin(phase) * bloom_env
        right += amp * np.sin(phase + 0.08) * bloom_env

    # Delicate rising shimmer synchronized with the rose-pink eyelid opening (2.68s - 3.95s).
    eye_time = np.maximum(time - 2.68, 0.0)
    eye_phase = 2.0 * np.pi * (554.37 * eye_time + 64.0 * eye_time * eye_time)
    eye_env = envelope(time, 2.68, 3.95, 0.34, 0.88)
    left += 0.072 * np.sin(eye_phase) * eye_env
    right += 0.072 * np.sin(eye_phase + 0.13) * eye_env

    # Metallic Gemini wordmark completion shimmer (3.95s - 5.65s).
    title_env = envelope(time, 3.95, 5.65, 0.18, 1.50)
    for ch in (left, right):
        ch += 0.052 * filtered_noise(rng, len(time), 1200.0, 3500.0) * title_env
    title_phase = 2.0 * np.pi * 1174.66 * time
    left += 0.028 * np.sin(title_phase) * title_env
    right += 0.028 * np.sin(title_phase + 0.10) * title_env

    stereo = np.column_stack((left, right))
    support = envelope(time, 0.10, 5.80, 0.10, 0.15)
    stereo *= support[:, None]
    stereo -= support[:, None] * (stereo.sum(axis=0) / support.sum())[None, :]
    stereo *= 10.0 ** (peak_db / 20.0) / np.max(np.abs(stereo))
    return np.rint(stereo * 32767.0).astype(np.int16)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--peak-db", type=float, default=-26.0)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    if args.output.exists() and not args.force:
        parser.error("Output already exists. Pass --force to replace.")
    samples = make_cue(args.peak_db)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    wavfile.write(args.output, SAMPLE_RATE, samples)
    print(json.dumps({"file": str(args.output.resolve()), "duration": len(samples) / SAMPLE_RATE}, ensure_ascii=False))


if __name__ == "__main__":
    main()
