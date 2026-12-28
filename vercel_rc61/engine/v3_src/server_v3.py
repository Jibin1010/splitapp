"""FastAPI offline CPU server preserving exact v2.1 OpenAPI contract on /health & /scan + rich /v3/scan & /ready."""
from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import threading
from typing import Any

import cv2
import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile

from . import RESOLVER_VERSION, RIR_SCHEMA_VERSION, VERSION
from .calibration import DEFAULT_FEATURES, compatibility_fingerprint
from .engine_v3 import NeuralReceiptEngineV3

logger = logging.getLogger("receipt_ocr_v3")
app = FastAPI(title="SplitLedger Neural Receipt OCR 2.1", version="2.1.0")

MAX_UPLOAD_BYTES = int(os.environ.get("MAX_UPLOAD_BYTES", str(20 * 1024 * 1024)))
_ENGINE: NeuralReceiptEngineV3 | None = None
_LOCK = threading.Lock()


def get_engine() -> NeuralReceiptEngineV3:
    global _ENGINE
    if _ENGINE is None:
        with _LOCK:
            if _ENGINE is None:
                cfg_p = os.environ.get("RECEIPT_V3_CONFIG")
                _ENGINE = NeuralReceiptEngineV3(config_path=cfg_p)
    return _ENGINE


def _decode_upload_bytes(data: bytes) -> np.ndarray:
    if not data:
        raise HTTPException(status_code=400, detail="Empty upload")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Upload exceeds maximum size")
    arr = np.frombuffer(data, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Could not decode image")
    return img


@app.get("/health")
def health() -> dict[str, Any]:
    """Exact v2.1-compatible health contract (no internal paths or PII leaked)."""
    eng = get_engine()
    v21 = eng._v21
    return {
        "ok": True,
        "version": VERSION,
        "ocr_engine": v21.ocr_engine_name,
        "ocr_base_mb": v21.ocr_base_mb,
        "pass2_det_mb": v21.pass2_det_mb,
        "ocr_total_mb": v21.ocr_mb,
        "student_a_v1_mb": v21.s1_mb,
        "student_b_v2_2d_spatial_mb": v21.s2_mb,
        "total_model_mb": v21.total_model_mb,
        "device": "cpu",
        "offline": True,
    }


@app.get("/ready")
def ready() -> dict[str, Any]:
    """Readiness probe verifying bundled model presence and calibrator compatibility."""
    eng = get_engine()
    checks: dict[str, Any] = {"engine_version": VERSION, "rir_schema": RIR_SCHEMA_VERSION, "resolver": RESOLVER_VERSION}
    cal = eng.calibrator
    if cal is not None:
        exp = compatibility_fingerprint(cal.get("feature_names") or DEFAULT_FEATURES)
        ok_cal = (cal.get("compatibility_fingerprint") == exp)
        checks["calibrator_compatible"] = ok_cal
        if not ok_cal:
            raise HTTPException(status_code=503, detail="Incompatible calibrator artifact fingerprint")
    else:
        checks["calibrator_compatible"] = "unavailable_conservative_review"
    checks["ready"] = True
    return checks


@app.post("/scan")
async def scan(file: UploadFile = File(...)) -> dict[str, Any]:
    """Legacy v2.1-compatible endpoint (runs v3 pipeline via legacy adapter, zero breaking keys)."""
    data = await file.read()
    img = _decode_upload_bytes(data)
    eng = get_engine()
    try:
        # Execute CPU inference off the async event loop!
        res = await asyncio.to_thread(eng.scan_image, img)
        v21 = eng._v21
        return {
            "ok": True,
            "version": VERSION,
            "ocr_engine": v21.ocr_engine_name,
            "total_model_mb": v21.total_model_mb,
            **res,
        }
    except ValueError as exc:
        logger.warning("scan rejected input_hash=%s reason=%s", hashlib.sha256(data[:128]).hexdigest()[:8], str(exc))
        raise HTTPException(status_code=400, detail="Invalid image dimensions or format")
    except Exception:
        logger.exception("scan failed input_hash=%s", hashlib.sha256(data[:128]).hexdigest()[:8])
        raise HTTPException(status_code=500, detail="Internal processing error")


@app.post("/v3/scan")
async def scan_v3(file: UploadFile = File(...), include_rir: bool = False) -> dict[str, Any]:
    """Rich v3 structured endpoint returning RIR summary, evidence, calibrated confidence, reconciliation & review state."""
    data = await file.read()
    img = _decode_upload_bytes(data)
    eng = get_engine()
    try:
        doc_id = "upload_" + hashlib.sha256(data).hexdigest()[:12]
        return await asyncio.to_thread(eng.scan_v3, img, doc_id, include_rir)
    except ValueError as exc:
        logger.warning("v3 scan rejected reason=%s", str(exc))
        raise HTTPException(status_code=400, detail="Invalid image dimensions or format")
    except Exception:
        logger.exception("v3 scan failed")
        raise HTTPException(status_code=500, detail="Internal processing error")
