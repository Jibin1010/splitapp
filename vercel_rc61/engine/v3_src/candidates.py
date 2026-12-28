"""Multi-hypothesis field candidate extraction (Section 7 — addresses CANDIDATE=20/99, SEMANTICS=5+27)."""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from .locale_money import (
    detect_currency,
    extract_time,
    parse_date_candidate,
    parse_money_decimal,
)
from .rir import ReceiptIR, RIRRow


@dataclass
class FieldCandidate:
    id: str
    field: str
    value: str | None  # Decimal string, ISO date, vendor string, or None for MISSING
    raw: str
    currency: str | None = None
    currency_ambiguous: bool = False
    scope: str = "document"
    provenance: str = "printed"  # printed | corrected | calculated | missing
    row_ids: list[str] = field(default_factory=list)
    evidence_ids: list[str] = field(default_factory=list)
    region_hashes: list[str] = field(default_factory=list)
    anchor_label: str | None = None
    anchor_same_row: bool = False
    in_expected_section: bool = False
    ocr_score_mean: float = 0.0
    correction_cost: float = 0.0
    locale_ambiguous: bool = False
    alternatives: list[str] = field(default_factory=list)
    local_score: float = 0.0
    spatial_score: float = 0.0
    rule: str = ""
    rejection_reason: str | None = None
    source_count: int = 1

    def merge_key(self) -> tuple[str, str | None, str | None, str]:
        return (self.field, self.value, self.currency, self.scope)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "field": self.field,
            "value": self.value,
            "raw": self.raw,
            "currency": self.currency,
            "currency_ambiguous": self.currency_ambiguous,
            "scope": self.scope,
            "provenance": self.provenance,
            "row_ids": self.row_ids,
            "evidence_ids": self.evidence_ids,
            "anchor_label": self.anchor_label,
            "anchor_same_row": self.anchor_same_row,
            "in_expected_section": self.in_expected_section,
            "ocr_score_mean": round(self.ocr_score_mean, 4),
            "correction_cost": round(self.correction_cost, 4),
            "locale_ambiguous": self.locale_ambiguous,
            "alternatives": self.alternatives,
            "local_score": round(self.local_score, 4),
            "spatial_score": round(self.spatial_score, 4),
            "rule": self.rule,
            "source_count": self.source_count,
        }


# Multilingual semantic anchors
_GRAND_TOTAL_STRONG_RE = re.compile(
    r"\b(?:grand\s*t[o0]ta[l1]|t[o0]ta[l1]\s*due|amount\s*due|payment\s*due|balance\s*due|net\s*payable|"
    r"t[o0]ta[l1]\s*payable|t[o0]ta[l1]\s*ttc|importe\s*t[o0]ta[l1]|importe\s*cobrado|t[o0]ta[l1]\s*a\s*pagar|t[o0]ta[l1]\s*bill|t[o0]ta[l1]\s*amount|t[o0]ta[l1]\s*paid|"
    r"t[o0]ta[l1]\s*sales\s*\(?incl(?:usive)?(?:\s*of)?\s*(?:gst|vat|tax)?\)?|"
    r"net\s*amount|bill\s*t[o0]ta[l1]|invoice\s*t[o0]ta[l1]|final\s*t[o0]ta[l1]|t[o0]ta[l1]\s*\(?incl\.?\s*(?:gst|vat|tax)?\)?|"
    r"t[o0]ta[l1]\s+(?:euros?|eur|usd|gbp|inr|myr|rm|sgd|cad|aud|chf|jpy)|"
    r"totale\s*euro|gesamt(?:betrag)?|endbetrag|zu\s*zahlen|zahlbetrag)\b",
    re.I,
)
_TAX_SUMMARY_HDR_RE = re.compile(
    r"\b(?:gst\s*summary|tax\s*(?:summary|analysis|breakdown)|taxes\s*analysis|vat\s*summary|summary\s*of\s*(?:gst|tax|vat)|hsn(?:/sac)?\s*summary)\b",
    re.I,
)
_TOTAL_PLAIN_RE = re.compile(
    r"(?:^|\b)(?:\d{1,2}:\d{2}\s*(?:am|pm)?\s+)?(?:t[o0]ta[l1]|sum[mn]e|jumlah|totale|saldo|salda)\s*(?:[:=]|$|\d|[₹$€£¥])|^\s*amount\s*(?:[:=]|$|\d|[₹$€£¥])",
    re.I,
)
_TOTAL_KW_NON_PAYABLE_FOLLOW_RE = re.compile(
    r"^\s*(?:saving|savings|disc(?:ount)?|qty|quantity|items?|count|points?|pts|weight|wt|tax|gst|vat|cgst|sgst|igst|hst|pst|pb1|saving|excl\.?|ex\.?|excluding|before|without)\b",
    re.I,
)
_TABLE_HDR_RE = re.compile(
    r"\b(?:qty|quantity|und|item|article|articulo|description|desc|product|particulars)\b.*\b(?:price|precio|rate|amt|amount|total|importe)\b",
    re.I,
)
_SUBTOTAL_RE = re.compile(
    r"\b(?:sub[\s\-]*total|subtotale|subtotal|sub\s*tot|net\s*total|netto|total\s*ht|base\s*imponible|"
    r"total\s*(?:excl\.?|ex\.?|excluding|before|without)\s*(?:gst|vat|tax)|"
    r"taxable\s*(?:amt|amount|value)?|before\s*tax|food\s*total|merchandise\s*total|item\s*total)\b",
    re.I,
)
_TAX_EXCLUDE_RE = re.compile(
    r"\b(?:tax\s*invoice|gst\s*no|gstin|vat\s*reg|vat\s*no|tax\s*id|tin\b|reg\.?\s*no|taxes\s*analysis)\b",
    re.I,
)
_TAX_RE = re.compile(
    r"\b(?:sales\s*tax|total\s*tax|tax\s*amount|\btax\b|\bvat\b|\bhst\b|\bpst\b|\btva\b|\biva\b|mwst|pb1|gst\s*@|gst\s*\d|gst\s*:?)\b",
    re.I,
)
_CGST_RE = re.compile(r"\bcgst\b", re.I)
_SGST_RE = re.compile(r"\bsgst\b", re.I)
_IGST_RE = re.compile(r"\bigst\b", re.I)
_SVC_CHARGE_RE = re.compile(r"(?:\b(?:service\s*ch[gy]|service\s*charge|svc\s*chg|serv\s*ch)\b|^\s*service\s*:?\s+[\d₹$€£¥])", re.I)
_ROUND_OFF_RE = re.compile(r"\b(?:round[\s\-]*off|rounding|cash\s*round(?:ing)?|rounded)\b", re.I)
_DISCOUNT_RE = re.compile(r"\b(?:discount|disc\b|sconto|rabatt|open\s*\$?\s*disc|basket\s*disc|coupon|voucher\s*disc)\b", re.I)
_TENDER_RE = re.compile(r"(?:\b(?:cash\s*tender(?:ed)?|tender(?:ed)?|cash\s*received|cash\s*paid|efectivo|contante|contanti|contado|especes|barzahlung|amount\s*tendered)\b|(?<!\w)bar\s*:)", re.I)
_CARD_PAY_RE = re.compile(r"\b(?:visa|mastercard|master\s*card|amex|american\s*express|debit|credit\s*card|upi|card\s*paid|paid\s*via|kartenzahlung)\b", re.I)
_CHANGE_RE = re.compile(r"\b(?:change\s*due|change|rückgeld|cambio|monnaie)\b", re.I)
_TIP_RE = re.compile(r"\b(?:tip|gratuity|trinkgeld|propina|pourboire)\b", re.I)
_REFUND_RE = re.compile(r"\b(?:refund\s*(?:total|amount|due|paid)?|total\s*refund|credit\s*note|amount\s*refunded)\b", re.I)
_LOYALTY_RE = re.compile(r"\b(?:reg\.?\s*price|cardsav|card\s*sav|you\s*saved|lifetime\s*savings|points\s*earned|new\s*balance|reward\s*balance|air\s*miles)\b", re.I)
_NOT_TOTAL_CTX_RE = re.compile(r"\b(?:price\s*/?\s*l|pricetl|per\s*litre|total\s*qty|total\s*items?|items?\s*count|qty|number\s*of\s*items|points|savings?|cardsav|reg\.?\s*price|auth\s*code|card\s*#|approval|tran\s*seq|check\s*#|order\s*#|new\s*balance|(?:excl\.?|ex\.?|excluding|before|without)\s*(?:gst|vat|tax)|0%\s*(?:gst|vat|tax)|zero\s*rated|exempt\s*(?:gst|vat|tax))\b", re.I)

