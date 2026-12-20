"""Splitting agreement pages into clauses, and suggesting clause changes.

Pure functions only (no database), so they can be tested on plain text.
See docs/BACKBONE.md section 4 steps 5-6 and docs/PHASE2.md.

How it works, in short:
  1. Walk through every line of the document in page order.
  2. Section headings ("GENERAL CONDITIONS OF CONTRACT", "PART II", "CORRIGENDUM-X",
     "LETTER OF ACCEPTANCE", "SCHEDULE-A") change the current *source*.
  3. A line that starts with a clause number ("14.1 Programme", "Sub-Clause 60.2")
     starts a new clause. Numbers must move forward inside a source, which stops
     "14.5 m wide carriageway" and table rows from being taken as clauses.
     In corrigenda, clauses are referred to in any order ("Clause 14.1 of GCC shall
     be read as ..."), so there a reference near the start of a line starts a clause.
  4. Tables of contents are skipped.
  5. Clauses from Part II and corrigenda are checked for wording such as "substitute",
     "delete", "add the following" and "shall be read as" to suggest a change.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date

SOURCES = ("agreement", "loa", "part_2", "part_1", "corrigendum", "schedule", "other")
CONDITION_SOURCES = ("part_1", "part_2", "corrigendum")

# ---------- Section headings ----------

_HEADINGS: list[tuple[str, re.Pattern]] = [
    ("corrigendum", re.compile(r"^\s*(corrigendum|addendum|amendment)\b[\s\-–:.#]*(no\.?)?\s*[ivxlc\d]*\b", re.I)),
    ("part_2", re.compile(r"(conditions\s+of\s+particular\s+application|particular\s+conditions|special\s+conditions\s+of\s+contract|"
                          r"\bpart\s*[-–]?\s*(ii|2)\b(?!\s*\w*\s*of\s+part)|\bcontract\s+data\b)", re.I)),
    ("part_1", re.compile(r"(general\s+conditions(\s+of\s+contract)?|\bpart\s*[-–]?\s*(i|1)\b(?!\s*[iv]))", re.I)),
    ("loa", re.compile(r"^\s*(letter\s+of\s+(acceptance|award|intent))\b", re.I)),
    ("schedule", re.compile(r"^\s*(schedule|appendix|annex(ure)?)\s*[-–:]?\s*([a-z]|\d{1,2}|[ivx]+)\b", re.I)),
    ("agreement", re.compile(r"^\s*(contract\s+agreement|form\s+of\s+(contract\s+)?agreement|articles\s+of\s+agreement|"
                             r"agreement\s+for\s+.{0,80}|this\s+agreement\s+is\s+made)", re.I)),
]

_TOC_LINE = re.compile(r"(\.{3,}|…|_{3,}|\s{3,})\s*\d{1,4}\s*$")
_CONTENTS = re.compile(r"^\s*(table\s+of\s+)?contents?\s*$|^\s*index\s*$", re.I | re.M)


def is_heading_line(line: str) -> bool:
    """A section heading is short and mostly capitals, or short and Title Case."""
    s = line.strip()
    if not s or len(s) > 110:
        return False
    letters = [c for c in s if c.isalpha()]
    if len(letters) < 4:
        return False
    upper_share = sum(c.isupper() for c in letters) / len(letters)
    if s.endswith((".", ",", ";")) and upper_share <= 0.7:
        return False
    return upper_share > 0.7 or (len(s) <= 70 and _is_titleish(s))


def heading_source(line: str) -> str | None:
    """Which source a heading line starts, if any."""
    if not is_heading_line(line):
        return None
    # "Clause 14.1 of Part I shall be read as" is a sentence about a clause, not a heading.
    if _CLAUSE_REF.search(line) or re.search(r"\b(shall|will|is|are|was)\b", line, re.I):
        return None
    for source, pattern in _HEADINGS:
        if pattern.search(line):
            return source
    return None


def normalise(line: str) -> str:
    return re.sub(r"\W+", "", line).lower()


def is_toc_page(text: str) -> bool:
    lines = [l for l in text.splitlines() if l.strip()]
    if not lines:
        return False
    toc_lines = sum(bool(_TOC_LINE.search(l)) for l in lines)
    if _CONTENTS.search(text) and toc_lines >= 4:
        return True
    return toc_lines >= 8 and toc_lines / len(lines) > 0.4


# ---------- Dates ----------

_MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}
_DATE_NUMERIC = re.compile(r"\b(\d{1,2})[./\-](\d{1,2})[./\-](\d{4})\b")
_DATE_WORDS = re.compile(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})[,.]?\s+(\d{4})\b")


def find_date(text: str) -> date | None:
    """First plausible Indian-style date (day first) in the text."""
    for m in _DATE_NUMERIC.finditer(text):
        d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        try:
            if 1950 < y < 2100:
                return date(y, mo, d)
        except ValueError:
            continue
    for m in _DATE_WORDS.finditer(text):
        month = _MONTHS.get(m.group(2)[:3].lower())
        if month:
            try:
                y = int(m.group(3))
                if 1950 < y < 2100:
                    return date(y, month, int(m.group(1)))
            except ValueError:
                continue
    return None


# ---------- Clause numbers ----------

_CLAUSE_START = re.compile(
    r"^\s*(?:(?:sub[\s\-]*)?clause\s+(?:no\.?\s*)?|article\s+)?"
    r"(\d{1,3}(?:\.\d{1,3}){0,3})(?:\.(?!\d))?\s*[):\-–]?\s+(.*)$",
    re.I,
)
_CLAUSE_WORD = re.compile(r"^\s*(?:(?:sub[\s\-]*)?clause|article)\b", re.I)
_CLAUSE_REF = re.compile(r"\b(?:sub[\s\-]*)?clause\s*(?:no\.?\s*)?(\d{1,3}(?:\.\d{1,3}){0,3})", re.I)
# Words right after a number that show it is a measurement or amount, not a clause.
_NOT_A_CLAUSE = re.compile(
    r"^(?:%|\*|=|\+|-?\d|(?:per\s*cent|percent|km|m|mm|cm|m2|m3|sq|cum|kg|t|tonnes?|lakhs?|crores?|rs|inr|"
    r"hours?|days?|months?|years?|metres?|meters?|x)\b)",
    re.I,
)


def number_key(clause_no: str) -> tuple[int, ...]:
    return tuple(int(p) for p in clause_no.split("."))


def _looks_like_clause_text(rest: str, explicit_word: bool) -> bool:
    rest = rest.strip()
    if not rest:
        return explicit_word
    if _NOT_A_CLAUSE.match(rest):
        return False
    first = rest[0]
    # Clause titles and sentences start with a capital letter, a bracket or a quote.
    return first.isupper() or first in "(\"'“‘[" or explicit_word


def parse_clause_start(line: str) -> tuple[str, str, bool] | None:
    """If the line starts with a clause number, returns (number, rest of line, said 'Clause')."""
    m = _CLAUSE_START.match(line)
    if not m:
        return None
    number, rest = m.group(1), m.group(2)
    parts = number_key(number)
    if parts[0] == 0 or parts[0] > 200 or any(p > 99 for p in parts[1:]):
        return None
    explicit = bool(_CLAUSE_WORD.match(line))
    # A bare whole number ("14 Programme") only counts as a heading if short and titled.
    if len(parts) == 1 and not explicit:
        if len(rest) > 80 or not rest[:1].isupper() or rest.rstrip().endswith((",", ";")):
            return None
    if not _looks_like_clause_text(rest, explicit):
        return None
    return number, rest, explicit


def split_title(rest: str) -> tuple[str | None, str]:
    """'Programme to be Submitted: The Contractor shall ...' -> (title, text start)."""
    rest = rest.strip()
    if not rest:
        return None, ""
    m = re.match(r"^([^.:;–\-]{2,100}?)\s*[:–\-]\s+(.*)$", rest)
    if m and _is_titleish(m.group(1)):
        return m.group(1).strip(), m.group(2).strip()
    if len(rest) <= 100 and _is_titleish(rest) and not rest.endswith((",", ";")):
        return rest.rstrip(". "), ""
    return None, rest


def _is_titleish(s: str) -> bool:
    words = [w for w in re.findall(r"[A-Za-z]+", s)]
    if not words or len(words) > 14:
        return False
    small = {"of", "the", "and", "to", "for", "in", "on", "by", "a", "an", "or", "with", "at", "be", "as"}
    capitals = sum(w[0].isupper() for w in words if w.lower() not in small)
    big = sum(1 for w in words if w.lower() not in small)
    return big > 0 and capitals / big >= 0.6


# ---------- Splitting ----------


@dataclass
class Clause:
    source: str
    clause_no: str | None
    title: str | None
    page_from: int
    page_to: int
    seq: int
    source_date: date | None = None
    lines: list[str] = field(default_factory=list)

    @property
    def text(self) -> str:
        text = "\n".join(self.lines).strip()
        return re.sub(r"\n{3,}", "\n\n", text)

    def as_dict(self) -> dict:
        return {
            "source": self.source, "source_date": self.source_date, "clause_no": self.clause_no,
            "title": self.title, "text": self.text, "page_from": self.page_from,
            "page_to": self.page_to, "seq": self.seq,
        }


def split_clauses(pages: list[tuple[int, str]], start_source: str = "other") -> list[dict]:
    """pages: [(page_no, text)] in order. Returns clause dicts in document order."""
    clauses: list[Clause] = []
    source = start_source
    source_date: date | None = None
    last_key: dict[str, tuple[int, ...]] = {}
    current: Clause | None = None
    preamble: Clause | None = None  # text under a heading, before its first clause
    seq = 0
    last_heading = ""

    def close():
        nonlocal current, preamble
        for c in (preamble, current):
            if c is not None and c.text and (c.clause_no or len(c.text) > 200):
                clauses.append(c)
        current = None
        preamble = None

    for page_no, text in pages:
        if not text or is_toc_page(text):
            continue
        lines = text.splitlines()
        for i, line in enumerate(lines):
            new_source = heading_source(line)
            if new_source and new_source == source and (
                source != "corrigendum" or normalise(line) == last_heading
            ):
                continue  # the same heading repeated at the top of each page
            if new_source:
                last_heading = normalise(line)
                close()
                source = new_source
                last_key.pop(source, None)
                # A corrigendum's date is usually in its first few lines.
                nearby = "\n".join(lines[i:i + 8])
                source_date = find_date(nearby) if source in ("corrigendum", "loa", "agreement") else None
                seq += 1
                preamble = Clause(source, None, line.strip()[:200], page_no, page_no, seq, source_date)
                continue

            start = _clause_start_for(source, line, last_key.get(source))
            if start:
                number, rest = start
                close()
                last_key[source] = number_key(number)
                title, first_text = split_title(rest)
                seq += 1
                current = Clause(source, number, title, page_no, page_no, seq, source_date)
                if first_text:
                    current.lines.append(first_text)
                continue

            target = current or preamble
            if target is None:
                seq += 1
                preamble = target = Clause(source, None, None, page_no, page_no, seq, source_date)
            target.lines.append(line)
            target.page_to = page_no
    close()
    return [c.as_dict() for c in clauses]


def _clause_start_for(source: str, line: str, last: tuple[int, ...] | None) -> tuple[str, str] | None:
    if source == "corrigendum":
        # Any order; a reference to a clause near the start of a line starts a new item.
        head = line[:70]
        m = _CLAUSE_REF.search(head)
        if m and (m.start() < 40):
            return m.group(1), line[m.end():].lstrip(" :.-–,")
        parsed = parse_clause_start(line)
        if parsed and "." in parsed[0]:
            return parsed[0], parsed[1]
        return None

    parsed = parse_clause_start(line)
    if not parsed:
        return None
    number, rest, explicit = parsed
    key = number_key(number)
    if last is not None:
        # Numbers move forward inside one source, and don't jump far.
        if key <= last:
            return None
        # A big jump is accepted only when the line clearly is a clause heading.
        title, _ = split_title(rest)
        if key[0] > last[0] + 5 and not (explicit or (len(key) > 1 and title)):
            return None
    elif key[0] > 30 and not explicit and source not in ("part_2",):
        # The first clause of a section is almost never number 31 or higher,
        # except in Part II, which lists only the clauses it changes.
        return None
    return number, rest


# ---------- Clause changes ----------

_REPLACE = re.compile(
    r"substitut|replaced?\s+(by|with)|shall\s+be\s+replaced|(shall\s+)?(be\s+)?read\s+as|in\s+place\s+of|"
    r"(revised|modified|amended|changed)\s+(as|to)\b|shall\s+now\s+(be|read)|instead\s+of|in\s+lieu\s+of",
    re.I,
)
_ADD = re.compile(
    r"add(ed)?\s+the\s+following|following\s+(shall\s+be|is|be)\s+(added|inserted)|insert(ed)?\b|"
    r"shall\s+be\s+added|added\s+at\s+the\s+end|new\s+(sub[\s\-]*)?clause|added\s+as",
    re.I,
)
_DELETE = re.compile(r"\b(delete[ds]?|stands?\s+deleted|shall\s+be\s+deleted|omit(ted)?|not\s+applicable|deemed\s+deleted)\b", re.I)


def detect_change_type(text: str) -> tuple[str | None, str | None]:
    """Returns (change_type, the words that showed it) for the start of a Part II or corrigendum clause."""
    head = text[:600]
    for change_type, pattern in (("replace", _REPLACE), ("add_to", _ADD), ("delete", _DELETE)):
        m = pattern.search(head)
        if m:
            start = max(0, m.start() - 60)
            return change_type, head[start:m.end() + 60].replace("\n", " ").strip()
    return None, None


def suggest_change(clause: dict, part1_numbers: set[str]) -> dict | None:
    """For a clause from Part II or a corrigendum, the change it most likely makes.

    Returns {target_clause_no, change_type, evidence} or None if it changes nothing.
    """
    if clause["source"] not in ("part_2", "corrigendum") or not clause.get("clause_no"):
        return None
    target = clause["clause_no"]
    text = clause["text"] or ""
    change_type, evidence = detect_change_type((clause.get("title") or "") + "\n" + text)
    if change_type is None:
        if clause["source"] == "part_2":
            # Part II repeating a Part I number without saying how: it replaces it.
            change_type = "replace" if target in part1_numbers else "new"
            evidence = "Same clause number appears in Part II" if target in part1_numbers else "Clause only in Part II"
        else:
            change_type = "replace" if target in part1_numbers else "new"
            evidence = "Corrigendum refers to this clause (wording not recognised; please check)"
    elif target not in part1_numbers and change_type in ("replace", "add_to"):
        change_type = "new"
        evidence = f"{evidence} (no Part I clause {target} found)"
    return {"target_clause_no": target, "change_type": change_type, "evidence": evidence}
