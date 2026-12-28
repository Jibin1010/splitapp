"""Deterministic bounded joint candidate resolver (Section 9.1 — addresses RANKING=10/99)."""
from __future__ import annotations

import itertools
from decimal import Decimal
from typing import Any

from .accounting_v3 import reconcile_ledger
from .candidates import FieldCandidate


DEFAULT_WEIGHTS = {
    "local_field_evidence": 1.0,
    "spatial_label_support": 1.2,
    "column_section_support": 0.7,
    "cross_field_support": 0.8,
    "role_conflict_penalty": 1.5,
    "unsupported_correction_penalty": 0.6,
    "accounting_exact_bonus": 2.0,
    "accounting_mismatch_penalty": 1.8,
    "settlement_mismatch_penalty": 0.9,
    "unexplained_total_penalty": 1.0,
    "ambiguity_margin_epsilon": 0.35,
    "max_assignments_evaluated": 64,
    "max_candidates_per_field": 8,
}


def _to_dec(v: str | None) -> Decimal | None:
    if v is None:
        return None
    try:
        return Decimal(v)
    except Exception:
        return None


def _score_candidate_base(c: FieldCandidate, w: dict[str, float]) -> float:
    return (
        w["local_field_evidence"] * c.local_score
        + w["spatial_label_support"] * c.spatial_score
        + (w["column_section_support"] * 0.5 if c.in_expected_section else 0.0)
        - w["unsupported_correction_penalty"] * c.correction_cost
    )


