"""Calibrated field confidence, reliability metrics, and risk-bounded review policy (Section 10)."""
from __future__ import annotations

import hashlib
import json
import math
import os
from typing import Any

from . import RESOLVER_VERSION, VERSION

DEFAULT_FEATURES = [
    "ocr_score_mean",
    "has_anchor_label",
    "anchor_same_row",
    "in_expected_section",
    "margin_vs_second_distinct",
    "num_independent_sources",
    "correction_cost",
    "locale_ambiguous",
    "accounting_exact",
    "accounting_mismatch",
    "layout_is_unknown",
    "has_currency_evidence",
    "candidate_count_norm",
]


def extract_field_features(
    field_name: str,
    winner: dict[str, Any] | None,
    margin: float,
    accounting: dict[str, Any],
    layout_primary: str,
    num_candidates: int,
    feature_names: list[str] | None = None,
) -> dict[str, float]:
    """Compute inference-time calibration features (NO truth-derived signals ever!)."""
    fnames = feature_names or DEFAULT_FEATURES
    w = winner or {}
    checks = accounting.get("checks") or []
    gt_chk = next((c for c in checks if c.get("name") == "grand_total_check"), {})
    raw = {
        "ocr_score_mean": float(w.get("ocr_score_mean") or 0.0),
        "has_anchor_label": 1.0 if w.get("anchor_label") else 0.0,
        "anchor_same_row": 1.0 if w.get("anchor_same_row") else 0.0,
        "in_expected_section": 1.0 if w.get("in_expected_section") else 0.0,
        "margin_vs_second_distinct": float(min(3.0, max(-1.0, margin))),
        "num_independent_sources": float(min(4, int(w.get("source_count") or 1))),
        "correction_cost": float(w.get("correction_cost") or 0.0),
        "locale_ambiguous": 1.0 if w.get("locale_ambiguous") else 0.0,
        "accounting_exact": 1.0 if gt_chk.get("status") in ("exact", "within_tolerance") else 0.0,
        "accounting_mismatch": 1.0 if gt_chk.get("status") in ("mismatch", "ambiguous_basis") else 0.0,
        "layout_is_unknown": 1.0 if layout_primary == "unknown" else 0.0,
        "has_currency_evidence": 1.0 if accounting.get("currency") else 0.0,
        "candidate_count_norm": float(min(1.0, num_candidates / 10.0)),
    }
    return {k: raw.get(k, 0.0) for k in fnames}


