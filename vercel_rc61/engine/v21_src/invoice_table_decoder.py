"""Step 3: Column-Header-Aware A4 Business Invoice Table Decoder.

Associates every line-item and summary value with its horizontal column heading
([No., Description, Qty, UM, Net price, Net worth, VAT [%], VAT, Gross worth]),
cleanly separating side-by-side Seller / Client header blocks.
"""
from __future__ import annotations

import re
from typing import Any

from accounting_verifier import verify_receipt
from labels_v2 import parse_money_paise


def looks_like_a4_invoice(tokens: list[dict[str, Any]]) -> bool:
    if not tokens:
        return False
    joined = " ".join(t["text"].lower() for t in tokens[:120])
    hits = 0
    for pat in (
        r"\binvoice\s*no",
        r"\bseller\s*:?",
        r"\bclient\s*:?",
        r"\bnet\s*worth\b",
        r"\bgross\s*worth\b",
        r"\bvat\s*\[?%?\]?",
        r"\biban\b",
        r"\bdate\s*of\s*issue",
    ):
        if re.search(pat, joined):
            hits += 1
    return hits >= 3


def _group_rows(tokens: list[dict[str, Any]]) -> tuple[list[int], dict[int, list[dict[str, Any]]]]:
    by_row: dict[int, list[dict[str, Any]]] = {}
    for t in tokens:
        by_row.setdefault(int(t["row_idx"]), []).append(t)
    keys = sorted(by_row.keys())
    for k in keys:
        by_row[k].sort(key=lambda x: x["x0"])
    return keys, by_row


def _parse_money_list(row: list[dict[str, Any]]) -> list[tuple[float, int, str]]:
    """Parse money values on a row while preserving their x-center and grouping space-split thousands."""
    out: list[tuple[float, int, str]] = []
    i = 0
    while i < len(row):
        txt = row[i]["text"].strip()
        if txt in ("$", "€", "£", "₹", "Rs.", "RM"):
            i += 1
            continue
        # Join space-split thousands like "48" + "801,10" or "2" + "155,98"
        if i + 1 < len(row) and re.fullmatch(r"\d{1,3}", txt) and re.fullmatch(r"\d{3}(?:[.,]\d{2})?", row[i + 1]["text"].strip()):
            comb = txt + row[i + 1]["text"].strip()
            p = parse_money_paise(comb)
            if p is not None:
                cx = 0.5 * (row[i]["x0"] + row[i + 1]["x1"])
                out.append((cx, p, comb))
                i += 2
                continue
        if "%" in txt:
            i += 1
            continue
        p = parse_money_paise(txt)
        if p is not None and re.search(r"[.,]\d{2}$", txt):
            cx = 0.5 * (row[i]["x0"] + row[i]["x1"])
            out.append((cx, p, txt))
        i += 1
    return out


