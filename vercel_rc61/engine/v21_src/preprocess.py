"""Multi-stage OpenCV preprocessor for crumpled, shadowed, tilted thermal receipts."""
from __future__ import annotations

import cv2
import numpy as np


def _normalize_size(img: np.ndarray, max_side: int = 1920, min_side: int = 960) -> np.ndarray:
    h, w = img.shape[:2]
    longest = max(h, w)
    if longest > max_side:
        s = max_side / float(longest)
        return cv2.resize(img, (int(round(w * s)), int(round(h * s))), interpolation=cv2.INTER_AREA)
    if longest < min_side:
        s = min_side / float(longest)
        return cv2.resize(img, (int(round(w * s)), int(round(h * s))), interpolation=cv2.INTER_CUBIC)
    return img


def _auto_crop_deskew(img_bgr: np.ndarray) -> np.ndarray:
    h, w = img_bgr.shape[:2]
    scale = 600.0 / max(h, w)
    small = cv2.resize(img_bgr, (int(round(w * scale)), int(round(h * scale))))
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    blur = cv2.GaussianBlur(gray, (5, 5), 0)
    _, thresh = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    cnts, _ = cv2.findContours(thresh, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not cnts:
        return img_bgr
    biggest = max(cnts, key=cv2.contourArea)
    area_ratio = cv2.contourArea(biggest) / float(small.shape[0] * small.shape[1])
    if not (0.20 <= area_ratio <= 0.90):
        return img_bgr
    peri = cv2.arcLength(biggest, True)
    approx = cv2.approxPolyDP(biggest, 0.03 * peri, True)
    if len(approx) != 4:
        return img_bgr
    pts = approx.reshape(4, 2).astype(np.float32) / scale
    s = pts.sum(axis=1)
    d = np.diff(pts, axis=1).ravel()
    tl, br = pts[np.argmin(s)], pts[np.argmax(s)]
    tr, bl = pts[np.argmin(d)], pts[np.argmax(d)]
    tw = int(max(np.linalg.norm(br - bl), np.linalg.norm(tr - tl)))
    th = int(max(np.linalg.norm(tr - br), np.linalg.norm(tl - bl)))
    if tw < 200 or th < 250:
        return img_bgr
    dst = np.float32([[0, 0], [tw - 1, 0], [tw - 1, th - 1], [0, th - 1]])
    M = cv2.getPerspectiveTransform(np.float32([tl, tr, br, bl]), dst)
    warped = cv2.warpPerspective(img_bgr, M, (tw, th))
    return _normalize_size(warped)


def _ensure_bgr(img: np.ndarray) -> np.ndarray:
    """Safely convert 2D grayscale or 4-channel BGRA images to 3-channel BGR."""
    if img.ndim == 2:
        return cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    if img.ndim == 3 and img.shape[2] == 4:
        return cv2.cvtColor(img, cv2.COLOR_BGRA2BGR)
    if img.ndim == 3 and img.shape[2] == 1:
        return cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    return img


def preprocess_variants(img_bgr: np.ndarray) -> dict[str, np.ndarray]:
    img_bgr = _ensure_bgr(img_bgr)
    base = _normalize_size(img_bgr)
    cropped = _auto_crop_deskew(base)

    gray = cv2.cvtColor(cropped, cv2.COLOR_BGR2GRAY)
    bg = cv2.GaussianBlur(gray, (0, 0), sigmaX=33, sigmaY=33)
    bg = np.maximum(bg, 1)
    flat = np.clip((gray.astype(np.float32) / bg.astype(np.float32)) * 228.0, 0, 255).astype(np.uint8)
    clahe = cv2.createCLAHE(clipLimit=2.3, tileGridSize=(8, 8)).apply(flat)
    blur = cv2.GaussianBlur(clahe, (0, 0), 1.0)
    crisp = cv2.addWeighted(clahe, 1.38, blur, -0.38, 0)
    enhanced = cv2.cvtColor(crisp, cv2.COLOR_GRAY2BGR)

    return {"raw": base, "enhanced": enhanced}
