"""Shared canonical feature extraction (v1=56d, v2=92d) + arithmetic-consistency
features for Neural Receipt OCR 7-Session Programme (RC6).

STRICT RULE: 100% general structural/lexical/spatial/arithmetic features.
ZERO receipt IDs, ZERO filenames, ZERO merchant-specific rules.
Identical code path used in BOTH training AND inference!
"""
from __future__ import annotations

import math
import re
from typing import Any

import numpy as np

LABELS = [
    "O", "VENDOR", "DATE", "ITEM_NAME", "QTY", "UNIT_PRICE", "LINE_TOTAL",
    "SUBTOTAL", "TAX", "DISCOUNT", "SERVICE_CHARGE", "ROUND_OFF", "GRAND_TOTAL", "BILL_NO",
]
L2I = {lb: i for i, lb in enumerate(LABELS)}
NUM_CLASSES = len(LABELS)
MAX_SEQ = 320

RE_MONEY_DEC = re.compile(r"^[-+]?[₹$£€]?\s*\d{1,7}(?:[.,]\d{3})*[.,]\d{2}$")
RE_MONEY_CURR = re.compile(r"(?:[₹$£€]|rs\.?|inr|usd|rm|rp|idr|eur|gbp)\s*\d", re.I)
RE_MONEY_IDR = re.compile(r"^[-+]?(?:rp\.?\s*)?\d{1,3}(?:\.\d{3})+$", re.I)
RE_MONEY_EU = re.compile(r"^[-+]?(?:[₹$£€]|eur|usd|gbp|rm)?\s*\d{1,3}(?:\.\d{3})*,\d{2}$", re.I)
RE_MONEY_EMBED = re.compile(r"(?:[₹$£€]|rs\.?|inr|usd|rm|rp\.?|idr|eur|gbp)?\s*(\d{1,3}(?:[.,\s]\d{3})*[.,\-]\d{2}|\d+[.,]\d{2})", re.I)
RE_INT = re.compile(r"^\d{1,6}$")
RE_PCT = re.compile(r"\d+(?:\.\d+)?\s*%")
RE_DATE = re.compile(r"\b\d{1,4}[/\-.]\d{1,2}[/\-.]\d{2,4}\b")
RE_TIME = re.compile(r"\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b", re.I)
RE_PHONE = re.compile(r"(?:\+?\d[\d\-\s]{7,}\d)")
RE_GSTIN = re.compile(r"\b\d{2}[A-Z]{5}\d{4}[A-Z]\d[Z][A-Z\d]\b", re.I)
RE_CARD = re.compile(r"(?:\*{4,}|x{4,})\d{3,4}", re.I)
RE_QTY = re.compile(r"^(?:\d{1,3}(?:\.\d{1,3})?)\s*(?:x|pcs?|kg|gm?|l|ml|nos?|ea|pkt)?$", re.I)

RE_NUM_CLEAN = re.compile(r"^(?:rs\.?|inr|usd|rm|rp\.?|idr|eur|gbp|[₹$£€])\s*", re.I)


def _kw(s: str, pat: str) -> float:
    return 1.0 if re.search(pat, s, re.I) else 0.0


def parse_amount_fast(txt: str, idr_hint: bool = False) -> float | None:
    s = txt.strip()
    if not s or s.endswith("%"):
        return None
    # Handle OCR fused prefix like "DUE $32.54" or "SUBTOTAL193660.00" or "$ 568,49" or "46-20"
    if not re.match(r"^[₹$£€+\-\d]", s):
        m = re.search(r"(?:[₹$£€]|rs\.?|inr|usd|rm|rp\.?|idr|eur|gbp)?\s*(\d{1,3}(?:[.,]\d{3})*[.,]\d{2}|\d+[.,]\d{2})\s*$", s, re.I)
        if m:
            s = m.group(1)
        else:
            return None
    s = RE_NUM_CLEAN.sub("", s).replace(" ", "").rstrip(":;.,")
    if not s or not any(ch.isdigit() for ch in s):
        return None
    # Guard dates/phones/times/gstin
    if "/" in s or ":" in s or len(s) > 16:
        return None
    # OCR dash-decimal e.g. "46-20" -> "46.20" (only if 2 digits after dash & no dot/comma)
    if re.match(r"^\d{1,6}-\d{2}$", s):
        s = s.replace("-", ".")
    if re.match(r"^[-+]?\d{1,3}(?:\.\d{3})+$", s) and (idr_hint or len(s.split(".")) >= 3):
        try:
            return float(s.replace(".", ""))
        except Exception:
            return None
    if re.match(r"^[-+]?\d{1,3}(?:\.\d{3})*,\d{2}$", s) or re.match(r"^[-+]?\d+,\d{2}$", s):
        try:
            return float(s.replace(".", "").replace(",", "."))
        except Exception:
            return None
    if re.match(r"^[-+]?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?$", s):
        try:
            return float(s.replace(",", ""))
        except Exception:
            return None
    if re.match(r"^[-+]?\d+\.\d{1,2}$", s):
        try:
            return float(s)
        except Exception:
            return None
    return None


