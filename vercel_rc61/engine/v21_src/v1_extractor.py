"""11/10 Local OCR + Neural 2D Layout Student + Constrained Accounting Reconciler."""
from __future__ import annotations

import os
import re
import time
from typing import Any

import cv2
import numpy as np
import onnxruntime as ort
from rapidocr_onnxruntime import RapidOCR

from v1_labels import (
    ID2LABEL,
    LABEL2ID,
    LABELS,
    extract_features,
    is_negative_money,
    parse_money_paise,
    split_token_boxes,
)
from preprocess import preprocess_variants

ROOT = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.path.join(ROOT, "local_model")


def _softmax(x: np.ndarray) -> np.ndarray:
    e = np.exp(x - x.max(axis=-1, keepdims=True))
    return e / e.sum(axis=-1, keepdims=True)


class NeuralReceiptEngine:
    def __init__(self, model_dir: str = MODEL_DIR):
        det = os.path.join(model_dir, "ch_PP-OCRv4_det_infer.onnx")
        rec = os.path.join(model_dir, "ch_PP-OCRv4_rec_infer.onnx")
        cls = os.path.join(model_dir, "ch_ppocr_mobile_v2.0_cls_infer.onnx")
        student = os.path.join(model_dir, "layout_student_int8.onnx")

        self.ocr = RapidOCR(det_model_path=det, rec_model_path=rec, cls_model_path=cls)
        self.student = ort.InferenceSession(student, providers=["CPUExecutionProvider"])
        self.total_model_mb = sum(
            os.path.getsize(p) / (1024 * 1024) for p in (det, rec, cls, student) if os.path.exists(p)
        )

    def predict_probs(self, tokens: list[dict[str, Any]]) -> np.ndarray:
        if not tokens:
            return np.zeros((0, len(LABELS)), dtype=np.float32)
        cids, feats = extract_features(tokens)
        logits = self.student.run(
            ["logits"],
            {"char_ids": cids[None, :, :], "num_feats": feats[None, :, :]},
        )[0][0]
        return _softmax(logits)

    def decode_tokens(self, tokens: list[dict[str, Any]], probs: np.ndarray) -> dict[str, Any]:
        if not tokens:
            return {
                "vendor": None, "date": None, "bill_no": None, "items": [],
                "subtotal_paise": None, "cgst_paise": None, "sgst_paise": None,
                "tax_paise": None, "discount_paise": None, "service_charge_paise": None,
                "round_off_paise": None, "grand_total_paise": None,
                "items_sum_paise": 0, "math_balanced": False, "confidence": 0.0,
            }

        pred_ids = probs.argmax(axis=-1)
        # Group tokens back into row order
        by_row: dict[int, list[int]] = {}
        for i, t in enumerate(tokens):
            by_row.setdefault(int(t["row_idx"]), []).append(i)
        row_keys = sorted(by_row.keys())

        # Helper: highest-probability money token for a given field
        non_gt_row_re = re.compile(
            r"\b(cash|change|kembali|tunai|tender|paid|items?\s*count|sub[\s\-]*total|gstin|phone|tel|date|round(?:ing)?|points|totalpoints|discount|disc|excl)\b",
            re.I,
        )

        def _is_non_gt_row(row_low: str, tok_text: str) -> bool:
            if non_gt_row_re.search(row_low):
                return True
            # Reject "Total Qty: 4" (bare int count), NOT "TOTAL (QTY 2.00) 60.000" (explicit money total!)
            if re.search(r"\bqty\b", row_low, re.I) and not re.search(r"[.,]\d{2,3}$", tok_text.strip()):
                return True
            # Reject pure tax rows like "Tax 10% 142,358" / "PB1 10%" / creased "CGS1@2.5 Total 16.50"
            if re.search(r"\b(cgs[t1il]|sgs[t1il]|igst)\b", row_low, re.I) and not re.search(r"\bgrand\s*total\b", row_low, re.I):
                return True
            if re.search(r"\b(tax|gst|vat|sst|pb1)\b", row_low, re.I) and not re.search(r"\btotal\b|\bgrand\b|\bincl\b", row_low, re.I):
                return True
            return False

        def best_money(label_name: str, require_after_mid: bool = True) -> tuple[int | None, float, int]:
            lid = LABEL2ID[label_name]
            best = (-1.0, None, -1)
            for i, t in enumerate(tokens):
                if require_after_mid and t["y0"] < 0.25:
                    continue
                if t.get("row_is_rightmost", 0.0) < 0.5 and label_name in ("GRAND_TOTAL", "SUBTOTAL", "CGST", "SGST", "TAX", "DISCOUNT", "SERVICE_CHARGE", "ROUND_OFF"):
                    continue
                if label_name == "GRAND_TOTAL" and _is_non_gt_row(t["row_text_low"], t["text"]):
                    continue
                p = parse_money_paise(t["text"])
                if p is None or "%" in t["text"]:
                    continue
                if is_negative_money(t["text"]) and label_name in ("DISCOUNT", "ROUND_OFF"):
                    p = -abs(p)
                sc = float(probs[i, lid])
                if sc > best[0]:
                    best = (sc, p, i)
            if best[1] is not None and best[0] >= 0.22:
                return best[1], best[0], best[2]
            return None, 0.0, -1

        # 1. Vendor (top 36%; NEVER pick rows at or below the item table header if store banner was cropped off!)
        header_row_idx = min(
            (r_idx for r_idx in row_keys if any(tokens[j].get("row_is_header", 0.0) > 0.5 for j in by_row[r_idx]) or (
                re.search(r"\b(product|item|description|particulars?)\b", tokens[by_row[r_idx][0]]["row_text_low"])
                and re.search(r"\b(qty|mrp|rate|price|amt|amount)\b", tokens[by_row[r_idx][0]]["row_text_low"])
            )),
            default=10**9,
        )
        vendor_rows: dict[int, list[tuple[int, float]]] = {}
        lid_v = LABEL2ID["VENDOR"]
        addr_tok_re = re.compile(
            r"^(gstin|ph:|phone|tel|date|dt:|bill|token|cross|nagar|road|jalan|taman|stage|layout|street|st|sector|block|lane|ave|avenue|floor|flr|main|suite|bengaluru|bangalore|mumbai|delhi|johor|malaysia|koramangala|jayanagar|hsr|btm|malleshwaram|brigade|copy|seller|client|invoice|\d+th|\d+st|\d+nd|\d+rd)$",
            re.I,
        )
        addr_row_re = re.compile(
            r"gstin|phone|tel:|ph:|date:|bill\s*no|token\s*no|cashier|dine|\*{2,}\s*copy|\b(?:store|branch|outlet|unit|loc|location)\s*#|\b(?:street|sector|block|lane|avenue|koramangala|jayanagar|malleshwaram|brigade|jalan|taman|bengaluru|bangalore|invoice\s*no)\b",
            re.I,
        )
        for i, t in enumerate(tokens):
            if t["y0"] > 0.36 or int(t["row_idx"]) >= header_row_idx:
                continue
            if pred_ids[i] == lid_v or probs[i, lid_v] >= 0.16:
                if addr_tok_re.match(t["text"].strip(".,:#*")):
                    continue
                if addr_row_re.search(t["row_text_low"]):
                    continue
                if re.search(r",\s*$", t["text"]) and t["y0"] > 0.10:
                    continue
                vendor_rows.setdefault(int(t["row_idx"]), []).append((i, float(probs[i, lid_v])))
        vendor: str | None = None
        if vendor_rows:
            # Prefer highest-scoring non-address row, breaking ties toward the topmost printed row
            best_r = max(vendor_rows.items(), key=lambda kv: (sum(x[1] for x in kv[1]) / len(kv[1]), -kv[0], len(kv[1])))[0]
            anchor_idx = max(vendor_rows[best_r], key=lambda x: x[1])[0]
            anchor = tokens[anchor_idx]
            same_line = [
                tokens[j] for j in by_row[best_r]
                if abs(tokens[j]["y0"] - anchor["y0"]) <= 0.010
                and abs(tokens[j]["y1"] - anchor["y1"]) <= 0.010
                and not addr_tok_re.match(tokens[j]["text"].strip(".,:#*"))
                and not re.fullmatch(r"\([0-9\-A-Z]+\)", tokens[j]["text"].strip())
                and not re.fullmatch(r"\*{2,}", tokens[j]["text"].strip())
            ]
            if not same_line:
                same_line = [tokens[x[0]] for x in vendor_rows[best_r]]
            same_line.sort(key=lambda x: x["x0"])
            v_toks = [x["text"] for x in same_line]
            if (best_r + 1) in vendor_rows and len(v_toks) <= 3:
                nxt_toks = [tokens[x[0]]["text"] for x in vendor_rows[best_r + 1]]
                if any(re.search(r"sdn|bhd|ltd|llp|pvt|co\.?$", s, re.I) for s in nxt_toks):
                    v_toks.extend(nxt_toks)
            vendor = " ".join(v_toks).strip()
        if not vendor:
            top_cands = []
            for r_idx in row_keys[:8]:
                if r_idx >= header_row_idx:
                    break
                r_toks = [tokens[j] for j in by_row[r_idx]]
                if r_toks[0]["y0"] > 0.36:
                    break
                r_str = " ".join(x["text"] for x in r_toks)
                if addr_row_re.search(r_str) or re.search(r"\b(seller|client|invoice|name):?\b", r_str, re.I):
                    continue
                alpha = re.sub(r"[^A-Za-z &'\-]", "", r_str).strip()
                if 3 <= len(alpha) <= 44:
                    avg_c = sum(x["conf"] for x in r_toks) / len(r_toks)
                    top_cands.append((r_idx, avg_c, r_str.strip()))
            if top_cands:
                if len(top_cands) >= 2 and top_cands[0][1] < 0.88 and top_cands[1][1] >= top_cands[0][1]:
                    vendor = top_cands[1][2]
                else:
                    vendor = top_cands[0][2]

        # 2. Date & Bill No (handles glued timestamps like 09/03/201821:28 and month-name dates like 18 MAR 2018)
        date: str | None = None
        lid_d = LABEL2ID["DATE"]
        num_date_re = re.compile(r"(?<!\d)(\d{1,2}[/\-.]\d{1,2}[/\-.](?:20\d{2}|19\d{2}|\d{2}))(?=$|[^\d]|\d{1,2}:\d{2})")
        iso_date_re = re.compile(r"(?<!\d)((?:20\d{2}|19\d{2})[/\-.]\d{1,2}[/\-.]\d{1,2})(?=$|[^\d]|\d{1,2}:\d{2})")
        mon_date_re = re.compile(r"(?<!\d)(\d{1,2}\s*(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)[A-Z]*[\s,\-']*(?:20\d{2}|19\d{2}|\d{2}))(?=$|[^\d])", re.I)
        date_cands = []
        for i, t in enumerate(tokens):
            txt = t["text"]
            m = num_date_re.search(txt) or iso_date_re.search(txt)
            if m:
                rl = t["row_text_low"]
                boost = 0.25 if ("date" in rl or "dt" in rl) else 0.0
                if i > 0 and "date" in tokens[i - 1]["text"].lower():
                    boost += 0.20
                date_cands.append((float(probs[i, lid_d]) + boost, -i * 1e-4, m.group(1)))
        for r_idx in row_keys:
            r_toks = [tokens[j] for j in by_row[r_idx]]
            r_str = " ".join(x["text"] for x in r_toks)
            m = mon_date_re.search(r_str)
            if m:
                max_pd = max(float(probs[j, lid_d]) for j in by_row[r_idx])
                boost = 0.30 if re.search(r"date|dt", r_str, re.I) else 0.15
                date_cands.append((max_pd + boost, -r_idx * 1e-4, m.group(1).strip()))
        if date_cands:
            date = max(date_cands, key=lambda x: (x[0], x[1]))[2]

        bill_no: str | None = None
        lid_b = LABEL2ID["BILL_NO"]
        bill_cands = [(float(probs[i, lid_b]), tokens[i]["text"]) for i in range(len(tokens)) if probs[i, lid_b] >= 0.25 and re.search(r"\d", tokens[i]["text"])]
        if bill_cands:
            bill_no = max(bill_cands, key=lambda x: x[0])[1].strip(":#")

        # 3. Summary fields from student probability distribution
        subtotal_p, _, sub_idx = best_money("SUBTOTAL")
        cgst_p, _, cg_idx = best_money("CGST")
        sgst_p, _, sg_idx = best_money("SGST")
        tax_p, _, tx_idx = best_money("TAX")
        disc_p, _, dc_idx = best_money("DISCOUNT")
        svc_p, _, sv_idx = best_money("SERVICE_CHARGE")
        rnd_p, _, rn_idx = best_money("ROUND_OFF")
        grand_p, grand_conf, gt_idx = best_money("GRAND_TOTAL")

        # Constrained fallback for GRAND_TOTAL on unfamiliar retail layouts (e.g. SROIE):
        # look at rightmost money token on rows with total/incl/amount due/payable (never cash/change/tender/rounding/qty/points)
        total_money_cands: list[tuple[float, int, int]] = []
        lid_gt = LABEL2ID["GRAND_TOTAL"]
        for i, t in enumerate(tokens):
            if t["y0"] < 0.35 or t.get("row_is_rightmost", 0.0) < 0.5:
                continue
            rl = t["row_text_low"]
            tok_txt = t["text"]
            if _is_non_gt_row(rl, tok_txt):
                continue
            # Join OCR-split decimal totals like "170." + "00" on the same row
            if i > 0 and tokens[i - 1]["row_idx"] == t["row_idx"] and re.fullmatch(r"\d+\.", tokens[i - 1]["text"].strip()) and re.fullmatch(r"\d{2}", tok_txt.strip()):
                tok_txt = tokens[i - 1]["text"].strip() + tok_txt.strip()
            # Repair dot-matrix hyphenated decimal strictly on explicit TOTAL rows (e.g. "TOTAL 46-20" -> "46.20")
            if re.search(r"\b(total|grand|payable|amount\s*due)\b", rl) and re.fullmatch(r"\d{1,6}-\d{2}", tok_txt.strip()):
                tok_txt = tok_txt.strip().replace("-", ".")
            val = parse_money_paise(tok_txt)
            if val is None or val <= 0 or "%" in tok_txt:
                continue
            # Require decimal or grouped-thousands format (e.g. "60.000", "978,12", "693.00") so bare integers ("QTY: 2") never win
            has_dec = bool(re.search(r"[.,]\d{2,3}$", tok_txt.strip()))
            boost = 0.0
            if re.search(r"\b(grand\s*total|grandtotal|net\s*payable|amount\s*due|total\s*\(?\s*incl|rounded\s*total|bill\s*total)\b", rl):
                boost += 0.55
            elif re.search(r"\btotal\b|\bttl\b|\bju[mn]lah\b", rl) and has_dec:
                boost += 0.30
            elif not has_dec:
                continue
            total_money_cands.append((float(probs[i, lid_gt]) + boost, val, i))

        if total_money_cands and (grand_p is None or grand_conf < 0.45):
            total_money_cands.sort(key=lambda x: (round(x[0], 3), tokens[x[2]]["y0"]), reverse=True)
            grand_p = total_money_cands[0][1]
            grand_conf = min(1.0, total_money_cands[0][0])
            gt_idx = total_money_cands[0][2]

        # Repair exact 100x dropped-decimal OCR artifact on thermal totals (e.g. "GRANDTOTAL 1000" when SUB TOTAL is 10.00)
        if grand_p is not None and subtotal_p is not None and subtotal_p > 0 and grand_p == subtotal_p * 100:
            grand_p = grand_p // 100

        # 4. Items (rows classified with ITEM_NAME + LINE_TOTAL before summary section)
        lid_in = LABEL2ID["ITEM_NAME"]
        lid_q = LABEL2ID["QTY"]
        lid_up = LABEL2ID["UNIT_PRICE"]
        lid_lt = LABEL2ID["LINE_TOTAL"]
        summary_start_row = min(
            [tokens[idx]["row_idx"] for idx in (sub_idx, cg_idx, sg_idx, tx_idx, gt_idx) if idx >= 0],
            default=10**9,
        )

        # Handle creased orphan tax amounts (like "Total 16.50" shifted up right next to CGST/SGST)
        orphan_taxes: list[int] = []
        needs_cgst = False
        needs_sgst = False
        for r_idx in row_keys:
            if r_idx < summary_start_row:
                continue
            r_toks = [tokens[j] for j in by_row[r_idx]]
            r_low = " ".join(x["text"] for x in r_toks).lower()
            if re.search(r"\bcgs[t1il]\b", r_low) and cgst_p is None:
                needs_cgst = True
            if re.search(r"\bsgs[t1il]\b", r_low) and sgst_p is None:
                needs_sgst = True
            if re.fullmatch(r"total\s+[\d.,#₹]+", r_low.strip()) and grand_p is not None:
                p = parse_money_paise(r_toks[-1]["text"])
                if p is not None and p < grand_p:
                    orphan_taxes.append(p)

        if orphan_taxes:
            if cgst_p is None and needs_cgst:
                cgst_p = orphan_taxes.pop(0)
            elif sgst_p is None and needs_sgst:
                sgst_p = orphan_taxes.pop(0)
        if subtotal_p is not None and grand_p is not None:
            gap = grand_p - subtotal_p - (svc_p or 0) + abs(disc_p or 0)
            if cgst_p is not None and sgst_p is None and needs_sgst and cgst_p * 2 == gap:
                sgst_p = cgst_p
            elif sgst_p is not None and cgst_p is None and needs_cgst and sgst_p * 2 == gap:
                cgst_p = sgst_p
        # Universal US/UK grocery tax lines like "B-Taxable @7.000% 2.10" + "A-Taxable @0.00% 0.00"
        if cgst_p is None and sgst_p is None and tax_p is None:
            taxable_sum = 0
            found_taxable = False
            for r_idx in row_keys:
                if r_idx < summary_start_row:
                    continue
                r_toks = [tokens[j] for j in by_row[r_idx]]
                r_low = " ".join(x["text"] for x in r_toks).lower()
                if re.search(r"taxable\s*@|sales\s*tax|tax\s*@", r_low):
                    tp = parse_money_paise(r_toks[-1]["text"])
                    if tp is not None and tp >= 0:
                        taxable_sum += tp
                        found_taxable = True
            if found_taxable:
                tax_p = taxable_sum

        # Universal Indian supermarket 2-line item check:
        # Row r = text-only product name; Row r+1 = numeric-only [Qty, (MRP), Rate, Amt] where Qty * Rate == Amt
        two_line_items: list[dict[str, Any]] = []
        hdr_start = (header_row_idx + 1) if header_row_idx < 10**9 else 0
        pos = 0
        while pos + 1 < len(row_keys):
            rk1, rk2 = row_keys[pos], row_keys[pos + 1]
            if rk1 < hdr_start or rk1 >= summary_start_row:
                pos += 1
                continue
            r1 = [tokens[j] for j in by_row[rk1]]
            r2 = [tokens[j] for j in by_row[rk2]]
            r1_has_money = any(parse_money_paise(x["text"]) is not None and re.search(r"[.,]\d{2}$", x["text"]) for x in r1)
            r1_str = " ".join(x["text"] for x in r1).strip()
            r1_low = r1_str.lower()
            r2_nums = [parse_money_paise(x["text"]) for x in r2]
            r2_all_num = len(r2) >= 2 and all(v is not None for v in r2_nums) and not any(re.search(r"[A-Za-z]", x["text"]) for x in r2)
            if (
                not r1_has_money
                and re.search(r"[A-Za-z]{2,}", r1_str)
                and not re.search(r"^(?:total|sub\s*total|subtotal|grand\s*total|gst|less|concession|net\s*payable|total\s*gst|total\s*sale|total\s*savings)\b|\b(subtotal|sub\s*total|concession|payable|savings|thank\s*you|visit\s*again|date\s*:|bill\s*no|cashier|taxable|cgst|sgst)\b", r1_low)
                and r2_all_num
            ):
                vals = [int(v) for v in r2_nums if v is not None]
                amt = vals[-1]
                # Try Qty * Rate == Amt (e.g. 4.00 * 8.04 = 32.16 or 1.00 * 29.37 = 29.37)
                qty, unit_p = 1, amt
                if len(vals) >= 3 and vals[0] > 0 and vals[0] % 100 == 0:
                    q_cand = vals[0] // 100
                    r_cand = vals[-2]
                    if 1 <= q_cand <= 500 and abs(q_cand * r_cand - amt) <= 2:
                        qty, unit_p = q_cand, r_cand
                two_line_items.append({
                    "name": r1_str,
                    "quantity": qty,
                    "unit_price_paise": unit_p,
                    "total_paise": amt,
                    "math_ok": abs(qty * unit_p - amt) <= 2,
                })
                pos += 2
            else:
                pos += 1

        # Capture "Less : GST CONCESSION 34.76" / "Total 522.36" / GST slab summary row ("452.84 34.76 34.76")
        if len(two_line_items) >= 2:
            t2_sum = sum(it["total_paise"] for it in two_line_items)
            if subtotal_p is None:
                for r_idx in row_keys:
                    if r_idx <= (header_row_idx if header_row_idx < 10**9 else -1):
                        continue
                    r_toks = [tokens[j] for j in by_row[r_idx]]
                    rl = " ".join(x["text"] for x in r_toks).lower()
                    pv = parse_money_paise(r_toks[-1]["text"])
                    if pv == t2_sum and re.search(r"\btotal\b", rl):
                        subtotal_p = pv
                        break
            if disc_p is None:
                for r_idx in row_keys:
                    r_toks = [tokens[j] for j in by_row[r_idx]]
                    rl = " ".join(x["text"] for x in r_toks).lower()
                    if re.search(r"\b(concession|conc\.?|less|discount)\b", rl):
                        pv = parse_money_paise(r_toks[-1]["text"])
                        if pv is not None and 0 < pv < t2_sum:
                            disc_p = -abs(pv)
                            break
            if cgst_p is None and sgst_p is None:
                for r_idx in row_keys:
                    r_toks = [tokens[j] for j in by_row[r_idx]]
                    nums = [parse_money_paise(x["text"]) for x in r_toks if parse_money_paise(x["text"]) is not None]
                    if len(nums) >= 3 and nums[-1] == nums[-2] and nums[-3] > nums[-1] > 0:
                        if abs(nums[-3] + nums[-2] + nums[-1] - t2_sum) <= 5:
                            cgst_p, sgst_p = nums[-2], nums[-1]
                            break

        items: list[dict[str, Any]] = []
        if len(two_line_items) >= 2 and (
            subtotal_p is not None and abs(sum(it["total_paise"] for it in two_line_items) - subtotal_p) <= 2
            or grand_p is not None and abs(sum(it["total_paise"] for it in two_line_items) - abs(disc_p or 0) - grand_p) <= 2
        ):
            items = two_line_items
        else:
          for r_idx in row_keys:
            if r_idx >= summary_start_row:
                continue
            idxs = by_row[r_idx]
            r_low = tokens[idxs[0]]["row_text_low"]
            if re.search(r"\b(sub\s*t[ro]tal|subtotal|cgs[t1il]|sgs[t1il]|igst|gstin|date\s*:|bill\s*(?:no|#)|bi11|token\s*no|cashier|dine\s*in|phone|ph:|grand\s*total|net\s*pay|total\s*qty|thank\s*you|visit\s*again|cash\s*:|change\s*:|paid\s*via|upi|discount|service\s*charge|rounding|taxable|www\.)\b", r_low):
                continue
            # Support trailing 1-2 letter US/UK grocery tax flags after line price ("2.69 FA", "7.79 NB", "19.99 T")
            price_pos = len(idxs) - 1
            if price_pos >= 1 and re.fullmatch(r"[A-Z]{1,2}", tokens[idxs[price_pos]]["text"].strip()) and parse_money_paise(tokens[idxs[price_pos - 1]]["text"]) is not None:
                price_pos -= 1
            right_idx = idxs[price_pos]
            lt_val = parse_money_paise(tokens[right_idx]["text"])
            if lt_val is None or lt_val <= 0:
                continue
            had_tax_flag = (price_pos < len(idxs) - 1)
            name_toks = [
                tokens[j]["text"] for j in idxs[:price_pos]
                if ((pred_ids[j] == lid_in or probs[j, lid_in] >= 0.30) or (had_tax_flag and re.search(r"[A-Za-z]{2,}", tokens[j]["text"])))
                and re.search(r"[A-Za-z]", tokens[j]["text"])
            ]
            if not name_toks:
                continue
            if not had_tax_flag and probs[right_idx, lid_lt] < 0.25 and pred_ids[right_idx] not in (lid_lt, LABEL2ID["SUBTOTAL"]):
                continue
            if any(re.fullmatch(r"\d+(?:\.\d+)?%", tokens[j]["text"]) for j in idxs):
                continue

            # Collect trailing qty / unit_price numbers left of line total
            nums: list[tuple[int, int]] = []
            for j in idxs[:price_pos]:
                v = parse_money_paise(tokens[j]["text"])
                if v is not None and (pred_ids[j] in (lid_q, lid_up) or probs[j, lid_q] + probs[j, lid_up] >= 0.22):
                    nums.append((j, v))
            qty, unit_p = 1, lt_val
            if len(nums) >= 2:
                # Take the 2 rightmost numeric tokens before line_total
                (j1, a), (j2, b) = nums[-2], nums[-1]
                if a * b == lt_val * 100 and (a % 100 == 0 or b % 100 == 0):
                    # Use neural student probabilities to decide Qty vs Rate order!
                    p_q_first = float(probs[j1, lid_q] + probs[j2, lid_up])
                    p_r_first = float(probs[j1, lid_up] + probs[j2, lid_q])
                    if p_q_first >= p_r_first and a % 100 == 0:
                        qty, unit_p = a // 100, b
                    elif b % 100 == 0:
                        qty, unit_p = b // 100, a
                elif b % 100 == 0 and 1 <= b // 100 <= 50 and lt_val % (b // 100) == 0:
                    qty, unit_p = b // 100, lt_val // (b // 100)
                elif a % 100 == 0 and 1 <= a // 100 <= 50 and lt_val % (a // 100) == 0:
                    qty, unit_p = a // 100, lt_val // (a // 100)
            elif len(nums) == 1:
                _, n = nums[0]
                if n == lt_val:
                    qty, unit_p = 1, lt_val
                elif n > 0 and n % 100 == 0 and 1 <= n // 100 <= 50 and lt_val % (n // 100) == 0:
                    qty, unit_p = n // 100, lt_val // (n // 100)
                elif n > 0 and lt_val % n == 0:
                    qty, unit_p = lt_val // n, n

            if 1 <= qty <= 999:
                name_clean = re.sub(r"^\d+[.)]\s*", "", " ".join(name_toks)).strip(" .-*•|#")
                if len(name_clean) >= 2:
                    items.append({
                        "name": name_clean,
                        "quantity": qty,
                        "unit_price_paise": unit_p,
                        "total_paise": lt_val,
                        "math_ok": qty * unit_p == lt_val,
                    })

        # 5. Deterministic Accounting Verification
        items_sum = sum(it["total_paise"] for it in items)
        tax_sum = (cgst_p or 0) + (sgst_p or 0) if (cgst_p is not None or sgst_p is not None) else (tax_p or 0)
        disc_abs = abs(disc_p or 0)
        svc_val = svc_p or 0
        rnd_val = rnd_p or 0
        expected_g = items_sum + tax_sum + svc_val - disc_abs + rnd_val

        balanced = bool(items) and grand_p is not None and abs(expected_g - grand_p) == 0
        if subtotal_p is not None and subtotal_p != items_sum:
            balanced = False

        # Secondary check for tax-inclusive receipts (Malaysia SROIE, Indian MRP-inclusive GST + concession/discount)
        if not balanced and bool(items) and grand_p is not None and (subtotal_p is None or subtotal_p == items_sum):
            if abs(items_sum + svc_val - disc_abs + rnd_val - grand_p) == 0:
                balanced = True

        return {
            "vendor": vendor,
            "date": date,
            "bill_no": bill_no,
            "items": items,
            "subtotal_paise": subtotal_p,
            "cgst_paise": cgst_p,
            "sgst_paise": sgst_p,
            "tax_paise": tax_sum if (cgst_p is not None or sgst_p is not None or tax_p is not None) else None,
            "discount_paise": disc_p,
            "service_charge_paise": svc_p,
            "round_off_paise": rnd_p,
            "grand_total_paise": grand_p,
            "items_sum_paise": items_sum,
            "math_balanced": balanced,
            "confidence": round(grand_conf, 3),
        }

    def scan_image(self, image_path_or_bgr: str | np.ndarray) -> dict[str, Any]:
        t0 = time.perf_counter()
        img = cv2.imread(image_path_or_bgr) if isinstance(image_path_or_bgr, str) else image_path_or_bgr
        if img is None:
            raise FileNotFoundError(f"Could not read image: {image_path_or_bgr}")

        variants = preprocess_variants(img)
        best: dict[str, Any] | None = None
        best_sc = -1.0

        for vname in ("raw", "enhanced"):
            vimg = variants[vname]
            out, _ = self.ocr(vimg)
            tokens = split_token_boxes(out, vimg.shape[1], vimg.shape[0])
            probs = self.predict_probs(tokens)
            decoded = self.decode_tokens(tokens, probs)
            decoded["variant_used"] = vname
            decoded["raw_rows_count"] = len({t["row_idx"] for t in tokens})
            sc = (
                (100.0 if decoded["math_balanced"] else 0.0)
                + (25.0 if decoded["grand_total_paise"] is not None else 0.0)
                + min(len(decoded["items"]), 20) * 3.0
                + (10.0 if decoded["cgst_paise"] is not None else 0.0)
                + (10.0 if decoded["sgst_paise"] is not None else 0.0)
                + (5.0 if decoded["subtotal_paise"] is not None else 0.0)
                + decoded["confidence"] * 5.0
            )
            if sc > best_sc:
                best_sc = sc
                best = decoded
            if decoded["math_balanced"] and decoded["vendor"] and decoded["items"]:
                break

        assert best is not None
        best["elapsed_ms"] = int(round((time.perf_counter() - t0) * 1000))
        return best