def decode_a4_invoice(tokens: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not looks_like_a4_invoice(tokens):
        return None
    row_keys, by_row = _group_rows(tokens)

    # 1. Invoice No & Date of Issue
    bill_no: str | None = None
    date: str | None = None
    date_re = re.compile(r"(?<!\d)(\d{1,2}[/\-.]\d{1,2}[/\-.](?:20\d{2}|19\d{2}|\d{2})|(?:20\d{2}|19\d{2})[/\-.]\d{1,2}[/\-.]\d{1,2})(?!\d)")
    for k in row_keys[:12]:
        r_str = " ".join(x["text"] for x in by_row[k])
        if bill_no is None:
            m = re.search(r"invoice\s*no\.?\s*[:#]?\s*([A-Z0-9\-]{4,})", r_str, re.I)
            if m:
                bill_no = m.group(1)
        if date is None:
            md = date_re.search(r_str)
            if md:
                date = md.group(1)

    # 2. Side-by-side Seller block (never mix with Client column!)
    seller_x: float | None = None
    client_x: float | None = None
    seller_row: int | None = None
    for k in row_keys[:18]:
        for t in by_row[k]:
            tl = t["text"].lower().strip(":.")
            if tl == "seller" and seller_x is None:
                seller_x = t["x0"]
                seller_row = k
            elif tl == "client" and client_x is None:
                client_x = t["x0"]
    vendor: str | None = None
    if seller_x is not None and seller_row is not None:
        # Determine horizontal boundary separating Seller from Client
        if client_x is not None and client_x > seller_x:
            x_min, x_max = max(0.0, seller_x - 0.05), 0.5 * (seller_x + client_x) + 0.04
        elif client_x is not None and client_x < seller_x:
            x_min, x_max = 0.5 * (client_x + seller_x) - 0.02, 1.0
        else:
            x_min, x_max = max(0.0, seller_x - 0.05), min(1.0, seller_x + 0.45)
        for k in row_keys:
            if k <= seller_row:
                continue
            cand = [t["text"] for t in by_row[k] if x_min <= t["x0"] <= x_max and not re.search(r"^(tax\s*id|iban|vat|items|no\.)$", t["text"], re.I)]
            if cand:
                txt = " ".join(cand).strip(" .,:;")
                if len(txt) >= 3 and not re.search(r"tax\s*id|iban", txt, re.I):
                    vendor = txt
                    break

    # 3. Locate Summary Table ("Net worth | VAT | Gross worth" -> "Total")
    summary_header_row: int | None = None
    col_net_x: float | None = None
    col_vat_x: float | None = None
    col_gross_x: float | None = None
    for k in row_keys:
        r_low = " ".join(x["text"].lower() for x in by_row[k])
        if ("net" in r_low or "worth" in r_low) and "gross" in r_low:
            # Summary header (not item header which also contains Description/Qty/UM)
            if not re.search(r"\b(description|desc|item|qty|um)\b", r_low):
                summary_header_row = k
                for t in by_row[k]:
                    tl = t["text"].lower()
                    cx = 0.5 * (t["x0"] + t["x1"])
                    if "net" in tl:
                        col_net_x = cx
                    elif "vat" in tl and "%" not in tl:
                        col_vat_x = cx
                    elif "gross" in tl:
                        col_gross_x = cx
                break

    subtotal_p: int | None = None
    tax_p: int | None = None
    grand_p: int | None = None
    for k in row_keys:
        if summary_header_row is not None and k <= summary_header_row:
            continue
        r_low = " ".join(x["text"].lower() for x in by_row[k])
        if re.search(r"\btotal\b", r_low) and not re.search(r"sub[\s\-]*total|taxable", r_low):
            mvals = _parse_money_list(by_row[k])
            if not mvals:
                continue
            if len(mvals) >= 3:
                # Assign by column heading x-centers when available, else standard [net, vat, gross] order
                if col_gross_x is not None and col_net_x is not None:
                    subtotal_p = min(mvals, key=lambda mv: abs(mv[0] - col_net_x))[1]
                    grand_p = min(mvals, key=lambda mv: abs(mv[0] - col_gross_x))[1]
                    if col_vat_x is not None:
                        tax_p = min(mvals, key=lambda mv: abs(mv[0] - col_vat_x))[1]
                else:
                    subtotal_p, tax_p, grand_p = mvals[-3][1], mvals[-2][1], mvals[-1][1]
            elif len(mvals) == 2:
                subtotal_p, grand_p = mvals[0][1], mvals[1][1]
            else:
                grand_p = mvals[-1][1]
            if grand_p is not None:
                break

    # 4. Item Table Header & Line Items
    item_hdr_row: int | None = None
    item_gross_x: float | None = None
    item_net_x: float | None = None
    item_desc_max_x: float = 0.48
    for k in row_keys:
        r_low = " ".join(x["text"].lower() for x in by_row[k])
        if re.search(r"\b(description|desc)\b", r_low) and re.search(r"\b(qty|worth|price|net|gross)\b", r_low):
            item_hdr_row = k
            for t in by_row[k]:
                tl = t["text"].lower()
                cx = 0.5 * (t["x0"] + t["x1"])
                if "qty" in tl or tl == "um":
                    item_desc_max_x = min(item_desc_max_x, t["x0"])
                if "net" in tl and "price" not in tl:
                    item_net_x = cx
                if "gross" in tl:
                    item_gross_x = cx
            break

    items: list[dict[str, Any]] = []
    if item_hdr_row is not None:
        end_row = summary_header_row if summary_header_row is not None else 10**9
        pending_desc: list[str] = []
        for k in row_keys:
            if k <= item_hdr_row or k >= end_row:
                continue
            r_toks = by_row[k]
            r_low = " ".join(x["text"].lower() for x in r_toks)
            if re.search(r"\bsummary\b|\btotal\b", r_low):
                break
            mvals = _parse_money_list(r_toks)
            desc_parts = [x["text"] for x in r_toks if x["x0"] < item_desc_max_x and not re.fullmatch(r"\d+\.?", x["text"])]
            if desc_parts:
                pending_desc.extend(desc_parts)
            if mvals:
                # Prefer net worth per line so items_sum == subtotal_paise and subtotal + tax == grand_total (SplitLedger schema!)
                if item_net_x is not None:
                    lt = min(mvals, key=lambda mv: abs(mv[0] - item_net_x))[1]
                elif item_gross_x is not None:
                    lt = min(mvals, key=lambda mv: abs(mv[0] - item_gross_x))[1]
                else:
                    lt = mvals[-1][1]
                name = " ".join(pending_desc).strip(" .,:;")
                pending_desc = []
                if name and lt > 0:
                    # Also try matching qty left of net price
                    qty = 1
                    for x in r_toks:
                        if item_desc_max_x - 0.02 <= x["x0"] <= 0.60:
                            qp = parse_money_paise(x["text"])
                            if qp is not None and qp >= 100 and qp % 100 == 0 and qp // 100 <= 200:
                                qty = qp // 100
                                break
                    unit_p = lt // qty if (qty > 1 and lt % qty == 0) else lt
                    items.append({
                        "name": name,
                        "quantity": qty,
                        "unit_price_paise": unit_p,
                        "total_paise": lt,
                        "math_ok": qty * unit_p == lt,
                    })

    # Reconcile item sum vs gross/net summary
    if grand_p is not None and subtotal_p is not None and tax_p is None and grand_p >= subtotal_p:
        tax_p = grand_p - subtotal_p

    res: dict[str, Any] = {
        "vendor": vendor,
        "date": date,
        "bill_no": bill_no,
        "items": items,
        "subtotal_paise": subtotal_p,
        "cgst_paise": None,
        "sgst_paise": None,
        "tax_paise": tax_p,
        "discount_paise": None,
        "service_charge_paise": None,
        "round_off_paise": None,
        "grand_total_paise": grand_p,
        "confidence": 0.90 if (grand_p is not None and subtotal_p is not None) else (0.72 if grand_p is not None else 0.0),
        "source_decoder": "a4_invoice_table_decoder",
    }
    res.update(verify_receipt(res))
    return res