def detect_idr_hint(tokens: list[dict[str, Any]]) -> bool:
    blob = " ".join(str(t.get("text") or "") for t in tokens[:100]).lower()
    return bool(re.search(r"\b(?:rp\.?|idr|ppn|pb1|tunai|kembali|kembalian|jumlah)\b", blob))


def extract_features_v1(tokens: list[dict[str, Any]]) -> np.ndarray:
    """56-dim baseline feature set (matching original LayoutStudentV4)."""
    n = min(len(tokens), MAX_SEQ)
    feats = np.zeros((n, 56), dtype=np.float32)
    last_money_col: dict[int, int] = {}
    for i in range(n):
        t = tokens[i]
        txt = str(t.get("text") or "").strip()
        if RE_MONEY_DEC.match(txt) or (RE_MONEY_CURR.search(txt) and re.search(r"\d", txt)):
            last_money_col[int(t.get("row_idx", 0))] = int(t.get("col_idx", 0))

    for i in range(n):
        t = tokens[i]
        txt = str(t.get("text") or "").strip()
        tl = txt.lower()
        rl = str(t.get("row_text_low") or "").lower()
        x0 = float(t.get("x0", 0.0)); y0 = float(t.get("y0", 0.0))
        x1 = float(t.get("x1", 0.0)); y1 = float(t.get("y1", 0.0))
        w = max(0.0, x1 - x0); h = max(0.0, y1 - y0)
        xc = (x0 + x1) * 0.5; yc = (y0 + y1) * 0.5
        ri = int(t.get("row_idx", 0)); ci = int(t.get("col_idx", 0))
        rlen = max(1, int(t.get("row_len", 1)))
        dy_prev = yc - ((float(tokens[i - 1].get("y0", 0.0)) + float(tokens[i - 1].get("y1", 0.0))) * 0.5) if i > 0 else 0.0
        dy_next = ((float(tokens[i + 1].get("y0", 0.0)) + float(tokens[i + 1].get("y1", 0.0))) * 0.5) - yc if i + 1 < n else 0.0
        ln = max(1, len(txt))
        alpha_r = sum(ch.isalpha() for ch in txt) / ln
        digit_r = sum(ch.isdigit() for ch in txt) / ln
        upper_r = sum(ch.isupper() for ch in txt) / max(1, sum(ch.isalpha() for ch in txt))

        vals = [
            x0, y0, x1, y1, w, h, xc, yc,
            np.clip(dy_prev * 10.0, -5.0, 5.0), np.clip(dy_next * 10.0, -5.0, 5.0),
            float(t.get("row_norm", 0.0)), ci / max(1, rlen - 1),
            1.0 if t.get("row_is_leftmost") else 0.0,
            1.0 if t.get("row_is_rightmost") else 0.0,
            1.0 if t.get("row_is_header") else 0.0,
            min(1.0, rlen / 12.0),
            1.0 if RE_MONEY_DEC.match(txt) else 0.0,
            1.0 if RE_MONEY_CURR.search(txt) else 0.0,
            1.0 if RE_INT.match(txt) else 0.0,
            1.0 if RE_PCT.search(txt) else 0.0,
            1.0 if RE_DATE.search(txt) else 0.0,
            1.0 if RE_TIME.search(txt) else 0.0,
            1.0 if RE_PHONE.search(txt) else 0.0,
            1.0 if RE_GSTIN.search(txt) else 0.0,
            1.0 if RE_CARD.search(txt) else 0.0,
            1.0 if RE_QTY.match(txt) else 0.0,
            alpha_r, digit_r, upper_r, min(1.0, len(txt) / 32.0),
            float(t.get("conf", 1.0)),
            1.0 if ("₹" in txt or "rs" in tl or "inr" in tl) else 0.0,
            1.0 if any(c in txt for c in ("$", "£", "€")) else 0.0,
            1.0 if (txt.startswith("-") or txt.endswith("-")) else 0.0,
            _kw(tl, r"\btotal\b|\btot\b|\bamount\b|\bdue\b|\bnet\b|\bpayable\b"),
            _kw(rl, r"\bgrand\s*total\b|\bnet\s*payable\b|\bamount\s*due\b|\bbalance\s*due\b|\btotal\s*due\b|\bto\s*pay\b"),
            _kw(rl, r"\bsub[\s\-]*total\b|\bbefore\s*tax\b|\btaxable\b|\bnet\s*amt\b"),
            _kw(rl, r"\btax\b|\bgst\b|\bcgst\b|\bsgst\b|\bigst\b|\bvat\b|\bhst\b|\bpst\b|\bcess\b"),
            _kw(rl, r"\bcgst\b|\bsgst\b|\bigst\b"),
            _kw(rl, r"\bdisc|\bsave|\boff\b|\bcoupon\b|\bpromo\b|\bless\b"),
            _kw(rl, r"\bservice\b|\bsvc\b|\bgratuit|\btip\b|\bpack|\bdeliv"),
            _kw(rl, r"\bround"),
            _kw(rl, r"\bcash\b|\bvisa\b|\bmaster|\bcard\b|\bupi\b|\btender|\bpaid\b|\bcredit\b|\bdebit\b|\bauth\b|\bapproved\b"),
            _kw(rl, r"\bchange\b|\breturn\b|\bbalance\s*back\b"),
            _kw(rl, r"\bbill\s*no|\binv(?:oice)?\s*(?:no|#)|\breceipt\s*#|\border\s*#|\btoken\s*no"),
            _kw(rl, r"\bqty\b|\bquantity\b|\bitem\b|\bdesc"),
            _kw(rl, r"\bprice\b|\brate\b|\bmrp\b|\bunit\b"),
            _kw(rl, r"\bthank|\bvisit\s*again|\bwelcome|\bfollow\s*us|\bwww\.|\.com\b"),
            _kw(rl, r"\broad\b|\bstreet\b|\bst\b|\bave\b|\blayout\b|\bnagar\b|\bbengaluru\b|\bmumbai\b|\bdelhi\b|\bpin\b"),
            1.0 if t.get("row_has_money") else 0.0,
            1.0 if t.get("row_is_total_ctx") else 0.0,
            1.0 if t.get("row_is_tax_ctx") else 0.0,
            1.0 if t.get("row_is_pay_ctx") else 0.0,
            1.0 if last_money_col.get(ri) == ci else 0.0,
            1.0 if ci == 0 and ri < 3 else 0.0,
            1.0 if (i == n - 1 or (i + 1 < n and int(tokens[i + 1].get("row_idx", 0)) != ri)) else 0.0,
        ]
        feats[i, :56] = vals
    return feats


