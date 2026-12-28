"""Low-latency, torch-free RC6.1 runtime (zero /Volumes paths, ready for Vercel)."""
from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.request
from typing import Any

import numpy as np
import onnxruntime as ort

from features_rc6 import LABELS, L2I, MAX_SEQ, extract_features, parse_amount_fast
from money_utils import RE_DATE_ANY, clean_date, is_idr_locale, parse_money_locale

RE_NUM_MONEY = re.compile(r"\d+[.,]\d{2}")
RE_TOT_CTX = re.compile(r"\b(total|amount due|balance|net pay|grand|payable|sum)\b")
RE_TAX_CTX = re.compile(r"\b(tax|gst|cgst|sgst|igst|vat|hst|cess|pst|ppn|pb1|mwst|ust|tva|iva|btw|moms)\b")
RE_PAY_CTX = re.compile(r"\b(cash|visa|mastercard|card|upi|tender|change|auth|approved|credit|debit|tunai|kembali)\b")
RE_INTL_TAX = re.compile(r"\b(tax|gst|cgst|sgst|igst|vat|hst|pst|cess|ppn|pb1|mwst|ust|tva|iva|btw|moms|sales\s*tax|food\s*tax|service\s*tax)\b", re.I)
RE_VENDOR_NOISE = re.compile(
    r"(?:^|\b)(?:invoice\s*no|date\s*of\s*issue|simplified\s*tax|tax\s*invoice|customer\s*copy|"
    r"receipt\s*#|order\s*#|gst\s*reg|co\.?\s*reg|page\s+\d|thank\s*you)\b",
    re.I,
)
RE_GARBAGE_VENDOR = re.compile(
    r"(?:^\s*(?:sale\s*receipt|tax\s*invoice|simplified\s*tax|customer\s*copy|merchant\s*copy|"
    r"receipt|invoice|order|welcome\s+to|thank\s+you|and\s+warranty|original|duplicate|cash\s*bill)\b|"
    r"www\.|\.com\b|tel\s*:|phone\s*:|gstin)",
    re.I,
)
RE_BAD_ITEM_CTX = re.compile(
    r"^\s*(?:sub\s*total|subtotal|grand\s*total|total|balance|amount\s*due|cash|change|visa|mastercard|"
    r"amex|debit|credit|upi|tender|coupons?\s*tendered|loyalty|air\s*miles|tax|gst|cgst|sgst|igst|vat|hst|pst|thank)\b",
    re.I,
)


def _is_garbage_vendor(s: str | None) -> bool:
    if not s:
        return True
    t = str(s).strip()
    if len(t) < 3 or len(t) > 65 or RE_GARBAGE_VENDOR.search(t):
        return True
    al = [c for c in t if c.isalnum()]
    return (not al) or (sum(c.isalpha() for c in al) / len(al) < 0.45)


def rebuild_row_context(tokens: list[dict[str, Any]]) -> list[dict[str, Any]]:
    items = []
    for t in tokens:
        txt = str(t.get("text") or t.get("raw") or "").strip()
        if not txt:
            continue
        bn = t.get("box_norm")
        if bn and len(bn) == 4:
            x0, y0, x1, y1 = float(bn[0]), float(bn[1]), float(bn[2]), float(bn[3])
        else:
            x0, y0, x1, y1 = float(t.get("x0", 0.0)), float(t.get("y0", 0.0)), float(t.get("x1", 1.0)), float(t.get("y1", 1.0))
        items.append(((y0 + y1) * 0.5, x0, y0, x1, y1, txt, float(t.get("conf", 1.0))))
    if not items:
        return []
    items.sort(key=lambda r: (int(r[0] * 50), r[1]))
    rows: list[list[tuple]] = []
    for it in items:
        if not rows or abs(it[0] - rows[-1][0][0]) > 0.018:
            rows.append([it])
        else:
            rows[-1].append(it)
    n_rows = max(1, len(rows))
    out = []
    for ri, row in enumerate(rows):
        row.sort(key=lambda r: r[1])
        rtxt = " ".join(r[5] for r in row).lower()
        has_m = bool(RE_NUM_MONEY.search(rtxt))
        is_hdr = ri < max(3, int(n_rows * 0.12))
        is_tot = bool(RE_TOT_CTX.search(rtxt))
        is_tax = bool(RE_TAX_CTX.search(rtxt))
        is_pay = bool(RE_PAY_CTX.search(rtxt))
        for ci, (_, x0, y0, x1, y1, txt, conf) in enumerate(row):
            out.append({
                "text": txt, "x0": x0, "y0": y0, "x1": x1, "y1": y1, "conf": conf,
                "row_idx": ri, "col_idx": ci, "row_len": len(row),
                "row_norm": ri / max(1, n_rows - 1),
                "row_has_money": has_m, "row_is_header": is_hdr,
                "row_is_leftmost": ci == 0, "row_is_rightmost": ci == len(row) - 1,
                "row_is_pay_ctx": is_pay, "row_is_tax_ctx": is_tax, "row_is_total_ctx": is_tot,
                "row_text_low": rtxt[:160],
            })
    return out


