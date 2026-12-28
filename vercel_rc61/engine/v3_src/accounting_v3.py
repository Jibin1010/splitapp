"""Pure-Decimal non-duplicating accounting ledger & reconciliation engine (Section 9.2–9.4)."""
from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal, ROUND_HALF_UP, getcontext
from typing import Any

from .locale_money import currency_precision

getcontext().prec = 28

# Canonical check outcome states (Section 9.3)
EXACT = "exact"
WITHIN_TOLERANCE = "within_tolerance"
MISMATCH = "mismatch"
INSUFFICIENT = "insufficient_evidence"
AMBIGUOUS = "ambiguous_basis"
UNSUPPORTED = "unsupported"
NOT_APPLICABLE = "not_applicable"


@dataclass
class LedgerEntry:
    entry_id: str
    kind: str  # item | basket_discount | tax | fee | cash_rounding | tender | change | refund_payout
    amount: Decimal  # signed economic convention: charges +, credits/discounts -, refund total -
    currency: str
    scope: str = "document"
    already_included_in: str | None = None
    evidence_ids: list[str] = field(default_factory=list)
    note: str = ""


@dataclass
class EquationCheck:
    name: str
    status: str  # exact | within_tolerance | mismatch | insufficient_evidence | ambiguous_basis | unsupported | not_applicable
    inputs: dict[str, str]
    expected: str | None
    printed: str | None
    residual: str | None
    tolerance: str
    reason: str
    independent: bool = True

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "status": self.status,
            "inputs": self.inputs,
            "expected": self.expected,
            "printed": self.printed,
            "residual": self.residual,
            "tolerance": self.tolerance,
            "reason": self.reason,
            "independent": self.independent,
        }


def _q_unit(currency: str | None) -> Decimal:
    p = currency_precision(currency if currency and not currency.endswith("_AMBIG") else None)
    return Decimal(10) ** (-p)


def _round_curr(v: Decimal, currency: str | None) -> Decimal:
    return v.quantize(_q_unit(currency), rounding=ROUND_HALF_UP)