# Vendor filters (fixes SEMANTICS=5 primary / 27 secondary!)
_VENDOR_BAD_RE = re.compile(
    r"(?:\b\d{1,5}\s+[A-Za-z]+\s+(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|hwy|route|marg|way|pl|place|suite|ste|boul|court|ct|str)\b|"
    r"\broute\s+\d+|\bstr\.?\s*\d+|\bno\.?\s*\d+\s*,|^\d{5}\s+[A-Za-z]|"
    r"\b0\d{3}\s*\d{6,}\b|\b\d{3}[\-\s]\d{3}[\-\s]\d{4}\b|"
    r"\b(?:product|item|description|particulars)\b.*\b(?:qty|mrp|rate|amt|amount|price)\b|"
    r"\b(?:tax\s*invoice|cash\s*memo|invoice|receipt|bill\b|original\s*copy|customer\s*copy|guest\s*copy|"
    r"not\s*a\s*receipt|^\s*welcome\s*$|welcome\s+to\s*$|apply\s+on\s+(?:line|tine)|store\s*#|store\s*:\s*\d|store\s*number|tel\s*:|phone|fax|gstin|vat\s*reg|cif:|nif:|"
    r"table\s*#|order\s*id|order\s*number|addition\s*#|#\s*[0-9oO]{4,}|clients?\s*#|general\s*manager|your\s*guest\s*number|thank\s*you|"
    r"closed\s+to\s+cash|low\s*price\s*leader|feed\s+the\s+ones|"
    r"date\s*:|fecha\s*:|datum\s*:|cashier|server|operator|"
    r"www\.|http|\.com\b|\.org\b|\.net\b|@|"
    r"mon|tue|wed|thu|fri|sat|sun|lun|mar|mer|jeu|ven|sam|dim)\b|"
    r":\s*$|^\*{2,}|^#{2,}|^\d[\d\s\-/()]+$|"
    r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|decembre|dezember)\b.*\d{2,4})",
    re.I,
)


def _row_ocr_conf(row: RIRRow, tmap: dict[str, Any]) -> float:
    vals = [tmap[tid].ocr_conf_norm for tid in row.token_ids if tmap[tid].ocr_conf_norm is not None]
    return sum(vals) / len(vals) if vals else 0.7


def _row_region_hashes(row: RIRRow, tmap: dict[str, Any]) -> list[str]:
    return sorted({tmap[tid].region_hash for tid in row.token_ids if tmap[tid].region_hash})


