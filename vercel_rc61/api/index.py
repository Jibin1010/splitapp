"""Low-latency Vercel Serverless FastAPI entrypoint for SplitLedger RC6.1.
Accepts BOTH:
  - POST /api/vision  (JSON {"image": "data:image/jpeg;base64,..."})  -> EXACT ReactNext/Flutter contract!
  - POST /scan        (multipart/form-data image file)                -> direct OCR test endpoint!
  - GET  /health      (fast readiness probe)
Pre-warms ONNX Runtime sessions once per warm container instance for minimum ms latency!
"""
from __future__ import annotations

import base64
import json
import os
import sys
import time
from typing import Any

import cv2
import numpy as np
import onnxruntime as ort
from fastapi import FastAPI, File, Request, UploadFile
from fastapi.responses import JSONResponse

PKG_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENG_DIR = os.path.join(PKG_ROOT, "engine")
for p in (os.path.join(ENG_DIR, "v21_src"), os.path.join(ENG_DIR, "rc6_src"), ENG_DIR):
    if p not in sys.path:
        sys.path.insert(0, p)

os.environ.setdefault("RC3_MODEL_ROOT", os.path.join(PKG_ROOT, "models", "rc3"))
import ocr_adapter
ocr_adapter.MODEL_ROOT = os.path.join(PKG_ROOT, "models", "rc3")

from v3_src.engine_v3 import NeuralReceiptEngineV3
from rc61_runtime import fuse_rc61_fast

app = FastAPI(title="SplitLedger RC6.1 OCR Service", version="6.1.0")

# Optimize ONNX Runtime for 2 vCPU serverless containers (low jitter, minimal latency!)
_SO = ort.SessionOptions()
_SO.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
_SO.intra_op_num_threads = 2
_SO.inter_op_num_threads = 1
_SO.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL

_STATE: dict[str, Any] = {}


def _resolve_models_dir() -> str:
    bundled = os.path.join(PKG_ROOT, "models")
    if os.path.exists(os.path.join(bundled, "rc61", "rc6_manifest.json")):
        return bundled
    tmp_m = "/tmp/rc61_models"
    if not os.path.exists(os.path.join(tmp_m, "rc61", "rc6_manifest.json")):
        os.environ["MODELS_DEST_DIR"] = tmp_m
        sys.path.insert(0, PKG_ROOT)
        import fetch_models
        fetch_models.fetch_all()
    return tmp_m


def _load_once() -> None:
    if _STATE.get("ready"):
        return
    t0 = time.perf_counter()
    models_root = _resolve_models_dir()
    rc3_root = os.path.join(models_root, "rc3")
    ocr_adapter.MODEL_ROOT = rc3_root
    os.environ["RC3_MODEL_ROOT"] = rc3_root
    rc3 = NeuralReceiptEngineV3(
        config_path=os.path.join(ENG_DIR, "configs", "v3.yaml"),
        models_dir=rc3_root,
        calibrator_path=os.path.join(ENG_DIR, "artifacts", "calibrator.json"),
        policy_path=os.path.join(ENG_DIR, "artifacts", "policy.json"),
    )
    m_dir = os.path.join(models_root, "rc61")
    cfg = json.load(open(os.path.join(m_dir, "rc6_manifest.json")))
    ens = [
        (ort.InferenceSession(os.path.join(m_dir, e["file"]), sess_options=_SO, providers=["CPUExecutionProvider"]), e["feat_ver"], float(e["weight"]))
        for e in cfg["ensemble"]
    ]
    sc_s = ort.InferenceSession(os.path.join(m_dir, cfg["scalar_ranker"]), sess_options=_SO, providers=["CPUExecutionProvider"]) if cfg.get("scalar_ranker") else None
    _STATE.update({"ready": True, "rc3": rc3, "ens": ens, "sc": sc_s, "init_ms": round((time.perf_counter() - t0) * 1000.0, 1)})


# Pre-warm during module load so warm invocations execute with 0 ms init overhead!
try:
    _load_once()
except Exception as e:
    _STATE["init_error"] = str(e)


