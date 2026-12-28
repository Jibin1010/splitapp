"""Versioned Spatial Receipt Intermediate Representation (RIR v3.0, Section 5)."""
from __future__ import annotations

import hashlib
import json
import math
import statistics
from dataclasses import asdict, dataclass, field
from typing import Any

from . import RIR_SCHEMA_VERSION, VERSION


def identity_affine() -> list[list[float]]:
    return [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]


def apply_affine(mat: list[list[float]], x: float, y: float) -> tuple[float, float]:
    return (
        mat[0][0] * x + mat[0][1] * y + mat[0][2],
        mat[1][0] * x + mat[1][1] * y + mat[1][2],
    )


def invert_affine(mat: list[list[float]]) -> list[list[float]] | None:
    a, b, c = mat[0]
    d, e, f = mat[1]
    det = a * e - b * d
    if abs(det) < 1e-12:
        return None
    inv_a, inv_b = e / det, -b / det
    inv_d, inv_e = -d / det, a / det
    inv_c = -(inv_a * c + inv_b * f)
    inv_f = -(inv_d * c + inv_e * f)
    return [[inv_a, inv_b, inv_c], [inv_d, inv_e, inv_f]]


def rotation_affine(angle_deg: float, w: int, h: int) -> list[list[float]]:
    rad = math.radians(angle_deg)
    ca, sa = math.cos(rad), math.sin(rad)
    cx, cy = w / 2.0, h / 2.0
    tx = cx - ca * cx + sa * cy
    ty = cy - sa * cx - ca * cy
    return [[ca, -sa, tx], [sa, ca, ty]]


@dataclass
class PageMeta:
    page_index: int
    orig_width: int
    orig_height: int
    proc_width: int
    proc_height: int
    rotation_applied_deg: float = 0.0
    forward_affine: list[list[float]] = field(default_factory=identity_affine)
    inverse_affine: list[list[float]] | None = field(default_factory=identity_affine)
    transforms: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class RIRToken:
    id: str
    page: int
    ocr_pass: int
    raw: str
    polygon_px: list[list[float]]
    box_px: list[float]  # half-open [x0, y0, x1, y1]
    box_norm: list[float]  # [x0/w, y0/h, x1/w, y1/h] in [0, 1]
    ocr_score_raw: float | None
    ocr_score_scale: list[float] | None
    ocr_conf_norm: float | None
    reading_direction: str
    backend_order: int
    quality_flags: list[str] = field(default_factory=list)
    region_hash: str = ""

    @property
    def xc(self) -> float:
        return 0.5 * (self.box_px[0] + self.box_px[2])

    @property
    def yc(self) -> float:
        return 0.5 * (self.box_px[1] + self.box_px[3])

    @property
    def h(self) -> float:
        return max(1.0, self.box_px[3] - self.box_px[1])

    @property
    def w(self) -> float:
        return max(1.0, self.box_px[2] - self.box_px[0])


@dataclass
class RIRRow:
    id: str
    page: int
    row_index: int
    token_ids: list[str]
    box_px: list[float]
    box_norm: list[float]
    text: str
    section: str = "unknown"


@dataclass
class RIRColumn:
    id: str
    page: int
    x_min_norm: float
    x_max_norm: float
    alignment: str  # left | right | center
    numeric_ratio: float
    token_count: int


@dataclass
class RIRRelation:
    kind: str  # same_row | nearest_right | below | column_member | repeated_observation | label_for_value
    src_id: str
    dst_id: str
    score: float
    distance_norm: float
    origin: str = "rir_spatial_v3"


@dataclass
class RIRInterpretation:
    token_ids: list[str]
    row_id: str | None
    role: str
    normalized_value: str | None
    currency: str | None
    rule: str
    correction_cost: float = 0.0
    evidence_ids: list[str] = field(default_factory=list)