def _extract_amounts_in_row(row: RIRRow, currency_hint: str | None) -> list[tuple[str, Decimal, bool, float, bool, list[str], str]]:
    """Return [(raw, val, neg, corr_cost, amb, alts, rule), ...] skipping percentages/times/dates/IDs."""
    txt = row.text
    # Remove percentages (e.g. "2.5%", "9%"), dates, and times before scanning amounts
    cleaned = re.sub(r"\b\d+(?:[.,]\d+)?\s*%", " ", txt)
    cleaned = re.sub(r"\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b", " ", cleaned, flags=re.I)
    cleaned = re.sub(r"\b\d{1,2}[/\-]\d{1,2}[/\-]\d{2,4}\b", " ", cleaned)
    cleaned = re.sub(r"\b\d{4}[/\-]\d{1,2}[/\-]\d{1,2}\b", " ", cleaned)
    # Remove card masks / long IDs / phones
    cleaned = re.sub(r"\b(?:xx+|x{4,})\d+\b", " ", cleaned, flags=re.I)
    cleaned = re.sub(r"\b\d{7,}\b", " ", cleaned)
    out = []
    # Match signed / currency-prefixed / decimal / comma-grouped numbers without truncating leading digits!
    for m in re.finditer(
        r"(?<![\d.,])(?:\(\s*)?(?:[−\-+]\s*)?(?:[₹$€£¥₩]|us\$|usd\$|usd|eur|gbp|inr|rs\.?|rm|rp\.?|idr|kwd|jpy)?\s*\d{1,9}(?:[.,\s']\d{3})*(?:[.,]\d{1,3})?(?:\s*[-])?(?:\s*\))?(?:\s*(?:cr|[ftnabz]))?(?=\s|$|[),;])",
        cleaned, re.I,
    ):
        tok = m.group(0).strip()
        if not re.search(r"\d", tok):
            continue
        # Reject plain small integers unless currency is zero-decimal OR prefixed with currency OR on explicit total/tax line
        has_sep = bool(re.search(r"[.,]\d{1,3}\b", tok))
        has_curr = bool(re.search(r"[₹$€£¥₩]|usd|eur|gbp|inr|rs\.?|rm|rp\.?|idr|kwd|jpy", tok, re.I))
        if not has_sep and not has_curr and currency_hint not in ("IDR", "JPY", "KRW", "VND", "CLP"):
            # Allow integer monetary total >= 10 only if right-side / label-anchored (handled by caller flag)
            if not re.fullmatch(r"\d{2,6}", re.sub(r"[^0-9]", "", tok)):
                continue
        mp = parse_money_decimal(tok, currency_hint=currency_hint, allow_ocr_fix=True)
        if mp.value is None:
            continue
        # Filter obvious calendar years like 2017, 2018, 2026 when bare integer
        if not has_sep and not has_curr and Decimal("1995") <= abs(mp.value) <= Decimal("2035"):
            continue
        if abs(mp.value) > Decimal("10000000"):
            continue
        out.append((tok, mp.value, mp.printed_negative, mp.correction_cost, mp.ambiguous, [str(a) for a in mp.alternatives], mp.rule))
    return out


def _dedup_and_cap(cands: list[FieldCandidate], max_k: int) -> list[FieldCandidate]:
    merged: dict[tuple[str, str | None, str | None, str], FieldCandidate] = {}
    for c in cands:
        key = c.merge_key()
        if key not in merged:
            merged[key] = c
        else:
            ex = merged[key]
            # Only increment independent source_count if region_hash is genuinely NEW pixels!
            new_hashes = [h for h in c.region_hashes if h not in ex.region_hashes]
            if new_hashes:
                ex.region_hashes.extend(new_hashes)
                ex.source_count += 1
            for eid in c.evidence_ids:
                if eid not in ex.evidence_ids:
                    ex.evidence_ids.append(eid)
            for rid in c.row_ids:
                if rid not in ex.row_ids:
                    ex.row_ids.append(rid)
            # Keep strongest local+spatial representation, never double-voting repeated OCR
            if (c.local_score + c.spatial_score) > (ex.local_score + ex.spatial_score):
                ex.local_score = c.local_score
                ex.spatial_score = c.spatial_score
                ex.anchor_label = c.anchor_label
                ex.anchor_same_row = c.anchor_same_row
                ex.in_expected_section = c.in_expected_section
                ex.correction_cost = min(ex.correction_cost, c.correction_cost)
                ex.rule = c.rule
    ranked = sorted(
        merged.values(),
        key=lambda x: (-(x.local_score + x.spatial_score - x.correction_cost), x.correction_cost, x.id),
    )
    # Always preserve the explicit missing option!
    missing = [x for x in ranked if x.value is None]
    non_missing = [x for x in ranked if x.value is not None][: max(1, max_k - 1)]
    return non_missing + missing[:1]


