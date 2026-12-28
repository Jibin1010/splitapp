"""RC3 Phase C: Bounded ordered Dynamic-Programming / Beam sequence item decoder.

Proposes competing row hypotheses (single-line, split-merged-line, stacked-2-line,
wrapped continuation, qty×rate, weight/unit, discount, refund, deposit, SKU,
skip-non-item, unknown/partial) and selects the highest-scoring non-duplicating
ordered sequence under a deterministic CPU beam bound.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from .items_intl import LineItemV3, _extract_row_amounts, _is_sku_line
from .locale_money import currency_precision, parse_money_decimal
from .rir import ReceiptIR, RIRRow

# Multilingual summary / tax / payment / footer anchors (NEVER products!)
_HARD_SUMMARY_RE = re.compile(
    r"(?:\b(?:grand\s*total|sub[\s\-]*total|subtotale|subtotal|item\s*total|totale\s*euro|totale|total\s*due|"
    r"amount\s*due|payment\s*due|payment\s*total|balance\s*due|net\s*payable|total\s*payable|"
    r"total\s*ttc|total\s*ht|total\s*sales|importe\s*total|importe\s*cobrado|base\s*imp\.?|total\s*imp\.?|%\s*imp|contado|contante|contanti|"
    r"sconto|resto|efectivo|cambio|sum[mn]e|jumlah|endbetrag|gesamtbetrag|zahlbetrag|rückgeld|barzahlung|"
    r"especes|rendu|carte\s*bancaire|container\s*tend|discount\s*given|"
    r"total\s*saving|savings?|cardsav|card\s*sav|you\s*saved|reg\.?\s*price|regular\s*price|points?\s*earned|new\s*balance|"
    r"saldo|salda|heraf\s*moms|\bmoms\b|tilbage|mwst|m\.?w\.?s\.?t|must\s*\d|umsatz|umsat2|fuel\s*total|price\s*/?\s*(?:gal|l)|pricetl|"
    r"air\s*miles|consider\s*pts|gst\s*summary|gst\s*analysis|tax\s*summary|taxes?\s*analysis|vat\s*summary|"
    r"sales\s*tax|food\s*tax|liquor\s*tax|alcohol\s*tax|state\s*tax|local\s*tax|city\s*tax|county\s*tax|drink\s*tax|bev(?:erage)?\s*tax|"
    r"total\s*tax|total\s*gst|total\s*vat|\btax\s+\d|\bvat\s*\d|\btax\b\s*[:\d$€£₹]|\btax\s*$|\bcgst\b|\bsgst\b|\bigst\b|\bhst\b|\bpst\b|\btva\b|\biva\b|mwst|pb1|"
    r"service\s*ch[gy]|service\s*charge|round(?:ing|[\s\-]*off)?|cash\s*tender(?:ed)?|tendered?|change\s*due|"
    r"\bchange\b|\bcash\b|\bcredit\b|\bdebit\b|\bvisa\b|\bmastercard\b|\bamex\b|\bupi\b|paid\s*via|amount\s*paid|"
    r"tip|gratuity|trinkgeld|propina|pourboire|thank\s*you|visit\s*again|offnungszeit|opening\s*hours|"
    r"www\.|http|\.com\b|gstin|vat\s*reg|invoice\s*no|bill\s*no|receipt\s*no|table\s*#|order\s*id|cashier|server|"
    r"total\s*qty|total\s*items?|items?\s*count)\b|"
    r"^\s*(?:total|subtotal|tax|vat|gst|cash|change|card|due|bar|tip|netto|sconto|contante|amount|payment|saldo|salda|st|food|moms|tilbage)\b\s*:?\s*[\d₹$€£¥\-]?)",
    re.I,
)
_PRODUCT_WITH_TOTAL_WORD_RE = re.compile(
    r"(?:\b\d{8,14}\b|\btotal\s+(?:care|clean|protect|defense|plus|white|fresh|repair|control|relief|body|hair)\b)",
    re.I,
)
_TABLE_HEADER_RE = re.compile(
    r"\b(?:item|description|desc|article|articulo|producto|product)\b.*\b(?:qty|quantity|cant|menge|price|precio|rate|amt|amount|total|importe)\b",
    re.I,
)
_DISCOUNT_MOD_RE = re.compile(r"\b(?:coupon|ecoupon|mfr\.?|disc(?:ount)?|markdown|rabatt|sconto|promo|voucher)\b", re.I)
_REFUND_RE = re.compile(r"\b(?:refund|return(?:ed)?|void)\b", re.I)
_DEPOSIT_RE = re.compile(r"\b(?:deposit|dep0sit|crv|bottle\s*dep|env\.?\s*fee|bag\s*fee|eco\s*fee)\b", re.I)
_PACK_DESC_RE = re.compile(r"\b\d+\s*[x×]\s*\d+\s*(?:ml|cl|l|g|gm|kg|oz|fl)\b", re.I)
_WEIGHT_RATE_RE = re.compile(
    r"(\d+(?:[.,]\d{1,3})?)\s*(kg|g|gm|lb|lbs|oz|l|ltr)\s*(?:@|x|×|at)\s*[₹$€£¥]?\s*(\d+[.,]\d{1,3})(?:/(kg|g|gm|lb|l))?",
    re.I,
)
_QTY_AT_RE = re.compile(r"(?:^|\s)(\d{1,3}(?:[.,]\d{1,3})?)\s*@\s*[₹$€£¥]?\s*(\d+[.,]\d{1,2})\b")
_QTY_MUL_RE = re.compile(r"^\s*(\d{1,3})\s*[x×]\s+([A-Za-zÀ-ÿ].*?)$")
_SPLIT_ITEM_RE = re.compile(
    r"([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9/&'\-\s.]{2,}?)\s+(?:\d{8,14}\s+)?([₹$€£¥]?\d{1,5}[.,]\d{2})\s*(?:[FTNXABZ*]{1,2})?(?:\s+0)?(?=\s|$)",
)


def _is_hard_non_item(row: RIRRow) -> bool:
    txt = row.text.strip()
    low = txt.lower()
    if not txt:
        return True
    if _TABLE_HEADER_RE.search(low):
        return True
    if re.fullmatch(r"(?:qty|description|price|amount|rate|tax|subtotal|total|disc|net|gross|und|articulo|precio|\s)+", low):
        return True
    if row.section in ("header", "metadata", "footer", "payment"):
        if re.search(r"\d+\s*[@x×]\s*\d+[.,]\d{2}", low):
            return False
        if re.search(r"\b(?:pump|gal|unld|bronze|regular|diesel)\b", low) and re.search(r"\d+[.,]\d{2}", low):
            return False
        return True
    if _PRODUCT_WITH_TOTAL_WORD_RE.search(low) and not re.search(r"\b(?:sub[\s\-]*total|grand\s*total|amount\s*due|balance\s*due)\b", low):
        return False
    if _HARD_SUMMARY_RE.search(low) and not (_DISCOUNT_MOD_RE.search(low) or _REFUND_RE.search(low) or _DEPOSIT_RE.search(low)):
        return True
    if re.search(r"\b(?:tel|phone|fax|gstin|cif|nif|siret|abn|mev:|tvr\b|tsi\b|aid\b|appr|cashier|server|table|pax:|chk|tran#)\b", low):
        return True
    if re.fullmatch(r"[\d/\-.:\s]+(?:am|pm)?", low) and not re.search(r"\d+[.,]\d{2}$", low):
        return True
    # Weight-unit pricing continuation line (e.g. "0.71 lbs @ 0.79/lb" or "1.29 1bs @1.29 1b")
    if re.match(r"^\s*\d+[.,]\d+\s*(?:lbs?|1bs?|kg|oz|g|gm)\b", low):
        return True
    # Standalone "N EA M FOR" multi-buy modifier line
    if re.match(r"^\s*\d+[.,]\d+\s*(?:ea|each)\s+\d+\s*for\b", low):
        return True
    return False


def _clean_item_name(raw: str) -> str:
    s = re.sub(r"\s+", " ", raw).strip()
    s = re.sub(r"\s+\b\d{8,14}\b\s*", " ", s)
    s = re.sub(r"\s+[(\-]?[₹$€£¥]?\s*\d[\d.,]*\s*[-]?(?:\s+(?:[FTNXABZHPQ*]{1,2}|[0Oo]))?(?:\s+0)?\s*$", "", s).strip()
    s = re.sub(r"^\s*\d+(?:[.,]\d+)?\s*(?:x|×|@)\s*", "", s, flags=re.I).strip()
    s = re.sub(r"\s+\b[FTNXABZ]\b\s*$", "", s).strip()
    return s.strip("-:*|• ")


def _parse_weight_item(txt: str, amts: list[Any], currency_hint: str | None) -> tuple[Decimal, str, Decimal, Decimal, str] | None:
    m = _WEIGHT_RATE_RE.search(txt)
    if not m:
        return None
    q_mp = parse_money_decimal(m.group(1), allow_ocr_fix=False)
    r_mp = parse_money_decimal(m.group(3), currency_hint=currency_hint, allow_ocr_fix=True)
    if q_mp.value is None or r_mp.value is None:
        return None
    qty = q_mp.value
    unit = m.group(2).lower()
    rate_unit = (m.group(4) or unit).lower()
    rate = r_mp.value
    # Unit conversion: grams with per-kg rate (e.g. 750 g @ 4.80/kg -> 3.60!)
    qty_eff = qty
    if unit in ("g", "gm") and rate_unit == "kg":
        qty_eff = qty / Decimal("1000")
    elif unit in ("g", "gm") and m.group(4) is None and rate > Decimal("0") and amts:
        # Check if printed total matches /1000
        if abs((qty / Decimal("1000")) * rate - amts[-1][1]) <= Decimal("0.02"):
            qty_eff = qty / Decimal("1000")
    prec = currency_precision(currency_hint if currency_hint and not currency_hint.endswith("_AMBIG") else None)
    q_unit = Decimal(10) ** (-prec)
    ext = (qty_eff * rate).quantize(q_unit)
    prov = "derived_extended"
    if amts and amts[-1][1] != rate and abs(amts[-1][1] - ext) <= q_unit:
        ext = amts[-1][1]
        prov = "printed"
    return qty, unit, rate, ext, prov


@dataclass
class _SpanHypothesis:
    start: int
    end: int  # exclusive
    kind: str  # item | discount | skip | sku | desc_only
    items: list[LineItemV3] = field(default_factory=list)
    score: float = 0.0
    consumed_tokens: frozenset[str] = field(default_factory=frozenset)
    adjustment: dict[str, Any] | None = None
    reason: str = ""


@dataclass
class _BeamState:
    pos: int
    score: float
    items: tuple[LineItemV3, ...]
    adjustments: tuple[dict[str, Any], ...]
    consumed: frozenset[str]
    prev_kind: str


def _propose_spans_at(
    rows: list[RIRRow],
    i: int,
    rir: ReceiptIR,
    currency_hint: str | None,
    dominant_x_right: float | None,
) -> list[_SpanHypothesis]:
    """Generate competing local row interpretations at row index i."""
    tmap = rir.token_map()
    r = rows[i]
    txt = r.text.strip()
    low = txt.lower()
    hyps: list[_SpanHypothesis] = []

    # Option 0: Always permit skip (weakly negative on priced product rows, strongly positive on summaries/headers)
    if _is_hard_non_item(r):
        hyps.append(_SpanHypothesis(i, i + 1, "skip", score=2.2, reason="hard_non_item"))
        return hyps

    if _is_sku_line(txt):
        hyps.append(_SpanHypothesis(i, i + 1, "sku", score=1.1, consumed_tokens=frozenset(r.token_ids), reason="sku_line"))
        hyps.append(_SpanHypothesis(i, i + 1, "skip", score=0.2, reason="skip_sku"))
        return hyps

    amts = _extract_row_amounts(r, rir, currency_hint)
    extra_tf = None
    if amts and len(r.token_ids) >= 2:
        lt = tmap[r.token_ids[-1]].raw.strip()
        if re.fullmatch(r"[FTNXABZ*]{1,2}", lt) and amts[-1][0] != r.token_ids[-1]:
            extra_tf = lt

    # Check discount / coupon line
    if _DISCOUNT_MOD_RE.search(low) and amts and not re.search(r"\b(?:cardsav|reg\.?\s*price|you\s*saved)\b", low):
        val = -abs(amts[-1][1])
        hyps.append(_SpanHypothesis(
            i, i + 1, "discount", score=1.6,
            consumed_tokens=frozenset(r.token_ids),
            adjustment={"kind": "discount", "amount": str(val), "raw": txt, "evidence_ids": list(r.token_ids), "currency": currency_hint},
            reason="discount_line",
        ))
        return hyps

    has_alpha = bool(re.search(r"[A-Za-zÀ-ÿ\u0900-\u097F\u4E00-\u9FFF]{2,}", re.sub(r"\b(?:ea|pc|pcs|kg|gm|lb|oz|rs|rm|rp|usd|eur|gbp|cr|f|t|n|x|a|b|z)\b", "", low)))

    # Option 1: Single-line weighted item (750 g @ 4.80/kg or 0.750 kg @ 4.80/kg)
    wres = _parse_weight_item(txt, amts, currency_hint)
    if wres is not None:
        qty, unit, rate, ext, prov = wres
        desc = _clean_item_name(txt[: _WEIGHT_RATE_RE.search(txt).start()])
        if len(desc) >= 2:
            hyps.append(_SpanHypothesis(
                i, i + 1, "item", score=2.6,
                items=[LineItemV3(
                    row_id=f"dp_{i}", source_row_ids=[r.id], evidence_ids=list(r.token_ids),
                    raw_description=txt, name=desc, qty=qty, unit=unit,
                    price_basis="weighted", unit_price=rate, gross_amount=ext, net_amount=ext,
                    tax_ref=extra_tf, currency=currency_hint, direction="sale", provenance=prov,
                )],
                consumed_tokens=frozenset(r.token_ids), reason="weighted_item",
            ))

    # Option 2: Single-line priced item (also check column alignment bonus!)
    if amts and has_alpha:
        # Column alignment bonus
        col_bonus = 0.0
        if dominant_x_right is not None and abs(r.box_norm[2] - dominant_x_right) <= 0.12:
            col_bonus = 0.45

        qty_v = Decimal("1")
        unit_p: Decimal | None = None
        line_tot = amts[-1][1]
        neg = amts[-1][3]
        tf = extra_tf or amts[-1][4]
        prov = "inferred_default_qty"
        basis = "line_total"
        desc_src = txt
        math_bonus = 0.0

        m_at = _QTY_AT_RE.search(txt)
        m_mul = _QTY_MUL_RE.search(txt)
        if m_at and not _PACK_DESC_RE.search(txt):
            q_mp = parse_money_decimal(m_at.group(1))
            up_mp = parse_money_decimal(m_at.group(2), currency_hint=currency_hint)
            if q_mp.value is not None and up_mp.value is not None:
                qty_v, unit_p, prov, basis = q_mp.value, up_mp.value, "printed", "unit_price"
                line_tot = amts[-1][1] if (len(amts) >= 2 or amts[-1][1] != unit_p) else (qty_v * unit_p)
                if abs(qty_v * unit_p - line_tot) <= Decimal("0.02"):
                    math_bonus = 0.5
                desc_src = re.sub(r"\d+(?:[.,]\d+)?\s*@\s*[₹$€£¥]?\s*\d+[.,]\d{1,2}", "", desc_src)
        elif m_mul and not re.match(r"^\s*\d+\s*[x×]\s*\d+\s*(?:ml|cl|l|g|gm|kg|oz|fl)\b", txt, re.I):
            qty_v = Decimal(m_mul.group(1))
            prov = "printed"
            desc_src = m_mul.group(2)
            if len(amts) >= 2:
                unit_p, line_tot, basis = amts[0][1], amts[-1][1], "unit_price"
                if abs(qty_v * unit_p - line_tot) <= Decimal("0.02"):
                    math_bonus = 0.5
        elif re.match(r"^\s*(\d{1,3})\s*[x×]\s+(\d+\s*[x×]\s*\d+\s*(?:ml|cl|l|g|gm|kg|oz|fl)\b.*)$", txt, re.I):
            m_pk = re.match(r"^\s*(\d{1,3})\s*[x×]\s+(.+)$", txt, re.I)
            qty_v, desc_src, prov = Decimal(m_pk.group(1)), m_pk.group(2), "printed"
        elif not _PACK_DESC_RE.search(txt):
            # Separate pack description (e.g. "2 x 6 x 330ml 6.00") vs ordinary leading qty ("1 SALMOREJO 4,00")
            m_lq = re.match(r"^\s*(\d{1,2})\s+([A-Za-zÀ-ÿ].+)$", txt)
            if m_lq and not re.search(r"^\s*\d{2,}\s*(?:oz|ml|gm|g|pack|pk|l)\b", txt, re.I):
                qty_v, desc_src, prov = Decimal(m_lq.group(1)), m_lq.group(2), "printed"
            elif len(amts) >= 2:
                unit_p, line_tot, basis = amts[-2][1], amts[-1][1], "unit_price"
                if qty_v * unit_p != line_tot and unit_p > 0:
                    ratio = line_tot / unit_p
                    if ratio == int(ratio) and 1 < int(ratio) <= 99:
                        qty_v, prov, math_bonus = Decimal(int(ratio)), "derived_qty", 0.35

        desc = _clean_item_name(desc_src)
        if len(desc) >= 2 and not re.fullmatch(r"[\d\s./\-]+", desc):
            direction = "refund" if (neg or _REFUND_RE.search(desc)) else ("deposit" if _DEPOSIT_RE.search(desc) else "sale")
            signed_tot = -abs(line_tot) if direction == "refund" else line_tot
            hyps.append(_SpanHypothesis(
                i, i + 1, "item", score=1.8 + col_bonus + math_bonus,
                items=[LineItemV3(
                    row_id=f"dp_{i}", source_row_ids=[r.id], evidence_ids=list(r.token_ids),
                    raw_description=txt, name=desc, qty=qty_v, unit="each", price_basis=basis,
                    unit_price=unit_p, gross_amount=signed_tot, net_amount=signed_tot,
                    tax_ref=tf, currency=currency_hint, direction=direction, provenance=prov,
                )],
                consumed_tokens=frozenset(r.token_ids), reason="single_line_item",
            ))

        # Option 2b: Split accidentally merged tilted row with >=2 distinct priced products + barcode/tax flags!
        if len(amts) >= 2 and len(txt) >= 28 and re.search(r"\b\d{8,14}\b", txt):
            split_hits = []
            for mm in _SPLIT_ITEM_RE.finditer(txt):
                dn = _clean_item_name(mm.group(1))
                mp = parse_money_decimal(mm.group(2), currency_hint=currency_hint)
                if len(dn) >= 3 and mp.value is not None and mp.value > 0:
                    split_hits.append((dn, mp.value))
            if len(split_hits) >= 2:
                s_items = [
                    LineItemV3(
                        row_id=f"dp_{i}_{k}", source_row_ids=[r.id], evidence_ids=list(r.token_ids),
                        raw_description=dn, name=dn, qty=Decimal("1"), unit="each",
                        price_basis="line_total", gross_amount=val, net_amount=val,
                        currency=currency_hint, direction="deposit" if _DEPOSIT_RE.search(dn) else "sale",
                        provenance="split_merged_row",
                    )
                    for k, (dn, val) in enumerate(split_hits)
                ]
                hyps.append(_SpanHypothesis(
                    i, i + 1, "item", score=2.25 + col_bonus,
                    items=s_items, consumed_tokens=frozenset(r.token_ids), reason="split_merged_tilted_row",
                ))

    # Option 3: Stacked 2-line (row i = description, row i+1 = amount/qty-price only!)
    if has_alpha and not amts and i + 1 < len(rows):
        nr = rows[i + 1]
        if not _is_hard_non_item(nr):
            n_low = nr.text.strip().lower()
            n_has_alpha = bool(re.search(r"[A-Za-zÀ-ÿ]{3,}", re.sub(r"\b(?:ea|pc|pcs|kg|gm|lb|oz|rs|rm|rp|usd|eur|gbp|cr|f|t|n|x|a|b|z)\b", "", n_low)))
            n_amts = _extract_row_amounts(nr, rir, currency_hint)
            if n_amts and not n_has_alpha:
                desc = _clean_item_name(txt)
                line_tot = n_amts[-1][1]
                neg = n_amts[-1][3]
                unit_p = n_amts[-2][1] if len(n_amts) >= 2 else None
                direction = "refund" if (neg or _REFUND_RE.search(desc)) else ("deposit" if _DEPOSIT_RE.search(desc) else "sale")
                signed_tot = -abs(line_tot) if direction == "refund" else line_tot
                hyps.append(_SpanHypothesis(
                    i, i + 2, "item", score=2.15,
                    items=[LineItemV3(
                        row_id=f"dp_{i}", source_row_ids=[r.id, nr.id],
                        evidence_ids=list(r.token_ids) + list(nr.token_ids),
                        raw_description=txt, name=desc, qty=Decimal("1"), unit="each",
                        price_basis="unit_price" if unit_p is not None else "line_total",
                        unit_price=unit_p, gross_amount=signed_tot, net_amount=signed_tot,
                        tax_ref=n_amts[-1][4], currency=currency_hint, direction=direction,
                        provenance="stacked_2line",
                    )],
                    consumed_tokens=frozenset(r.token_ids) | frozenset(nr.token_ids),
                    reason="stacked_2line_item",
                ))
            # Option 3b: Weighted on line i+1 (e.g. "Bananas\n0.750 kg @ 4.80/kg 3.60")
            nw = _parse_weight_item(nr.text, n_amts, currency_hint)
            if nw is not None:
                qty, unit, rate, ext, prov = nw
                desc = _clean_item_name(txt)
                hyps.append(_SpanHypothesis(
                    i, i + 2, "item", score=2.55,
                    items=[LineItemV3(
                        row_id=f"dp_{i}", source_row_ids=[r.id, nr.id],
                        evidence_ids=list(r.token_ids) + list(nr.token_ids),
                        raw_description=txt, name=desc, qty=qty, unit=unit,
                        price_basis="weighted", unit_price=rate, gross_amount=ext, net_amount=ext,
                        currency=currency_hint, direction="sale", provenance=prov,
                    )],
                    consumed_tokens=frozenset(r.token_ids) | frozenset(nr.token_ids),
                    reason="stacked_weighted_item",
                ))

    # Option 4: Price-before-description on consecutive rows (row i = amount only, row i+1 = description!)
    if amts and not has_alpha and i + 1 < len(rows):
        nr = rows[i + 1]
        if not _is_hard_non_item(nr):
            n_amts = _extract_row_amounts(nr, rir, currency_hint)
            if not n_amts and re.search(r"[A-Za-zÀ-ÿ]{3,}", nr.text):
                desc = _clean_item_name(nr.text)
                line_tot = amts[-1][1]
                neg = amts[-1][3]
                direction = "refund" if (neg or _REFUND_RE.search(desc)) else "sale"
                hyps.append(_SpanHypothesis(
                    i, i + 2, "item", score=1.7,
                    items=[LineItemV3(
                        row_id=f"dp_{i}", source_row_ids=[r.id, nr.id],
                        evidence_ids=list(r.token_ids) + list(nr.token_ids),
                        raw_description=nr.text, name=desc, qty=Decimal("1"), unit="each",
                        price_basis="line_total", gross_amount=-abs(line_tot) if direction == "refund" else line_tot,
                        net_amount=-abs(line_tot) if direction == "refund" else line_tot,
                        currency=currency_hint, direction=direction, provenance="price_before_desc",
                    )],
                    consumed_tokens=frozenset(r.token_ids) | frozenset(nr.token_ids),
                    reason="price_before_desc",
                ))

    # Always keep explicit skip alternative (negative if row has strong price+alpha so genuine products survive!)
    skip_sc = 0.05 if (amts and has_alpha) else 0.65
    hyps.append(_SpanHypothesis(i, i + 1, "skip", score=skip_sc, reason="skip_or_continuation"))
    return hyps


def decode_items_dp(
    rir: ReceiptIR,
    currency_hint: str | None = None,
    beam_width: int = 6,
) -> tuple[list[LineItemV3], list[dict[str, Any]], dict[str, Any]]:
    """Bounded deterministic beam/DP sequence decoder over ordered RIR rows.

    Guarantees:
      - Zero double consumption of any token across competing hypotheses
      - No deleting rows to force arithmetic balance
      - Deterministic ordering & tie-breaks independent of dict order or clock
      - Exhaustive when total hypotheses <= beam_width
    """
    rows = rir.rows
    if not rows:
        return [], [], {"beam_width": beam_width, "pruned_states": 0, "dominant_x_right": None}

    # Estimate item-region end (strictly ignoring product lines with "TOTAL" + barcode/product word!)
    end_idx = len(rows)
    seen_item_price = False
    for idx, r in enumerate(rows):
        low = r.text.lower()
        y_mid = 0.5 * (r.box_norm[1] + r.box_norm[3])
        if re.search(r"\d+[.,]\d{2}|\b\d{1,3}(?:[.,]\d{3})+\b", low) and y_mid > 0.16 and not _is_hard_non_item(r):
            seen_item_price = True
        if seen_item_price and y_mid > 0.25 and not _PRODUCT_WITH_TOTAL_WORD_RE.search(low):
            if re.search(r"\b(?:grand\s*total|sub[\s\-]*total|subtotale|subtotal|item\s*total|amount\s*due|payment\s*due|balance\s*due|net\s*payable|total\s*ttc|total\s*sales|importe\s*total|importe\s*cobrado|sum[mn]e|jumlah|gst\s*summary|gst\s*analysis|taxes?\s*analysis|vat\s*summary)\b", low):
                end_idx = idx
                break
            if re.fullmatch(r"\s*(?:total|totale|bar|efectivo|cash|visa|mastercard)\s*:?\s*", low):
                end_idx = idx
                break

    # Estimate dominant price-column right edge from non-header numeric rows
    dominant_x: float | None = None
    if rir.columns:
        best_c = max(rir.columns, key=lambda c: (c.token_count, c.x_max_norm))
        dominant_x = best_c.x_max_norm

    # Forward beam DP over positions 0..end_idx
    states_by_pos: dict[int, list[_BeamState]] = {
        0: [_BeamState(pos=0, score=0.0, items=(), adjustments=(), consumed=frozenset(), prev_kind="start")]
    }
    pruned = 0
    for i in range(end_idx):
        cur_states = states_by_pos.pop(i, [])
        if not cur_states:
            continue
        cur_states.sort(key=lambda s: (-round(s.score, 6), -len(s.items), s.prev_kind))
        if len(cur_states) > beam_width:
            pruned += len(cur_states) - beam_width
            cur_states = cur_states[:beam_width]

        hyps = _propose_spans_at(rows[:end_idx], i, rir, currency_hint, dominant_x)
        for st in cur_states:
            for h in hyps:
                # Non-duplication invariant: skip if ANY token already consumed
                if h.consumed_tokens and (st.consumed & h.consumed_tokens):
                    continue
                # Sequence transition bonus: consecutive items encourage consistent item regions
                trans_bonus = 0.25 if (st.prev_kind == "item" and h.kind == "item") else 0.0
                # Discount bonus immediately after an item
                if st.prev_kind == "item" and h.kind == "discount":
                    trans_bonus += 0.30
                nxt = _BeamState(
                    pos=h.end,
                    score=st.score + h.score + trans_bonus,
                    items=st.items + tuple(h.items),
                    adjustments=st.adjustments + ((h.adjustment,) if h.adjustment else ()),
                    consumed=st.consumed | h.consumed_tokens,
                    prev_kind=h.kind,
                )
                states_by_pos.setdefault(h.end, []).append(nxt)

    final_states = states_by_pos.get(end_idx) or []
    if not final_states:
        return [], [], {"beam_width": beam_width, "pruned_states": pruned, "dominant_x_right": dominant_x, "end_idx": end_idx}

    final_states.sort(key=lambda s: (-round(s.score, 6), -len(s.items)))
    best = final_states[0]
    # Renumber row_ids cleanly in document order
    out_items = []
    for idx, it in enumerate(best.items):
        it.row_id = f"item_{idx}"
        out_items.append(it)
    return out_items, list(best.adjustments), {
        "beam_width": beam_width,
        "pruned_states": pruned,
        "dominant_x_right": dominant_x,
        "end_idx": end_idx,
        "best_dp_score": round(best.score, 4),
        "candidates_at_end": len(final_states),
    }
