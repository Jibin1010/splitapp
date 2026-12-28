"""Pure-Decimal international money, currency, quantity, and date parser (Section 9.2)."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any

# Native digit script translation (Arabic-Indic, Extended Arabic-Indic, Devanagari)
_DIGIT_MAP = str.maketrans(
    "٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹०१२३४५६७८९",
    "012345678901234567890123456789",
)

CURRENCY_PRECISION: dict[str, int] = {
    "JPY": 0, "KRW": 0, "IDR": 0, "VND": 0, "CLP": 0,
    "KWD": 3, "BHD": 3, "OMR": 3, "JOD": 3, "TND": 3,
}

# Multilingual month lookup including OCR-tolerant stems (e.g. Jul -> ju1)
_MONTHS: dict[str, int] = {
    "jan": 1, "january": 1, "janv": 1, "januar": 1, "ene": 1, "enero": 1,
    "feb": 2, "february": 2, "fev": 2, "fevr": 2, "febr": 2, "febrero": 2,
    "mar": 3, "march": 3, "mars": 3, "marz": 3, "marzo": 3,
    "apr": 4, "april": 4, "avr": 4, "avril": 4, "abr": 4, "abril": 4,
    "may": 5, "mai": 5, "mayo": 5,
    "jun": 6, "june": 6, "juin": 6, "juni": 6, "junio": 6,
    "jul": 7, "july": 7, "juil": 7, "juli": 7, "julio": 7,
    "aug": 8, "august": 8, "aout": 8, "ago": 8, "agosto": 8,
    "sep": 9, "sept": 9, "september": 9, "septembre": 9, "septiembre": 9, "set": 9,
    "oct": 10, "october": 10, "octobre": 10, "okt": 10, "oktober": 10, "octubre": 10,
    "nov": 11, "november": 11, "novembre": 11, "noviembre": 11,
    "dec": 12, "december": 12, "decembre": 12, "decembbe": 12, "dez": 12, "dezember": 12, "dic": 12, "diciembre": 12,
}

_CURRENCY_SYMBOL_PATTERNS: list[tuple[str, str, bool]] = [
    (r"₹|\binr\b|\brs\.?(?=\s|\d|$)", "INR", False),
    (r"€|\beur\b", "EUR", False),
    (r"£|\bgbp\b", "GBP", False),
    (r"\brm\b|\bmyr\b", "MYR", False),
    (r"\brp\.?(?=\s|\d|$)|\bidr\b", "IDR", False),
    (r"\bkwd\b|\bk\.?d\.?(?=\s*\d)", "KWD", False),
    (r"(?<!sdn\s)(?<!sdn\.\s)\bbhd\b(?=\s*[\d.,])", "BHD", False),
    (r"\bjpy\b", "JPY", False),
    (r"¥", "JPY_CNY_AMBIG", True),
    (r"\bkrw\b|₩", "KRW", False),
    (r"\bsgd\b|\bs\$", "SGD", False),
    (r"\bcad\b|\bc\$", "CAD", False),
    (r"\baud\b|\ba\$", "AUD", False),
    (r"\busd\b|\bus\$|\busd\$", "USD", False),
    (r"\bchf\b", "CHF", False),
    (r"\$", "USD_AMBIG", True),
]


def currency_precision(curr: str | None) -> int:
    if not curr:
        return 2
    return CURRENCY_PRECISION.get(curr.upper(), 2)


def normalize_digits(text: str) -> str:
    return (text or "").translate(_DIGIT_MAP)


def detect_currency(text: str) -> tuple[str | None, bool, list[str]]:
    """Return (primary_currency_or_none, is_ambiguous, all_detected_codes)."""
    if not text:
        return None, False, []
    found: list[tuple[str, bool]] = []
    seen: set[str] = set()
    low = text.lower()
    for pat, code, amb in _CURRENCY_SYMBOL_PATTERNS:
        if re.search(pat, low, re.I):
            # Don't emit USD_AMBIG if explicit USD/CAD/AUD/SGD already matched
            if code == "USD_AMBIG" and any(c in seen for c in ("USD", "CAD", "AUD", "SGD")):
                continue
            if code not in seen:
                seen.add(code)
                found.append((code, amb))
    if not found:
        return None, False, []
    # Multiple distinct unambiguous currencies -> conflict!
    unamb = [c for c, a in found if not a]
    if len(unamb) > 1:
        return None, True, [c for c, _ in found]
    if unamb:
        return unamb[0], False, [c for c, _ in found]
    return found[0][0], True, [c for c, _ in found]


@dataclass(frozen=True)
class MoneyParse:
    raw: str
    value: Decimal | None
    currency: str | None
    currency_ambiguous: bool
    printed_negative: bool
    ambiguous: bool
    alternatives: tuple[Decimal, ...] = ()
    rule: str = ""
    correction_cost: float = 0.0
    precision: int = 2
    trailing_tax_flag: str | None = None

    def to_minor_units(self, prec: int | None = None) -> int | None:
        if self.value is None:
            return None
        p = self.precision if prec is None else prec
        q = Decimal(10) ** (-p)
        scaled = (self.value / q).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
        return int(scaled)

    def to_dict(self) -> dict[str, Any]:
        return {
            "raw": self.raw,
            "value": str(self.value) if self.value is not None else None,
            "currency": self.currency,
            "currency_ambiguous": self.currency_ambiguous,
            "printed_negative": self.printed_negative,
            "ambiguous": self.ambiguous,
            "alternatives": [str(a) for a in self.alternatives],
            "rule": self.rule,
            "correction_cost": self.correction_cost,
            "precision": self.precision,
            "trailing_tax_flag": self.trailing_tax_flag,
        }


def parse_money_decimal(
    raw: str | None,
    currency_hint: str | None = None,
    allow_ocr_fix: bool = False,
    numeric_context: bool = True,
) -> MoneyParse:
    """Parse international monetary strings purely via Decimal (zero binary floats)."""
    if raw is None:
        return MoneyParse("", None, currency_hint, False, False, False, rule="empty")
    orig = str(raw).strip()
    if not orig:
        return MoneyParse(orig, None, currency_hint, False, False, False, rule="empty")

    s = normalize_digits(orig)
    curr, curr_amb, _ = detect_currency(s)
    if curr is None and currency_hint:
        curr = currency_hint
        curr_amb = curr_amb or currency_hint.endswith("_AMBIG")
    prec = currency_precision(curr if curr and not curr.endswith("_AMBIG") else None)

    neg = False
    # Parentheses negative: (12.34)
    mp = re.fullmatch(r"\(\s*(.*?)\s*\)", s)
    if mp:
        neg = True
        s = mp.group(1).strip()

    # Credit notation: 15.00 CR / 15.00CR
    if re.search(r"\bcr\.?$", s, re.I):
        neg = True
        s = re.sub(r"\s*\bcr\.?$", "", s, flags=re.I).strip()

    # Strip trailing 1-2 letter tax codes (e.g., "10.00 F", "4.47 T", "12.50 FA", "8.00*")
    tax_flag: str | None = None
    mt = re.match(r"^(.*?\d)\s+([A-Z]{1,2})\s*$", s)
    if mt and mt.group(2) not in ("CR", "DR", "RS", "RM", "RP", "KG", "GM", "LB", "OZ", "EA", "PC"):
        tax_flag = mt.group(2)
        s = mt.group(1).strip()
    elif re.search(r"\d\s*\*$", s):
        tax_flag = "*"
        s = s.rstrip("*").strip()

    # Unicode minus normalization
    s = s.replace("−", "-").replace("–", "-").replace("—", "-").replace("\u00a0", " ")
    # Leading/trailing minus signs (e.g. "15.00-", "- 15.00", "$-15.00")
    s_no_curr = re.sub(
        r"(?:₹|\$|€|£|¥|₩|rs\.?|inr|eur|gbp|rm|myr|rp\.?|idr|usd|cad|aud|sgd|jpy|krw|kwd|bhd|chf|us\$|c\$|a\$|s\$)",
        " ", s, flags=re.I,
    )
    s_no_curr = re.sub(r"\s+", " ", s_no_curr).strip()
    if s_no_curr.startswith("-"):
        neg = True
        s_no_curr = s_no_curr[1:].strip()
    elif s_no_curr.endswith("-"):
        neg = True
        s_no_curr = s_no_curr[:-1].strip()
    elif s_no_curr.startswith("+"):
        s_no_curr = s_no_curr[1:].strip()

    corr_cost = 0.0
    if allow_ocr_fix and numeric_context and re.search(r"\d", s_no_curr):
        fixed = s_no_curr
        # Only convert letter O/o -> 0, l/I -> 1 when directly adjacent to digits/separators
        fixed2 = re.sub(r"(?<=[\d.,])[Oo](?=[\d.,]|$)|^[Oo](?=[\d.,])", "0", fixed)
        fixed2 = re.sub(r"(?<=[\d.,])[lI](?=[\d.,]|$)", "1", fixed2)
        # Dot-matrix hyphenated decimal: "46-20" -> "46.20"
        if re.fullmatch(r"\d{1,6}-\d{2}", fixed2):
            fixed2 = fixed2.replace("-", ".")
            corr_cost += 0.25
        if fixed2 != fixed:
            corr_cost += 0.15
        s_no_curr = fixed2

    # Remove regular/apostrophe thousands separators: "1 234,50", "1'234.50"
    s_clean = s_no_curr.replace("'", "")
    # Collapse space-thousands when followed by groups of 3 digits
    s_clean = re.sub(r"(?<=\d)\s+(?=\d{3}(?:[.,\s]|$))", "", s_clean)
    # Collapse space around decimal separator like "12 . 50"
    s_clean = re.sub(r"(?<=\d)\s*([.,])\s*(?=\d{1,3}$)", r"\1", s_clean)
    s_clean = s_clean.strip()

    rule = "plain"
    ambiguous = False
    alts: list[Decimal] = []
    num_str: str | None = None

    if not re.fullmatch(r"\d[\d.,]*", s_clean):
        return MoneyParse(orig, None, curr, curr_amb, neg, False, rule="non_numeric", precision=prec, trailing_tax_flag=tax_flag)

    has_comma = "," in s_clean
    has_dot = "." in s_clean

    if has_comma and has_dot:
        last_c = s_clean.rfind(",")
        last_d = s_clean.rfind(".")
        if last_c > last_d:
            # EU/Latin: 1.234,50
            num_str = s_clean.replace(".", "").replace(",", ".")
            rule = "dot_group_comma_decimal"
        else:
            # US/UK/Indian: 1,234.50 or 1,23,456.78
            if re.fullmatch(r"\d{1,2}(?:,\d{2})+,\d{3}\.\d{1,3}", s_clean):
                rule = "indian_grouping_dot_decimal"
            else:
                rule = "comma_group_dot_decimal"
            num_str = s_clean.replace(",", "")
    elif has_comma:
        parts = s_clean.split(",")
        if len(parts) == 2 and len(parts[1]) == 2:
            # Almost certainly decimal comma: "12,50" or "0,50" or "98,50"
            num_str = s_clean.replace(",", ".")
            rule = "comma_decimal"
        elif len(parts) == 2 and len(parts[1]) == 3:
            # Ambiguous! "1,234" could be 1234 (thousands) or 1.234 (3-decimal KWD / decimal comma)
            if curr in CURRENCY_PRECISION and CURRENCY_PRECISION[curr] == 0:
                num_str = s_clean.replace(",", "")
                rule = "zero_dec_comma_thousands"
            elif curr in ("KWD", "BHD", "OMR", "JOD", "TND"):
                num_str = s_clean.replace(",", ".")
                rule = "three_dec_comma_decimal"
            else:
                # Primary is thousands separator, retain decimal alternative and mark ambiguous ONLY when no currency context forces it
                num_str = s_clean.replace(",", "")
                ambiguous = (curr is None or curr_amb)
                if ambiguous:
                    try:
                        alts.append(Decimal(("-" if neg else "") + s_clean.replace(",", ".")))
                    except InvalidOperation:
                        pass
                rule = "ambig_comma_thousands_or_decimal"
        elif len(parts) == 2 and len(parts[1]) == 1:
            num_str = s_clean.replace(",", ".")
            rule = "comma_decimal_1"
        elif all(len(p) == 3 for p in parts[1:]) and 1 <= len(parts[0]) <= 3:
            num_str = s_clean.replace(",", "")
            rule = "comma_thousands_multi"
        elif re.fullmatch(r"\d{1,2}(?:,\d{2})+,\d{3}", s_clean):
            num_str = s_clean.replace(",", "")
            rule = "indian_grouping_int"
        else:
            return MoneyParse(orig, None, curr, curr_amb, neg, False, rule="invalid_comma_pattern", precision=prec, trailing_tax_flag=tax_flag)
    elif has_dot:
        parts = s_clean.split(".")
        if len(parts) > 2:
            if all(len(p) == 3 for p in parts[1:]):
                num_str = s_clean.replace(".", "")
                rule = "dot_thousands_multi"
            else:
                return MoneyParse(orig, None, curr, curr_amb, neg, False, rule="invalid_multi_dot", precision=prec, trailing_tax_flag=tax_flag)
        elif len(parts) == 2 and len(parts[1]) == 3:
            if curr in ("KWD", "BHD", "OMR", "JOD", "TND"):
                num_str = s_clean
                rule = "three_dec_dot_decimal"
            elif curr in ("IDR", "VND", "KRW", "CLP", "JPY"):
                num_str = s_clean.replace(".", "")
                rule = "zero_dec_dot_thousands"
            elif parts[0] == "0":
                num_str = s_clean
                rule = "weight_or_sub_unit_dot3"
            elif len(parts[0]) <= 3 and curr is None:
                # Could be Indonesian 60.000 OR KWD 1.250 — keep both!
                num_str = s_clean.replace(".", "") if parts[1] == "000" else s_clean
                alt_s = s_clean if num_str != s_clean else s_clean.replace(".", "")
                ambiguous = True
                try:
                    alts.append(Decimal(("-" if neg else "") + alt_s))
                except InvalidOperation:
                    pass
                rule = "ambig_dot_thousands_or_3dec"
            else:
                num_str = s_clean.replace(".", "") if (int(parts[0]) >= 10 and parts[1] == "000") else s_clean
                rule = "dot_decimal_3_or_thousands"
        else:
            num_str = s_clean
            rule = "dot_decimal"
    else:
        if len(s_clean) > 9:
            return MoneyParse(orig, None, curr, curr_amb, neg, False, rule="too_many_digits_id_like", precision=prec, trailing_tax_flag=tax_flag)
        num_str = s_clean
        rule = "integer"

    try:
        val = Decimal(("-" if neg else "") + num_str)
    except InvalidOperation:
        return MoneyParse(orig, None, curr, curr_amb, neg, False, rule="decimal_error", precision=prec, trailing_tax_flag=tax_flag)

    return MoneyParse(
        raw=orig,
        value=val,
        currency=curr,
        currency_ambiguous=curr_amb,
        printed_negative=neg,
        ambiguous=ambiguous,
        alternatives=tuple(alts),
        rule=rule,
        correction_cost=corr_cost,
        precision=prec,
        trailing_tax_flag=tax_flag,
    )


def parse_money_amount_only(text: str, currency_hint: str | None = None, allow_ocr_fix: bool = False) -> Decimal | None:
    mp = parse_money_decimal(text, currency_hint=currency_hint, allow_ocr_fix=allow_ocr_fix)
    return mp.value


@dataclass(frozen=True)
class DateParse:
    raw: str
    iso: str | None
    ambiguous_dm: bool = False
    alternatives: tuple[str, ...] = ()
    correction_cost: float = 0.0
    rule: str = ""
    context_kind: str = "transaction"  # transaction | expiry | opening_hours | unknown


def parse_date_candidate(raw: str, line_context: str = "") -> DateParse | None:
    """Parse international receipt dates while rejecting opening hours, phones, and expiry dates."""
    if not raw:
        return None
    s = normalize_digits(str(raw)).strip()
    ctx = (line_context or s).lower()

    # Reject opening hours ranges like "10.00-24.00", "Mo-Sa 17.00-24.00 Uhr"
    if re.search(r"\b(?:mo|di|mi|do|fr|sa|so|mon|tue|wed|thu|fri|sat|sun)\s*-\s*(?:mo|di|mi|do|fr|sa|sun)\b", ctx):
        return None
    if re.search(r"\b\d{1,2}[.:]\d{2}\s*-\s*\d{1,2}[.:]\d{2}\b", ctx):
        return None
    if re.search(r"\b(?:uhr|hours|open|opened|ffnungsz)\b", ctx):
        return None

    context_kind = "transaction"
    if re.search(r"\b(?:exp|expiry|expires|best\s*before|valid\s*(?:thru|until|to)|use\s*by|dob|born)\b", ctx):
        context_kind = "expiry"

    def _valid_ymd(y: int, mo: int, d: int) -> bool:
        return 1990 <= y <= 2035 and 1 <= mo <= 12 and 1 <= d <= 31

    # 1) YYYY-MM-DD / YYYY/MM/DD
    m = re.search(r"\b(20\d{2}|19\d{2})[/\-.](0?[1-9]|1[0-2])[/\-.](0?[1-9]|[12]\d|3[01])\b", s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if _valid_ymd(y, mo, d):
            return DateParse(m.group(0), f"{y:04d}-{mo:02d}-{d:02d}", False, (), 0.0, "ymd", context_kind)

    # 2) DD/MM/YYYY or MM/DD/YYYY or DD.MM.YY (require / or - separator, or . with 4-digit year or explicit date anchor)
    m = re.search(r"(?<![\d:])(\d{1,2})[/\-](\d{1,2})[/\-](\d{2,4})(?![\d])", s)
    if not m and (re.search(r"\b(?:date|fecha|datum|tgl|tarikh|le)\b", ctx) or re.search(r"\d{1,2}\.\d{1,2}\.20\d{2}", s)):
        m = re.search(r"(?<![\d:])(\d{1,2})\.(\d{1,2})\.(\d{2,4})(?![\d])", s)
    if m:
        a, b, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if y < 100:
            y += 2000
        if 1990 <= y <= 2035:
            if a > 12 and 1 <= b <= 12 and 1 <= a <= 31:
                return DateParse(m.group(0), f"{y:04d}-{b:02d}-{a:02d}", False, (), 0.0, "dmy", context_kind)
            if b > 12 and 1 <= a <= 12 and 1 <= b <= 31:
                return DateParse(m.group(0), f"{y:04d}-{a:02d}-{b:02d}", False, (), 0.0, "mdy", context_kind)
            if 1 <= a <= 12 and 1 <= b <= 12:
                iso1 = f"{y:04d}-{b:02d}-{a:02d}"  # DMY
                iso2 = f"{y:04d}-{a:02d}-{b:02d}"  # MDY
                amb = (a != b)
                # Prefer DMY or MDY consistently? Keep DMY primary (rest of world), MDY alternative, flag ambiguous!
                alts = (iso2,) if amb else ()
                return DateParse(m.group(0), iso1, amb, alts, 0.0, "ambig_dm", context_kind)

    # 3) Month-name formats including OCR-fused & apostrophe years:
    #    "Jul19'14", "Ju119'14", "20Mar'17", "04NOV'17", "18-Mar-18", "JEU 18 DECEMBRE 2014", "24 Jan 2019"
    s_mon = re.sub(r"\b([jJ][uU])[1Il](\d{1,2}['\-])", r"\1l\2", s)  # Ju119'14 -> Jul19'14
    corr_mon = 0.2 if s_mon != s else 0.0

    # Day-Month-Year: 04NOV'17, 20Mar'17, 18 DECEMBRE 2014, 18-Mar-18
    mon_pat = "|".join(sorted(_MONTHS.keys(), key=len, reverse=True))
    m = re.search(
        rf"(?<![a-z0-9])(\d{{1,2}})[\s\-.,/]*({mon_pat})[\s\-.,/'`]*(\d{{2,4}})(?![\d])",
        s_mon, re.I,
    )
    if m:
        d, mtok, y = int(m.group(1)), m.group(2).lower(), int(m.group(3))
        if y < 100:
            y += 2000
        mo = _MONTHS[mtok]
        if _valid_ymd(y, mo, d):
            return DateParse(m.group(0), f"{y:04d}-{mo:02d}-{d:02d}", False, (), corr_mon, "d_mon_y", context_kind)

    # Month-Day-Year: Jul19'14, Jan 24, 2019, Mar-03-2020
    m = re.search(
        rf"(?<![a-z0-9])({mon_pat})[\s\-.,/]*(\d{{1,2}})[\s\-.,/'`]*(\d{{2,4}})(?![\d])",
        s_mon, re.I,
    )
    if m:
        mtok, d, y = m.group(1).lower(), int(m.group(2)), int(m.group(3))
        if y < 100:
            y += 2000
        mo = _MONTHS[mtok]
        if _valid_ymd(y, mo, d):
            return DateParse(m.group(0), f"{y:04d}-{mo:02d}-{d:02d}", False, (), corr_mon, "mon_d_y", context_kind)

    return None


def is_time_only_pattern(text: str) -> bool:
    return bool(re.fullmatch(r"\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?", (text or "").strip(), re.I))


def extract_time(text: str) -> str | None:
    m = re.search(r"\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\s*(am|pm)?\b", text or "", re.I)
    if not m:
        return None
    hh, mm, ss, ap = m.group(1), m.group(2), m.group(3), m.group(4)
    out = f"{int(hh):02d}:{mm}" + (f":{ss}" if ss else "")
    if ap:
        out += f" {ap.upper()}"
    return out
