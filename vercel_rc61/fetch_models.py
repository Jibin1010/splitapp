"""Fetch RC6.1 ONNX model assets during Vercel build from GitHub CDN (10 Gbps cloud link!).
Idempotent: skips any file that already exists and is non-empty."""
from __future__ import annotations

import concurrent.futures
import os
import urllib.request

BASE = "https://raw.githubusercontent.com/Jibin1010/splitapp/main/vercel_rc61/models"
PKG_ROOT = os.path.dirname(os.path.abspath(__file__))
DEST_ROOT = os.environ.get("MODELS_DEST_DIR", os.path.join(PKG_ROOT, "models"))

FILES = [
    "rc3/ppocr_v4/ch_ppocr_mobile_v2.0_cls_infer.onnx",
    "rc3/ppocr_v6_tiny/det.onnx",
    "rc3/ppocr_v6_small/rec.onnx",
    "rc3/ppocr_v6_small/rec.yml",
    "rc3/ppocr_v6_small/rec_keys.txt",
    "rc3/final/layout_student_nextgen_int8.onnx",
    "rc3/final/layout_student_v1_int8.onnx",
    "rc61/rc6_manifest.json",
    "rc61/s2_feat92d_fp32.onnx",
    "rc61/s3_deep_multitask_fp32.onnx",
    "rc61/s5_expanded_4112_fp32.onnx",
    "rc61/s6_row_linker_fp32.onnx",
    "rc61/s6_scalar_ranker_fp32.onnx",
    "rc61/s7_conv_trans_fp32.onnx",
]


def _download(rel: str) -> str:
    dst = os.path.join(DEST_ROOT, rel)
    if os.path.exists(dst) and os.path.getsize(dst) > 100:
        return f"SKIP {rel}"
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    url = f"{BASE}/{rel}"
    urllib.request.urlretrieve(url, dst)
    return f"OK   {rel} ({os.path.getsize(dst)/1024/1024:.2f} MB)"


def fetch_all() -> None:
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        for msg in ex.map(_download, FILES):
            print(msg, flush=True)


if __name__ == "__main__":
    fetch_all()
