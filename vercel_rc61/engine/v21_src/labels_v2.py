"""Neural Receipt OCR 2.0: shared label schema, multi-task targets, and 45-dim 2D layout+text+conf features."""
from __future__ import annotations

import re
from typing import Any

import numpy as np

LABELS = [
    "O",
    "VENDOR",
    "DATE",
    "BILL_NO",
    "ITEM_NAME",
    "QTY",
    "UNIT_PRICE",
    "LINE_TOTAL",
    "SUBTOTAL",
    "CGST",
    "SGST",
    "TAX",
    "DISCOUNT",
    "SERVICE_CHARGE",
    "ROUND_OFF",
    "GRAND_TOTAL",
]
LABEL2ID = {lbl: i for i, lbl in enumerate(LABELS)}
ID2LABEL = {i: lbl for i, lbl in enumerate(LABELS)}
NUM_LABELS = len(LABELS)

# Auxiliary multi-task section role head
SECTIONS = ["OTHER", "HEADER", "ITEM_ROW", "SUMMARY", "FOOTER"]
SECTION2ID = {s: i for i, s in enumerate(SECTIONS)}
NUM_SECTIONS = len(SECTIONS)

# Compact deterministic character vocab (ASCII + common global/Indian currency symbols)
CHAR_ALPHABET = " abcdefghijklmnopqrstuvwxyz0123456789.,:/-%@#&()+*'\"₹$€£¥"
CHAR2ID = {ch: i + 1 for i, ch in enumerate(CHAR_ALPHABET)}
CHAR_VOCAB_SIZE = len(CHAR2ID) + 1
MAX_CHAR_LEN = 24

MONEY_TOKEN_RE = re.compile(r"^\d{1,7}(?:[.,]\d{1,2})$")
INT_TOKEN_RE = re.compile(r"^\d{1,4}$")
PCT_TOKEN_RE = re.compile(r"^\d{1,2}(?:\.\d{1,2})?%?$")
DATE_RE = re.compile(
    r"(?:\d{1,2}[/\-.]\d{1,2}[/\-.](?:20\d{2}|19\d{2}|\d{2})|(?:20\d{2}|19\d{2})[/\-.]\d{1,2}[/\-.]\d{1,2})"
)
MONTH_NAME_RE = re.compile(
    r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b", re.I
)
PHONE_RE = re.compile(r"\+?\d[\d\-\s]{7,}\d")
GSTIN_RE = re.compile(r"\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b", re.I)

KEYWORDS = [
    re.compile(r"grand|net\s*pay|amount\s*due|payable|amt\s*due|balance\s*due|bill\s*total|total\s*due", re.I),
    re.compile(r"^total$|\btotal\b|ttl|incl\.?\s*gst|rounded\s*total|ju[mn]lah|tot\b", re.I),
    re.compile(r"sub\s*t[ro]tal|subtotal|items?\s*total|gross\s*amt|total\s*excl|dpp\b", re.I),
    re.compile(r"\bcgs[t1il]\b", re.I),
    re.compile(r"\bsgs[t1il]\b", re.I),
    re.compile(r"\b(?:igst|gst|vat|tax|sst|ppn|pb1|sales\s*tax)\b", re.I),
    re.compile(r"disc|discount|promo|offer|rebate|savings|less\b", re.I),
    re.compile(r"service|svc|sc\b|packing|delivery|tip\b|gratuity|charge", re.I),
    re.compile(r"round|rnd|rounding", re.I),
    re.compile(r"qty|quantity|nos|pcs|unit\s*qty|x$", re.I),
    re.compile(r"rate|price|unit|mrp|@\s*\d", re.I),
    re.compile(r"amount|amt|line\s*total|value|ext\b", re.I),
    re.compile(r"item|description|desc|particular|menu|dish|product", re.I),
    re.compile(r"bill|inv|invoice|receipt|order|check|token|rcpt|doc|no\.?#?", re.I),
    re.compile(
        r"date|dt:|time|cashier|table|dine|waiter|staff|pos|tel|ph:|phone|gstin|tin|reg|www|http|email|thank|visit|welcome",
        re.I,
    ),
    # Non-total payment/tender distractor keyword (helps Student suppress cash/change/points/qty!)
    re.compile(r"cash|change|kembali|tunai|tender|paid|upi|card|visa|master|points|member|balance|qty", re.I),
]

