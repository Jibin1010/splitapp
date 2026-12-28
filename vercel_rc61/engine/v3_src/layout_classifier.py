"""Automatic structural document layout classifier (Section 6)."""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from typing import Any

from .locale_money import detect_currency
from .rir import ReceiptIR

LAYOUT_FAMILIES = (
    "tax_heavy_a4",
    "weighted_items",
    "return_refund",
    "multi_column_table",
    "stacked_price_rows",
    "multiline_grocery",
    "narrow_single_price",
    "compact_pos",
    "mixed",
    "unknown",
)


@dataclass
class LayoutRoute:
    primary: str
    score: float
    alternatives: list[dict[str, Any]]
    evidence: list[str]
    fallback_reason: str | None
    script_hint: str
    currency_hint: str | None
    currency_ambiguous: bool
    features: dict[str, float] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "primary": self.primary,
            "score": round(self.score, 4),
            "alternatives": self.alternatives,
            "evidence": self.evidence,
            "fallback_reason": self.fallback_reason,
            "script_hint": self.script_hint,
            "currency_hint": self.currency_hint,
            "currency_ambiguous": self.currency_ambiguous,
            "features": {k: round(v, 4) for k, v in self.features.items()},
        }


def _detect_script(full_text: str) -> str:
    if re.search(r"[\u0600-\u06FF]", full_text):
        return "arabic"
    if re.search(r"[\u0900-\u097F]", full_text):
        return "devanagari"
    if re.search(r"[\u4E00-\u9FFF]", full_text):
        return "cjk"
    if re.search(r"[\u0E00-\u0E7F]", full_text):
        return "thai"
    return "latin"


def extract_structural_features(rir: ReceiptIR) -> tuple[dict[str, float], str, str | None, bool]:
    """Compute merchant-free, ID-free structural features directly from RIR."""
    n_rows = max(1, len(rir.rows))
    full_text = "\n".join(r.text for r in rir.rows)
    low = full_text.lower()
    script = _detect_script(full_text)
    curr, curr_amb, _ = detect_currency(full_text)

    pw = rir.pages[0].orig_width if rir.pages else 1
    ph = rir.pages[0].orig_height if rir.pages else 1
    aspect = ph / max(1.0, pw)

    n_cols = len(rir.columns)
    qty_price_hits = sum(1 for r in rir.rows if re.search(r"\b\d+(?:[.,]\d+)?\s*[@x×]\s*\d+", r.text, re.I))
    weight_hits = sum(1 for r in rir.rows if re.search(r"\b\d+[.,]\d{2,3}\s*(?:kg|g|lb|oz|l|ltr)\b", r.text, re.I))
    tax_flag_hits = sum(1 for r in rir.rows if re.search(r"\d+[.,]\d{2}\s+[FTNABZ]\b", r.text))
    refund_hits = len(re.findall(r"\b(?:refund|void|return|credit\s*note|credit\s*memo)\b", low))
    a4_hits = sum(
        1 for kw in ("invoice no", "seller", "client", "iban", "net worth", "gross worth", "vat [%]", "summary", "bill to", "ship to", "tax id")
        if kw in low
    )
    table_hdr = 1.0 if re.search(r"\b(?:qty|quantity|description|item)\b.*\b(?:price|rate|amount|total)\b", low) else 0.0
    price_rows = sum(1 for r in rir.rows if re.search(r"\d+[.,]\d{2}\b|\b\d{1,3}(?:[.,]\d{3})+\b", r.text))
    single_price_rows = sum(1 for r in rir.rows if len(re.findall(r"\d+[.,]\d{2}", r.text)) == 1)
    multi_price_rows = sum(1 for r in rir.rows if len(re.findall(r"\d+[.,]\d{2}", r.text)) >= 2)
    stacked_candidates = 0
    for i in range(len(rir.rows) - 1):
        a, b = rir.rows[i].text, rir.rows[i + 1].text
        if re.search(r"[a-zA-Z]{3,}", a) and not re.search(r"\d+[.,]\d{2}", a) and re.search(r"\d+[.,]\d{2}", b):
            stacked_candidates += 1

    feats = {
        "aspect_h_over_w": round(aspect, 4),
        "n_rows": float(len(rir.rows)),
        "n_cols": float(n_cols),
        "price_row_ratio": price_rows / n_rows,
        "single_price_ratio": single_price_rows / n_rows,
        "multi_price_ratio": multi_price_rows / n_rows,
        "qty_price_hits": float(qty_price_hits),
        "weight_hits": float(weight_hits),
        "tax_flag_hits": float(tax_flag_hits),
        "refund_hits": float(refund_hits),
        "a4_hits": float(a4_hits),
        "table_hdr": table_hdr,
        "stacked_ratio": stacked_candidates / n_rows,
        "has_tax_section": 1.0 if rir.sections.get("tax") else 0.0,
        "has_payment_section": 1.0 if rir.sections.get("payment") else 0.0,
        "row_density": len(rir.rows) / max(1.0, aspect),
    }
    return feats, script, curr, curr_amb


