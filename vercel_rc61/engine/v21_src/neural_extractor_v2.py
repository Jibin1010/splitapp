"""Neural Receipt OCR 2.0 Inference Engine: PP-OCRv6 Hybrid + LayoutStudentV2 INT8 + Accounting Verifier."""
from __future__ import annotations

import os
import re
import time
from typing import Any

import cv2
import numpy as np
import onnxruntime as ort

from labels_v2 import (
    ID2LABEL,
    LABEL2ID,
    LABELS,
    SECTIONS,
    extract_features,
    is_negative_money,
    parse_money_paise,
    split_token_boxes,
)
from ocr_adapter import build_ocr
from preprocess import preprocess_variants

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class NeuralReceiptEngineV2:
    def __init__(self, ocr_engine_name: str = "ppocr_v6_hybrid", student_onnx_path: str | None = None, enable_second_pass_det: bool = True):
        self.ocr_engine_name = ocr_engine_name
        self.enable_second_pass_det = enable_second_pass_det
        self.ocr, ocr_mb = build_ocr(ocr_engine_name)
        self.ocr_pass2 = None
        pass2_extra_mb = 0.0
        if enable_second_pass_det and ocr_engine_name == "ppocr_v6_hybrid":
            det_small = os.path.join(ROOT, "local_model", "ppocr_v6_small", "det.onnx")
            if os.path.exists(det_small):
                pass2_extra_mb = os.path.getsize(det_small) / (1024 * 1024)
        if student_onnx_path is None:
            student_onnx_path = os.path.join(ROOT, "local_model", "final", "layout_student_nextgen_int8.onnx")
        self.student_path = student_onnx_path
        self.student = ort.InferenceSession(student_onnx_path, providers=["CPUExecutionProvider"])
        student_mb = os.path.getsize(student_onnx_path) / (1024 * 1024)
        self.ocr_mb = round(ocr_mb + pass2_extra_mb, 2)
        self.student_mb = round(student_mb, 2)
        self.total_model_mb = round(self.ocr_mb + student_mb, 2)

    def _get_pass2_ocr(self):
        if self.ocr_pass2 is None:
            self.ocr_pass2, _ = build_ocr("ppocr_v6_small")
        return self.ocr_pass2

    @staticmethod
    def _softmax(x: np.ndarray) -> np.ndarray:
        e = np.exp(x - x.max(axis=-1, keepdims=True))
        return e / e.sum(axis=-1, keepdims=True)

    def predict(self, tokens: list[dict[str, Any]]) -> tuple[np.ndarray, np.ndarray]:
        if not tokens:
            return np.zeros((0, len(LABELS)), dtype=np.float32), np.zeros((0, len(SECTIONS)), dtype=np.float32)
        cids, feats = extract_features(tokens)
        ent_logits, sec_logits = self.student.run(
            ["entity_logits", "section_logits"],
            {"char_ids": cids[None, :, :], "num_feats": feats[None, :, :]},
        )
        return self._softmax(ent_logits[0]), self._softmax(sec_logits[0])

    def decode_tokens(self, tokens: list[dict[str, Any]], probs: np.ndarray, sec_probs: np.ndarray | None = None) -> dict[str, Any]:
        if not tokens:
            return {
                "vendor": None, "date": None, "bill_no": None, "items": [],
                "subtotal_paise": None, "cgst_paise": None, "sgst_paise": None,
                "tax_paise": None, "discount_paise": None, "service_charge_paise": None,
                "round_off_paise": None, "grand_total_paise": None,
                "items_sum_paise": 0, "math_balanced": False, "confidence": 0.0,
                "uncertainty_flags": ["no_text_detected"],
            }

        pred_ids = probs.argmax(axis=-1)
        by_row: dict[int, list[int]] = {}
        for i, t in enumerate(tokens):
            by_row.setdefault(int(t["row_idx"]), []).append(i)
        row_keys = sorted(by_row.keys())

        non_gt_row_re = re.compile(
            r"\b(cash|change|kembali|tunai|tender|paid|items?\s*count|sub[\s\-]*total|gstin|phone|tel|date|round(?:ing)?|points|totalpoints|discount|disc|excl)\b",
            re.I,
        )

        def _is_non_gt_row(row_low: str, tok_text: str) -> bool:
            if non_gt_row_re.search(row_low):
                return True
            if re.search(r"\bqty\b", row_low, re.I) and not re.search(r"[.,]\d{2,3}$", tok_text.strip()):
                return True
            if re.search(r"\b(cgs[t1il]|sgs[t1il]|igst)\b", row_low, re.I) and not re.search(r"\bgrand\s*total\b", row_low, re.I):
                return True
            if re.search(r"\b(tax|gst|vat|sst|pb1)\b", row_low, re.I) and not re.search(r"\btotal\b|\bgrand\b|\bincl\b", row_low, re.I):
                return True
            return False

        def best_money(label_name: str, min_y: float = 0.22, min_prob: float = 0.20) -> tuple[int | None, float, int]:
            lid = LABEL2ID[label_name]
            best = (-1.0, None, -1)
            for i, t in enumerate(tokens):
                if t["y0"] < min_y:
                    continue
                if t.get("row_is_rightmost", 0.0) < 0.5 and label_name in (
                    "GRAND_TOTAL", "SUBTOTAL", "CGST", "SGST", "TAX", "DISCOUNT", "SERVICE_CHARGE", "ROUND_OFF"
                ):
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
            if best[1] is not None and best[0] >= min_prob:
                return best[1], best[0], best[2]
            return None, 0.0, -1

        # 1. Vendor (baseline-consistent grouping around top non-address VENDOR anchor above table header)
        header_row_idx = min(
            (r_idx for r_idx in row_keys if any(tokens[j].get("row_is_header", 0.0) > 0.5 for j in by_row[r_idx]) or (
                re.search(r"\b(product|item|description|particulars?)\b", tokens[by_row[r_idx][0]]["row_text_low"])
                and re.search(r"\b(qty|mrp|rate|price|amt|amount)\b", tokens[by_row[r_idx][0]]["row_text_low"])
            )),
            default=10**9,
        )
        lid_v = LABEL2ID["VENDOR"]
        addr_tok_re = re.compile(
            r"^(gstin|ph:|phone|tel|date|dt:|bill|token|cross|nagar|road|jalan|taman|stage|layout|street|st|sector|block|lane|ave|avenue|floor|flr|main|suite|bengaluru|bangalore|mumbai|delhi|johor|malaysia|koramangala|jayanagar|hsr|btm|malleshwaram|brigade|copy|seller|client|invoice|\d+th|\d+st|\d+nd|\d+rd)$",
            re.I,
        )
        addr_row_re = re.compile(
            r"gstin|phone|tel:|ph:|date:|bill\s*no|token\s*no|cashier|dine|\*{2,}\s*copy|\b(?:store|branch|outlet|unit|loc|location)\s*#|\b(?:street|sector|block|lane|avenue|koramangala|jayanagar|malleshwaram|brigade|jalan|taman|bengaluru|bangalore|invoice\s*no)\b",
            re.I,
        )
        vendor_rows: dict[int, list[tuple[int, float]]] = {}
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
        v_conf = 0.0
        if vendor_rows:
            best_r = max(vendor_rows.items(), key=lambda kv: (sum(x[1] for x in kv[1]) / len(kv[1]), -kv[0], len(kv[1])))[0]
            anchor_idx, v_conf = max(vendor_rows[best_r], key=lambda x: x[1])
            anchor = tokens[anchor_idx]
            same_line = [
                tokens[j] for j in by_row[best_r]
                if abs(tokens[j]["y0"] - anchor["y0"]) <= 0.012
                and abs(tokens[j]["y1"] - anchor["y1"]) <= 0.012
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
            cands = []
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
                    cands.append((sum(x.get("conf", 0.9) for x in r_toks) / len(r_toks), r_str.strip()))
            if cands:
                if len(cands) >= 2 and cands[0][0] < 0.88 and cands[1][0] >= cands[0][0]:
                    vendor = cands[1][1]
                else:
                    vendor = cands[0][1]

        # 2. Date (numeric + glued timestamps + month names across row)
        lid_d = LABEL2ID["DATE"]
        num_date_re = re.compile(r"(?<!\d)(\d{1,2}[/\-.]\d{1,2}[/\-.](?:20\d{2}|19\d{2}|\d{2}))(?=$|[^\d]|\d{1,2}:\d{2})")
        iso_date_re = re.compile(r"(?<!\d)((?:20\d{2}|19\d{2})[/\-.]\d{1,2}[/\-.]\d{1,2})(?=$|[^\d]|\d{1,2}:\d{2})")
        mon_date_re = re.compile(
            r"(?<!\d)(\d{1,2}\s*(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)[A-Z]*[\s,\-']*(?:20\d{2}|19\d{2}|\d{2}))(?=$|[^\d])",
            re.I,
        )
        date_cands = []
        for i, t in enumerate(tokens):
            m = num_date_re.search(t["text"]) or iso_date_re.search(t["text"])
            if m:
                boost = 0.25 if ("date" in t["row_text_low"] or "dt" in t["row_text_low"]) else 0.0
                if i > 0 and "date" in tokens[i - 1]["text"].lower():
                    boost += 0.20
                date_cands.append((float(probs[i, lid_d]) + boost, -i * 1e-4, m.group(1)))
        for r_idx in row_keys:
            r_str = " ".join(tokens[j]["text"] for j in by_row[r_idx])
            m = mon_date_re.search(r_str)
            if m:
                max_pd = max(float(probs[j, lid_d]) for j in by_row[r_idx])
                boost = 0.30 if re.search(r"date|dt", r_str, re.I) else 0.15
                date_cands.append((max_pd + boost, -r_idx * 1e-4, m.group(1).strip()))
        date = max(date_cands, key=lambda x: (x[0], x[1]))[2] if date_cands else None

        lid_b = LABEL2ID["BILL_NO"]
        bill_cands = [(float(probs[i, lid_b]), tokens[i]["text"]) for i in range(len(tokens)) if probs[i, lid_b] >= 0.25 and re.search(r"\d", tokens[i]["text"])]
        bill_no = max(bill_cands, key=lambda x: x[0])[1].strip(":#") if bill_cands else None

        # 3. Summary fields
        subtotal_p, _, sub_idx = best_money("SUBTOTAL")
        cgst_p, _, cg_idx = best_money("CGST")
        sgst_p, _, sg_idx = best_money("SGST")
        tax_p, _, tx_idx = best_money("TAX")
        disc_p, _, _ = best_money("DISCOUNT")
        svc_p, _, _ = best_money("SERVICE_CHARGE")
        rnd_p, _, _ = best_money("ROUND_OFF")
        grand_p, grand_conf, gt_idx = best_money("GRAND_TOTAL")

        # Constrained GRAND_TOTAL fallback for unseen retail layouts
        lid_gt = LABEL2ID["GRAND_TOTAL"]
        gt_cands = []
        for i, t in enumerate(tokens):
            if t["y0"] < 0.32 or t.get("row_is_rightmost", 0.0) < 0.5:
                continue
            rl = t["row_text_low"]
            tok_txt = t["text"]
            if _is_non_gt_row(rl, tok_txt):
                continue
            if re.search(r"\b(total|grand|payable|amount\s*due)\b", rl) and re.fullmatch(r"\d{1,6}-\d{2}", tok_txt.strip()):
                tok_txt = tok_txt.strip().replace("-", ".")
            val = parse_money_paise(tok_txt)
            if val is None or val <= 0 or "%" in tok_txt:
                continue
            has_dec = bool(re.search(r"[.,]\d{2,3}$", tok_txt.strip()))
            boost = 0.0
            if re.search(r"\b(grand\s*total|grandtotal|net\s*payable|amount\s*due|total\s*\(?\s*incl|rounded\s*total|bill\s*total|total\s*due)\b", rl):
                boost += 0.55
            elif re.search(r"\btotal\b|\bttl\b|\bju[mn]lah\b", rl):
                boost += 0.30 if has_dec else 0.15
            elif not has_dec:
                continue
            gt_cands.append((float(probs[i, lid_gt]) + boost, val, i))

        if gt_cands and (grand_p is None or grand_conf < 0.45):
            gt_cands.sort(key=lambda x: (round(x[0], 3), tokens[x[2]]["y0"]), reverse=True)
            grand_p = gt_cands[0][1]
            grand_conf = min(1.0, gt_cands[0][0])
            gt_idx = gt_cands[0][2]

        # Repair exact 100x dropped-decimal OCR artifacts (e.g. "GRANDTOTAL 1000" when SUBTOTAL 10.00)
        if grand_p is not None and subtotal_p is not None and subtotal_p > 0 and grand_p == subtotal_p * 100:
            grand_p = grand_p // 100

        # 4. Items extraction
        lid_in, lid_q, lid_up, lid_lt = LABEL2ID["ITEM_NAME"], LABEL2ID["QTY"], LABEL2ID["UNIT_PRICE"], LABEL2ID["LINE_TOTAL"]
        summary_start = min(
            [tokens[idx]["row_idx"] for idx in (sub_idx, cg_idx, sg_idx, tx_idx, gt_idx) if idx >= 0],
            default=10**9,
        )

        # Repair orphaned CGST/SGST rows on creased Indian GST receipts
        orphan_taxes: list[int] = []
        needs_cg, needs_sg = False, False
        for r_idx in row_keys:
            if r_idx < summary_start:
                continue
            r_toks = [tokens[j] for j in by_row[r_idx]]
            r_low = " ".join(x["text"] for x in r_toks).lower()
            if re.search(r"\bcgs[t1il]\b", r_low) and cgst_p is None:
                needs_cg = True
            if re.search(r"\bsgs[t1il]\b", r_low) and sgst_p is None:
                needs_sg = True
            if re.fullmatch(r"total\s+[\d.,#₹]+", r_low.strip()) and grand_p is not None:
                p = parse_money_paise(r_toks[-1]["text"])
                if p is not None and p < grand_p:
                    orphan_taxes.append(p)
        if orphan_taxes:
            if cgst_p is None and needs_cg:
                cgst_p = orphan_taxes.pop(0)
            elif sgst_p is None and needs_sg:
                sgst_p = orphan_taxes.pop(0)
        if subtotal_p is not None and grand_p is not None:
            gap = grand_p - subtotal_p - (svc_p or 0) + abs(disc_p or 0)
            if cgst_p is not None and sgst_p is None and needs_sg and cgst_p * 2 == gap:
                sgst_p = cgst_p
            elif sgst_p is not None and cgst_p is None and needs_cg and sgst_p * 2 == gap:
                cgst_p = sgst_p
        if cgst_p is None and sgst_p is None and tax_p is None:
            taxable_sum = 0
            found_taxable = False
            for r_idx in row_keys:
                if r_idx < summary_start:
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

        items: list[dict[str, Any]] = []
        for r_idx in row_keys:
            if r_idx >= summary_start:
                continue
            idxs = by_row[r_idx]
            r_low = tokens[idxs[0]]["row_text_low"]
            if re.search(
                r"\b(sub\s*t[ro]tal|subtotal|cgs[t1il]|sgs[t1il]|igst|gstin|date\s*:|bill\s*(?:no|#)|bi11|token\s*no|cashier|dine\s*in|phone|ph:|grand\s*total|net\s*pay|total\s*qty|thank\s*you|visit\s*again|cash\s*:|change\s*:|paid\s*via|upi|discount|service\s*charge|rounding|kembali|tunai|taxable|www\.)\b",
                r_low,
            ):
                continue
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
                if ((pred_ids[j] == lid_in or probs[j, lid_in] >= 0.28) or (had_tax_flag and re.search(r"[A-Za-z]{2,}", tokens[j]["text"])))
                and re.search(r"[A-Za-z]", tokens[j]["text"])
            ]
            if not name_toks:
                continue
            if not had_tax_flag and probs[right_idx, lid_lt] < 0.22 and pred_ids[right_idx] not in (lid_lt, LABEL2ID["SUBTOTAL"]):
                continue
            if any(re.fullmatch(r"\d+(?:\.\d+)?%", tokens[j]["text"]) for j in idxs):
                continue

            nums = []
            for j in idxs[:price_pos]:
                v = parse_money_paise(tokens[j]["text"])
                if v is not None and (pred_ids[j] in (lid_q, lid_up) or probs[j, lid_q] + probs[j, lid_up] >= 0.20):
                    nums.append((j, v))
            qty, unit_p = 1, lt_val
            if len(nums) >= 2:
                (j1, a), (j2, b) = nums[-2], nums[-1]
                if a * b == lt_val * 100 and (a % 100 == 0 or b % 100 == 0):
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

        # 5. Accounting Reconciliation + Uncertainty Indicators
        items_sum = sum(it["total_paise"] for it in items)
        tax_sum = (cgst_p or 0) + (sgst_p or 0) if (cgst_p is not None or sgst_p is not None) else (tax_p or 0)
        expected_g = items_sum + tax_sum + (svc_p or 0) - abs(disc_p or 0) + (rnd_p or 0)
        balanced = bool(items) and grand_p is not None and abs(expected_g - grand_p) == 0
        if subtotal_p is not None and subtotal_p != items_sum:
            balanced = False
        if not balanced and bool(items) and grand_p is not None and abs(items_sum - grand_p) == 0 and cgst_p is None and sgst_p is None:
            balanced = True

        flags = []
        if not balanced:
            flags.append("math_unbalanced")
        if grand_p is None:
            flags.append("missing_grand_total")
        if grand_conf < 0.75:
            flags.append("low_total_confidence")
        if not vendor:
            flags.append("missing_vendor")
        if not date:
            flags.append("missing_date")
        if not items:
            flags.append("no_items_extracted")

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
            "vendor_confidence": round(v_conf, 3),
            "uncertainty_flags": flags,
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
            probs, sec_probs = self.predict(tokens)
            dec = self.decode_tokens(tokens, probs, sec_probs)
            dec["variant_used"] = vname
            dec["raw_rows_count"] = len({t["row_idx"] for t in tokens})
            sc = (
                (100.0 if dec["math_balanced"] else 0.0)
                + (25.0 if dec["grand_total_paise"] is not None else 0.0)
                + min(len(dec["items"]), 20) * 3.0
                + (10.0 if dec["cgst_paise"] is not None else 0.0)
                + (10.0 if dec["sgst_paise"] is not None else 0.0)
                + (5.0 if dec["subtotal_paise"] is not None else 0.0)
                + dec["confidence"] * 5.0
            )
            if sc > best_sc:
                best_sc = sc
                best = dec
            if dec["math_balanced"] and dec["vendor"] and dec["items"]:
                break
        assert best is not None
        # Selective second-pass heavier PP-OCRv6 Small detector ONLY when unbalanced or missing total/items!
        if self.enable_second_pass_det and self.ocr_engine_name == "ppocr_v6_hybrid" and (not best["math_balanced"] or best["grand_total_paise"] is None or not best["items"]):
            p2_ocr = self._get_pass2_ocr()
            for vname in ("raw", "enhanced"):
                vimg = variants[vname]
                out, _ = p2_ocr(vimg)
                tokens = split_token_boxes(out, vimg.shape[1], vimg.shape[0])
                probs, sec_probs = self.predict(tokens)
                dec = self.decode_tokens(tokens, probs, sec_probs)
                dec["variant_used"] = f"pass2_{vname}"
                dec["raw_rows_count"] = len({t["row_idx"] for t in tokens})
                sc = (
                    (100.0 if dec["math_balanced"] else 0.0)
                    + (25.0 if dec["grand_total_paise"] is not None else 0.0)
                    + min(len(dec["items"]), 20) * 3.0
                    + (10.0 if dec["cgst_paise"] is not None else 0.0)
                    + (10.0 if dec["sgst_paise"] is not None else 0.0)
                    + (5.0 if dec["subtotal_paise"] is not None else 0.0)
                    + dec["confidence"] * 5.0
                )
                if sc > best_sc:
                    best_sc = sc
                    best = dec
                if dec["math_balanced"] and dec["vendor"] and dec["items"]:
                    break
        best["elapsed_ms"] = int(round((time.perf_counter() - t0) * 1000))
        return best