# Total numeric feature dim per token:
# 10 spatial + 11 lexical/currency + 16 keyword flags + 8 relative/confidence context = 45
NUM_FEAT_DIM = 45


def encode_chars(text: str) -> np.ndarray:
    out = np.zeros(MAX_CHAR_LEN, dtype=np.int64)
    low = text.lower()[:MAX_CHAR_LEN]
    for i, ch in enumerate(low):
        out[i] = min(CHAR2ID.get(ch, 0), CHAR_VOCAB_SIZE - 1)
    return out


def is_negative_money(raw: str) -> bool:
    s = raw.strip()
    if re.fullmatch(r"\(\s*[₹$€£¥]?\s*[\d.,\s]+\s*\)", s):
        return True
    s = s.replace("−", "-").replace("–", "-").replace("—", "-")
    return s.startswith("-")


def normalize_token_text(raw: str) -> str:
    s = raw.strip()
    # Accounting negative parentheses "(12.50)" -> "12.50"
    m_par = re.fullmatch(r"\(\s*(.*?)\s*\)", s)
    if m_par:
        s = m_par.group(1)
    # Unicode minus signs
    s = s.replace("−", "-").replace("–", "-").replace("—", "-")
    s = s.replace("₹", "").replace("$", "").replace("€", "").replace("£", "").replace("¥", "").strip()
    s = re.sub(r"^(?:rs\.?|inr|rm|myr|rp\.?|idr|usd|eur|gbp|sgd)\s*", "", s, flags=re.I).strip()
    s = re.sub(r"^[#*]+(?=\d)", "", s)
    s = re.sub(r"/-+$", "", s)
    s = re.sub(r"[:=]+$", "", s)
    # Remove spaces inside thousands groups like "2 155,98" -> "2155,98" or "1 200.00" -> "1200.00"
    s = re.sub(r"(?<=\d)\s+(?=\d{3}(?:[.,\s]|$))", "", s).strip()
    # European / Indonesian thousands separator handling: "60.000" -> "60000", "1,423,580" -> "1423580", "978,12" -> "978.12"
    if re.fullmatch(r"\d{1,3}(?:\.\d{3})+", s):
        s = s.replace(".", "")
    elif re.fullmatch(r"\d{1,3}(?:,\d{3})+", s):
        s = s.replace(",", "")
    elif re.fullmatch(r"\d{1,3}(?:,\d{3})+\.\d{1,2}", s):
        s = s.replace(",", "")
    elif re.fullmatch(r"\d{1,3}(?:\.\d{3})+,\d{1,2}", s):
        s = s.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"\d{1,6},\d{2}", s):
        s = s.replace(",", ".")
    else:
        s = s.replace(",", "")
    if re.fullmatch(r"[\dOoIl]+\.[\dOoIl]{2}", s):
        s = s.replace("O", "0").replace("o", "0").replace("I", "1").replace("l", "1")
    return s.strip()


def c_idx_gt_hint(j: int, row: list[dict[str, Any]]) -> bool:
    """Only merge space-split thousands (e.g. '2 155,98') on summary/total rows, NEVER on item qty+price rows!"""
    if j + 2 < len(row):
        return False
    row_low = " ".join(x["text"] for x in row).lower()
    is_summary_ctx = bool(re.search(r"\b(total|subtotal|sub-total|grand|gross|net|vat|tax|due|payable|balance|amount)\b", row_low))
    if not is_summary_ctx:
        return False
    # Tight horizontal gap required so separate columns never fuse
    gap = float(row[j + 1]["x0"]) - float(row[j]["x1"])
    return gap < 0.045 and bool(re.search(r"[.,]\d{2}$", row[j + 1]["text"]))


def parse_money_paise(raw: str) -> int | None:
    s = normalize_token_text(raw)
    s = s.lstrip("-+")
    if not re.fullmatch(r"\d{1,8}(?:\.\d{1,2})?", s):
        return None
    try:
        return int(round(float(s) * 100))
    except ValueError:
        return None