def parse_money_rc6(txt: str, idr: bool, allow_colon: bool = False) -> int | None:
    s = str(txt or "").strip()
    if not s or s.endswith("%"):
        return None
    if allow_colon and re.match(r"^\d{1,4}:\d{2}$", s):
        s = s.replace(":", ".")
    v = parse_money_locale(s, idr)
    if v is not None and v > 0:
        return v
    af = parse_amount_fast(s, idr)
    return int(round(af * 100)) if (af is not None and af > 0) else None


def dual_balance(p: dict[str, Any]) -> tuple[bool, bool, bool]:
    gt = p.get("grand_total_paise")
    sub = p.get("subtotal_paise")
    tax = p.get("tax_paise") or 0
    disc = abs(p.get("discount_paise") or 0)
    fee = p.get("fee_paise") or 0
    rnd = p.get("round_off_paise") or 0
    ivs = [i.get("total_paise") for i in (p.get("items") or []) if isinstance(i, dict) and i.get("total_paise") is not None]
    s_it = sum(ivs) if ivs else None
    h_bal = False
    if gt is not None and sub is not None:
        h_bal = any(abs(e - gt) <= 5 for e in (sub + tax + fee + rnd - disc, sub + tax - disc, sub + tax, sub - disc))
    elif gt is not None and sub is None and s_it is not None:
        h_bal = any(abs(e - gt) <= 5 for e in (s_it + tax + fee + rnd - disc, s_it - disc, s_it))
    i_bal = False
    if s_it is not None and (sub is not None or gt is not None):
        if sub is not None:
            i_bal = abs(s_it - sub) <= 5 or abs(s_it - disc - sub) <= 5
        else:
            i_bal = abs((s_it + tax + fee + rnd - disc) - gt) <= 5 or abs(s_it - gt) <= 5
    return (h_bal and i_bal), h_bal, i_bal


def apply_accounting_rules(p: dict[str, Any], tokens: list[dict[str, Any]], idr: bool) -> dict[str, Any]:
    out = dict(p)
    full_blob = " ".join(t["row_text_low"] for t in tokens).lower()
    row_map: dict[int, str] = {}
    row_nums: dict[int, list[int]] = {}
    for t in tokens:
        ri = t["row_idx"]
        row_map[ri] = (row_map.get(ri, "") + " " + t["text"]).strip()
        if not t["text"].strip().endswith("%"):
            v = parse_money_locale(t["text"], idr)
            if v is not None and v > 0:
                row_nums.setdefault(ri, []).append(v)
    if re.search(r"\bcgs[t1i]\b", full_blob) and re.search(r"\bsgs[t1i]\b", full_blob):
        c_vals = [row_nums[ri][-1] for ri, rt in row_map.items() if re.search(r"\bcgs[t1i]\b", rt, re.I) and row_nums.get(ri)]
        s_vals = [row_nums[ri][-1] for ri, rt in row_map.items() if re.search(r"\bsgs[t1i]\b", rt, re.I) and row_nums.get(ri)]
        if c_vals and s_vals:
            tsum = c_vals[-1] + s_vals[-1]
            sub, gt, cur = out.get("subtotal_paise"), out.get("grand_total_paise"), out.get("tax_paise")
            if cur is None or abs(cur * 2 - tsum) <= 4 or (sub and gt and abs((sub + tsum) - gt) <= 10):
                out["tax_paise"] = tsum
    return out


