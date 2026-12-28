"""Offline active-learning workflow: mine, admit, and lightweight CPU train (Section 11)."""
from __future__ import annotations

import hashlib
import json
import os
import random
import time
from collections import Counter
from typing import Any

import joblib
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import train_test_split

from receiptctl.access_guard import AccessDeniedError, RoleRegistry


def mine_hard_examples(
    registry: RoleRegistry,
    pool_records: list[dict[str, Any]],
    out_dir: str,
    max_per_merchant: int = 3,
    max_total: int = 60,
    seed: int = 42,
) -> dict[str, Any]:
    """Select diverse hard examples strictly from approved 'train' pool (deny-by-default!)."""
    os.makedirs(out_dir, exist_ok=True)
    approved: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []
    for rec in pool_records:
        did = str(rec.get("doc_id", ""))
        try:
            meta = registry.check_access(did, purpose="mine")
            approved.append({**rec, "merchant_group_id": meta.get("merchant_group_id", "unk"), "source_group_id": meta.get("source_group_id", did)})
        except AccessDeniedError as exc:
            rejected.append({"doc_id": did, "reason": str(exc)})

    # Score difficulty & diversify
    rng = random.Random(seed)
    seen_sg: set[str] = set()
    by_merch: Counter[str] = Counter()
    scored = []
    for r in approved:
        sg = r["source_group_id"]
        if sg in seen_sg:
            continue
        seen_sg.add(sg)
        diff = float(r.get("difficulty_score", 0.0))
        if r.get("accounting_contradiction"):
            diff += 1.0
        if r.get("unknown_layout"):
            diff += 0.8
        if r.get("missing_total"):
            diff += 0.7
        if r.get("low_margin"):
            diff += 0.5
        scored.append((diff + rng.uniform(0.0, 0.15), r))
    scored.sort(key=lambda x: (-x[0], x[1]["doc_id"]))

    packet: list[dict[str, Any]] = []
    for sc, r in scored:
        m = r["merchant_group_id"]
        if by_merch[m] >= max_per_merchant:
            continue
        by_merch[m] += 1
        packet.append({
            "doc_id": r["doc_id"],
            "source_group_id": r["source_group_id"],
            "merchant_group_id": m,
            "priority_score": round(sc, 4),
            "review_status": "pending_human_verification",
            "reason": r.get("reason", "difficulty_or_random_audit"),
        })
        if len(packet) >= max_total:
            break

    pkt_path = os.path.join(out_dir, "review_packet.jsonl")
    rej_path = os.path.join(out_dir, "mine_rejected.jsonl")
    with open(pkt_path, "w", encoding="utf-8") as f:
        for p in packet:
            f.write(json.dumps(p) + "\n")
    with open(rej_path, "w", encoding="utf-8") as f:
        for p in rejected:
            f.write(json.dumps(p) + "\n")
    return {
        "status": "ok" if packet else "insufficient_data",
        "mined_count": len(packet),
        "rejected_by_guard": len(rejected),
        "packet_path": pkt_path,
        "rejected_path": rej_path,
    }