@dataclass
class ReceiptIR:
    doc_id: str
    schema_version: str = RIR_SCHEMA_VERSION
    engine_version: str = VERSION
    input_format: str = "image"
    backend_version: str = "ppocr_v6_hybrid"
    language_settings: str = "auto"
    pages: list[PageMeta] = field(default_factory=list)
    tokens: list[RIRToken] = field(default_factory=list)
    rows: list[RIRRow] = field(default_factory=list)
    columns: list[RIRColumn] = field(default_factory=list)
    sections: dict[str, list[str]] = field(default_factory=dict)
    relations: list[RIRRelation] = field(default_factory=list)
    interpretations: list[RIRInterpretation] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def token_map(self) -> dict[str, RIRToken]:
        return {t.id: t for t in self.tokens}

    def row_map(self) -> dict[str, RIRRow]:
        return {r.id: r for r in self.rows}

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), sort_keys=True, ensure_ascii=False)

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "ReceiptIR":
        return cls(
            doc_id=d["doc_id"],
            schema_version=d["schema_version"],
            engine_version=d["engine_version"],
            input_format=d.get("input_format", "image"),
            backend_version=d.get("backend_version", "unknown"),
            language_settings=d.get("language_settings", "auto"),
            pages=[PageMeta(**p) for p in d.get("pages", [])],
            tokens=[RIRToken(**t) for t in d.get("tokens", [])],
            rows=[RIRRow(**r) for r in d.get("rows", [])],
            columns=[RIRColumn(**c) for c in d.get("columns", [])],
            sections=dict(d.get("sections", {})),
            relations=[RIRRelation(**rel) for rel in d.get("relations", [])],
            interpretations=[RIRInterpretation(**it) for it in d.get("interpretations", [])],
            warnings=list(d.get("warnings", [])),
        )


def _clamp01(v: float) -> float:
    return max(0.0, min(1.0, float(v)))


def _detect_direction(text: str) -> str:
    for ch in text:
        if "\u0590" <= ch <= "\u08FF":
            return "rtl"
    return "ltr"


def _iou_box(a: list[float], b: list[float]) -> float:
    ix0, iy0 = max(a[0], b[0]), max(a[1], b[1])
    ix1, iy1 = min(a[2], b[2]), min(a[3], b[3])
    if ix1 <= ix0 or iy1 <= iy0:
        return 0.0
    inter = (ix1 - ix0) * (iy1 - iy0)
    ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / max(1e-6, ua)


def _region_hash(page: int, box_norm: list[float]) -> str:
    # Coarse spatial bucket (2% grid) so duplicate OCR passes of the SAME pixels share a key!
    key = f"p{page}:{round(box_norm[0], 2)}:{round(box_norm[1], 2)}:{round(box_norm[2], 2)}:{round(box_norm[3], 2)}"
    return hashlib.sha1(key.encode()).hexdigest()[:12]