def build_scalar_candidates(toks: list[dict[str, Any]], probs: np.ndarray):
    n = min(len(toks), probs.shape[0])
    idr = is_idr_locale(toks)
    cands_raw = []; amts = []
    for i in range(n):
        txt = str(toks[i].get("text") or "").strip()
        if txt.endswith("%"):
            continue
        a = parse_amount_fast(txt, idr)
        if a is not None and 0 < a < 1e9:
            cands_raw.append((i, a))
            amts.append((toks[i]["row_idx"], int(round(a * 100))))
    if not cands_raw:
        return []
    vals = sorted(set(round(a, 2) for _, a in cands_raw), reverse=True)
    max_a = vals[0]; sec_a = vals[1] if len(vals) > 1 else 0.0
    rank_m = {v: r / max(1, len(vals) - 1) for r, v in enumerate(vals)}
    cents_sub = amts[-40:]; sum_set = set(); diff_set = set()
    for p in range(len(cents_sub)):
        rp, vp = cents_sub[p]
        for q in range(p + 1, len(cents_sub)):
            rq, vq = cents_sub[q]
            if rp != rq:
                sum_set.add(vp + vq); diff_set.add(abs(vp - vq))
    last_idx = cands_raw[-1][0]
    out = []
    for idx, a in cands_raw:
        t = toks[idx]; rl = str(t.get("row_text_low") or "").lower(); ac = int(round(a * 100)); pr = probs[idx]
        f = np.array([
            float(pr[L2I["GRAND_TOTAL"]]), float(pr[L2I["SUBTOTAL"]]), float(pr[L2I["TAX"]]),
            float(pr[L2I["LINE_TOTAL"]]), float(pr[L2I["DISCOUNT"]]), float(pr[L2I["O"]]),
            float(t.get("row_norm", 0.0)), float(t.get("x0", 0.0)), float(t.get("x1", 0.0)),
            float(np.clip(a / max_a, 0.0, 2.0)), float(1.0 - rank_m.get(round(a, 2), 1.0)),
            1.0 if abs(a - max_a) <= 0.02 else 0.0,
            1.0 if (sec_a > 0 and abs(a - sec_a) <= 0.02) else 0.0,
            1.0 if idx == last_idx else 0.0,
            1.0 if ac in sum_set else 0.0,
            1.0 if any(abs(ac - s) <= 2 for s in sum_set) else 0.0,
            1.0 if ac in diff_set else 0.0,
            1.0 if t.get("row_is_total_ctx") else 0.0,
            1.0 if bool(re.search(r"\bsub[\s\-]*total\b|\btaxable\b|\bbefore\s*tax\b", rl)) else 0.0,
            1.0 if t.get("row_is_tax_ctx") else 0.0,
            1.0 if t.get("row_is_pay_ctx") else 0.0,
            1.0 if bool(re.search(r"\bgrand\s*total\b|\bnet\s*pay|\bamount\s*due|\bbalance\s*due\b|\btotal\s*due\b", rl)) else 0.0,
            1.0 if bool(re.search(r"\bchange\b|\bcash\b|\btender|\bkembali\b", rl)) else 0.0,
            1.0 if bool(re.search(r"\bcgs[t1i]\b|\bsgs[t1i]\b|\bigs[t1i]\b", rl)) else 0.0,
        ], dtype=np.float32)
        out.append((idx, f))
    return out


def _softmax(x: np.ndarray) -> np.ndarray:
    e = np.exp(x - x.max(axis=-1, keepdims=True))
    return e / e.sum(axis=-1, keepdims=True)


