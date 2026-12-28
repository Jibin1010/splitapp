"""Step 5: Strengthened deterministic integer-paise/cent accounting verifier.

Explicitly classifies reconciliation mode & catches impossible totals without faking balanced state:
  - exclusive_tax      : items_sum + svc - disc + tax + rnd == grand_total
  - inclusive_tax      : items_sum + svc - disc + rnd == grand_total (tax already inside item prices)
  - cash_rounding_5sen : |expected - grand_total| <= 5 (Malaysia/SG/AU cash rounding)
  - summary_only       : subtotal + svc - disc + tax + rnd == grand_total (items incomplete)
  - unbalanced         : mismatch or missing grand_total
"""
from __future__ import annotations

from typing import Any


def verify_receipt(res: dict[str, Any]) -> dict[str, Any]:
    items = res.get("items") or []
    items_sum = sum(int(it.get("total_paise") or 0) for it in items)
    sub = res.get("subtotal_paise")
    cg = res.get("cgst_paise")
    sg = res.get("sgst_paise")
    tx = res.get("tax_paise")
    tax_eff = (int(cg or 0) + int(sg or 0)) if (cg is not None or sg is not None) else int(tx or 0)
    disc_abs = abs(int(res.get("discount_paise") or 0))
    svc = int(res.get("service_charge_paise") or 0)
    rnd = int(res.get("round_off_paise") or 0)
    gt = res.get("grand_total_paise")

    sanity_flags: list[str] = []
    if gt is not None and gt < 0:
        sanity_flags.append("negative_grand_total")
    if sub is not None and sub < 0:
        sanity_flags.append("negative_subtotal")
    if gt is not None and sub is not None and sub > 0 and gt < sub - disc_abs - 5:
        sanity_flags.append("grand_total_below_subtotal")
    if gt is not None and tax_eff > 0 and gt == tax_eff and (sub or items_sum) > tax_eff:
        sanity_flags.append("grand_total_equals_tax")
    if sub is not None and items and abs(items_sum - sub) > 2:
        sanity_flags.append("items_incomplete")

    has_items = bool(items)
    items_match_sub = (sub is None) or (has_items and abs(items_sum - int(sub)) <= 2)

    exp_excl = items_sum + tax_eff + svc - disc_abs + rnd
    exp_incl = items_sum + svc - disc_abs + rnd
    sub_excl = (int(sub) + tax_eff + svc - disc_abs + rnd) if sub is not None else None
    sub_incl = (int(sub) + svc - disc_abs + rnd) if sub is not None else None

    balanced = False
    summary_balanced = False
    mode = "unbalanced"
    rounding_delta: int | None = None

    if gt is not None and gt > 0:
        gt_i = int(gt)
        if has_items and items_match_sub and abs(exp_excl - gt_i) <= 2:
            balanced = True
            summary_balanced = True
            mode = "exclusive_tax"
            rounding_delta = gt_i - exp_excl
        elif has_items and items_match_sub and abs(exp_incl - gt_i) <= 2:
            balanced = True
            summary_balanced = True
            mode = "inclusive_tax"
            rounding_delta = gt_i - exp_incl
        elif has_items and items_match_sub and (abs(exp_excl - gt_i) <= 5 or abs(exp_incl - gt_i) <= 5):
            # Explicit 5-sen cash rounding (e.g. MY/SG/AU when rounding line is omitted)
            best_exp = exp_excl if abs(exp_excl - gt_i) <= abs(exp_incl - gt_i) else exp_incl
            balanced = True
            summary_balanced = True
            mode = "cash_rounding_5sen"
            rounding_delta = gt_i - best_exp
        elif sub_excl is not None and abs(sub_excl - gt_i) <= 2:
            summary_balanced = True
            mode = "summary_only"
            rounding_delta = gt_i - sub_excl
        elif sub_incl is not None and abs(sub_incl - gt_i) <= 2:
            summary_balanced = True
            mode = "summary_only"
            rounding_delta = gt_i - sub_incl

    return {
        "items_sum_paise": items_sum,
        "math_balanced": balanced,
        "summary_balanced": summary_balanced,
        "reconciliation_mode": mode,
        "rounding_delta_paise": rounding_delta,
        "sanity_flags": sanity_flags,
    }