def _decode_image_bytes(raw: bytes) -> np.ndarray | None:
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        return None
    # Cap giant phone shots to 1800px for crisp digits + minimum CPU latency
    h, w = img.shape[:2]
    mx = max(h, w)
    if mx > 1800:
        s = 1800.0 / mx
        img = cv2.resize(img, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA)
    return img


def _run_scan(img: np.ndarray, doc_id: str) -> dict[str, Any]:
    _load_once()
    t0 = time.perf_counter()
    full = _STATE["rc3"].scan_v3(img, doc_id=doc_id, include_rir=True)
    leg = full["legacy_projection"]
    rir_toks = (full.get("rir") or {}).get("tokens") or []
    rc3_p = {
        "vendor": leg.get("vendor"), "date": leg.get("date"),
        "grand_total_paise": leg.get("grand_total_paise"),
        "subtotal_paise": leg.get("subtotal_paise"),
        "tax_paise": leg.get("tax_paise"),
        "items": leg.get("items") or [],
    }
    res = fuse_rc61_fast(rc3_p, rir_toks, _STATE["ens"], scalar_ranker=_STATE["sc"])
    ms = round((time.perf_counter() - t0) * 1000.0)
    r = res["result"]
    items = []
    for it in (r.get("items") or []):
        if isinstance(it, dict):
            q = it.get("qty") or it.get("quantity") or 1
            tp = it.get("total_paise")
            up = it.get("unit_price_paise")
            if up is None and tp is not None and q:
                up = int(round(tp / float(q)))
            items.append({"name": str(it.get("name") or ""), "quantity": float(q), "unitPricePaise": up, "totalPaise": tp})
    return {
        "ok": True,
        "engine": "rc6.1-offline",
        "durationMs": ms,
        "nnMs": res["nn_ms"],
        "rawText": res["raw_text"],
        "vendor": r.get("vendor"),
        "date": r.get("date"),
        "invoiceNumber": leg.get("bill_no"),
        "subtotalPaise": r.get("subtotal_paise"),
        "cgstPaise": leg.get("cgst_paise"),
        "sgstPaise": leg.get("sgst_paise"),
        "taxPaise": r.get("tax_paise"),
        "grandTotalPaise": r.get("grand_total_paise"),
        "detectedItems": items,
        "balance": res["balance"],
        "description": f"Extracted {len(items)} items via RC6.1 in {ms}ms.",
    }


@app.get("/")
@app.get("/health")
def health() -> dict[str, Any]:
    _load_once()
    return {"status": "ok", "version": "6.1.0", "init_ms": _STATE.get("init_ms"), "ready": bool(_STATE.get("ready"))}


def _check_secret(request: Request) -> JSONResponse | None:
    expected = os.environ.get("OCR_ENGINE_SECRET", "").strip()
    if expected and request.headers.get("x-ocr-secret", "").strip() != expected:
        return JSONResponse(status_code=401, content={"ok": False, "error": {"code": "UNAUTHORIZED", "message": "Invalid service token"}})
    return None


@app.post("/scan")
async def scan(request: Request, file: UploadFile = File(...)) -> JSONResponse:
    deny = _check_secret(request)
    if deny is not None:
        return deny
    img = _decode_image_bytes(await file.read())
    if img is None:
        return JSONResponse(status_code=400, content={"ok": False, "error": "invalid_image"})
    return JSONResponse(_run_scan(img, file.filename or "upload"))


@app.post("/api/vision")
async def vision(request: Request) -> JSONResponse:
    deny = _check_secret(request)
    if deny is not None:
        return deny
    body = await request.json()
    img_str = str(body.get("image") or "").strip()
    if not img_str:
        return JSONResponse(status_code=400, content={"ok": False, "error": {"code": "MISSING_IMAGE", "message": "Missing image"}})
    if img_str.startswith("data:image/"):
        _, _, b64 = img_str.partition(",")
    else:
        b64 = img_str
    try:
        raw = base64.b64decode(b64)
    except Exception:
        return JSONResponse(status_code=400, content={"ok": False, "error": {"code": "INVALID_IMAGE", "message": "Invalid base64"}})
    img = _decode_image_bytes(raw)
    if img is None:
        return JSONResponse(status_code=400, content={"ok": False, "error": {"code": "INVALID_IMAGE", "message": "Could not decode image"}})
    return JSONResponse(_run_scan(img, "vision"))