def fuse_rc61_fast(
    rc3_p: dict[str, Any],
    rir_tokens: list[dict[str, Any]],
    ensemble_sessions: list[tuple[ort.InferenceSession, str, float]],
    scalar_ranker: ort.InferenceSession | None = None,
) -> dict[str, Any]:
    toks = rebuild_row_context(rir_tokens)
    idr = is_idr_locale(toks)
    t0 = time.perf_counter()
    if toks:
        x_v2 = extract_features(toks[:MAX_SEQ], "v2")[None, ...]
        acc = None; w_sum = 0.0
        for sess, _, w in ensemble_sessions:
            pr = _softmax(sess.run(["logits"], {"features": x_v2})[0][0])
            acc = pr * w if acc is None else (acc + pr * w)
            w_sum += w
        probs = acc / max(1e-9, w_sum)
        n = min(len(toks), probs.shape[0])
        sc_probs = None
        if scalar_ranker is not None:
            cands = build_scalar_candidates(toks[:n], probs)
            if cands:
                cf = np.stack([c[1] for c in cands])
                lg = scalar_ranker.run(["logits"], {"cand_features": cf})[0]
                sig = 1.0 / (1.0 + np.exp(-np.clip(lg, -20.0, 20.0)))
                sc_probs = {cands[k][0]: sig[k] for k in range(len(cands))}
        tz = {toks[i]["row_idx"] for i in range(n) if toks[i].get("row_is_tax_ctx") or RE_INTL_TAX.search(str(toks[i].get("row_text_low") or ""))}
        def _pick(lbl, col, ex_pay=True, th=0.30):
            li = L2I[lbl]; cs = []
            for i in range(n):
                if ex_pay and toks[i].get("row_is_pay_ctx") and lbl != "GRAND_TOTAL":
                    continue
                txt = str(toks[i]["text"]).strip()
                if txt.endswith("%"):
                    continue
                p_bb = float(probs[i, li])
                p_sc = float(sc_probs[i][col]) if (sc_probs and i in sc_probs) else p_bb
                pc = 0.55 * p_bb + 0.45 * p_sc
                if pc >= 0.08:
                    v = parse_money_rc6(txt, idr, allow_colon=(lbl == "TAX" and toks[i]["row_idx"] in tz))
                    if v and v > 0:
                        cs.append((pc, float(toks[i].get("row_norm", 0.0)), v))
            if not cs: return None
            pool = [c for c in cs if c[0] >= th] or cs
            pool.sort(reverse=True)
            return pool[0][2]
        tx_rows = {}
        for i in range(n):
            txt = str(toks[i]["text"]).strip()
            if toks[i].get("row_is_pay_ctx") or txt.endswith("%"):
                continue
            ri = toks[i]["row_idx"]
            in_tz = (ri in tz) or ((ri - 1) in tz) or ((ri + 1) in tz)
            p_bb = float(probs[i, L2I["TAX"]])
            p_sc = float(sc_probs[i][2]) if (sc_probs and i in sc_probs) else p_bb
            pc = 0.55 * p_bb + 0.45 * p_sc
            if pc >= 0.30 or (in_tz and pc >= 0.12):
                v = parse_money_rc6(txt, idr, allow_colon=in_tz)
                if v and v > 0 and (ri not in tx_rows or pc > tx_rows[ri][0]):
                    tx_rows[ri] = (pc, v)
        v_cands = [
            (float(probs[i, L2I["VENDOR"]]), toks[i]["row_idx"], toks[i]["col_idx"], str(toks[i]["text"]).strip())
            for i in range(n)
            if float(toks[i].get("y0", 1.0)) <= 0.38 and float(probs[i, L2I["VENDOR"]]) >= 0.40
            and not RE_VENDOR_NOISE.search(str(toks[i]["text"])) and len(str(toks[i]["text"]).strip()) >= 2
        ]
        vendor = None
        if v_cands:
            v_cands.sort(key=lambda c: c[0], reverse=True)
            bri = v_cands[0][1]
            grp = sorted([c for c in v_cands if abs(c[1] - bri) <= 1 and c[0] >= 0.45], key=lambda c: (c[1], c[2]))
            vendor = " ".join(c[3] for c in grp[:6]).strip() or v_cands[0][3]
        d_cs = [(float(probs[i, L2I["DATE"]]), toks[i]["text"]) for i in range(n) if float(probs[i, L2I["DATE"]]) >= 0.30 and RE_DATE_ANY.search(str(toks[i]["text"]))]
        d_cs.sort(reverse=True)
        nn_p = {
            "grand_total_paise": _pick("GRAND_TOTAL", 0, ex_pay=False, th=0.30),
            "subtotal_paise": _pick("SUBTOTAL", 1, ex_pay=True, th=0.30),
            "tax_paise": sum(v for _, v in tx_rows.values()) if tx_rows else None,
            "vendor": vendor,
            "date": clean_date(d_cs[0][1]) if d_cs else None,
        }
    else:
        nn_p = {}
    nn_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    off = dict(rc3_p)
    if off.get("grand_total_paise") is None and nn_p.get("grand_total_paise") is not None:
        off["grand_total_paise"] = nn_p["grand_total_paise"]
    if off.get("subtotal_paise") is None and nn_p.get("subtotal_paise") is not None:
        off["subtotal_paise"] = nn_p["subtotal_paise"]
    if off.get("tax_paise") is None and nn_p.get("tax_paise") is not None:
        off["tax_paise"] = nn_p["tax_paise"]
    if _is_garbage_vendor(off.get("vendor")) and nn_p.get("vendor") and not _is_garbage_vendor(nn_p.get("vendor")):
        off["vendor"] = nn_p["vendor"]
    off["date"] = clean_date(off.get("date")) or nn_p.get("date")
    off = apply_accounting_rules(off, toks, idr)

    off_f, off_h, off_i = dual_balance(off)
    if (not off_h) and nn_p.get("grand_total_paise") is not None:
        cand = dict(off)
        cand["grand_total_paise"] = nn_p["grand_total_paise"]
        if nn_p.get("subtotal_paise") is not None: cand["subtotal_paise"] = nn_p["subtotal_paise"]
        if nn_p.get("tax_paise") is not None: cand["tax_paise"] = nn_p["tax_paise"]
        cand = apply_accounting_rules(cand, toks, idr)
        if dual_balance(cand)[1]:
            off = cand
            off_f, off_h, off_i = dual_balance(off)

    raw_text = "\n".join(str(t.get("raw") or "") for t in rir_tokens).strip()
    return {"result": off, "balance": {"full": off_f, "header": off_h, "items": off_i}, "raw_text": raw_text, "nn_ms": nn_ms}