def generate_candidates(
    rir: ReceiptIR,
    currency_hint: str | None = None,
    currency_ambiguous: bool = False,
    max_per_field: int = 10,
) -> dict[str, list[FieldCandidate]]:
    """Generate multi-hypothesis candidates + explicit MISSING option for every receipt field."""
    tmap = rir.token_map()
    rows = rir.rows
    full_text = "\n".join(r.text for r in rows)
    if currency_hint is None:
        currency_hint, currency_ambiguous, _ = detect_currency(full_text)

    buckets: dict[str, list[FieldCandidate]] = {
        k: [] for k in (
            "vendor", "date", "time", "bill_no", "currency",
            "subtotal", "tax", "cgst", "sgst", "igst",
            "discount", "service_charge", "round_off",
            "grand_total", "tendered", "change", "refund", "tip",
        )
    }
    ctr = [0]

    def new_id(prefix: str) -> str:
        ctr[0] += 1
        return f"c.{prefix}.{ctr[0]}"

    def add_missing(fld: str, score: float = 0.10):
        buckets[fld].append(FieldCandidate(
            id=new_id(fld), field=fld, value=None, raw="", currency=currency_hint,
            provenance="missing", local_score=score, spatial_score=0.0, rule="explicit_missing",
        ))

    for fld in buckets:
        add_missing(fld, 0.15 if fld in ("subtotal", "tax", "cgst", "sgst", "igst", "discount", "service_charge", "round_off", "tendered", "change", "refund", "tip") else 0.05)

    # Currency candidate
    if currency_hint:
        buckets["currency"].append(FieldCandidate(
            id=new_id("currency"), field="currency", value=currency_hint, raw=currency_hint,
            currency=currency_hint, currency_ambiguous=currency_ambiguous,
            local_score=0.85 if not currency_ambiguous else 0.50, spatial_score=0.2,
            rule="symbol_or_iso_detect", locale_ambiguous=currency_ambiguous,
        ))

    def _row_and_next_amounts(
        idx: int,
        allow_bare_int: bool = False,
        anchor_re: re.Pattern[str] | None = None,
    ) -> list[tuple[Decimal, str, RIRRow, bool, float, bool, list[str], str]]:
        """Collect amounts from same row (preferring values to the RIGHT of the anchor keyword!) and next row."""
        res = []
        r = rows[idx]
        m_anc = anchor_re.search(r.text) if anchor_re is not None else None
        after_txt = r.text[m_anc.end():] if m_anc else ""
        # Also match `after_anchor` cleanly before scanning full row — AND preserve raw word match
        if m_anc and after_txt.strip():
            # Strip trailing punctuation cleanly and include any leading currency token
            right_r = RIRRow(r.id, r.page, r.row_index, r.token_ids, r.box_px, r.box_norm, after_txt, r.section)
            right_amts = _extract_amounts_in_row(right_r, currency_hint)
            if right_amts:
                for tok, val, neg, cc, amb, alts, rule in right_amts:
                    if not allow_bare_int and rule == "integer" and currency_hint not in ("IDR", "JPY", "KRW", "VND", "CLP"):
                        continue
                    res.append((val, tok, r, True, cc, amb, alts, rule))
                return res
        same_amts = _extract_amounts_in_row(r, currency_hint)
        for tok, val, neg, cc, amb, alts, rule in same_amts:
            if not allow_bare_int and rule == "integer" and currency_hint not in ("IDR", "JPY", "KRW", "VND", "CLP"):
                continue
            res.append((val, tok, r, True, cc, amb, alts, rule))
        # Also allow next row if same row had NO amount!
        if not same_amts and idx + 1 < len(rows):
            nr = rows[idx + 1]
            # Only jump to next row if reasonably close vertically & next row doesn't start a different label
            dy = nr.box_norm[1] - r.box_norm[3]
            if dy <= 0.08 and not re.search(r"\b(?:grand\s*total|sub[\s\-]*total|subtotal|tax|vat|gst|cash|change|visa|tip)\b", nr.text, re.I):
                for tok, val, neg, cc, amb, alts, rule in _extract_amounts_in_row(nr, currency_hint):
                    if not allow_bare_int and rule == "integer" and currency_hint not in ("IDR", "JPY", "KRW", "VND", "CLP"):
                        continue
                    res.append((val, tok, nr, False, cc, amb, alts, rule))
        return res

    # Track split taxes to offer a calculated combined tax candidate cleanly
    cgst_vals: list[tuple[Decimal, list[str]]] = []
    sgst_vals: list[tuple[Decimal, list[str]]] = []
    in_tax_summary = False

    for idx, r in enumerate(rows):
        txt = r.text.strip()
        low = txt.lower()
        y_mid = 0.5 * (r.box_norm[1] + r.box_norm[3])
        conf = _row_ocr_conf(r, tmap)
        rhs = _row_region_hashes(r, tmap)

        # ---- VENDOR ----
        if (y_mid < 0.30 or (y_mid > 0.72 and re.search(r"[A-Z]{4,}", txt))) and 2 <= len(txt) <= 55:
            alpha_ratio = sum(ch.isalpha() for ch in txt) / max(1, len(txt))
            if alpha_ratio >= 0.45 and not _VENDOR_BAD_RE.search(txt):
                clean_v = re.sub(r"^\s*welcome\s+to\s+", "", txt, flags=re.I).strip(" -:*#|")
                clean_v = re.sub(r"\s*tm\s*$", "", clean_v, flags=re.I).strip()
                if len(clean_v) >= 2 and not _VENDOR_BAD_RE.search(clean_v):
                    # Prefer top header lines strongly; small fallback bonus for brand lines in footer
                    pos_score = (1.15 - min(1.0, y_mid * 3.0)) if y_mid < 0.25 else 0.35
                    if idx == 0:
                        pos_score += 0.55 if len(clean_v) >= 5 else 0.35
                    elif idx == 1:
                        pos_score += 0.18
                    # Penalize generic slogans / short OCR debris ("CHEN", "ADD", "HOTELS&RESORTS")
                    if len(clean_v) <= 4 and idx == 0 and len(rows) > 1:
                        pos_score -= 0.45
                    if re.search(r"\b(?:hotels?\s*&\s*resorts?|customer|copy|original|thank|please|open|closed|dine\s*in|take\s*out|carry\s*out)\b", clean_v, re.I):
                        pos_score -= 0.65
                    # Bonus if next row looks like an address (reduced on idx>=1 if row 0 already produced a clean brand!)
                    if idx + 1 < len(rows) and re.search(r"\b(?:st|street|ave|road|rd|blvd|drive|dr|route|marg|lane|suite|hwy|\d{5,6})\b", rows[idx + 1].text, re.I):
                        has_r0_brand = any(c.row_ids and c.row_ids[0].endswith(".r0") and len(c.value or "") >= 5 for c in buckets["vendor"])
                        pos_score += 0.12 if (idx >= 1 and has_r0_brand) else 0.45
                    # Bonus if line matches uppercase brand style
                    if clean_v.upper() == clean_v and len(clean_v) >= 5:
                        pos_score += 0.15
                    buckets["vendor"].append(FieldCandidate(
                        id=new_id("vendor"), field="vendor", value=clean_v, raw=txt,
                        row_ids=[r.id], evidence_ids=list(r.token_ids), region_hashes=rhs,
                        in_expected_section=(r.section == "header"), ocr_score_mean=conf,
                        local_score=0.55 * conf + 0.35, spatial_score=pos_score,
                        rule="header_brand_v3" if y_mid < 0.30 else "footer_brand_fallback",
                    ))

        # ---- DATE & TIME ----
        dp = parse_date_candidate(txt, line_context=txt)
        if dp and dp.iso and dp.context_kind != "expiry":
            has_lbl = bool(re.search(r"\b(?:date|fecha|datum|tgl|tarikh|le|ordered)\b", low))
            sc_sp = 0.85 if has_lbl else (0.55 if y_mid < 0.55 else 0.30)
            if r.section in ("header", "metadata"):
                sc_sp += 0.25
            buckets["date"].append(FieldCandidate(
                id=new_id("date"), field="date", value=dp.iso, raw=dp.raw,
                row_ids=[r.id], evidence_ids=list(r.token_ids), region_hashes=rhs,
                anchor_label="date" if has_lbl else None, anchor_same_row=has_lbl,
                in_expected_section=(r.section in ("header", "metadata")),
                ocr_score_mean=conf, correction_cost=dp.correction_cost,
                locale_ambiguous=dp.ambiguous_dm, alternatives=list(dp.alternatives),
                local_score=0.70 * conf + 0.30, spatial_score=sc_sp, rule=dp.rule,
            ))
        tm = extract_time(txt)
        if tm and not re.search(r"\b(?:hours|open|uhr)\b", low):
            buckets["time"].append(FieldCandidate(
                id=new_id("time"), field="time", value=tm, raw=tm,
                row_ids=[r.id], evidence_ids=list(r.token_ids), region_hashes=rhs,
                ocr_score_mean=conf, local_score=0.6 * conf, spatial_score=0.4 if y_mid < 0.55 else 0.2,
                rule="time_extract",
            ))

        # ---- BILL / RECEIPT NO ----
        m_bn = re.search(r"\b(?:bill\s*no|inv(?:oice)?\s*no|rcpt\s*#|receipt\s*no|order\s*(?:id|number|#)|chk|check\s*#|albaran|sale\s*#)\s*[:.#]?\s*([A-Za-z0-9\-/]{2,20})\b", txt, re.I)
        if m_bn and not re.search(r"^\d{2,4}[-/]\d{2}[-/]\d{2,4}$", m_bn.group(1)):
            buckets["bill_no"].append(FieldCandidate(
                id=new_id("bill_no"), field="bill_no", value=m_bn.group(1), raw=m_bn.group(0),
                row_ids=[r.id], evidence_ids=list(r.token_ids), region_hashes=rhs,
                anchor_label="bill_no", anchor_same_row=True, ocr_score_mean=conf,
                local_score=0.7, spatial_score=0.5, rule="bill_no_anchor",
            ))

        # ---- MONETARY FIELDS ----
        if _TAX_SUMMARY_HDR_RE.search(low):
            in_tax_summary = True
            continue
        if _LOYALTY_RE.search(low):
            continue  # Never extract RegPrice / CardSav / Points Earned / New Balance as totals!

        # Grand Total (strong anchor first, then plain Total — never match table headers or tax summary tables!)
        if _TABLE_HDR_RE.search(low):
            continue
        if (not in_tax_summary) and _GRAND_TOTAL_STRONG_RE.search(low) and not _NOT_TOTAL_CTX_RE.search(low) and not _SUBTOTAL_RE.search(low):
            is_incl_tax = bool(re.search(r"\b(?:incl\.?|inc\.?|including)\s*(?:gst|vat|tax)\b", low))
            for val, tok, src_r, same_r, cc, amb, alts, rule in _row_and_next_amounts(idx, allow_bare_int=True, anchor_re=_GRAND_TOTAL_STRONG_RE):
                if val >= Decimal("0"):
                    buckets["grand_total"].append(FieldCandidate(
                        id=new_id("grand_total"), field="grand_total", value=str(val), raw=tok,
                        currency=currency_hint, currency_ambiguous=currency_ambiguous,
                        row_ids=[r.id] + ([src_r.id] if src_r.id != r.id else []),
                        evidence_ids=list(r.token_ids) + ([] if src_r.id == r.id else list(src_r.token_ids)),
                        region_hashes=_row_region_hashes(src_r, tmap),
                        anchor_label="grand_total_strong", anchor_same_row=same_r,
                        in_expected_section=(r.section in ("summary", "payment")),
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), correction_cost=cc,
                        locale_ambiguous=amb, alternatives=alts,
                        local_score=(1.60 if is_incl_tax else 1.45) if same_r else 1.15,
                        spatial_score=0.80 + (0.25 * y_mid), rule=rule,
                    ))
        elif (not in_tax_summary) and _TOTAL_PLAIN_RE.search(low) and not _SUBTOTAL_RE.search(low) and not _TAX_RE.search(low) and y_mid > 0.25:
            # Handle multi-column summary lines like "Total Saving 0.00 Total 66.15":
            # skip non-payable "Total Saving / Total Qty / Total Disc" and anchor ONLY on the payable Total!
            payable_matches = []
            for mm in re.finditer(r"(?:\b(?:t[o0]ta[l1]|sum[mn]e|jumlah|totale|saldo|salda)\b|^\s*amount\b)\s*[:=]?", r.text, re.I):
                tail_after = r.text[mm.end():]
                if _TOTAL_KW_NON_PAYABLE_FOLLOW_RE.match(tail_after):
                    continue
                payable_matches.append((mm, tail_after))
            if payable_matches and not (len(payable_matches) == 1 and _NOT_TOTAL_CTX_RE.search(low) and not re.search(r"\btotal\s+saving", low)):
                mm, tail_after = payable_matches[-1]
                # Bound strictly to amounts right after THIS payable Total token (never bleed left to "Saving 0.00"!)
                right_r = RIRRow(r.id, r.page, r.row_index, r.token_ids, r.box_px, r.box_norm, tail_after, r.section)
                r_amts = _extract_amounts_in_row(right_r, currency_hint)
                if r_amts:
                    cands_src = [(val, tok, r, True, cc, amb, alts, rule) for tok, val, neg, cc, amb, alts, rule in r_amts if (y_mid > 0.55 or rule != "integer" or currency_hint in ("IDR", "JPY", "KRW", "VND", "CLP"))]
                else:
                    cands_src = _row_and_next_amounts(idx, allow_bare_int=(y_mid > 0.55), anchor_re=re.compile(re.escape(mm.group(0)), re.I)) if not _NOT_TOTAL_CTX_RE.search(low) else []
                for val, tok, src_r, same_r, cc, amb, alts, rule in cands_src:
                    if val >= Decimal("0"):
                        is_amt_fb = bool(re.fullmatch(r"amount", mm.group(0).strip(" :="), re.I))
                        buckets["grand_total"].append(FieldCandidate(
                            id=new_id("grand_total"), field="grand_total", value=str(val), raw=tok,
                            currency=currency_hint, currency_ambiguous=currency_ambiguous,
                            row_ids=[r.id] + ([src_r.id] if src_r.id != r.id else []),
                            evidence_ids=list(r.token_ids) + ([] if src_r.id == r.id else list(src_r.token_ids)),
                            region_hashes=_row_region_hashes(src_r, tmap),
                            anchor_label="amount_fallback" if is_amt_fb else "total_plain", anchor_same_row=same_r,
                            in_expected_section=(r.section in ("summary", "payment")),
                            ocr_score_mean=_row_ocr_conf(src_r, tmap), correction_cost=cc,
                            locale_ambiguous=amb, alternatives=alts,
                            local_score=(0.82 if is_amt_fb else 1.18) if same_r else (0.65 if is_amt_fb else 0.92),
                            spatial_score=0.62 + (0.30 * y_mid), rule=rule,
                        ))

        # Subtotal (skip bare "taxable" inside multi-slab GST summary tables when subtotal exists elsewhere)
        if _SUBTOTAL_RE.search(low) and not (re.search(r"\btaxable\b", low) and re.search(r"\b(?:cgst|sgst|igst|hsn|sac|%)\b", low)):
            is_taxable_only = bool(re.search(r"\btaxable\b", low) and not re.search(r"\bsub[\s\-]*total|subtotal|net\s*total\b", low))
            for val, tok, src_r, same_r, cc, amb, alts, rule in _row_and_next_amounts(idx, allow_bare_int=True):
                if val >= Decimal("0"):
                    buckets["subtotal"].append(FieldCandidate(
                        id=new_id("subtotal"), field="subtotal", value=str(val), raw=tok,
                        currency=currency_hint, currency_ambiguous=currency_ambiguous,
                        row_ids=[r.id] + ([src_r.id] if src_r.id != r.id else []),
                        evidence_ids=list(r.token_ids) + ([] if src_r.id == r.id else list(src_r.token_ids)),
                        region_hashes=_row_region_hashes(src_r, tmap),
                        anchor_label="taxable_base" if is_taxable_only else "subtotal", anchor_same_row=same_r,
                        in_expected_section=(r.section in ("summary", "tax")),
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), correction_cost=cc,
                        locale_ambiguous=amb, alternatives=alts,
                        local_score=(0.85 if is_taxable_only else (1.30 if same_r else 1.05)),
                        spatial_score=0.60 + (0.15 * y_mid), rule=rule,
                    ))

        # Split GST: CGST / SGST / IGST
        if _CGST_RE.search(low):
            amts = _row_and_next_amounts(idx, allow_bare_int=True)
            if amts:
                val, tok, src_r, same_r, cc, amb, alts, rule = amts[-1]
                if val >= Decimal("0"):
                    ev = list(r.token_ids) + ([] if src_r.id == r.id else list(src_r.token_ids))
                    cgst_vals.append((val, ev))
                    buckets["cgst"].append(FieldCandidate(
                        id=new_id("cgst"), field="cgst", value=str(val), raw=tok,
                        currency=currency_hint, row_ids=[r.id], evidence_ids=ev,
                        region_hashes=_row_region_hashes(src_r, tmap), anchor_label="cgst",
                        anchor_same_row=same_r, in_expected_section=True,
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), correction_cost=cc,
                        local_score=1.30, spatial_score=0.70, rule=rule,
                    ))
        if _SGST_RE.search(low):
            amts = _row_and_next_amounts(idx, allow_bare_int=True)
            if amts:
                val, tok, src_r, same_r, cc, amb, alts, rule = amts[-1]
                if val >= Decimal("0"):
                    ev = list(r.token_ids) + ([] if src_r.id == r.id else list(src_r.token_ids))
                    sgst_vals.append((val, ev))
                    buckets["sgst"].append(FieldCandidate(
                        id=new_id("sgst"), field="sgst", value=str(val), raw=tok,
                        currency=currency_hint, row_ids=[r.id], evidence_ids=ev,
                        region_hashes=_row_region_hashes(src_r, tmap), anchor_label="sgst",
                        anchor_same_row=same_r, in_expected_section=True,
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), correction_cost=cc,
                        local_score=1.30, spatial_score=0.70, rule=rule,
                    ))
        if _IGST_RE.search(low):
            amts = _row_and_next_amounts(idx, allow_bare_int=True)
            if amts:
                val, tok, src_r, same_r, cc, amb, alts, rule = amts[-1]
                if val >= Decimal("0"):
                    buckets["igst"].append(FieldCandidate(
                        id=new_id("igst"), field="igst", value=str(val), raw=tok,
                        currency=currency_hint, row_ids=[r.id], evidence_ids=list(r.token_ids),
                        region_hashes=_row_region_hashes(src_r, tmap), anchor_label="igst",
                        anchor_same_row=same_r, in_expected_section=True,
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), correction_cost=cc,
                        local_score=1.30, spatial_score=0.70, rule=rule,
                    ))
        # General Tax (VAT / Sales Tax / Tax / HST / PST / TVA / IVA / MWST / PB1)
        elif _TAX_RE.search(low) and not _TAX_EXCLUDE_RE.search(low) and not _CGST_RE.search(low) and not _SGST_RE.search(low) and y_mid > 0.25:
            amts = _row_and_next_amounts(idx, allow_bare_int=True)
            if amts:
                val, tok, src_r, same_r, cc, amb, alts, rule = amts[-1]
                if val >= Decimal("0"):
                    buckets["tax"].append(FieldCandidate(
                        id=new_id("tax"), field="tax", value=str(val), raw=tok,
                        currency=currency_hint, currency_ambiguous=currency_ambiguous,
                        row_ids=[r.id] + ([src_r.id] if src_r.id != r.id else []),
                        evidence_ids=list(r.token_ids) + ([] if src_r.id == r.id else list(src_r.token_ids)),
                        region_hashes=_row_region_hashes(src_r, tmap), anchor_label="tax",
                        anchor_same_row=same_r, in_expected_section=(r.section in ("summary", "tax")),
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), correction_cost=cc,
                        locale_ambiguous=amb, alternatives=alts,
                        local_score=1.20 if same_r else 0.95, spatial_score=0.65, rule=rule,
                    ))

        # Service Charge
        if _SVC_CHARGE_RE.search(low):
            amts = _row_and_next_amounts(idx, allow_bare_int=True)
            if amts:
                val, tok, src_r, same_r, cc, amb, alts, rule = amts[-1]
                if val >= Decimal("0"):
                    buckets["service_charge"].append(FieldCandidate(
                        id=new_id("service_charge"), field="service_charge", value=str(val), raw=tok,
                        currency=currency_hint, row_ids=[r.id], evidence_ids=list(r.token_ids),
                        region_hashes=_row_region_hashes(src_r, tmap), anchor_label="service_charge",
                        anchor_same_row=same_r, in_expected_section=True,
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), local_score=1.15, spatial_score=0.6, rule=rule,
                    ))

        # Round Off
        if _ROUND_OFF_RE.search(low):
            amts = _row_and_next_amounts(idx, allow_bare_int=False)
            if amts:
                val, tok, src_r, same_r, cc, amb, alts, rule = amts[-1]
                if abs(val) <= Decimal("2.00"):
                    buckets["round_off"].append(FieldCandidate(
                        id=new_id("round_off"), field="round_off", value=str(val), raw=tok,
                        currency=currency_hint, row_ids=[r.id], evidence_ids=list(r.token_ids),
                        region_hashes=_row_region_hashes(src_r, tmap), anchor_label="round_off",
                        anchor_same_row=same_r, in_expected_section=True,
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), local_score=1.15, spatial_score=0.6, rule=rule,
                    ))

        # Basket Discount
        if _DISCOUNT_RE.search(low) and y_mid > 0.35:
            amts = _row_and_next_amounts(idx, allow_bare_int=False)
            if amts:
                val, tok, src_r, same_r, cc, amb, alts, rule = amts[-1]
                # Store signed negative discount contribution
                buckets["discount"].append(FieldCandidate(
                    id=new_id("discount"), field="discount", value=str(-abs(val)), raw=tok,
                    currency=currency_hint, row_ids=[r.id], evidence_ids=list(r.token_ids),
                    region_hashes=_row_region_hashes(src_r, tmap), anchor_label="discount",
                    anchor_same_row=same_r, in_expected_section=True,
                    ocr_score_mean=_row_ocr_conf(src_r, tmap), local_score=1.05, spatial_score=0.55, rule=rule,
                ))

        # Tip / Gratuity
        if _TIP_RE.search(low) and y_mid > 0.45:
            amts = _row_and_next_amounts(idx, allow_bare_int=False)
            if amts:
                val, tok, src_r, same_r, cc, amb, alts, rule = amts[-1]
                if val >= Decimal("0"):
                    buckets["tip"].append(FieldCandidate(
                        id=new_id("tip"), field="tip", value=str(val), raw=tok,
                        currency=currency_hint, row_ids=[r.id], evidence_ids=list(r.token_ids),
                        region_hashes=_row_region_hashes(src_r, tmap), anchor_label="tip",
                        anchor_same_row=same_r, in_expected_section=True,
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), local_score=1.0, spatial_score=0.5, rule=rule,
                    ))

        # Tender / Cash / Card payment (kept SEPARATE from grand_total, usable as lower-priority backup ONLY!)
        if _TENDER_RE.search(low) and y_mid > 0.40:
            amts = _row_and_next_amounts(idx, allow_bare_int=True)
            if amts:
                val, tok, src_r, same_r, cc, amb, alts, rule = amts[-1]
                if val > Decimal("0"):
                    buckets["tendered"].append(FieldCandidate(
                        id=new_id("tendered"), field="tendered", value=str(val), raw=tok,
                        currency=currency_hint, row_ids=[r.id], evidence_ids=list(r.token_ids),
                        region_hashes=_row_region_hashes(src_r, tmap), anchor_label="tender",
                        anchor_same_row=same_r, in_expected_section=True,
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), local_score=1.10, spatial_score=0.55, rule=rule,
                    ))
                    # Weak grand_total candidate ONLY for German "Bar: 98,50" when no explicit Total exists
                    if re.search(r"\bbar\s*:", low):
                        buckets["grand_total"].append(FieldCandidate(
                            id=new_id("grand_total"), field="grand_total", value=str(val), raw=tok,
                            currency=currency_hint, currency_ambiguous=currency_ambiguous,
                            row_ids=[r.id], evidence_ids=list(r.token_ids),
                            region_hashes=_row_region_hashes(src_r, tmap), anchor_label="bar_cash_due",
                            anchor_same_row=same_r, in_expected_section=True,
                            ocr_score_mean=_row_ocr_conf(src_r, tmap), correction_cost=0.1,
                            local_score=0.80, spatial_score=0.55, rule="de_bar_fallback",
                        ))
        elif _CARD_PAY_RE.search(low) and y_mid > 0.45 and not _NOT_TOTAL_CTX_RE.search(low):
            amts = _row_and_next_amounts(idx, allow_bare_int=False)
            if amts:
                val, tok, src_r, same_r, cc, amb, alts, rule = amts[-1]
                if val > Decimal("0"):
                    buckets["tendered"].append(FieldCandidate(
                        id=new_id("tendered"), field="tendered", value=str(val), raw=tok,
                        currency=currency_hint, row_ids=[r.id], evidence_ids=list(r.token_ids),
                        region_hashes=_row_region_hashes(src_r, tmap), anchor_label="card_payment",
                        anchor_same_row=same_r, in_expected_section=True,
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), local_score=0.95, spatial_score=0.5, rule=rule,
                    ))
                    # Card payment is a weaker backup for grand_total when no explicit total line is readable
                    buckets["grand_total"].append(FieldCandidate(
                        id=new_id("grand_total"), field="grand_total", value=str(val), raw=tok,
                        currency=currency_hint, currency_ambiguous=currency_ambiguous,
                        row_ids=[r.id], evidence_ids=list(r.token_ids),
                        region_hashes=_row_region_hashes(src_r, tmap), anchor_label="card_paid_backup",
                        anchor_same_row=same_r, in_expected_section=True,
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), correction_cost=0.15,
                        local_score=0.72, spatial_score=0.45, rule="card_paid_backup",
                    ))

        # Change
        if _CHANGE_RE.search(low) and y_mid > 0.45:
            amts = _row_and_next_amounts(idx, allow_bare_int=False)
            if amts:
                val, tok, src_r, same_r, cc, amb, alts, rule = amts[-1]
                if val >= Decimal("0"):
                    buckets["change"].append(FieldCandidate(
                        id=new_id("change"), field="change", value=str(val), raw=tok,
                        currency=currency_hint, row_ids=[r.id], evidence_ids=list(r.token_ids),
                        region_hashes=_row_region_hashes(src_r, tmap), anchor_label="change",
                        anchor_same_row=same_r, in_expected_section=True,
                        ocr_score_mean=_row_ocr_conf(src_r, tmap), local_score=1.1, spatial_score=0.55, rule=rule,
                    ))

        # Refund
        if _REFUND_RE.search(low):
            amts = _row_and_next_amounts(idx, allow_bare_int=True)
            if amts:
                val, tok, src_r, same_r, cc, amb, alts, rule = amts[-1]
                buckets["refund"].append(FieldCandidate(
                    id=new_id("refund"), field="refund", value=str(-abs(val)), raw=tok,
                    currency=currency_hint, row_ids=[r.id], evidence_ids=list(r.token_ids),
                    region_hashes=_row_region_hashes(src_r, tmap), anchor_label="refund",
                    anchor_same_row=same_r, in_expected_section=True,
                    ocr_score_mean=_row_ocr_conf(src_r, tmap), local_score=1.15, spatial_score=0.55, rule=rule,
                ))

        # Unanchored bottom-right decimal fallback for grand_total (e.g. Spanish ticket ending with "20.90\nGRACIAS")
        if (not in_tax_summary) and y_mid > 0.55 and r.section in ("summary", "payment", "footer", "items") and not _SUBTOTAL_RE.search(low) and not _TAX_RE.search(low) and not _CHANGE_RE.search(low) and not _TIP_RE.search(low):
            amts = _extract_amounts_in_row(r, currency_hint)
            if len(amts) == 1 and re.fullmatch(r"[₹$€£¥]?\s*\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})\s*[₹$€£¥]?", txt.strip()):
                tok, val, neg, cc, amb, alts, rule = amts[0]
                if val > Decimal("0") and not neg:
                    buckets["grand_total"].append(FieldCandidate(
                        id=new_id("grand_total"), field="grand_total", value=str(val), raw=tok,
                        currency=currency_hint, currency_ambiguous=currency_ambiguous,
                        row_ids=[r.id], evidence_ids=list(r.token_ids),
                        region_hashes=rhs, anchor_label=None, anchor_same_row=False,
                        in_expected_section=(r.section in ("summary", "payment")),
                        ocr_score_mean=conf, correction_cost=cc + 0.20,
                        locale_ambiguous=amb, alternatives=alts,
                        local_score=0.62, spatial_score=0.45 * y_mid, rule="unanchored_bottom_amount",
                    ))

    # Synthesize calculated total tax if CGST + SGST both present (marked provenance="calculated"!)
    if cgst_vals and sgst_vals:
        sum_tax = cgst_vals[0][0] + sgst_vals[0][0]
        ev = sorted(set(cgst_vals[0][1] + sgst_vals[0][1]))
        buckets["tax"].append(FieldCandidate(
            id=new_id("tax"), field="tax", value=str(sum_tax), raw=f"CGST+SGST={sum_tax}",
            currency=currency_hint, provenance="calculated",
            evidence_ids=ev, anchor_label="cgst_plus_sgst", anchor_same_row=True,
            in_expected_section=True, ocr_score_mean=0.90, local_score=1.35, spatial_score=0.70,
            rule="calculated_cgst_plus_sgst",
        ))

    # Demote post-payment "Total Due 0.00" remaining balance when a positive payable Total/Total Paid exists!
    pos_gt = [
        c for c in buckets["grand_total"]
        if c.value is not None and c.anchor_label in ("grand_total_strong", "total_plain") and Decimal(c.value) > Decimal("0")
    ]
    if pos_gt:
        for c in buckets["grand_total"]:
            if c.value is not None and Decimal(c.value) == Decimal("0") and c.anchor_label == "grand_total_strong":
                rtxt = " ".join(r.text for r in rows if r.id in c.row_ids)
                if re.search(r"\b(?:total\s*due|balance\s*due|amount\s*due|payment\s*due)\b", rtxt, re.I):
                    c.local_score = 0.25
                    c.spatial_score = 0.10
                    c.rule = "remaining_balance_zero"

    return {fld: _dedup_and_cap(cs, max_per_field) for fld, cs in buckets.items()}