def build_rir_from_ocr(
    doc_id: str,
    ocr_entries: list[Any],
    width: int,
    height: int,
    page: int = 0,
    ocr_pass: int = 0,
    backend_version: str = "ppocr_v6_hybrid",
    forward_affine: list[list[float]] | None = None,
    rotation_deg: float = 0.0,
    transforms: list[dict[str, Any]] | None = None,
    extra_passes: list[tuple[int, list[Any]]] | None = None,
) -> ReceiptIR:
    """Build a complete validated Spatial RIR from raw OCR entries [[poly, text, score], ...]."""
    w = max(1, int(width))
    h = max(1, int(height))
    fwd = forward_affine if forward_affine is not None else identity_affine()
    inv = invert_affine(fwd)
    pm = PageMeta(
        page_index=page,
        orig_width=w,
        orig_height=h,
        proc_width=w,
        proc_height=h,
        rotation_applied_deg=rotation_deg,
        forward_affine=fwd,
        inverse_affine=inv,
        transforms=list(transforms or []),
    )

    tokens: list[RIRToken] = []
    warnings: list[str] = []
    all_passes: list[tuple[int, list[Any]]] = [(ocr_pass, ocr_entries or [])]
    if extra_passes:
        all_passes.extend(extra_passes)

    for pidx, entries in all_passes:
        for order, ent in enumerate(entries):
            if not ent or len(ent) < 2:
                continue
            poly_raw = ent[0]
            txt = str(ent[1])
            if not txt.strip():
                continue
            score_raw: float | None = None
            score_scale: list[float] | None = None
            conf_norm: float | None = None
            if len(ent) >= 3 and ent[2] is not None:
                try:
                    sc = float(ent[2])
                    score_raw = round(sc, 6)
                    score_scale = [0.0, 1.0] if sc <= 1.05 else [0.0, 100.0]
                    conf_norm = round(_clamp01(sc if sc <= 1.05 else sc / 100.0), 6)
                except (TypeError, ValueError):
                    warnings.append(f"non_numeric_score_p{pidx}_t{order}")

            poly: list[list[float]] = []
            try:
                for pt in poly_raw:
                    poly.append([round(float(pt[0]), 2), round(float(pt[1]), 2)])
            except Exception:
                warnings.append(f"invalid_poly_p{pidx}_t{order}")
                continue
            if len(poly) < 3:
                warnings.append(f"degenerate_poly_p{pidx}_t{order}")
                continue

            xs = [p[0] for p in poly]
            ys = [p[1] for p in poly]
            x0, x1 = max(0.0, min(xs)), min(float(w), max(xs))
            y0, y1 = max(0.0, min(ys)), min(float(h), max(ys))
            clipped = (min(xs) < 0 or min(ys) < 0 or max(xs) > w or max(ys) > h)
            if x1 <= x0:
                x1 = min(float(w), x0 + 1.0)
            if y1 <= y0:
                y1 = min(float(h), y0 + 1.0)

            bn = [
                round(_clamp01(x0 / w), 6),
                round(_clamp01(y0 / h), 6),
                round(_clamp01(x1 / w), 6),
                round(_clamp01(y1 / h), 6),
            ]
            qflags: list[str] = []
            if clipped:
                qflags.append("clipped_to_bounds")
            if conf_norm is not None and conf_norm < 0.65:
                qflags.append("low_ocr_score")

            tid = f"p{page}.o{pidx}.t{order}"
            tokens.append(RIRToken(
                id=tid,
                page=page,
                ocr_pass=pidx,
                raw=txt,
                polygon_px=poly,
                box_px=[round(x0, 2), round(y0, 2), round(x1, 2), round(y1, 2)],
                box_norm=bn,
                ocr_score_raw=score_raw,
                ocr_score_scale=score_scale,
                ocr_conf_norm=conf_norm,
                reading_direction=_detect_direction(txt),
                backend_order=order,
                quality_flags=qflags,
                region_hash=_region_hash(page, bn),
            ))

    # Deduplicate overlapping OCR tokens from SECONDARY passes ONLY for row building,
    # keeping ALL tokens in immutable evidence layer with repeated_observation edges!
    relations: list[RIRRelation] = []
    primary_tokens = [t for t in tokens if t.ocr_pass == ocr_pass]
    secondary_tokens = [t for t in tokens if t.ocr_pass != ocr_pass]
    active_tokens = list(primary_tokens)
    for st in secondary_tokens:
        dup_target = None
        best_iou = 0.0
        for pt in primary_tokens:
            iou = _iou_box(st.box_norm, pt.box_norm)
            if iou >= 0.45 and iou > best_iou:
                best_iou = iou
                dup_target = pt
        if dup_target is not None:
            relations.append(RIRRelation(
                kind="repeated_observation",
                src_id=st.id,
                dst_id=dup_target.id,
                score=round(best_iou, 4),
                distance_norm=round(1.0 - best_iou, 4),
            ))
        else:
            active_tokens.append(st)

    # Row clustering with median OCR-quad angle compensation for tilted photos (keeps raw box_px immutable!)
    rows: list[RIRRow] = []
    if active_tokens:
        import math as _math
        angles: list[float] = []
        for t in active_tokens:
            if t.w >= 2.2 * max(1.0, t.h) and len(t.raw.strip()) >= 4 and len(t.polygon_px) >= 2:
                dx = float(t.polygon_px[1][0]) - float(t.polygon_px[0][0])
                dy = float(t.polygon_px[1][1]) - float(t.polygon_px[0][1])
                if dx > 10.0:
                    ang = _math.atan2(dy, dx)
                    if abs(ang) <= _math.radians(18.0):
                        angles.append(ang)
        deskew_ang = 0.0
        if len(angles) >= 4:
            med_ang = float(statistics.median(angles))
            agree = sum(1 for a in angles if abs(a - med_ang) <= _math.radians(3.5))
            if abs(med_ang) >= _math.radians(0.8) and agree >= max(3, int(len(angles) * 0.55)):
                deskew_ang = -med_ang
        ca, sa = _math.cos(deskew_ang), _math.sin(deskew_ang)
        cx0, cy0 = w * 0.5, h * 0.5

        def _dyc(t: RIRToken) -> float:
            if deskew_ang == 0.0:
                return t.yc
            return (t.xc - cx0) * sa + (t.yc - cy0) * ca + cy0

        heights = [t.h for t in active_tokens]
        ref_h = float(statistics.median(heights)) if heights else 16.0
        y_tol = max(4.0, ref_h * 0.55)
        # Sort deterministically by (deskewed yc, xc, id) — invariant to OCR input enumeration order!
        sorted_toks = sorted(active_tokens, key=lambda t: (round(_dyc(t), 1), round(t.xc, 1), t.id))
        clusters: list[list[RIRToken]] = []
        for tok in sorted_toks:
            tok_y = _dyc(tok)
            placed = False
            for cl in reversed(clusters[-4:]):
                cl_y = sum(_dyc(x) for x in cl) / len(cl)
                # Guard: do NOT merge two tokens that overlap horizontally (>45%) on distinct baselines!
                horiz_overlap = any(
                    (min(tok.box_px[2], x.box_px[2]) - max(tok.box_px[0], x.box_px[0]))
                    / max(1.0, min(tok.w, x.w)) > 0.45
                    and abs(tok_y - _dyc(x)) > max(3.0, ref_h * 0.35)
                    for x in cl
                )
                if horiz_overlap:
                    continue
                if abs(tok_y - cl_y) <= y_tol or (
                    deskew_ang == 0.0
                    and (max(0.0, min(tok.box_px[3], max(x.box_px[3] for x in cl)) - max(tok.box_px[1], min(x.box_px[1] for x in cl))) / max(1.0, min(tok.h, ref_h))) >= 0.45
                    and abs(tok_y - cl_y) <= ref_h * 0.72
                ):
                    cl.append(tok)
                    placed = True
                    break
            if not placed:
                clusters.append([tok])

        # Sort clusters top-to-bottom deterministically
        clusters.sort(key=lambda cl: (sum(_dyc(x) for x in cl) / len(cl), min(x.box_px[0] for x in cl)))
        for ridx, cl in enumerate(clusters):
            # Left-to-right visual order (keep numeric runs distinct in RTL)
            cl.sort(key=lambda x: (round(x.box_px[0], 1), round(x.yc, 1), x.id))
            rid = f"p{page}.r{ridx}"
            rx0 = min(x.box_px[0] for x in cl)
            ry0 = min(x.box_px[1] for x in cl)
            rx1 = max(x.box_px[2] for x in cl)
            ry1 = max(x.box_px[3] for x in cl)
            rtxt = " ".join(x.raw.strip() for x in cl if x.raw.strip())
            rows.append(RIRRow(
                id=rid,
                page=page,
                row_index=ridx,
                token_ids=[x.id for x in cl],
                box_px=[round(rx0, 2), round(ry0, 2), round(rx1, 2), round(ry1, 2)],
                box_norm=[
                    round(_clamp01(rx0 / w), 6), round(_clamp01(ry0 / h), 6),
                    round(_clamp01(rx1 / w), 6), round(_clamp01(ry1 / h), 6),
                ],
                text=rtxt,
            ))
            # Bounded same_row & nearest_right relations (no all-pairs explosion!)
            for j in range(len(cl) - 1):
                a, b = cl[j], cl[j + 1]
                dx = max(0.0, b.box_norm[0] - a.box_norm[2])
                relations.append(RIRRelation(
                    kind="nearest_right", src_id=a.id, dst_id=b.id,
                    score=round(max(0.0, 1.0 - dx), 4), distance_norm=round(dx, 4),
                ))
                relations.append(RIRRelation(
                    kind="same_row", src_id=a.id, dst_id=b.id,
                    score=1.0, distance_norm=round(dx, 4),
                ))

        # Bounded below relations between consecutive rows
        for ridx in range(len(rows) - 1):
            ra, rb = rows[ridx], rows[ridx + 1]
            dy = max(0.0, rb.box_norm[1] - ra.box_norm[3])
            relations.append(RIRRelation(
                kind="below", src_id=ra.id, dst_id=rb.id,
                score=round(max(0.0, 1.0 - dy * 4.0), 4), distance_norm=round(dy, 4),
            ))

    # Local numeric column clustering (x_max_norm right-edge bins of width 0.08)
    import re
    columns: list[RIRColumn] = []
    num_toks = [t for t in active_tokens if re.search(r"\d+[.,]\d{2}\b|\b\d{1,3}(?:[.,]\d{3})+\b", t.raw)]
    if num_toks:
        bins: list[list[RIRToken]] = []
        for t in sorted(num_toks, key=lambda x: x.box_norm[2]):
            if bins and abs(t.box_norm[2] - (sum(z.box_norm[2] for z in bins[-1]) / len(bins[-1]))) <= 0.07:
                bins[-1].append(t)
            else:
                bins.append([t])
        for cidx, b in enumerate(bins):
            if len(b) >= 2:
                columns.append(RIRColumn(
                    id=f"p{page}.c{cidx}",
                    page=page,
                    x_min_norm=round(min(z.box_norm[0] for z in b), 4),
                    x_max_norm=round(max(z.box_norm[2] for z in b), 4),
                    alignment="right",
                    numeric_ratio=1.0,
                    token_count=len(b),
                ))

    # Lightweight section tagging (header / items / summary / tax / payment / footer)
    sections: dict[str, list[str]] = {
        "header": [], "metadata": [], "items": [], "summary": [], "tax": [], "payment": [], "footer": [],
    }
    in_summary = False
    in_payment = False
    seen_item_like = False
    for r in rows:
        low = r.text.lower()
        y_mid = 0.5 * (r.box_norm[1] + r.box_norm[3])
        if re.search(r"\b(?:thank\s*you|visit\s*again|please\s*come\s*again|gracias|merci|danke|retain\s*receipt|customer\s*copy|guest\s*copy|ffnungsz)\b", low):
            sec = "footer"
        elif re.search(r"\b(?:cash\s*tender|tendered|change\s*due|change|visa|mastercard|amex|debit|auth\s*code|approval|paid\s*via|upi|bar:|kartenzahlung|efectivo|card:\s*x)\b", low) and (in_summary or y_mid > 0.45):
            in_payment = True
            sec = "payment"
        elif re.search(r"\b(?:grand\s*total|sub[\s\-]*total|subtotale|subtotal|amount\s*due|payment\s*due|balance\s*due|net\s*payable|total\s*ttc|importe\s*total|importe\s*cobrado|sum[mn]e|jumlah|totale|total\b|netto\b)\b", low) and y_mid > 0.22:
            # Product-name guard: NEVER trigger summary mode on a product line containing "TOTAL"
            # alongside a UPC barcode (8-14 digits) or grocery tax marker (e.g. "HONEYCOMB TOTAL 03 001600027484 F 3.54 N")!
            is_product_with_total = bool(
                re.search(r"\b\d{8,14}\b", low)
                and not re.search(r"\b(?:sub[\s\-]*total|grand\s*total|amount\s*due|balance\s*due)\b", low)
            ) or bool(re.search(r"\btotal\s+(?:care|clean|protect|defense|plus|white|fresh|repair|control|relief)\b", low))
            if is_product_with_total:
                seen_item_like = True
                sec = "items"
            else:
                in_summary = True
                sec = "summary"
        elif re.search(r"\b(?:cgst|sgst|igst|sales\s*tax|\btax\b|\bvat\b|\bhst\b|\bpst\b|\btva\b|\biva\b|mwst|service\s*ch[gy]|service\s*charge)\b", low) and (in_summary or seen_item_like or y_mid > 0.35) and not re.search(r"\b(?:reg\.?\s*no|tax\s*invoice|vat\s*no|gst\s*no|gstin|tin)\b", low):
            sec = "tax"
            in_summary = True
        elif in_payment:
            sec = "payment"
        elif in_summary:
            sec = "summary"
        elif y_mid < 0.25 and not re.search(r"\d+[.,]\d{2}\s*[ftabzn]?$", low):
            sec = "header"
        elif re.search(r"\b(?:date|fecha|datum|bill\s*no|inv\s*no|receipt|rcpt|table|cashier|server|order\s*#|chk|check|gstin|tel|phone|fax|store\s*#|tran\s*#)\b", low) and y_mid < 0.45:
            sec = "metadata"
        elif re.search(r"\d+[.,]\d{2}|\b\d{1,3}(?:[.,]\d{3})+\b|\d+\s*[@x×]\s*\d+", low):
            seen_item_like = True
            sec = "items"
        elif seen_item_like:
            sec = "items"
        else:
            sec = "header" if y_mid < 0.32 else "metadata"
        r.section = sec
        sections[sec].append(r.id)

    rir = ReceiptIR(
        doc_id=doc_id,
        input_format="image",
        backend_version=backend_version,
        pages=[pm],
        tokens=tokens,
        rows=rows,
        columns=columns,
        sections=sections,
        relations=relations,
        warnings=warnings,
    )
    return rir


