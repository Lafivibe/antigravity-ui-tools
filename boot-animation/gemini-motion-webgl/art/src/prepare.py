"""Extract multi-scale portrait contours, bloom halo, and smooth relief field for the WebGL2 wire reveal."""
from pathlib import Path

import cv2
import numpy as np


def build_fields(assets: Path) -> None:
    source = cv2.imdecode(np.fromfile(assets / "portrait.png", np.uint8), cv2.IMREAD_COLOR)
    if source is None:
        raise FileNotFoundError(assets / "portrait.png")
    grayscale = cv2.cvtColor(source, cv2.COLOR_BGR2GRAY)
    filtered = cv2.bilateralFilter(grayscale, 5, 16, 3)
    fine = cv2.Canny(filtered, 24, 58, L2gradient=True) / 255.0
    broad = cv2.Canny(cv2.GaussianBlur(grayscale, (0, 0), 2.3), 11, 30, L2gradient=True) / 255.0
    stroke = np.maximum(
        cv2.GaussianBlur(fine, (0, 0), 0.58) * 1.48,
        cv2.GaussianBlur(broad, (0, 0), 0.88) * 2.05,
    )
    luma = grayscale.astype(np.float32) / 255.0
    glaze = cv2.GaussianBlur(luma, (0, 0), 18.0)
    halo = cv2.GaussianBlur(stroke, (0, 0), 3.5) * 2.0
    # OpenCV BGR channel order -> PNG RGB channel order:
    # R: sharp traced contour stroke, G: soft diffuse bloom halo, B: low-frequency form relief.
    bgr = np.stack((glaze, halo, stroke), axis=-1)
    ok, encoded = cv2.imencode(".png", np.uint8(np.clip(bgr, 0.0, 1.0) * 255.0 + 0.5))
    if not ok:
        raise RuntimeError("Could not encode portrait relief texture")
    encoded.tofile(assets / "relief.png")


if __name__ == "__main__":
    build_fields(Path(__file__).resolve().parents[1] / "assets")
