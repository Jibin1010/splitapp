"""Pure-Python minor-unit money parser (zero torch, zero external paths)."""
from __future__ import annotations

import re
from decimal import Decimal
from typing import Any

RE_DATE_ANY = re.compile(r"\b(\d{1,4}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{2,4})\b")


def _parse_money_strict(raw: str | None) -> int | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    neg = False
    mp = re.fullmatch(r"\(\s*(.*?)\s*\)", s)
    if mp:
        neg = True
        s = mp.group(1)
    s = s.replace("−", "-").replace("–", "-").replace("—", "-")
    if s.startswith("-"):
        neg = True
        s = s[1:].strip()
    elif s.endswith("-"):
        neg = True
        s = s[:-1].strip()
    s = s.replace("₹", "").replace("$", "").replace("€", "").replace("£", "").replace("¥", "").strip()
    s = re.sub(r"^(?:rs\.?|inr|rm|myr|rp\.?|idr|usd|eur|gbp|sgd|aud|cad)\s*", "", s, flags=re.I).strip()
    s = re.sub(r"(?<=\d)\s+(?=\d{3}(?:[.,\s]|$))", "", s).strip()
    if re.fullmatch(r"\d{1,3}(?:\.\d{3})+", s):
        s = s.replace(".", "")
    elif re.fullmatch(r"\d{1,3}(?:,\d{3})+", s):
        s = s.replace(",", "")
    elif re.fullmatch(r"\d{1,3}(?:,\d{3})+\.\d{1,2}", s):
        s = s.replace(",", "")
    elif re.fullmatch(r"\d{1,3}(?:\.\d{3})+,\d{1,2}", s):
        s = s.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"\d{1,6},\d{2}", s):
        s = s.replace(",", ".")
    else:
        s = s.replace(",", "")
    if not re.fullmatch(r"\d{1,9}(?:\.\d{1,2})?", s):
        return None
    try:
        v = int(round(float(s) * 100))
        return -v if neg else v
    except ValueError:
        return None


def clean_date(s: str | None) -> str | None:
    if not s:
        return None
    s = re.sub(r"\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?$", "", str(s).strip(), flags=re.I).strip()
    m = RE_DATE_ANY.search(s)
    return m.group(1).strip() if m else (s or None)


def is_idr_locale(tokens: list[dict[str, Any]], cohort: str = "") -> bool:
    if cohort == "cord_100":
        return True
    blob = " ".join(str(t.get("text") or "") for t in tokens[:100]).lower()
    return bool(re.search(r"\b(?:rp\.?|idr|ppn|pb1|tunai|kembali|kembalian|jumlah)\b", blob))


def parse_money_locale(val: Any, idr_locale: bool = False) -> int | None:
    if val is None or val == "" or str(val).lower() in ("null", "none", "n/a"):
        return None
    if isinstance(val, (int, float)):
        return int(round(float(val) * 100))
    s = str(val).strip()
    sc = re.sub(r"^(?:rs\.?|inr|usd|rm|rp\.?|idr|eur|gbp|[₹$£€])\s*", "", s, flags=re.I).strip().replace(" ", "")
    if idr_locale and re.match(r"^[-+]?\d{1,3}(?:\.\d{3})+$", sc):
        try:
            return int(sc.replace(".", "")) * 100
        except Exception:
            pass
    if re.match(r"^[-+]?\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$", sc):
        try:
            return int(round(Decimal(sc.replace(",", "")) * 100))
        except Exception:
            pass
    return _parse_money_strict(s)