def validate_rir(rir: ReceiptIR) -> list[str]:
    """Validate geometry bounds, unique stable IDs, and orphan references."""
    errs: list[str] = []
    tok_ids = set()
    for t in rir.tokens:
        if t.id in tok_ids:
            errs.append(f"duplicate token id: {t.id}")
        tok_ids.add(t.id)
        x0, y0, x1, y1 = t.box_norm
        if not (0.0 <= x0 <= x1 <= 1.0 and 0.0 <= y0 <= y1 <= 1.0):
            errs.append(f"invalid box_norm for {t.id}: {t.box_norm}")
        bx0, by0, bx1, by1 = t.box_px
        if bx1 < bx0 or by1 < by0:
            errs.append(f"invalid box_px for {t.id}: {t.box_px}")
    row_ids = set()
    for r in rir.rows:
        if r.id in row_ids:
            errs.append(f"duplicate row id: {r.id}")
        row_ids.add(r.id)
        for tid in r.token_ids:
            if tid not in tok_ids:
                errs.append(f"orphan token ref {tid} in row {r.id}")
    all_ids = tok_ids | row_ids | {c.id for c in rir.columns}
    for rel in rir.relations:
        if rel.src_id not in all_ids or rel.dst_id not in all_ids:
            errs.append(f"orphan relation edge {rel.kind}: {rel.src_id}->{rel.dst_id}")
    for sec, rids in rir.sections.items():
        for rid in rids:
            if rid not in row_ids:
                errs.append(f"orphan section ref {rid} in {sec}")
    return errs


def render_rir_overlay(img_bgr: Any, rir: ReceiptIR, out_path: str, redact_text: bool = True) -> str:
    """Local diagnostic overlay renderer (defaults to redacted text labels)."""
    import cv2
    canvas = img_bgr.copy()
    sec_colors = {
        "header": (255, 160, 0), "items": (0, 180, 0), "summary": (0, 0, 220),
        "tax": (180, 0, 180), "payment": (0, 140, 255), "footer": (128, 128, 128),
    }
    for r in rir.rows:
        col = sec_colors.get(r.section, (200, 200, 0))
        x0, y0, x1, y1 = [int(v) for v in r.box_px]
        cv2.rectangle(canvas, (x0, y0), (x1, y1), col, 2)
        lbl = f"{r.id}:{r.section}" if redact_text else f"{r.id}:{r.text[:24]}"
        cv2.putText(canvas, lbl, (x0, max(12, y0 - 3)), cv2.FONT_HERSHEY_SIMPLEX, 0.4, col, 1)
    cv2.imwrite(out_path, canvas)
    return out_path
