"""International retail line-item reconstruction (Section 8 — addresses #1 audit failure family ITEMS=37/99)."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from .locale_money import currency_precision, parse_money_decimal
from .rir import ReceiptIR, RIRRow


@dataclass
class LineItemV3:
    row_id: str
    source_row_ids: list[str]
    evidence_ids: list[str]
    raw_description: str
    name: str
    product_code: str | None = None
    qty: Decimal = Decimal("1")
    unit: str = "each"
    price_basis: str = "line_total"  # line_total | unit_price | weighted | derived
    unit_price: Decimal | None = None
    gross_amount: Decimal | None = None
    net_amount: Decimal | None = None
    linked_adjustments: list[dict[str, Any]] = field(default_factory=list)
    tax_ref: str | None = None
    currency: str | None = None
    direction: str = "sale"  # sale | refund | deposit | fee | discount
    row_status: str = "parsed"  # parsed | partial | review
    provenance: str = "printed"  # printed | inferred_default_qty | derived_extended

    def to_dict(self) -> dict[str, Any]:
        return {
            "row_id": self.row_id,
            "source_row_ids": self.source_row_ids,
            "evidence_ids": self.evidence_ids,
            "raw_description": self.raw_description,
            "name": self.name,
            "product_code": self.product_code,
            "qty": str(self.qty),
            "unit": self.unit,
            "price_basis": self.price_basis,
            "unit_price": str(self.unit_price) if self.unit_price is not None else None,
            "gross_amount": str(self.gross_amount) if self.gross_amount is not None else None,
            "net_amount": str(self.net_amount) if self.net_amount is not None else None,
            "linked_adjustments": self.linked_adjustments,
            "tax_ref": self.tax_ref,
            "currency": self.currency,
            "direction": self.direction,
            "row_status": self.row_status,
            "provenance": self.provenance,
        }


_NON_ITEM_RE = re.compile(
    r"\b(?:grand\s*total|sub[\s\-]*total|subtotal|amount\s*due|payment\s*due|balance\s*due|"
    r"balance|net\s*payable|total\s*payable|total\s*ttc|total\s*ht|total\s*due|"
    r"total\s*qty|total\s*items|items\s*count|item\s*count|number\s*of\s*items|"
    r"sales\s*tax|tax\s*total|\btax\b|\bvat\b|\bcgst\b|\bsgst\b|\bigst\b|\bhst\b|\bpst\b|\btva\b|\biva\b|mwst|pb1|"
    r"service\s*ch[gy]|service\s*charge|round[\s\-]*off|rounding|cash\s*round|"
    r"cash\s*tender|tendered|change\s*due|\bchange\b|amount\s*paid|\bpaid\b|paid\s*via|"
    r"visa|mastercard|amex|debit|credit\s*card|card\s*auth|auth\s*code|approval|appr#|"
    r"tip|gratuity|trinkgeld|propina|pourboire|"
    r"reg\.?\s*price|regular\s*price|cardsav|card\s*sav|you\s*saved|savings|loyalty|points\s*earned|new\s*balance|"
    r"total\s+saving|gst\s+analysis|consider\s+pts|offnungszeit|opening\s+hours|"
    r"saldo|salda|heraf\s*moms|\bmoms\b|tilbage|mwst|must\s*\d|umsatz|umsat2|fuel\s*total|price\s*/?\s*(?:gal|l)|pricetl|\bpayment\b|"
    r"air\s*miles|rewards?|thank\s*you|visit\s*again|invoice\s*no|bill\s*no|receipt\s*no|"
    r"gst\s*no|gstin|vat\s*reg|order\s*id|order\s*number|tran\s*seq|check\s*#|chk\s*\d|"
    r"tel\s*:|phone\s*:|fax\s*:|www\.|http|\.com\b|store\s*#|table\s*#?)\b",
    re.I,
)
_STANDALONE_TOTAL_RE = re.compile(r"^\s*(?:total|summe|jumlah|bar|efectivo|cash|card|due)\s*:?\s*[\d$€£₹]", re.I)
_DISCOUNT_LINE_RE = re.compile(r"\b(?:coupon|ecoupon|mfr\.?|discount|disc\b|markdown|off\b|promo|voucher)\b", re.I)
_REFUND_LINE_RE = re.compile(r"\b(?:refund|return|void|returned)\b", re.I)
_DEPOSIT_LINE_RE = re.compile(r"\b(?:deposit|crv|bottle\s*dep|env\.?\s*fee|bag\s*fee|eco\s*fee)\b", re.I)
_PRICE_TOKEN_RE = re.compile(
    r"(?:^|\s)([(\-]?\s*(?:[₹$€£¥]|rs\.?|rm|rp\.?|usd|eur|gbp|inr)?\s*\d{1,3}(?:[.,\s']\d{3})*(?:[.,]\d{1,3})?|\d{1,6}[.,]\d{2})(?:\s*[-])?(?:\s+[FTNXABZHPQ*]{1,2})?(?=\s|$)",
    re.I,
)


def _is_money_like(tok: str, currency_hint: str | None) -> bool:
    s = tok.strip()
    if not s:
        return False
    # Reject bare dates, times, phones, zip codes, card digits
    if re.search(r"[:/]", s):
        return False
    if re.fullmatch(r"\d{4,}", re.sub(r"[^0-9]", "", s)) and ("." not in s and "," not in s):
        # Allow integer prices only when currency is zero-decimal (IDR/JPY/KRW) or explicitly prefixed
        if not (currency_hint in ("IDR", "JPY", "KRW", "VND", "CLP") or re.search(r"[₹$€£¥]|rp|rs|rm", s, re.I)):
            return False
    if not re.search(r"[.,]\d{1,3}$", s.rstrip("-)* FTNXABZHPQOftnxabzhpqo")) and currency_hint not in ("IDR", "JPY", "KRW", "VND", "CLP"):
        return False
    mp = parse_money_decimal(s, currency_hint=currency_hint, allow_ocr_fix=True)
    return mp.value is not None and abs(mp.value) < Decimal("1000000")


def _extract_row_amounts(row: RIRRow, rir: ReceiptIR, currency_hint: str | None) -> list[tuple[str, Decimal, str, bool, str | None, str]]:
    """Return list of (token_id, value, raw, neg, tax_flag, rule) sorted left-to-right."""
    tmap = rir.token_map()
    out: list[tuple[str, Decimal, str, bool, str | None, str]] = []
    # Check individual tokens first (preserves exact token IDs!)
    for tid in row.token_ids:
        t = tmap[tid]
        txt = t.raw.strip()
        if not re.search(r"\d", txt):
            continue
        # Handle inline trailing tax flag inside token ("10.00 F", "0.68 X") or OCR'd circle-O ("0.05 0")
        txt_norm = re.sub(r"(\d[.,]\d{2})\s+[0Oo]\s*$", r"\1 O", txt)
        if _is_money_like(txt_norm, currency_hint):
            mp = parse_money_decimal(txt_norm, currency_hint=currency_hint, allow_ocr_fix=True)
            if mp.value is not None:
                out.append((tid, mp.value, txt, mp.printed_negative, mp.trailing_tax_flag, mp.rule))
                continue
        # Also scan embedded trailing price inside a fused token like "1 SALMOREJO 4,00" or "PEACH ... 0.68 X"
        m_end = re.search(r"(\(?[−\-]?\s*(?:[₹$€£¥]|usd|eur|gbp|rs\.?|rp\.?|rm)?\s*\d[\d.,]*\s*[-]?(?:\s+(?:[FTNXABZHPQ*]{1,2}|[0Oo]))?)\s*$", txt, re.I)
        if m_end:
            cand_s = re.sub(r"(\d[.,]\d{2})\s+[0Oo]\s*$", r"\1 O", m_end.group(1))
            if _is_money_like(cand_s, currency_hint):
                mp = parse_money_decimal(cand_s, currency_hint=currency_hint, allow_ocr_fix=True)
                if mp.value is not None:
                    out.append((tid, mp.value, m_end.group(1).strip(), mp.printed_negative, mp.trailing_tax_flag, mp.rule))
    return out


def _clean_desc(text: str) -> str:
    s = re.sub(r"\s+", " ", text).strip()
    # Strip trailing tax letters and price fragments
    s = re.sub(r"\s+[(\-]?[₹$€£¥]?\s*\d[\d.,]*\s*[-]?(?:\s+(?:[FTNXABZHPQ*]{1,2}|[0Oo]))?\s*$", "", s).strip()
    s = re.sub(r"^\s*\d+(?:[.,]\d+)?\s*(?:x|×|@)\s*", "", s, flags=re.I).strip()
    return s.strip("-:*|• ")


def _is_header_or_meta_row(row: RIRRow) -> bool:
    low = row.text.lower()
    if row.section in ("header", "metadata", "footer", "payment"):
        # Allow item rows that mistakenly landed in metadata if they have explicit qty x price or @ pattern
        if re.search(r"\d+\s*[@x×]\s*\d+[.,]\d{2}", low):
            return False
        if re.search(r"\b(?:pump|gal|unld|bronze|regular|diesel)\b", low) and re.search(r"\d+[.,]\d{2}", low):
            return False
        return True
    if row.section == "summary" and re.search(r"\b(?:total|subtotal|sub[\s\-]*total|amount\s*due|balance|payable|summe|jumlah|tax|vat|gst|tip|cash|change|card|visa)\b", low):
        return True
    if row.section == "tax" and re.search(r"\b(?:tax|vat|gst|cgst|sgst|igst|hst|pst|tva|iva|mwst|service\s*ch)\b", low):
        return True
    return False


def _is_pure_qty_price_line(text: str) -> bool:
    low = text.strip().lower()
    return bool(re.fullmatch(
        r"(?:\d+(?:[.,]\d{1,3})?\s*(?:kg|g|gm|lb|oz|l|ltr|ea|pc|pcs)?\s*(?:x|×|@|at)\s*[₹$€£¥]?\s*\d[\d.,]*(?:/[a-z]+)?\s*(?:[₹$€£¥]?\s*\d[\d.,]*\s*[ftnxabz*]?)?)|"
        r"(?:[₹$€£¥]?\s*\d[\d.,]*\s*(?:[ftnxabzhpq*]|\s+[ftnxabzhpq*])?)",
        low,
    ))


def _is_sku_line(text: str) -> bool:
    s = text.strip()
    return bool(re.fullmatch(r"(?:sku|item|upc|plu)?\s*[:#]?\s*\d{4,14}", s, re.I))


def extract_items_intl(rir: ReceiptIR, currency_hint: str | None = None) -> tuple[list[LineItemV3], list[dict[str, Any]]]:
    """Reconstruct international retail line items + standalone basket adjustments."""
    items: list[LineItemV3] = []
    basket_adjustments: list[dict[str, Any]] = []
    tmap = rir.token_map()
    rows = rir.rows
    if not rows:
        return items, basket_adjustments

    # Identify the primary item boundary stop (first strong summary/total/payment row after header)
    item_end_idx = len(rows)
    seen_any_price = False
    for idx, r in enumerate(rows):
        low = r.text.lower()
        y_mid = 0.5 * (r.box_norm[1] + r.box_norm[3])
        if re.search(r"\d+[.,]\d{2}|\b\d{1,3}(?:[.,]\d{3})+\b", low) and y_mid > 0.18:
            seen_any_price = True
        if seen_any_price and y_mid > 0.25 and (
            re.search(r"\b(?:grand\s*total|sub[\s\-]*total|subtotal|amount\s*due|payment\s*due|balance\s*due|net\s*payable|total\s*ttc|importe\s*total|summe|jumlah)\b", low)
            or (re.fullmatch(r"\s*(?:total|bar|efectivo|cash|visa|mastercard)\s*:?\s*", low))
            or re.match(r"^\s*(?:\d{1,2}:\d{2}\s*(?:am|pm)?\s+)?(?:total|summe|jumlah)\s*:?\s*[\d$€£₹]", low)
            or re.search(r"\b(?:taxes\s*analysis|vat\s*summary|tax\s*summary|gst\s*summary)\b", low)
        ):
            item_end_idx = idx
            break

    # Walk physical rows up to item_end_idx (handling stacked 2-line, wrapped desc, @, x, weighted, trailing tax flag, refunds, coupons)
    pending_desc_row: RIRRow | None = None
    pending_sku: str | None = None
    i = 0
    while i < item_end_idx:
        r = rows[i]
        txt = r.text.strip()
        low = txt.lower()
        if not txt:
            i += 1
            continue

        # Hard skip of table header row ("Item Qty Price Amount", "QTY DESC AMOUNT")
        if re.search(r"\b(?:item|description|desc|article|artikel|producto)\b", low) and re.search(r"\b(?:qty|quantity|cant|menge|price|rate|amount|total|preis|importe)\b", low):
            pending_desc_row = None
            i += 1
            continue
        if re.fullmatch(r"(?:qty|description|price|amount|rate|tax|subtotal|total|disc|net|gross|\s)+", low):
            pending_desc_row = None
            i += 1
            continue

        # Skip pure header/address/metadata/footer rows
        if _is_header_or_meta_row(r) and not re.search(r"\b(?:coupon|ecoupon|disc|refund|deposit|crv)\b", low):
            i += 1
            continue

        # Skip explicit summary/loyalty/tax/savings lines (never treat CardSav / RegPrice / Tax as sale items!)
        if (_NON_ITEM_RE.search(low) or _STANDALONE_TOTAL_RE.match(low)) and not (
            _DISCOUNT_LINE_RE.search(low) or _REFUND_LINE_RE.search(low) or _DEPOSIT_LINE_RE.search(low)
        ):
            # Also exclude "Points Earned", "New Balance", "RegPrice", "CardSav"
            if re.search(r"\b(?:reg\.?\s*price|cardsav|card\s*sav|points\s*earned|new\s*balance|loyalty|you\s*saved)\b", low):
                i += 1
                continue
            # If it's a tax line like "Tax 2.32" or "CGST@2.5% 16.50", stop item region if past 35% height
            if r.box_norm[1] > 0.35 and re.search(r"\b(?:subtotal|sub[\s\-]*total|tax|vat|cgst|sgst|igst|service\s*ch[gy])\b", low):
                break
            i += 1
            continue

        # SKU/barcode line belongs to previous or next item
        if _is_sku_line(txt):
            if items and items[-1].product_code is None and (r.row_index - rir.row_map()[items[-1].source_row_ids[-1]].row_index) <= 2:
                items[-1].product_code = re.sub(r"[^0-9]", "", txt)
                items[-1].source_row_ids.append(r.id)
                items[-1].evidence_ids.extend(r.token_ids)
            else:
                pending_sku = re.sub(r"[^0-9]", "", txt)
            i += 1
            continue

        # Skip lines that are clearly opening hours / dates / phone / receipt metadata
        if re.search(r"\b(?:tel|phone|fax|gstin|cif|nif|siret|abn|mev:|tvr\b|tsi\b|aid\b|appr|cashier|server|table|pax:|chk|tran#)\b", low):
            i += 1
            continue
        if re.fullmatch(r"[\d/\-.:\s]+(?:am|pm)?", low) and not re.search(r"\d+[.,]\d{2}$", low):
            i += 1
            continue

        # Handle discount / coupon lines (e.g., "Mfr. eCoupon 1.00-", "Open $ Disc 1.15-")
        if _DISCOUNT_LINE_RE.search(low) and not re.search(r"\b(?:cardsav|regprice|reg\s*price|you\s*saved)\b", low):
            amts = _extract_row_amounts(r, rir, currency_hint)
            if amts:
                tid, val, raw_m, neg, tf, rule = amts[-1]
                signed = -abs(val)
                # Attach to immediately preceding item if inline negative or small coupon, else basket adjustment
                if items and (r.box_norm[0] > 0.04 or re.search(r"coupon|disc|off|markdown", low)):
                    # Check if standalone basket coupon vs item discount
                    if re.search(r"open\s*\$?\s*disc|basket|order\s*disc|cart\s*disc", low):
                        basket_adjustments.append({
                            "kind": "basket_discount", "amount": str(signed), "raw": txt,
                            "evidence_ids": r.token_ids, "currency": currency_hint,
                        })
                    else:
                        # Record as item adjustment — preserve gross/net explicitly!
                        prev = items[-1]
                        prev.linked_adjustments.append({
                            "kind": "item_discount", "amount": str(signed), "raw": txt,
                            "evidence_ids": r.token_ids,
                        })
                        if prev.gross_amount is not None:
                            prev.net_amount = prev.gross_amount + signed
                        prev.source_row_ids.append(r.id)
                        prev.evidence_ids.extend(r.token_ids)
                else:
                    basket_adjustments.append({
                        "kind": "basket_discount", "amount": str(signed), "raw": txt,
                        "evidence_ids": r.token_ids, "currency": currency_hint,
                    })
                i += 1
                continue

        # Look for weighted pattern: "0.750 kg @ 4.80/kg" or "0.750 kg x 4.80"
        m_wt = re.search(
            r"(\d+[.,]\d{1,3})\s*(kg|g|gm|lb|lbs|oz|l|ltr)\s*(?:@|x|×|at)\s*[₹$€£¥]?\s*(\d+[.,]\d{1,3})(?:/[a-z]+)?",
            txt, re.I,
        )
        # Look for qty@price or qty x price: "4@2.50 NV CASHEW ROASTED 10.00 F" or "4 x Schnitzel Kalb 14,80 59.20"
        m_at = re.search(r"(?:^|\s)(\d{1,3}(?:[.,]\d{1,3})?)\s*@\s*[₹$€£¥]?\s*(\d+[.,]\d{1,2})\b", txt)
        m_mul = re.search(r"^\s*(\d{1,3})\s*[x×]\s+([A-Za-zÀ-ÿ].*?)$", txt)

        amts = _extract_row_amounts(r, rir, currency_hint)
        # Pick trailing tax flag if a separate 1-char token sits right after the amount ("10.00" "F")
        extra_tf = None
        if amts and len(r.token_ids) >= 2:
            last_t = tmap[r.token_ids[-1]].raw.strip()
            if re.fullmatch(r"[FTNABZ*]{1,2}", last_t) and amts[-1][0] != r.token_ids[-1]:
                extra_tf = last_t

        if m_wt:
            qty_mp = parse_money_decimal(m_wt.group(1), allow_ocr_fix=False)
            up_mp = parse_money_decimal(m_wt.group(3), currency_hint=currency_hint, allow_ocr_fix=True)
            qty_v = qty_mp.value or Decimal("1")
            up_v = up_mp.value
            unit_v = m_wt.group(2).lower()
            line_tot = None
            prov = "printed"
            if amts and amts[-1][1] != up_v:
                line_tot = amts[-1][1]
            elif up_v is not None:
                line_tot = (qty_v * up_v).quantize(Decimal(10) ** (-currency_precision(currency_hint)))
                prov = "derived_extended"
            desc = pending_desc_row.text if pending_desc_row else _clean_desc(txt[:m_wt.start()])
            src_rows = ([pending_desc_row.id] if pending_desc_row else []) + [r.id]
            ev_ids = (list(pending_desc_row.token_ids) if pending_desc_row else []) + list(r.token_ids)
            if desc and line_tot is not None:
                items.append(LineItemV3(
                    row_id=f"item_{len(items)}", source_row_ids=src_rows, evidence_ids=ev_ids,
                    raw_description=desc, name=desc, product_code=pending_sku,
                    qty=qty_v, unit=unit_v, price_basis="weighted", unit_price=up_v,
                    gross_amount=line_tot, net_amount=line_tot, tax_ref=extra_tf,
                    currency=currency_hint, direction="sale", provenance=prov,
                ))
                pending_desc_row = None
                pending_sku = None
                i += 1
                continue

        if amts:
            # Determine if this row is purely numeric/qty-price continuing a pending description row (stacked 2-line!)
            has_alpha_desc = bool(re.search(r"[A-Za-zÀ-ÿ\u0900-\u097F\u4E00-\u9FFF]{2,}", re.sub(r"\b(?:ea|pc|pcs|kg|gm|lb|oz|rs|rm|rp|usd|eur|gbp|cr|f|t|n|a|b|z)\b", "", low)))
            if not has_alpha_desc and pending_desc_row is not None and (r.row_index - pending_desc_row.row_index) <= 2:
                # Merge stacked description + price line!
                desc = _clean_desc(pending_desc_row.text)
                if len(amts) >= 3:
                    # "3  180.00  540.00" or check first integer token on row for qty
                    qty_v = Decimal("1")
                    q_m = re.match(r"^\s*(\d{1,3})\s+", txt)
                    if q_m:
                        qty_v = Decimal(q_m.group(1))
                    unit_p, line_tot = amts[-2][1], amts[-1][1]
                elif len(amts) == 2:
                    qty_v = Decimal("1")
                    q_m = re.match(r"^\s*(\d{1,3})\s+", txt)
                    if q_m and amts[0][1] != Decimal(q_m.group(1)):
                        qty_v = Decimal(q_m.group(1))
                    unit_p, line_tot = amts[0][1], amts[-1][1]
                else:
                    qty_v = Decimal("1")
                    unit_p = None
                    line_tot = amts[-1][1]
                tf = extra_tf or amts[-1][4]
                neg = amts[-1][3]
                is_ref = neg or bool(_REFUND_LINE_RE.search(desc))
                is_dep = bool(_DEPOSIT_LINE_RE.search(desc))
                direction = "refund" if is_ref else ("deposit" if is_dep else "sale")
                signed_tot = -abs(line_tot) if is_ref else line_tot
                items.append(LineItemV3(
                    row_id=f"item_{len(items)}",
                    source_row_ids=[pending_desc_row.id, r.id],
                    evidence_ids=list(pending_desc_row.token_ids) + list(r.token_ids),
                    raw_description=pending_desc_row.text,
                    name=desc or pending_desc_row.text,
                    product_code=pending_sku,
                    qty=qty_v, unit="each",
                    price_basis="unit_price" if unit_p is not None else "line_total",
                    unit_price=unit_p, gross_amount=signed_tot, net_amount=signed_tot,
                    tax_ref=tf, currency=currency_hint, direction=direction,
                    provenance="printed" if qty_v != Decimal("1") or unit_p is not None else "inferred_default_qty",
                ))
                pending_desc_row = None
                pending_sku = None
                i += 1
                continue

            if has_alpha_desc:
                # Single-row item! Handle qty@price, qty x item, "Item 3 180.00 540.00", "1 SALMOREJO 4,00", fuel "Pump..."
                qty_v = Decimal("1")
                unit_p: Decimal | None = None
                line_tot = amts[-1][1]
                tf = extra_tf or amts[-1][4]
                neg = amts[-1][3]
                prov = "inferred_default_qty"
                basis = "line_total"
                desc_src = txt

                if m_at:
                    qty_mp = parse_money_decimal(m_at.group(1))
                    up_mp = parse_money_decimal(m_at.group(2), currency_hint=currency_hint)
                    if qty_mp.value is not None and up_mp.value is not None:
                        qty_v = qty_mp.value
                        unit_p = up_mp.value
                        prov = "printed"
                        basis = "unit_price"
                        # Prefer extended amount (last amount != unit_p)
                        if len(amts) >= 2 or (amts[-1][1] != unit_p):
                            line_tot = amts[-1][1]
                        else:
                            line_tot = qty_v * unit_p
                        desc_src = re.sub(r"\d+(?:[.,]\d+)?\s*@\s*[₹$€£¥]?\s*\d+[.,]\d{1,2}", "", desc_src)
                elif m_mul:
                    qty_v = Decimal(m_mul.group(1))
                    prov = "printed"
                    desc_src = m_mul.group(2)
                    if len(amts) >= 2:
                        unit_p = amts[0][1]
                        line_tot = amts[-1][1]
                        basis = "unit_price"
                else:
                    # Leading qty: "1 HAM&EGG BURRITO 9.99" or "2 Chicken Biriyani 180.00 360.00"
                    m_lq = re.match(r"^\s*(\d{1,2})\s+([A-Za-zÀ-ÿ].+)$", txt)
                    if m_lq and not re.search(r"^\s*\d{2,}\s*(?:oz|ml|gm|g|pack|pk)\b", txt, re.I):
                        qty_v = Decimal(m_lq.group(1))
                        desc_src = m_lq.group(2)
                        prov = "printed"
                    # Inline qty between name and price: "Chicken Biriyani  3  180.00  540.00"
                    elif len(amts) >= 2:
                        unit_p = amts[-2][1]
                        line_tot = amts[-1][1]
                        basis = "unit_price"
                        m_iq = re.search(r"\b(\d{1,2})\s+" + re.escape(amts[-2][2][:3]), txt)
                        if m_iq:
                            qty_v = Decimal(m_iq.group(1))
                            prov = "printed"

                desc = _clean_desc(desc_src)
                if len(desc) >= 2:
                    is_ref = neg or bool(_REFUND_LINE_RE.search(desc))
                    is_dep = bool(_DEPOSIT_LINE_RE.search(desc))
                    direction = "refund" if is_ref else ("deposit" if is_dep else "sale")
                    signed_tot = -abs(line_tot) if is_ref else line_tot
                    # Never silently deduplicate repeated identical products!
                    items.append(LineItemV3(
                        row_id=f"item_{len(items)}",
                        source_row_ids=[r.id],
                        evidence_ids=list(r.token_ids),
                        raw_description=txt,
                        name=desc,
                        product_code=pending_sku,
                        qty=qty_v, unit="each", price_basis=basis,
                        unit_price=unit_p, gross_amount=signed_tot, net_amount=signed_tot,
                        tax_ref=tf, currency=currency_hint, direction=direction,
                        provenance=prov,
                    ))
                    pending_desc_row = None
                    pending_sku = None
                    i += 1
                    continue

        # No price on this row: save as potential stacked description row (if alpha & inside item zone)
        if re.search(r"[A-Za-zÀ-ÿ\u0900-\u097F\u4E00-\u9FFF]{3,}", txt) and r.box_norm[1] >= 0.14:
            if pending_desc_row is not None and (r.row_index - pending_desc_row.row_index) == 1 and len(pending_desc_row.text) < 40:
                # Could be wrapped description — keep the most informative/latest line unless clearly short
                if re.search(r"\b(?:pump|gal|reg|unld|bronze)\b", low):
                    pending_desc_row = r
                else:
                    pending_desc_row = r
            else:
                pending_desc_row = r
        i += 1

    return items, basket_adjustments