def extract_features_v2(tokens: list[dict[str, Any]]) -> np.ndarray:
    """92-dim rich spatial + table-column + relative-money + arithmetic-consistency features."""
    n = min(len(tokens), MAX_SEQ)
    base = extract_features_v1(tokens)
    out = np.zeros((n, 92), dtype=np.float32)
    out[:, :56] = base

    idr = detect_idr_hint(tokens)
    # Parse amounts once per token
    amts: list[float | None] = [parse_amount_fast(str(tokens[i].get("text") or ""), idr) for i in range(n)]
    # Exclude obvious payment/tender/invoice numbers when computing bill-scale max!
    valid_amts = []
    money_cols_hist: dict[int, int] = {}
    row_texts: dict[int, str] = {}
    row_hs: list[float] = []
    max_ri = 0
    last_money_idx = -1
    first_hdr_table_ri = -1
    last_sub_ri = -1
    first_tot_ri = 999999
    hdr_total_ctx: dict[int, tuple[bool, bool, bool]] = {}

    for i in range(n):
        t = tokens[i]
        ri = int(t.get("row_idx", 0))
        max_ri = max(max_ri, ri)
        rl = str(t.get("row_text_low") or "").lower()
        row_texts[ri] = rl
        h = max(0.0, float(t.get("y1", 0.0)) - float(t.get("y0", 0.0)))
        if h > 0.0:
            row_hs.append(h)
        is_sub = bool(re.search(r"\bsub[\s\-]*total\b|\btaxable\b|\bbefore\s*tax\b|\bnet\s*amt\b", rl))
        is_tot = bool(re.search(r"\b(grand\s*total|total\s*due|amount\s*due|balance\s*due|net\s*payable|to\s*pay|^total\b|\btotal\s*:)\b", rl)) and not is_sub
        is_pay = bool(re.search(r"\b(cash|visa|mastercard|amex|debit|credit|upi|tender|change|paid|tunai|kembali)\b", rl))
        hdr_total_ctx[ri] = (is_sub, is_tot, is_pay)
        if first_hdr_table_ri == -1 and re.search(r"\b(qty|quantity|item|description|unit\s*price|rate|amount)\b", rl) and not re.search(r"\b(total\s*qty|items?:)\b", rl):
            first_hdr_table_ri = ri
        if is_sub:
            last_sub_ri = ri
        if is_tot and ri > 0 and ri < first_tot_ri:
            first_tot_ri = ri
        a = amts[i]
        if a is not None and a > 0:
            last_money_idx = i
            xc_bin = int(round(((float(t.get("x0", 0.0)) + float(t.get("x1", 0.0))) * 0.5) * 10.0))
            money_cols_hist[xc_bin] = money_cols_hist.get(xc_bin, 0) + 1
            if not is_pay and a < 1e9:
                valid_amts.append(a)

    med_h = float(np.median(row_hs)) if row_hs else 0.025
    max_money = max(valid_amts) if valid_amts else 0.0
    uniq_desc = sorted(set(round(a, 2) for a in valid_amts), reverse=True)
    second_max = uniq_desc[1] if len(uniq_desc) > 1 else 0.0
    rank_map = {v: r / max(1, len(uniq_desc) - 1) for r, v in enumerate(uniq_desc)}

    # Precompute pairwise sums of smaller amounts (arithmetic balance detector!)
    # If amount `a` equals `b + c` where b, c are on OTHER rows (e.g. subtotal+tax=total, or cgst+sgst=tax)
    small_vals = [round(a, 2) for a in valid_amts[:40]]
    sum_targets: set[int] = set()
    # Store rounded integer cents for fast exact match
    cents_by_row: list[tuple[int, int]] = []
    for i in range(n):
        a = amts[i]
        if a is not None and a > 0 and a < 1e9:
            cents_by_row.append((int(tokens[i].get("row_idx", 0)), int(round(a * 100))))
    # Cap pairwise check for speed on giant receipts
    sub_c = cents_by_row[-35:]
    for p in range(len(sub_c)):
        rp, vp = sub_c[p]
        for q in range(p + 1, len(sub_c)):
            rq, vq = sub_c[q]
            if rp != rq:
                sum_targets.add(vp + vq)

    # Row-level prefix lookup for prev/next row contexts
    tot_rows = max(1, max_ri + 1)
    re_intl_tax = re.compile(r"\b(tax|gst|cgst|sgst|igst|vat|hst|pst|cess|ppn|pb1|mwst|ust|tva|iva|btw|moms|sales\s*tax|food\s*tax|service\s*tax)\b", re.I)

    for i in range(n):
        t = tokens[i]
        txt = str(t.get("text") or "").strip()
        rl = str(t.get("row_text_low") or "").lower()
        ri = int(t.get("row_idx", 0))
        x0 = float(t.get("x0", 0.0)); x1 = float(t.get("x1", 0.0))
        y0 = float(t.get("y0", 0.0)); y1 = float(t.get("y1", 0.0))
        xc = (x0 + x1) * 0.5; yc = (y0 + y1) * 0.5
        a = amts[i]
        a_cents = int(round(a * 100)) if (a is not None and a > 0 and a < 1e9) else -1
        xc_bin = int(round(xc * 10.0))
        col_cnt = money_cols_hist.get(xc_bin, 0) + money_cols_hist.get(xc_bin - 1, 0) + money_cols_hist.get(xc_bin + 1, 0)

        dy_prev = 0.0
        if i > 0:
            py = (float(tokens[i - 1].get("y0", 0.0)) + float(tokens[i - 1].get("y1", 0.0))) * 0.5
            dy_prev = abs(yc - py) / max(0.005, med_h)

        prev_rl = row_texts.get(ri - 1, "")
        next_rl = row_texts.get(ri + 1, "")
        is_sub_r, is_tot_r, is_pay_r = hdr_total_ctx.get(ri, (False, False, False))
        # Upgrade tax-context awareness inside features_v2 (handles German MwSt/USt/FR TVA/ES IVA + tilted +/-1 row wrap!)
        is_tax_intl = 1.0 if re_intl_tax.search(rl) else 0.0
        is_near_tax = 1.0 if (is_tax_intl or re_intl_tax.search(prev_rl) or re_intl_tax.search(next_rl)) else 0.0

        extra = [
            1.0 if (a is not None and a > 0) else 0.0,
            float(np.clip(a / max_money, 0.0, 2.0)) if (a is not None and max_money > 0) else 0.0,
            float(1.0 - rank_map.get(round(a, 2), 1.0)) if (a is not None and round(a, 2) in rank_map) else 0.0,
            1.0 if (a is not None and max_money > 0 and abs(a - max_money) <= 0.02) else 0.0,
            1.0 if (a is not None and second_max > 0 and abs(a - second_max) <= 0.02) else 0.0,
            1.0 if i == last_money_idx else 0.0,
            1.0 if (last_sub_ri >= 0 and ri > last_sub_ri) else 0.0,
            1.0 if (first_tot_ri < 999999 and ri < first_tot_ri) else 0.0,
            1.0 if (ri > first_hdr_table_ri and ri < (last_sub_ri if last_sub_ri >= 0 else first_tot_ri)) else 0.0,
            min(1.0, col_cnt / 10.0),
            float(np.clip(1.0 - x1, 0.0, 1.0)),
            1.0 if ri < 3 else 0.0,
            1.0 if ri >= max_ri - 4 else 0.0,
            1.0 if re.search(r"[.,]\d{2}$", txt) else 0.0,
            1.0 if bool(RE_MONEY_IDR.match(txt)) else 0.0,
            float(np.clip(math.log1p(max(0.0, a)) / 15.0, 0.0, 1.5)) if a is not None else 0.0,
            1.0 if (a_cents > 0 and a_cents in sum_targets) else 0.0,
            1.0 if any(abs(a_cents - sv) <= 2 for sv in sum_targets) and a_cents > 0 else 0.0,
            _kw(rl, r"\bcgs[t1i]\b|\bsgs[t1i]\b|\bigs[t1i]\b"),
            _kw(rl, r"\bhsn\b|\bsac\b|\bgstin\b"),
            is_tax_intl,
            _kw(rl, r"\bnet\s*(?:pay|payable|amt|amount|total)\b"),
            _kw(rl, r"\bbal(?:ance)?\s*(?:due|payable)?\b"),
            1.0 if is_sub_r else 0.0,
            1.0 if is_tot_r else 0.0,
            _kw(rl, r"\btender|\bcoupons?\s*tendered\b"),
            _kw(rl, r"\bcoupon|\bvoucher|\bpromo\s*code|\bmiles\b"),
            _kw(rl, r"\bchange\b|\breturn\s*cash|\bkembali\b"),
            _kw(rl, r"\bround[\s\-]*off\b|\brounding\b"),
            _kw(rl, r"\bdisc(?:ount)?\b|\bsavings?\b|\bless\b"),
            _kw(rl, r"\bservice\s*(?:chg|charge|fee)|\bsvc\b|\bgratuit|\btip\b|\bpack(?:ing|aging)\b|\bdelivery\b"),
            _kw(rl, r"\d\s*[x@×]\s*\d"),
            _kw(rl, r"%"),
            is_near_tax,
            1.0 if bool(re.search(r"\bsub[\s\-]*total\b", prev_rl)) else 0.0,
            float(np.clip(dy_prev / 5.0, 0.0, 2.0)),
        ]
        #Wait—check exact count: 36 extras -> 56+36=92!
        out[i, 56:92] = extra[:36]
    return out


def extract_features(tokens: list[dict[str, Any]], version: str = "v2") -> np.ndarray:
    if version == "v1":
        return extract_features_v1(tokens)
    return extract_features_v2(tokens)
