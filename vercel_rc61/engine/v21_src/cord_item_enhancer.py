"""Step 4: Left-Quantity / Indonesian & Asian Receipt Item Extractor (e.g. CORD-v2 style).

Handles common receipt item layouts where quantity appears BEFORE the item name:
  - "1  Nasi Goreng   25.000"
  - "2x Es Teh Manis  12,000"
  - "3  Croissant @18.000  54.000"
Only used when verified accounting improves math balance or item sum match (zero risk to Indian GST / SROIE).
"""
from __future__ import annotations

import re
from typing import Any

from accounting_verifier import verify_receipt
from labels_v2 import parse_money_paise

_STOP_ITEM_RE = re.compile(
    r"\b(total|sub\s*total|subtotal|subttl|ttl|dpp|ppn|pb1|tax|vat|gst|cgst|sgst|disc|discount|service|svc|cash|change|kembali|tunai|paid|card|debit|credit|visa|master|rounding|round|items?|qty|tel|phone|date\s*:|time|cashier|thank|welcome)\b",
    re.I,
)


def extract_left_qty_items(tokens: list[dict[str, Any]], base_result: dict[str, Any]) -> dict[str, Any] | None:
    if not tokens:
        return None
    by_row: dict[int, list[dict[str, Any]]] = {}
    for t in tokens:
        by_row.setdefault(int(t["row_idx"]), []).append(t)
    row_keys = sorted(by_row.keys())

    # Stop scanning items once summary section begins
    summary_y = 0.99
    for k in row_keys:
        rl = " ".join(x["text"].lower() for x in by_row[k])
        if by_row[k][0]["y0"] > 0.28 and re.search(r"^(?:sub\s*total|subtotal|subttl|total|ttl|grand\s*total|net\s*pay|amount\s*due|dpp|pb1|ppn|tax|service|cash|tunai)\b", rl):
            summary_y = min(summary_y, by_row[k][0]["y0"])

    items: list[dict[str, Any]] = []
    for k in row_keys:
        row = sorted(by_row[k], key=lambda x: x["x0"])
        if row[0]["y0"] >= summary_y - 0.004:
            break
        rl = " ".join(x["text"] for x in row)
        if _STOP_ITEM_RE.search(rl):
            continue
        # Rightmost money token (ignoring trailing single-letter tax flags)
        price_pos = len(row) - 1
        if price_pos >= 1 and re.fullmatch(r"[A-Z]{1,2}", row[price_pos]["text"].strip()) and parse_money_paise(row[price_pos - 1]["text"]) is not None:
            price_pos -= 1
        lt = parse_money_paise(row[price_pos]["text"])
        if lt is None or lt <= 0 or not re.search(r"[.,]\d{2,3}$", row[price_pos]["text"].strip()):
            continue

        # Left-quantity pattern: "1", "2x", "3 X" at start of row
        start_pos = 0
        qty = 1
        first = row[0]["text"].strip()
        mq = re.fullmatch(r"(\d{1,3})\s*[xX]?", first)
        if mq and 1 <= int(mq.group(1)) <= 99:
            qty = int(mq.group(1))
            start_pos = 1
            if start_pos < price_pos and re.fullmatch(r"[xX×]", row[start_pos]["text"].strip()):
                start_pos += 1
        # Collect name tokens between start_pos and price_pos (skip trailing @unit_price)
        end_pos = price_pos
        unit_p = lt // qty if (qty > 1 and lt % qty == 0) else lt
        if end_pos - 1 >= start_pos:
            maybe_up = parse_money_paise(row[end_pos - 1]["text"].lstrip("@"))
            if maybe_up is not None and maybe_up > 0 and abs(qty * maybe_up - lt) <= 2:
                unit_p = maybe_up
                end_pos -= 1
                if end_pos - 1 >= start_pos and row[end_pos - 1]["text"].strip() in ("@", "x", "X", "×"):
                    end_pos -= 1
        name_toks = [x["text"] for x in row[start_pos:end_pos] if re.search(r"[A-Za-z]", x["text"])]
        if not name_toks:
            continue
        name = " ".join(name_toks).strip(" .-*•|#")
        if len(name) < 2:
            continue
        items.append({
            "name": name,
            "quantity": qty,
            "unit_price_paise": unit_p,
            "total_paise": lt,
            "math_ok": abs(qty * unit_p - lt) <= 2,
        })

    if not items:
        return None
    cand = dict(base_result)
    cand["items"] = items
    ver = verify_receipt(cand)
    cand.update(ver)
    # Only accept if it achieves full math balance OR strictly matches subtotal!
    if ver["math_balanced"]:
        cand["source_decoder"] = "left_qty_indonesian_items"
        return cand
    sub = cand.get("subtotal_paise")
    if sub is not None and abs(ver["items_sum_paise"] - int(sub)) <= 2 and not base_result.get("math_balanced"):
        cand["source_decoder"] = "left_qty_indonesian_items"
        return cand
    return None