def compatibility_fingerprint(feature_names: list[str], acct_profile: str = "acct-intl-v3.0") -> str:
    payload = {
        "engine_version": VERSION,
        "resolver_version": RESOLVER_VERSION,
        "feature_list": list(feature_names),
        "accounting_profile_id": acct_profile,
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def compute_brier_and_ece(probs: list[float], labels: list[int], bins: list[float] | None = None) -> dict[str, Any]:
    """Compute exact Brier score, ECE, and nonempty reliability bin table (pure stdlib, fast cold start!)."""
    if not probs or len(probs) != len(labels):
        return {"brier": None, "ece": None, "n": 0, "bins": []}
    bins = bins or [round(i * 0.1, 1) for i in range(11)]
    n = len(probs)
    brier = sum((float(p) - float(y)) ** 2 for p, y in zip(probs, labels)) / n
    ece = 0.0
    bin_rows = []
    for i in range(len(bins) - 1):
        lo, hi = bins[i], bins[i + 1]
        if i == len(bins) - 2:
            idxs = [j for j, p in enumerate(probs) if lo <= p <= hi]
        else:
            idxs = [j for j, p in enumerate(probs) if lo <= p < hi]
        cnt = len(idxs)
        if cnt == 0:
            continue
        mp = sum(float(probs[j]) for j in idxs) / cnt
        acc = sum(float(labels[j]) for j in idxs) / cnt
        gap = abs(mp - acc)
        ece += (cnt / n) * gap
        bin_rows.append({"bin": [lo, hi], "support": cnt, "mean_prob": round(mp, 4), "observed_acc": round(acc, 4), "gap": round(gap, 4)})
    return {"brier": round(brier, 5), "ece": round(ece, 5), "n": n, "bins": bin_rows}


def fit_calibrator(
    samples_by_field: dict[str, list[tuple[dict[str, float], int]]],
    cfg: dict[str, Any],
) -> dict[str, Any]:
    """Fit regularized logistic sigmoid calibrators on calibration split ONLY (lazy sklearn import!)."""
    import numpy as np
    from sklearn.linear_model import LogisticRegression
    fnames = list(cfg.get("features") or DEFAULT_FEATURES)
    c_reg = float(cfg.get("c_regularization", 0.5))
    max_iter = int(cfg.get("max_iter", 500))
    seed = int(cfg.get("seed", 42))
    min_n = int(cfg.get("min_samples_per_field", 30))
    min_pos = int(cfg.get("min_positives_per_field", 5))
    min_neg = int(cfg.get("min_negatives_per_field", 5))

    models: dict[str, dict[str, Any]] = {}
    diagnostics: dict[str, dict[str, Any]] = {}

    def _fit_one(name: str, rows: list[tuple[dict[str, float], int]]) -> dict[str, Any] | None:
        ys = [int(y) for _, y in rows]
        pos = sum(ys)
        neg = len(ys) - pos
        if len(rows) < min_n or pos < min_pos or neg < min_neg:
            diagnostics[name] = {"status": "unavailable", "n": len(rows), "pos": pos, "neg": neg, "reason": "insufficient_support_or_class_balance"}
            return None
        X = np.asarray([[float(fd.get(k, 0.0)) for k in fnames] for fd, _ in rows], dtype=np.float64)
        y = np.asarray(ys, dtype=np.int64)
        clf = LogisticRegression(C=c_reg, max_iter=max_iter, random_state=seed)
        clf.fit(X, y)
        probs = clf.predict_proba(X)[:, 1].tolist()
        metrics = compute_brier_and_ece(probs, ys, cfg.get("bins"))
        diagnostics[name] = {"status": "fitted", "n": len(rows), "pos": pos, "neg": neg, "in_sample_note": "eval_on_policy_val_separately", **metrics}
        return {
            "coef": [round(float(x), 8) for x in clf.coef_[0]],
            "intercept": round(float(clf.intercept_[0]), 8),
            "n": len(rows),
            "pos": pos,
            "neg": neg,
            "status": "fitted",
        }

    for fld, rows in sorted(samples_by_field.items()):
        m = _fit_one(fld, rows)
        if m:
            models[fld] = m

    # Optional pooled monetary fallback ONLY when per-field money support is too low
    if cfg.get("allow_pooled_money_fallback", True):
        pooled_fields = cfg.get("pooled_money_fields") or ["grand_total", "subtotal", "tax"]
        pooled_rows = []
        for fld in pooled_fields:
            pooled_rows.extend(samples_by_field.get(fld) or [])
        pm = _fit_one("pooled_money", pooled_rows)
        if pm:
            models["pooled_money"] = pm

    return {
        "calibrator_id": cfg.get("calibrator_id", "cal-logreg-v3.0"),
        "feature_names": fnames,
        "compatibility_fingerprint": compatibility_fingerprint(fnames),
        "models": models,
        "diagnostics": diagnostics,
    }


def predict_probability(
    cal_artifact: dict[str, Any] | None,
    field_name: str,
    feats: dict[str, float],
) -> tuple[float | None, str]:
    """Return (calibrated_prob_or_none, status_tag). Rejects incompatible artifacts explicitly!"""
    if not cal_artifact:
        return None, "unavailable_no_artifact"
    fnames = cal_artifact.get("feature_names") or DEFAULT_FEATURES
    exp_fp = compatibility_fingerprint(fnames)
    if cal_artifact.get("compatibility_fingerprint") != exp_fp:
        return None, "incompatible_calibrator_version"
    models = cal_artifact.get("models") or {}
    m = models.get(field_name)
    tag = f"calibrated:{field_name}"
    if m is None and field_name in ("grand_total", "subtotal", "tax") and "pooled_money" in models:
        m = models["pooled_money"]
        tag = "calibrated:pooled_money"
    if m is None:
        return None, "unavailable_insufficient_support"
    z = float(m["intercept"])
    for k, c in zip(fnames, m["coef"]):
        z += float(c) * float(feats.get(k, 0.0))
    z = max(-30.0, min(30.0, z))
    prob = 1.0 / (1.0 + math.exp(-z))
    return round(prob, 4), tag


def apply_review_policy(
    field_name: str,
    value: Any,
    prob: float | None,
    cal_status: str,
    reasons: list[str],
    policy: dict[str, Any],
) -> dict[str, Any]:
    """Apply separate decision policy — NO probability can override mandatory contradiction blocks!"""
    if value is None:
        return {"state": "missing", "prob": prob, "cal_status": cal_status, "reasons": list(reasons)}
    mandatory = set(policy.get("mandatory_review_conditions") or [])
    blocking = [r for r in reasons if r in mandatory]
    if blocking:
        return {"state": "needs_review", "prob": prob, "cal_status": cal_status, "reasons": sorted(set(blocking + reasons))}
    if prob is None:
        return {"state": "needs_review", "prob": None, "cal_status": cal_status, "reasons": sorted(set(reasons + ["calibration_unavailable"]))}
    thr = float((policy.get("default_thresholds") or {}).get(field_name, 0.80))
    if prob >= thr:
        return {"state": "accepted", "prob": prob, "cal_status": cal_status, "threshold": thr, "reasons": []}
    return {"state": "needs_review", "prob": prob, "cal_status": cal_status, "threshold": thr, "reasons": sorted(set(reasons + ["below_confidence_threshold"]))}


def tune_policy_thresholds(
    val_records_by_field: dict[str, list[tuple[float, int, bool]]],
    cfg: dict[str, Any],
) -> dict[str, Any]:
    """Tune per-field acceptance thresholds on policy_validation split ONLY.
    Each record is (calibrated_prob, is_correct_0_or_1, is_blocked_by_mandatory_rule).
    """
    grid = [float(x) for x in (cfg.get("candidate_grid") or [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95])]
    max_risk = cfg.get("max_accepted_error_risk") or {}
    tuned = dict(cfg.get("default_thresholds") or {})
    report: dict[str, Any] = {}

    for fld, recs in sorted(val_records_by_field.items()):
        if not recs:
            report[fld] = {"status": "unavailable", "reason": "no_policy_val_records", "threshold": tuned.get(fld, 0.8)}
            continue
        target_risk = float(max_risk.get(fld, 0.10))
        best_thr = tuned.get(fld, 0.85)
        best_cov = -1.0
        best_risk = 1.0
        curve = []
        for thr in grid:
            acc = [(p, y) for p, y, blk in recs if (not blk and p >= thr)]
            cov = len(acc) / len(recs)
            risk = (sum(1 for _, y in acc if y == 0) / len(acc)) if acc else 0.0
            curve.append({"thr": thr, "coverage": round(cov, 4), "selective_risk": round(risk, 4), "accepted": len(acc), "total": len(recs)})
            if acc and risk <= target_risk and cov > best_cov:
                best_cov = cov
                best_risk = risk
                best_thr = thr
        if best_cov < 0:
            # Conservative fallback: highest threshold meeting lowest risk
            best_thr = max(grid)
            acc = [(p, y) for p, y, blk in recs if (not blk and p >= best_thr)]
            best_cov = len(acc) / len(recs)
            best_risk = (sum(1 for _, y in acc if y == 0) / len(acc)) if acc else 0.0
        tuned[fld] = best_thr
        report[fld] = {
            "status": "tuned",
            "selected_threshold": best_thr,
            "target_max_risk": target_risk,
            "achieved_coverage": round(best_cov, 4),
            "achieved_selective_risk": round(best_risk, 4),
            "n": len(recs),
            "curve": curve,
        }
    return {"policy_id": cfg.get("policy_id", "pol-v3.0"), "default_thresholds": tuned, "mandatory_review_conditions": cfg.get("mandatory_review_conditions", []), "required_critical_fields": cfg.get("required_critical_fields", ["grand_total"]), "tuning_report": report}


def save_json_artifact(path: str, data: dict[str, Any]) -> str:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
    return path