def reconcile_ledger(
    *,
    currency: str | None = None,
    items: list[dict[str, Any]] | None = None,
    printed_subtotal: Decimal | None = None,
    printed_tax: Decimal | None = None,
    cgst: Decimal | None = None,
    sgst: Decimal | None = None,
    igst: Decimal | None = None,
    tax_basis: str = "unknown",  # exclusive | inclusive | unknown
    basket_discount: Decimal | None = None,  # negative economic value
    service_charge: Decimal | None = None,
    cash_rounding: Decimal | None = None,
    printed_total: Decimal | None = None,
    tenders: list[Decimal] | None = None,
    change: Decimal | None = None,
    refund_payout: Decimal | None = None,
    exchange_rates: dict[str, Decimal] | None = None,
    tip: Decimal | None = None,
    allow_derived_total: bool = True,
) -> dict[str, Any]:
    """Run deterministic, non-duplicating Decimal accounting verification."""
    checks: list[EquationCheck] = []
    entries: list[LedgerEntry] = []
    items = items or []
    tenders = tenders or []
    curr_norm = currency or "UNKNOWN"
    unit = _q_unit(None if curr_norm in ("UNKNOWN", "USD_AMBIG") else curr_norm)

    # 1) Multi-currency partition check (NEVER sum USD + CAD without FX!)
    item_currencies = {str(it.get("currency") or curr_norm) for it in items if it.get("currency") not in (None, "UNKNOWN")}
    if curr_norm not in ("UNKNOWN",):
        item_currencies.add(curr_norm)
    distinct_real_curr = {c for c in item_currencies if c not in ("UNKNOWN", "USD_AMBIG")}
    if len(distinct_real_curr) > 1 and not exchange_rates:
        # Build separated per-currency ledgers & return insufficient_evidence for cross-currency sum!
        by_curr: dict[str, str] = {}
        for c in sorted(distinct_real_curr):
            tot_c = sum(
                (Decimal(str(it["net_amount"])) for it in items if str(it.get("currency")) == c and it.get("net_amount") is not None),
                Decimal("0"),
            )
            by_curr[c] = str(_round_curr(tot_c, c))
        checks.append(EquationCheck(
            name="multi_currency_partition",
            status=INSUFFICIENT,
            inputs={"currencies": ",".join(sorted(distinct_real_curr))},
            expected=None,
            printed=str(printed_total) if printed_total is not None else None,
            residual=None,
            tolerance="0",
            reason="Multiple currencies present without explicit exchange rate; no cross-currency sum performed.",
        ))
        return {
            "currency": None,
            "currencies_partitioned": by_curr,
            "tax_basis": tax_basis,
            "printed_total": str(printed_total) if printed_total is not None else None,
            "derived_total": None,
            "unrounded_total": None,
            "cash_rounding": None,
            "items_sum": None,
            "effective_tax": None,
            "settlement_net": None,
            "checks": [c.to_dict() for c in checks],
            "math_balanced": False,
            "summary_balanced": False,
            "contradiction": False,
            "insufficient_evidence": True,
            "review_reasons": ["mixed_currency_without_fx"],
        }

    # 2) Deduplicate repeated OCR item evidence ONLY when identical evidence_ids tuple (never dedup distinct purchases!)
    seen_ev_keys: set[tuple[str, ...]] = set()
    active_items: list[dict[str, Any]] = []
    for idx, it in enumerate(items):
        ev = tuple(sorted(str(x) for x in (it.get("evidence_ids") or [])))
        if ev and it.get("ocr_duplicate_of") is not None:
            continue
        if ev and ev in seen_ev_keys and it.get("allow_duplicate_row", False) is False and it.get("same_region_dup", False):
            continue
        if ev:
            seen_ev_keys.add(ev)
        active_items.append(it)

    # 3) Extended-item & net-item checks
    items_sum = Decimal("0")
    has_item_sum = False
    ext_mismatches = 0
    for idx, it in enumerate(active_items):
        qty = Decimal(str(it["qty"])) if it.get("qty") is not None else None
        up = Decimal(str(it["unit_price"])) if it.get("unit_price") is not None else None
        gross = Decimal(str(it["gross_amount"])) if it.get("gross_amount") is not None else None
        net = Decimal(str(it["net_amount"])) if it.get("net_amount") is not None else None
        already_net = bool(it.get("printed_net_includes_discount", False))
        adjs = it.get("linked_adjustments") or []
        adj_sum = sum((Decimal(str(a["amount"])) for a in adjs if a.get("amount") is not None), Decimal("0"))

        if qty is not None and up is not None and gross is not None:
            exp_ext = _round_curr(qty * up, curr_norm)
            res = gross - exp_ext
            st = EXACT if res == Decimal("0") else (WITHIN_TOLERANCE if abs(res) <= unit else MISMATCH)
            if st == MISMATCH:
                ext_mismatches += 1
            checks.append(EquationCheck(
                name=f"extended_item_{idx}", status=st,
                inputs={"qty": str(qty), "unit_price": str(up)},
                expected=str(exp_ext), printed=str(gross), residual=str(res),
                tolerance=str(unit), reason="qty * unit_price",
            ))

        # Avoid double-counting item discount when printed net line already includes it!
        if net is not None:
            contrib = net
            if gross is not None and adjs and not already_net:
                exp_net = gross + adj_sum
                res_n = net - exp_net
                st_n = EXACT if res_n == Decimal("0") else (WITHIN_TOLERANCE if abs(res_n) <= unit else MISMATCH)
                checks.append(EquationCheck(
                    name=f"net_item_{idx}", status=st_n,
                    inputs={"gross": str(gross), "adjustments": str(adj_sum)},
                    expected=str(exp_net), printed=str(net), residual=str(res_n),
                    tolerance=str(unit), reason="gross + signed item adjustments",
                ))
        elif gross is not None:
            contrib = gross if already_net else (gross + adj_sum)
        else:
            continue

        entries.append(LedgerEntry(
            entry_id=f"item_{idx}", kind="item", amount=contrib, currency=curr_norm,
            evidence_ids=list(it.get("evidence_ids") or []),
        ))
        items_sum += contrib
        has_item_sum = True

    # 4) Effective tax (NEVER double-count CGST+SGST + printed_tax!)
    split_tax = None
    if cgst is not None or sgst is not None or igst is not None:
        split_tax = (cgst or Decimal("0")) + (sgst or Decimal("0")) + (igst or Decimal("0"))
    if split_tax is not None and printed_tax is not None:
        res_t = printed_tax - split_tax
        checks.append(EquationCheck(
            name="tax_split_reconcile",
            status=EXACT if res_t == 0 else (WITHIN_TOLERANCE if abs(res_t) <= unit else MISMATCH),
            inputs={"cgst": str(cgst or 0), "sgst": str(sgst or 0), "igst": str(igst or 0)},
            expected=str(split_tax), printed=str(printed_tax), residual=str(res_t),
            tolerance=str(unit), reason="split GST components sum to printed tax",
        ))
        effective_tax = printed_tax
    else:
        effective_tax = printed_tax if printed_tax is not None else split_tax

    # Signed basket discount (ensure negative economic contribution exactly once!)
    disc = Decimal("0")
    if basket_discount is not None:
        disc = -abs(basket_discount) if basket_discount > 0 else basket_discount

    svc = service_charge or Decimal("0")
    rnd = cash_rounding or Decimal("0")

    # 5) Determine tax basis automatically ONLY when evidence is decisive!
    basis = tax_basis
    if basis == "unknown" and printed_total is not None and printed_subtotal is not None:
        base_with_disc = printed_subtotal + disc + svc + rnd
        tax_v = effective_tax or Decimal("0")
        if abs((base_with_disc + tax_v) - printed_total) <= unit and tax_v > 0:
            basis = "exclusive"
        elif abs(base_with_disc - printed_total) <= unit:
            basis = "inclusive"
        else:
            basis = "ambiguous"
    elif basis == "unknown" and printed_total is not None and has_item_sum:
        tax_v = effective_tax or Decimal("0")
        if abs((items_sum + disc + svc + rnd + tax_v) - printed_total) <= unit and tax_v > 0:
            basis = "exclusive"
        elif abs((items_sum + disc + svc + rnd) - printed_total) <= unit:
            basis = "inclusive"

    # 6) Item subtotal check
    review_reasons: list[str] = []
    if has_item_sum and printed_subtotal is not None:
        exp_sub_no_disc = items_sum
        exp_sub_with_disc = items_sum + disc
        # Prefer exact match on either pre-discount or post-discount subtotal basis
        if abs(exp_sub_no_disc - printed_subtotal) <= abs(exp_sub_with_disc - printed_subtotal):
            exp_sub, res_s, disc_applied_in_sub = exp_sub_no_disc, printed_subtotal - exp_sub_no_disc, False
        else:
            exp_sub, res_s, disc_applied_in_sub = exp_sub_with_disc, printed_subtotal - exp_sub_with_disc, True
        st_s = EXACT if res_s == 0 else (WITHIN_TOLERANCE if abs(res_s) <= unit else MISMATCH)
        checks.append(EquationCheck(
            name="item_subtotal", status=st_s,
            inputs={"items_sum": str(items_sum), "discount_in_subtotal": str(disc_applied_in_sub)},
            expected=str(exp_sub), printed=str(printed_subtotal), residual=str(res_s),
            tolerance=str(unit), reason="sum(in-scope items) vs printed subtotal",
        ))
    else:
        disc_applied_in_sub = False
        checks.append(EquationCheck(
            name="item_subtotal", status=INSUFFICIENT,
            inputs={"has_items": str(has_item_sum), "has_subtotal": str(printed_subtotal is not None)},
            expected=None, printed=str(printed_subtotal) if printed_subtotal is not None else None,
            residual=None, tolerance=str(unit), reason="missing items or printed subtotal",
        ))

    # 7) Invoice Grand Total equation (NEVER fabricate discount, NEVER add inclusive tax twice!)
    derived_unrounded: Decimal | None = None
    base_val: Decimal | None = None
    if printed_subtotal is not None:
        base_val = printed_subtotal
        disc_for_total = Decimal("0") if disc_applied_in_sub else disc
    elif has_item_sum:
        base_val = items_sum
        disc_for_total = disc
    else:
        disc_for_total = disc

    tax_add = (effective_tax or Decimal("0")) if basis == "exclusive" else Decimal("0")
    if base_val is not None:
        # Handle explicit refund receipt (negative items sum with no positive charges)
        derived_unrounded = base_val + disc_for_total + svc + tax_add
        derived_total = derived_unrounded + rnd
    else:
        derived_total = None

    summary_balanced = False
    math_balanced = False
    contradiction = False
    if printed_total is not None and derived_total is not None:
        if basis == "ambiguous":
            checks.append(EquationCheck(
                name="grand_total_check", status=AMBIGUOUS,
                inputs={"base": str(base_val), "tax": str(effective_tax or 0), "disc": str(disc_for_total), "svc": str(svc), "rnd": str(rnd)},
                expected=str(derived_total), printed=str(printed_total),
                residual=str(printed_total - derived_total), tolerance=str(unit),
                reason="Neither tax-exclusive nor tax-inclusive total reconciles within tolerance.",
            ))
            contradiction = True
            review_reasons.append("accounting_mismatch_on_printed_total")
        else:
            res_gt = printed_total - derived_total
            # Also check tolerance scaled strictly by currency precision (no post-hoc loosening!)
            tol_gt = unit * Decimal("1")
            st_gt = EXACT if res_gt == 0 else (WITHIN_TOLERANCE if abs(res_gt) <= tol_gt else MISMATCH)
            if st_gt in (EXACT, WITHIN_TOLERANCE):
                summary_balanced = True
                if has_item_sum and ext_mismatches == 0:
                    math_balanced = True
                elif printed_subtotal is None:
                    math_balanced = True
            else:
                contradiction = True
                review_reasons.append("accounting_mismatch_on_printed_total")
            checks.append(EquationCheck(
                name="grand_total_check", status=st_gt,
                inputs={
                    "base": str(base_val),
                    "discount_applied": str(disc_for_total),
                    "service_charge": str(svc),
                    "tax_added": str(tax_add),
                    "tax_basis": basis,
                    "cash_rounding": str(rnd),
                },
                expected=str(derived_total), printed=str(printed_total),
                residual=str(res_gt), tolerance=str(tol_gt),
                reason="tax_exclusive_sale" if basis == "exclusive" else "tax_inclusive_sale",
            ))
    elif printed_total is None and derived_total is not None and allow_derived_total:
        # Printed total MUST stay missing! Derived is exposed separately with independent=False
        checks.append(EquationCheck(
            name="grand_total_check", status=INSUFFICIENT,
            inputs={"base": str(base_val), "tax_added": str(tax_add), "cash_rounding": str(rnd)},
            expected=str(derived_total), printed=None, residual=None,
            tolerance=str(unit), reason="Printed total missing; derived total exposed separately (not credited as printed).",
            independent=False,
        ))
    else:
        checks.append(EquationCheck(
            name="grand_total_check", status=INSUFFICIENT,
            inputs={"has_printed_total": str(printed_total is not None), "has_base": str(base_val is not None)},
            expected=None, printed=str(printed_total) if printed_total is not None else None,
            residual=None, tolerance=str(unit), reason="Insufficient operands for grand total check.",
        ))

    # 8) Payment / settlement check (separate from grand_total; supports multi-tender & refunds!)
    settlement_net: Decimal | None = None
    independent_status = "insufficient"
    false_balance_suspected = False
    if refund_payout is not None:
        settlement_net = abs(refund_payout)
        if printed_total is not None and printed_total < 0:
            res_p = abs(printed_total) - settlement_net
            checks.append(EquationCheck(
                name="refund_settlement",
                status=EXACT if res_p == 0 else (WITHIN_TOLERANCE if abs(res_p) <= unit else MISMATCH),
                inputs={"refund_total": str(printed_total), "refund_payout": str(settlement_net)},
                expected=str(abs(printed_total)), printed=str(settlement_net),
                residual=str(res_p), tolerance=str(unit), reason="economic refund matches outgoing payout",
            ))
    elif tenders:
        tender_sum = sum(tenders, Decimal("0"))
        chg = change or Decimal("0")
        settlement_net = tender_sum - chg
        target_settle = (printed_total + (tip or Decimal("0"))) if printed_total is not None else None
        if target_settle is not None:
            res_p = target_settle - settlement_net
            p_st = EXACT if res_p == 0 else (WITHIN_TOLERANCE if abs(res_p) <= unit else MISMATCH)
            checks.append(EquationCheck(
                name="payment_settlement",
                status=p_st,
                inputs={"tenders_sum": str(tender_sum), "change": str(chg), "tip": str(tip or 0)},
                expected=str(target_settle), printed=str(settlement_net),
                residual=str(res_p), tolerance=str(unit), reason="tender_sum - change == total (+ tip)",
            ))
            # Flag false-balance risk when grand_total matches items coincidentally yet conflicts with cash-change settlement!
            if p_st == MISMATCH and math_balanced and chg > Decimal("0"):
                false_balance_suspected = True
                review_reasons.append("payment_settlement_conflict")

    gt_chk_final = next((ck for ck in checks if ck.name == "grand_total_check"), None)
    if gt_chk_final is not None:
        if false_balance_suspected:
            independent_status = "contradictory"
        elif not gt_chk_final.independent:
            independent_status = "circular"
        elif gt_chk_final.status == EXACT:
            independent_status = "independent_exact"
        elif gt_chk_final.status == WITHIN_TOLERANCE:
            independent_status = "independent_within_tolerance"
        elif gt_chk_final.status == MISMATCH:
            independent_status = "contradictory"
        elif gt_chk_final.status == AMBIGUOUS:
            independent_status = "ambiguous"
        else:
            independent_status = "insufficient"

    return {
        "currency": None if curr_norm == "UNKNOWN" else curr_norm,
        "currencies_partitioned": None,
        "tax_basis": basis,
        "printed_total": str(printed_total) if printed_total is not None else None,
        "derived_total": str(derived_total) if (derived_total is not None and allow_derived_total) else None,
        "unrounded_total": str(derived_unrounded) if derived_unrounded is not None else None,
        "cash_rounding": str(cash_rounding) if cash_rounding is not None else None,
        "items_sum": str(items_sum) if has_item_sum else None,
        "effective_tax": str(effective_tax) if effective_tax is not None else None,
        "settlement_net": str(settlement_net) if settlement_net is not None else None,
        "checks": [c.to_dict() for c in checks],
        "math_balanced": math_balanced,
        "summary_balanced": summary_balanced,
        "independent_verification_status": independent_status,
        "false_balance_suspected": false_balance_suspected,
        "contradiction": contradiction or false_balance_suspected,
        "insufficient_evidence": (printed_total is None and derived_total is None),
        "review_reasons": sorted(set(review_reasons)),
    }