def admit_verified_examples(
    registry: RoleRegistry,
    verified_rows: list[dict[str, Any]],
    out_manifest: str,
) -> dict[str, Any]:
    """Validate provenance, role, review_status, label completeness & emit immutable training snapshot."""
    admitted: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []
    seen_sg: set[str] = set()
    for r in verified_rows:
        did = str(r.get("doc_id", ""))
        try:
            meta = registry.check_access(did, purpose="train")
        except AccessDeniedError as exc:
            rejected.append({"doc_id": did, "reason": f"access_denied: {exc}"})
            continue
        if r.get("review_status") != "verified":
            rejected.append({"doc_id": did, "reason": f"unverified_status={r.get('review_status')}"})
            continue
        if not r.get("reviewer"):
            rejected.append({"doc_id": did, "reason": "missing_reviewer"})
            continue
        if not r.get("label") or not str(r.get("text", "")).strip():
            rejected.append({"doc_id": did, "reason": "incomplete_label_or_text"})
            continue
        sg = meta.get("source_group_id", did)
        if sg in seen_sg:
            rejected.append({"doc_id": did, "reason": "duplicate_source_group"})
            continue
        seen_sg.add(sg)
        admitted.append({
            "doc_id": did,
            "source_group_id": sg,
            "merchant_group_id": meta.get("merchant_group_id"),
            "label": str(r["label"]),
            "text": str(r["text"]),
            "reviewer": str(r["reviewer"]),
            "annotation_revision": str(r.get("annotation_revision", "r1")),
            "verified_at": str(r.get("verified_at", time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))),
        })

    os.makedirs(os.path.dirname(out_manifest), exist_ok=True)
    with open(out_manifest, "w", encoding="utf-8") as f:
        for a in admitted:
            f.write(json.dumps(a) + "\n")
    rej_path = out_manifest + ".rejected.jsonl"
    with open(rej_path, "w", encoding="utf-8") as f:
        for x in rejected:
            f.write(json.dumps(x) + "\n")
    return {
        "status": "ok" if admitted else "insufficient_data",
        "admitted": len(admitted),
        "rejected": len(rejected),
        "manifest_path": out_manifest,
        "rejection_ledger": rej_path,
        "manifest_sha256": hashlib.sha256(open(out_manifest, "rb").read()).hexdigest(),
    }


def train_lightweight_layout_model(
    admitted_rows: list[dict[str, Any]],
    cfg: dict[str, Any],
    out_dir: str,
) -> dict[str, Any]:
    """Fit reproducible CPU TF-IDF + LogisticRegression router (honest insufficient_data when scarce!)."""
    os.makedirs(out_dir, exist_ok=True)
    min_n = int(cfg.get("min_admitted_samples", 20))
    min_cls = int(cfg.get("min_classes", 2))
    labels = [str(r["label"]) for r in admitted_rows]
    cls_counts = Counter(labels)
    if len(admitted_rows) < min_n or len(cls_counts) < min_cls:
        res = {
            "status": "insufficient_data",
            "reason": f"need >= {min_n} admitted rows and >= {min_cls} classes (got n={len(admitted_rows)}, classes={dict(cls_counts)})",
            "admitted_count": len(admitted_rows),
            "classes": dict(cls_counts),
        }
        with open(os.path.join(out_dir, "train_report.json"), "w") as f:
            json.dump(res, f, indent=2)
        return res

    seed = int(cfg.get("seed", 42))
    texts = [str(r["text"]) for r in admitted_rows]
    X_tr, X_va, y_tr, y_va = train_test_split(
        texts, labels, test_size=float(cfg.get("val_fraction", 0.2)), random_state=seed, stratify=labels if min(cls_counts.values()) >= 2 else None,
    )
    vec = TfidfVectorizer(max_features=int(cfg.get("max_features", 512)), ngram_range=(1, 2))
    Xtr_v = vec.fit_transform(X_tr)
    Xva_v = vec.transform(X_va)
    clf = LogisticRegression(C=float(cfg.get("c_regularization", 1.0)), max_iter=400, random_state=seed)
    clf.fit(Xtr_v, y_tr)
    va_acc = float((clf.predict(Xva_v) == y_va).mean()) if len(y_va) else 0.0

    art_path = os.path.join(out_dir, cfg.get("artifact_name", "layout_router_v3.joblib"))
    joblib.dump({"vectorizer": vec, "model": clf, "seed": seed, "classes": list(clf.classes_)}, art_path)
    # Parity check reload!
    reloaded = joblib.load(art_path)
    p1 = clf.predict_proba(Xva_v)
    p2 = reloaded["model"].predict_proba(reloaded["vectorizer"].transform(X_va))
    max_diff = float(abs(p1 - p2).max()) if len(X_va) else 0.0

    rep = {
        "status": "trained",
        "artifact_path": art_path,
        "artifact_sha256": hashlib.sha256(open(art_path, "rb").read()).hexdigest(),
        "seed": seed,
        "train_n": len(X_tr),
        "val_n": len(X_va),
        "classes": dict(cls_counts),
        "val_accuracy": round(va_acc, 4),
        "reload_parity_max_diff": max_diff,
    }
    with open(os.path.join(out_dir, "train_report.json"), "w") as f:
        json.dump(rep, f, indent=2)
    return rep
