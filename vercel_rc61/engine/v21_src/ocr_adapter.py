"""Unified OCR adapter supporting PP-OCRv4 Mobile, PP-OCRv6 Tiny, PP-OCRv6 Small, and hybrid pairs."""
from __future__ import annotations

import os
import yaml
from rapidocr_onnxruntime import RapidOCR

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MODEL_ROOT = os.environ.get("RC3_MODEL_ROOT", os.path.join(ROOT, "models", "rc3"))


def ensure_dict_txt(yml_path: str, txt_path: str) -> str:
    if os.path.exists(txt_path) and os.path.getsize(txt_path) > 0:
        return txt_path
    with open(yml_path, encoding="utf-8") as f:
        d = yaml.safe_load(f)
    chars = d["PostProcess"]["character_dict"]
    with open(txt_path, "w", encoding="utf-8") as out:
        for ch in chars:
            out.write(f"{ch}\n")
    return txt_path


def get_engine_paths(engine_name: str) -> dict[str, str]:
    cls_path = os.path.join(MODEL_ROOT, "ppocr_v4", "ch_ppocr_mobile_v2.0_cls_infer.onnx")
    if engine_name == "ppocr_v4":
        return {
            "det": os.path.join(MODEL_ROOT, "ppocr_v4", "ch_PP-OCRv4_det_infer.onnx"),
            "rec": os.path.join(MODEL_ROOT, "ppocr_v4", "ch_PP-OCRv4_rec_infer.onnx"),
            "cls": cls_path,
            "keys": "",
        }
    if engine_name == "ppocr_v6_tiny":
        d = os.path.join(MODEL_ROOT, "ppocr_v6_tiny")
        keys = ensure_dict_txt(os.path.join(d, "rec.yml"), os.path.join(d, "rec_keys.txt"))
        return {"det": os.path.join(d, "det.onnx"), "rec": os.path.join(d, "rec.onnx"), "cls": cls_path, "keys": keys}
    if engine_name == "ppocr_v6_small":
        d = os.path.join(MODEL_ROOT, "ppocr_v6_small")
        keys = ensure_dict_txt(os.path.join(d, "rec.yml"), os.path.join(d, "rec_keys.txt"))
        return {"det": os.path.join(d, "det.onnx"), "rec": os.path.join(d, "rec.onnx"), "cls": cls_path, "keys": keys}
    if engine_name == "ppocr_v6_hybrid":
        dt = os.path.join(MODEL_ROOT, "ppocr_v6_tiny")
        ds = os.path.join(MODEL_ROOT, "ppocr_v6_small")
        keys = ensure_dict_txt(os.path.join(ds, "rec.yml"), os.path.join(ds, "rec_keys.txt"))
        return {"det": os.path.join(dt, "det.onnx"), "rec": os.path.join(ds, "rec.onnx"), "cls": cls_path, "keys": keys}
    raise ValueError(f"Unknown OCR engine: {engine_name}")


def build_ocr(engine_name: str) -> tuple[RapidOCR, float]:
    p = get_engine_paths(engine_name)
    kwargs = {"det_model_path": p["det"], "rec_model_path": p["rec"], "cls_model_path": p["cls"]}
    if p["keys"]:
        kwargs["rec_keys_path"] = p["keys"]
    ocr = RapidOCR(**kwargs)
    size_mb = sum(os.path.getsize(p[k]) / (1024 * 1024) for k in ("det", "rec", "cls") if p[k] and os.path.exists(p[k]))
    return ocr, size_mb