def classify_layout(rir: ReceiptIR, learned_model_path: str | None = None) -> LayoutRoute:
    """Deterministic structural layout router with unknown fallback and optional learned CPU model."""
    feats, script, curr, curr_amb = extract_structural_features(rir)
    if len(rir.rows) < 3 or feats["price_row_ratio"] == 0:
        return LayoutRoute(
            primary="unknown", score=0.2, alternatives=[],
            evidence=["insufficient_rows_or_prices"],
            fallback_reason="too_few_structured_rows",
            script_hint=script, currency_hint=curr, currency_ambiguous=curr_amb, features=feats,
        )

    scores: dict[str, float] = {k: 0.05 for k in LAYOUT_FAMILIES if k != "unknown"}
    evidence: dict[str, list[str]] = {k: [] for k in scores}

    if feats["a4_hits"] >= 2 and feats["aspect_h_over_w"] <= 1.55:
        scores["tax_heavy_a4"] += 0.55 + 0.1 * min(4.0, feats["a4_hits"])
        evidence["tax_heavy_a4"].append(f"a4_keywords={int(feats['a4_hits'])}")
    if feats["table_hdr"] > 0 and feats["n_cols"] >= 2:
        scores["multi_column_table"] += 0.48
        scores["tax_heavy_a4"] += 0.18 if feats["aspect_h_over_w"] <= 1.45 else 0.0
        evidence["multi_column_table"].append("table_header_with_multiple_numeric_columns")
    if feats["multi_price_ratio"] >= 0.18 or feats["n_cols"] >= 3:
        scores["multi_column_table"] += 0.30
        evidence["multi_column_table"].append(f"multi_price_ratio={feats['multi_price_ratio']:.2f}")
    if feats["weight_hits"] >= 1:
        scores["weighted_items"] += 0.58 + 0.08 * min(3.0, feats["weight_hits"])
        evidence["weighted_items"].append(f"weight_rows={int(feats['weight_hits'])}")
    if feats["refund_hits"] >= 1:
        scores["return_refund"] += 0.52
        evidence["return_refund"].append(f"refund_keywords={int(feats['refund_hits'])}")
    if feats["tax_flag_hits"] >= 2:
        scores["multiline_grocery"] += 0.48 + 0.05 * min(5.0, feats["tax_flag_hits"])
        evidence["multiline_grocery"].append(f"trailing_tax_flags={int(feats['tax_flag_hits'])}")
    if feats["stacked_ratio"] >= 0.15 or feats["qty_price_hits"] >= 2:
        scores["stacked_price_rows"] += 0.46 + 0.06 * min(4.0, feats["qty_price_hits"])
        evidence["stacked_price_rows"].append(f"stacked_ratio={feats['stacked_ratio']:.2f}")
    if feats["single_price_ratio"] >= 0.25 and feats["n_cols"] <= 2:
        scores["narrow_single_price"] += 0.45
        evidence["narrow_single_price"].append("single_numeric_column")
    if feats["n_rows"] <= 16 and feats["price_row_ratio"] >= 0.1:
        scores["compact_pos"] += 0.35
        evidence["compact_pos"].append(f"compact_rows={int(feats['n_rows'])}")

    # Optional learned model blend (ONLY if artifact exists locally and matches schema)
    if learned_model_path and os.path.exists(learned_model_path):
        try:
            import joblib
            bundle = joblib.load(learned_model_path)
            vec = bundle["vectorizer"]
            clf = bundle["model"]
            txt = " ".join(r.text for r in rir.rows[:40])
            probs = clf.predict_proba(vec.transform([txt]))[0]
            for cls_name, pr in zip(clf.classes_, probs):
                if cls_name in scores:
                    scores[cls_name] += 0.35 * float(pr)
                    evidence[cls_name].append(f"learned_p={pr:.2f}")
        except Exception:
            pass

    ranked = sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))
    top_name, top_score = ranked[0]
    sec_name, sec_score = ranked[1]
    fallback_reason = None
    if top_score < 0.28:
        top_name = "unknown"
        fallback_reason = "low_structural_confidence"
    elif (top_score - sec_score) < 0.06 and top_score < 0.55:
        fallback_reason = "close_layout_alternatives"

    alts = [{"family": k, "score": round(v, 4)} for k, v in ranked[:4] if k != top_name]
    return LayoutRoute(
        primary=top_name,
        score=min(1.0, top_score),
        alternatives=alts,
        evidence=evidence.get(top_name, []),
        fallback_reason=fallback_reason,
        script_hint=script,
        currency_hint=curr,
        currency_ambiguous=curr_amb,
        features=feats,
    )