def _deskew_ocr_entries(ocr_out: list[Any], img_w: float, img_h: float) -> list[tuple[list[list[float]], str, float]]:
    """Estimate receipt tilt angle from median OCR box baseline & de-rotate coordinates if |angle| >= 1.2 deg."""
    angles: list[float] = []
    for entry in ocr_out:
        pts = entry[0]
        if len(pts) >= 2:
            dx = float(pts[1][0]) - float(pts[0][0])
            dy = float(pts[1][1]) - float(pts[0][1])
            if dx > 25.0 and abs(dy) < dx:
                angles.append(float(np.arctan2(dy, dx)))
    if len(angles) < 4:
        return [(e[0], str(e[1]), float(e[2])) for e in ocr_out]
    med = float(np.median(angles))
    if abs(med) < np.deg2rad(3.0) or abs(med) > np.deg2rad(35.0):
        return [(e[0], str(e[1]), float(e[2])) for e in ocr_out]
    ca, sa = float(np.cos(-med)), float(np.sin(-med))
    cx, cy = img_w * 0.5, img_h * 0.5
    rotated = []
    for e in ocr_out:
        npts = []
        for p in e[0]:
            px, py = float(p[0]) - cx, float(p[1]) - cy
            npts.append([px * ca - py * sa + cx, px * sa + py * ca + cy])
        rotated.append((npts, str(e[1]), float(e[2])))
    return rotated


def split_token_boxes(ocr_out: list[Any] | None, img_w: int, img_h: int) -> list[dict[str, Any]]:
    """Convert OCR output [(pts, text, conf), ...] into normalized atomic tokens with tilt-aware row grouping."""
    if not ocr_out:
        return []
    raw_items: list[dict[str, Any]] = []
    iw = max(1.0, float(img_w))
    ih = max(1.0, float(img_h))

    for pts, text, conf in _deskew_ocr_entries(ocr_out, iw, ih):
        text = text.strip()
        if not text:
            continue
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)

        # Split glued decimals ("180.00540.00" -> "180.00 540.00") without breaking 3-digit thousands ("60.000", "28.182")
        t = re.sub(r"(\d+\.\d{2})(?=\d{2,})", r"\1 ", text)
        t = re.sub(r"([A-Za-z:#]+)(?=\d+\.\d{2}\b)", r"\1 ", t)
        t = re.sub(r"([₹$€£¥#])(?=\d)", r"\1 ", t)
        parts = [p for p in t.split() if p]
        if len(parts) <= 1:
            raw_items.append({
                "text": text,
                "x0": x0 / iw, "y0": y0 / ih,
                "x1": x1 / iw, "y1": y1 / ih,
                "conf": conf,
            })
        else:
            total_len = max(1, sum(len(p) for p in parts))
            cur_x = x0
            span_w = max(1.0, x1 - x0)
            for p in parts:
                pw = span_w * (len(p) / total_len)
                raw_items.append({
                    "text": p,
                    "x0": cur_x / iw, "y0": y0 / ih,
                    "x1": (cur_x + pw) / iw, "y1": y1 / ih,
                    "conf": conf,
                })
                cur_x += pw

    if not raw_items:
        return []

    # Sort & assign row_idx (robust to tilted/crumpled thermal receipts)
    raw_items.sort(key=lambda t: (t["y0"] + t["y1"]) * 0.5)
    rows: list[list[dict[str, Any]]] = []
    for tok in raw_items:
        mid_y = (tok["y0"] + tok["y1"]) * 0.5
        h = max(0.004, tok["y1"] - tok["y0"])
        w = max(0.004, tok["x1"] - tok["x0"])
        placed = False
        if rows:
            last = rows[-1]
            avg_y = sum((t["y0"] + t["y1"]) * 0.5 for t in last) / len(last)
            ref_h = max(max(t["y1"] - t["y0"] for t in last), h)
            overlaps_x = any(
                min(t["x1"], tok["x1"]) - max(t["x0"], tok["x0"]) > min(t["x1"] - t["x0"], w) * 0.35
                for t in last
            )
            if not overlaps_x and abs(avg_y - mid_y) < ref_h * 0.55:
                last.append(tok)
                placed = True
        if not placed:
            rows.append([tok])

    # Merge split decimal pairs like "170." + "00" on the same row
    ordered: list[dict[str, Any]] = []
    num_rows = max(1, len(rows))
    for r_idx, row in enumerate(rows):
        row.sort(key=lambda t: t["x0"])
        merged: list[dict[str, Any]] = []
        j = 0
        while j < len(row):
            cur = row[j]
            if (
                j + 1 < len(row)
                and re.fullmatch(r"\d{1,6}\.", cur["text"].strip())
                and re.fullmatch(r"\d{2}", row[j + 1]["text"].strip())
                and (row[j + 1]["x0"] - cur["x1"]) < 0.06
            ):
                nxt = row[j + 1]
                cur = {
                    "text": cur["text"].strip() + nxt["text"].strip(),
                    "x0": cur["x0"], "y0": min(cur["y0"], nxt["y0"]),
                    "x1": nxt["x1"], "y1": max(cur["y1"], nxt["y1"]),
                    "conf": min(cur["conf"], nxt["conf"]),
                }
                j += 2
            elif (
                j + 1 < len(row)
                and re.fullmatch(r"[₹$€£¥]?\d{1,2}", cur["text"].strip())
                and re.fullmatch(r"\d{3}(?:[.,]\d{2})?", row[j + 1]["text"].strip())
                and (row[j + 1]["x0"] - cur["x1"]) < 0.03
                and cur["y0"] > 0.30
                and c_idx_gt_hint(j, row)
            ):
                nxt = row[j + 1]
                cur = {
                    "text": cur["text"].strip() + nxt["text"].strip(),
                    "x0": cur["x0"], "y0": min(cur["y0"], nxt["y0"]),
                    "x1": nxt["x1"], "y1": max(cur["y1"], nxt["y1"]),
                    "conf": min(cur["conf"], nxt["conf"]),
                }
                j += 2
            else:
                j += 1
            merged.append(cur)

        row_has_money = any(parse_money_paise(t["text"]) is not None and ("." in t["text"] or "," in t["text"]) for t in merged)
        row_text_low = " ".join(t["text"] for t in merged).lower()
        row_is_header = bool(
            KEYWORDS[12].search(row_text_low)
            and (KEYWORDS[9].search(row_text_low) or KEYWORDS[10].search(row_text_low) or KEYWORDS[11].search(row_text_low))
        )
        row_is_total_ctx = bool(KEYWORDS[0].search(row_text_low) or KEYWORDS[1].search(row_text_low) or KEYWORDS[2].search(row_text_low))
        row_is_tax_ctx = bool(KEYWORDS[3].search(row_text_low) or KEYWORDS[4].search(row_text_low) or KEYWORDS[5].search(row_text_low))
        row_is_pay_ctx = bool(KEYWORDS[15].search(row_text_low))
        for c_idx, tok in enumerate(merged):
            tok["row_idx"] = r_idx
            tok["row_norm"] = r_idx / float(num_rows)
            tok["col_idx"] = c_idx
            tok["row_len"] = len(merged)
            tok["row_is_rightmost"] = 1.0 if c_idx == len(merged) - 1 else 0.0
            tok["row_is_leftmost"] = 1.0 if c_idx == 0 else 0.0
            tok["row_has_money"] = 1.0 if row_has_money else 0.0
            tok["row_is_header"] = 1.0 if row_is_header else 0.0
            tok["row_is_total_ctx"] = 1.0 if row_is_total_ctx else 0.0
            tok["row_is_tax_ctx"] = 1.0 if row_is_tax_ctx else 0.0
            tok["row_is_pay_ctx"] = 1.0 if row_is_pay_ctx else 0.0
            tok["row_text_low"] = row_text_low
            ordered.append(tok)
    return ordered