def resolve_joint(
    candidates: dict[str, list[FieldCandidate]],
    items: list[dict[str, Any]],
    weights: dict[str, float] | None = None,
    basket_adjustments: list[dict[str, Any]] | None = None,
    use_accounting: bool = True,
) -> dict[str, Any]:
    """Deterministically resolve competing field hypotheses with bounded search and full explanation."""
    w = {**DEFAULT_WEIGHTS, **(weights or {})}
    max_eval = int(w["max_assignments_evaluated"])
    eps = float(w["ambiguity_margin_epsilon"])

    # Pick single-field winners for non-coupled metadata fields deterministically
    def _pick_single(fld: str) -> tuple[FieldCandidate | None, FieldCandidate | None, float]:
        cs = candidates.get(fld) or []
        if not cs:
            return None, None, 0.0
        scored = sorted(
            cs,
            key=lambda c: (-round(_score_candidate_base(c, w), 6), c.correction_cost, -c.source_count, c.id),
        )
        top = scored[0]
        # Second DISTINCT non-missing value (or missing)
        sec = next((x for x in scored[1:] if x.value != top.value), None)
        margin = (_score_candidate_base(top, w) - _score_candidate_base(sec, w)) if sec else 1.0
        return top, sec, margin

    fixed_fields: dict[str, FieldCandidate | None] = {}
    margins: dict[str, float] = {}
    alternatives: dict[str, list[dict[str, Any]]] = {}

    for fld in ("vendor", "date", "time", "bill_no", "currency", "cgst", "sgst", "igst", "service_charge", "round_off", "discount", "tendered", "change", "refund", "tip"):
        top, sec, mg = _pick_single(fld)
        fixed_fields[fld] = top
        margins[fld] = round(mg, 4)
        alternatives[fld] = [c.to_dict() for c in (candidates.get(fld) or []) if c is not top and c.value is not None][:3]

    # Jointly resolve coupled monetary quartet: (grand_total, subtotal, tax) + currency
    gt_pool = sorted(
        candidates.get("grand_total") or [],
        key=lambda c: (-round(_score_candidate_base(c, w), 6), c.correction_cost, c.id),
    )[:4]
    sub_pool = sorted(
        candidates.get("subtotal") or [],
        key=lambda c: (-round(_score_candidate_base(c, w), 6), c.correction_cost, c.id),
    )[:3]
    tax_pool = sorted(
        candidates.get("tax") or [],
        key=lambda c: (-round(_score_candidate_base(c, w), 6), c.correction_cost, c.id),
    )[:3]

    if not gt_pool:
        gt_pool = [FieldCandidate(id="c.grand_total.empty", field="grand_total", value=None, raw="", provenance="missing")]
    if not sub_pool:
        sub_pool = [FieldCandidate(id="c.subtotal.empty", field="subtotal", value=None, raw="", provenance="missing")]
    if not tax_pool:
        tax_pool = [FieldCandidate(id="c.tax.empty", field="tax", value=None, raw="", provenance="missing")]

    curr_val = fixed_fields["currency"].value if fixed_fields.get("currency") else None
    cgst_d = _to_dec(fixed_fields["cgst"].value) if fixed_fields.get("cgst") else None
    sgst_d = _to_dec(fixed_fields["sgst"].value) if fixed_fields.get("sgst") else None
    igst_d = _to_dec(fixed_fields["igst"].value) if fixed_fields.get("igst") else None
    svc_d = _to_dec(fixed_fields["service_charge"].value) if fixed_fields.get("service_charge") else None
    rnd_d = _to_dec(fixed_fields["round_off"].value) if fixed_fields.get("round_off") else None
    disc_d = _to_dec(fixed_fields["discount"].value) if fixed_fields.get("discount") else None
    if disc_d is None and basket_adjustments:
        disc_d = sum((Decimal(str(a["amount"])) for a in basket_adjustments if a.get("amount") is not None), Decimal("0"))
    tender_d = _to_dec(fixed_fields["tendered"].value) if fixed_fields.get("tendered") else None
    change_d = _to_dec(fixed_fields["change"].value) if fixed_fields.get("change") else None
    tip_d = _to_dec(fixed_fields["tip"].value) if fixed_fields.get("tip") else None
    refund_d = _to_dec(fixed_fields["refund"].value) if fixed_fields.get("refund") else None

    evaluated: list[tuple[float, dict[str, Any], dict[str, FieldCandidate]]] = []
    for gt_c, sub_c, tax_c in itertools.islice(itertools.product(gt_pool, sub_pool, tax_pool), max_eval):
        # Role-conflict guard: illegal reuse of SAME printed value as subtotal AND tax or grand_total < tax
        gt_d = _to_dec(gt_c.value)
        sub_d = _to_dec(sub_c.value)
        tax_d = _to_dec(tax_c.value)

        # Reject impossible ordering
        conflict_pen = 0.0
        if gt_d is not None and tax_d is not None and gt_d > 0 and tax_d >= gt_d:
            conflict_pen += w["role_conflict_penalty"] * 2.0
        if gt_d is not None and sub_d is not None and gt_d > 0 and sub_d > gt_d and (disc_d is None or disc_d == 0):
            # Unless discount explains subtotal > grand_total, penalize picking subtotal > total!
            conflict_pen += w["role_conflict_penalty"]
        # Prevent identical token span from serving as BOTH grand_total and tax
        if gt_c.value is not None and tax_c.value is not None and set(gt_c.evidence_ids) and set(gt_c.evidence_ids) == set(tax_c.evidence_ids):
            conflict_pen += w["role_conflict_penalty"] * 2.0

        base_sc = (
            _score_candidate_base(gt_c, w)
            + _score_candidate_base(sub_c, w)
            + _score_candidate_base(tax_c, w)
            - conflict_pen
        )
        # Missing grand_total penalty when real candidates exist
        if gt_c.value is None and any(x.value is not None for x in gt_pool):
            base_sc -= w["unexplained_total_penalty"]
        # Pre-tip standalone "AMOUNT" fallback must not override an explicit printed "TOTAL"
        if gt_c.anchor_label == "amount_fallback" and any(x.anchor_label in ("grand_total_strong", "total_plain") and x.value is not None for x in gt_pool):
            base_sc -= w["role_conflict_penalty"] * 3.0

        # Accounting bonus/penalty
        acct = reconcile_ledger(
            currency=curr_val,
            items=items,
            printed_subtotal=sub_d,
            printed_tax=tax_d,
            cgst=cgst_d,
            sgst=sgst_d,
            igst=igst_d,
            basket_discount=disc_d,
            service_charge=svc_d,
            cash_rounding=rnd_d,
            printed_total=gt_d,
            tenders=[tender_d] if tender_d is not None else [],
            change=change_d,
            refund_payout=refund_d,
            tip=tip_d,
        )
        acct_delta = 0.0
        if use_accounting:
            gt_chk = next((ck for ck in acct["checks"] if ck["name"] == "grand_total_check"), None)
            if gt_chk:
                if gt_chk["status"] == "exact":
                    acct_delta += w["accounting_exact_bonus"]
                elif gt_chk["status"] == "within_tolerance":
                    acct_delta += w["accounting_exact_bonus"] * 0.75
                elif gt_chk["status"] in ("mismatch", "ambiguous_basis"):
                    acct_delta -= w["accounting_mismatch_penalty"]
            pay_chk = next((ck for ck in acct["checks"] if ck["name"] == "payment_settlement"), None)
            if pay_chk:
                if pay_chk["status"] == "exact":
                    acct_delta += w["cross_field_support"]
                elif pay_chk["status"] == "mismatch":
                    acct_delta -= w["settlement_mismatch_penalty"]

        total_sc = round(base_sc + acct_delta, 6)
        evaluated.append((total_sc, acct, {"grand_total": gt_c, "subtotal": sub_c, "tax": tax_c}))

    # Deterministic sort: score desc -> printed evidence preferred -> non-zero total over zero ONLY when
    # positive items exist & no refund/full-discount explains zero -> lower correction_cost -> stable ID
    items_sum_pos = sum(
        (Decimal(str(it.get("net_amount") or 0)) for it in items if it.get("net_amount") is not None),
        Decimal("0"),
    ) > Decimal("0")
    has_full_disc = (disc_d is not None and disc_d < Decimal("0"))
    has_refund = (refund_d is not None)

    def _zero_pen_rank(gt_c: FieldCandidate) -> int:
        dv = _to_dec(gt_c.value)
        if dv is not None and dv == Decimal("0") and items_sum_pos and not has_full_disc and not has_refund:
            return 1
        return 0

    evaluated.sort(
        key=lambda x: (
            -x[0],
            0 if x[2]["grand_total"].provenance == "printed" else 1,
            _zero_pen_rank(x[2]["grand_total"]),
            round(x[2]["grand_total"].correction_cost + x[2]["subtotal"].correction_cost + x[2]["tax"].correction_cost, 6),
            x[2]["grand_total"].id, x[2]["subtotal"].id, x[2]["tax"].id,
        )
    )
    best_sc, best_acct, best_trio = evaluated[0]
    winners: dict[str, FieldCandidate | None] = {**fixed_fields, **best_trio}

    # Margins vs best DISTINCT grand_total/subtotal/tax
    review_reasons = list(best_acct.get("review_reasons") or [])
    for fld in ("grand_total", "subtotal", "tax"):
        win_v = best_trio[fld].value
        sec = next((x for x in evaluated[1:] if x[2][fld].value != win_v), None)
        mg = round(best_sc - sec[0], 4) if sec else 1.0
        margins[fld] = mg
        alternatives[fld] = [c.to_dict() for c in (candidates.get(fld) or []) if c.value != win_v and c.value is not None][:3]
        if fld == "grand_total" and sec and sec[2][fld].value is not None and mg < eps:
            review_reasons.append("close_competing_grand_total")

    # Mandatory ambiguity/review flags
    if winners.get("date") and winners["date"].locale_ambiguous:
        review_reasons.append("ambiguous_date_dm_conflict")
    if winners.get("grand_total") and winners["grand_total"].locale_ambiguous:
        review_reasons.append("ambiguous_locale_or_decimal")
    if winners.get("grand_total") is None or winners["grand_total"].value is None:
        review_reasons.append("missing_required_critical_field")

    return {
        "winners": {k: (v.to_dict() if v is not None else None) for k, v in winners.items()},
        "margins": margins,
        "alternatives": alternatives,
        "accounting": best_acct,
        "resolver_score": best_sc,
        "assignments_evaluated": len(evaluated),
        "review_reasons": sorted(set(review_reasons)),
    }