def extract_features(tokens: list[dict[str, Any]]) -> tuple[np.ndarray, np.ndarray]:
    """Return (char_ids [N, MAX_CHAR_LEN], num_feats [N, NUM_FEAT_DIM])."""
    n = len(tokens)
    char_ids = np.zeros((n, MAX_CHAR_LEN), dtype=np.int64)
    feats = np.zeros((n, NUM_FEAT_DIM), dtype=np.float32)

    header_y = None
    summary_y = None
    max_money_val = 0.0
    for t in tokens:
        if header_y is None and t.get("row_is_header", 0) > 0.5:
            header_y = (t["y0"] + t["y1"]) * 0.5
        if summary_y is None and t.get("row_is_total_ctx", 0) > 0.5 and t["y0"] > 0.35:
            summary_y = (t["y0"] + t["y1"]) * 0.5
        v = parse_money_paise(t["text"])
        if v is not None and t["y0"] > 0.25 and t.get("row_is_pay_ctx", 0.0) < 0.5:
            if v > max_money_val:
                max_money_val = float(v)

    denom_max = max(1.0, max_money_val)

    for i, t in enumerate(tokens):
        txt = t["text"]
        norm = normalize_token_text(txt)
        char_ids[i] = encode_chars(txt)

        x0, y0, x1, y1 = float(t["x0"]), float(t["y0"]), float(t["x1"]), float(t["y1"])
        cx, cy = (x0 + x1) * 0.5, (y0 + y1) * 0.5
        w, h = max(0.001, x1 - x0), max(0.001, y1 - y0)
        is_right = float(t.get("row_is_rightmost", 0.0))
        row_norm = float(t.get("row_norm", cy))
        below_header = 1.0 if (header_y is not None and cy > header_y) else 0.0
        at_or_below_sum = 1.0 if (summary_y is not None and cy >= summary_y - 0.01) else 0.0

        # 10 spatial features
        feats[i, 0:10] = [x0, y0, x1, y1, cx, cy, w, h, row_norm, is_right]

        # 11 lexical / shape / currency features
        has_decimal = 1.0 if re.search(r"\d[.,]\d{2}$", norm) else 0.0
        is_money = 1.0 if (MONEY_TOKEN_RE.match(norm) or (has_decimal > 0.5 and parse_money_paise(norm) is not None)) else 0.0
        is_int = 1.0 if INT_TOKEN_RE.match(norm) else 0.0
        is_pct = 1.0 if "%" in txt or (PCT_TOKEN_RE.match(norm) and "%" in t.get("row_text_low", "")) else 0.0
        is_alpha = 1.0 if re.search(r"[A-Za-z]", txt) else 0.0
        is_upper = 1.0 if (is_alpha > 0.5 and txt == txt.upper()) else 0.0
        is_date = 1.0 if (DATE_RE.search(txt) or (MONTH_NAME_RE.search(t.get("row_text_low", "")) and re.search(r"\d{4}|\d{1,2}", txt))) else 0.0
        is_neg = 1.0 if txt.startswith("-") and is_money > 0.5 else 0.0
        val = parse_money_paise(norm)
        log_val = float(np.log1p(val / 100.0) / 10.0) if val is not None else 0.0
        rel_max_val = float(min(1.0, val / denom_max)) if val is not None else 0.0
        has_curr = 1.0 if re.search(r"[₹$€£¥]|\b(?:rs|inr|rm|rp|usd|eur|gbp)\b", t.get("row_text_low", ""), re.I) else 0.0
        feats[i, 10:21] = [
            is_money, is_int, is_pct, is_alpha, is_upper, is_date, is_neg, log_val,
            1.0 if (PHONE_RE.search(txt) or GSTIN_RE.search(txt)) else 0.0,
            rel_max_val, has_curr,
        ]

        # 16 keyword flags (token + row context blend)
        rl = t.get("row_text_low", "")
        for k, kw in enumerate(KEYWORDS):
            tok_hit = 1.0 if kw.search(txt) else 0.0
            row_hit = 0.5 if kw.search(rl) else 0.0
            feats[i, 21 + k] = max(tok_hit, row_hit)

        # 8 relative / confidence context signals
        conf = float(np.clip(t.get("conf", 0.9), 0.0, 1.0))
        feats[i, 37:45] = [
            float(t.get("row_has_money", 0.0)),
            below_header,
            at_or_below_sum,
            float(t.get("row_is_tax_ctx", 0.0)),
            float(t.get("row_is_pay_ctx", 0.0)),
            min(1.0, float(t.get("col_idx", 0)) / max(1.0, float(t.get("row_len", 1)) - 1.0)),
            conf,
            float(t.get("row_is_leftmost", 0.0)),
        ]
    return char_ids, feats


def infer_section_id(label_name: str, row_idx: int, total_rows: int) -> int:
    if label_name in ("VENDOR", "DATE", "BILL_NO"):
        return SECTION2ID["HEADER"]
    if label_name in ("ITEM_NAME", "QTY", "UNIT_PRICE", "LINE_TOTAL"):
        return SECTION2ID["ITEM_ROW"]
    if label_name in ("SUBTOTAL", "CGST", "SGST", "TAX", "DISCOUNT", "SERVICE_CHARGE", "ROUND_OFF", "GRAND_TOTAL"):
        return SECTION2ID["SUMMARY"]
    if total_rows > 0 and row_idx / float(total_rows) > 0.85:
        return SECTION2ID["FOOTER"]
    return SECTION2ID["OTHER"]
