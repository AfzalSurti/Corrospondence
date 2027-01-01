"""Reading PDF pages: real text where the page has it, OCR where it doesn't.

Scanned agreements are often digitally signed. The signature stamp ("Digitally signed
by ... Date: 2019.03.01 ...") is real text repeated on every page, which makes a scanned
page look readable. So repeated lines and signature text are removed *before* deciding
whether a page needs OCR (docs/BACKBONE.md section 4, step 3).
"""

from __future__ import annotations

import re
import shutil
import subprocess
import threading
from collections import Counter

# A page needs OCR when, after cleaning, it has fewer letters than this.
MIN_LETTERS_FOR_TEXT = 60
OCR_DPI = 300
OCR_TIMEOUT_SECONDS = 180
# The PDF library (MuPDF) must never be used by two threads at once, not even for different files.
PDF_LOCK = threading.RLock()

SIGNATURE_PATTERNS = [
    re.compile(r"digitally\s+signed\s+by.*", re.I),
    re.compile(r"signature\s+not\s+verified.*", re.I),
    re.compile(r"signature\s+valid.*", re.I),
    re.compile(r"^\s*date\s*:\s*\d{4}[.\-/]\d{2}[.\-/]\d{2}[\s\d:+\-'.]*(ist)?\s*$", re.I),
    re.compile(r"^\s*reason\s*:.*$", re.I),
    re.compile(r"^\s*location\s*:.*$", re.I),
]


def normalise_line(line: str) -> str:
    """The form used to spot repeated lines: no digits (page numbers differ), no spaces."""
    return re.sub(r"[\d\s]+", "", line).lower()


def split_text(page_texts: list[str], keep_lines: bool) -> tuple[list[str], list[bool], set[str]]:
    """The text to store for each page, whether the page must go to OCR, and the repeated lines to remove.

    keep_lines is for other documents, such as rate lists: rows that differ only in their numbers look
    like repeated headers, and leaving them out would lose rates. There every line is stored, and only
    lines that are exactly the same on many pages are ignored when deciding about OCR."""
    if keep_lines:
        stamps = find_repeated_lines(page_texts, form=exact_line)
        texts = [clean_page_text(text, set()) for text in page_texts]
        return texts, [needs_ocr(clean_page_text(text, stamps, exact_line)) for text in page_texts], set()
    repeated = find_repeated_lines(page_texts)
    texts = [clean_page_text(text, repeated) for text in page_texts]
    return texts, [needs_ocr(text) for text in texts], repeated


def exact_line(line: str) -> str:
    return re.sub(r"\s+", "", line).lower()


def find_repeated_lines(page_texts: list[str], min_share: float = 0.3, form=normalise_line) -> set[str]:
    """Lines (in normalised form) that appear on many pages: headers, footers, stamps."""
    if len(page_texts) < 5:
        return set()
    counts: Counter[str] = Counter()
    for text in page_texts:
        counts.update({form(l) for l in text.splitlines() if len(form(l)) >= 4})
    limit = max(3, int(len(page_texts) * min_share))
    return {line for line, n in counts.items() if n >= limit}


def clean_page_text(text: str, repeated: set[str], form=normalise_line) -> str:
    """Removes signature text and repeated header/footer lines; tidies spaces."""
    kept = []
    for line in text.replace("\x00", "").splitlines():
        if any(p.search(line) for p in SIGNATURE_PATTERNS):
            continue
        if form(line) in repeated:
            continue
        kept.append(re.sub(r"[ \t\u00a0]+", " ", line).rstrip())
    out = "\n".join(kept)
    return re.sub(r"\n{3,}", "\n\n", out).strip()


def letter_count(text: str) -> int:
    return sum(ch.isalpha() for ch in text)


def needs_ocr(clean_text: str) -> bool:
    return letter_count(clean_text) < MIN_LETTERS_FOR_TEXT


def tesseract_available() -> bool:
    return shutil.which("tesseract") is not None


def page_image(page) -> bytes:
    """Draws a PDF page for OCR. PNM is not compressed: the same picture as a PNG,
    made much faster. It does not say its resolution, so ocr_image must tell Tesseract."""
    with PDF_LOCK:
        return page.get_pixmap(dpi=OCR_DPI).tobytes("pnm")


def page_texts(pdf, count: int) -> list[str]:
    """The real text of the first pages. The lock is free between pages, so nobody waits long."""
    texts = []
    for i in range(count):
        with PDF_LOCK:
            texts.append(pdf[i].get_text("text") or "")
    return texts


def ocr_image(image: bytes, lang: str = "eng") -> tuple[str, float | None]:
    """Runs Tesseract on one page image. Returns (text, average word confidence 0-100)."""
    result = subprocess.run(
        ["tesseract", "stdin", "stdout", "-l", lang, "--psm", "3", "--dpi", str(OCR_DPI), "tsv"],
        input=image,
        capture_output=True,
        timeout=OCR_TIMEOUT_SECONDS,
        check=True,
    )
    return parse_tesseract_tsv(result.stdout.decode("utf-8", "replace"))


def parse_tesseract_tsv(tsv: str) -> tuple[str, float | None]:
    """Turns Tesseract's word table back into lines of text, plus average confidence."""
    lines: dict[tuple, list[str]] = {}
    order: list[tuple] = []
    confidences: list[float] = []
    for row in tsv.splitlines()[1:]:
        cols = row.split("\t")
        if len(cols) < 12 or cols[0] != "5":  # level 5 = a word
            continue
        word = cols[11].strip()
        if not word:
            continue
        key = (int(cols[2]), int(cols[3]), int(cols[4]))  # block, paragraph, line
        if key not in lines:
            lines[key] = []
            order.append(key)
        lines[key].append(word)
        try:
            conf = float(cols[10])
            if conf >= 0:
                confidences.append(conf)
        except ValueError:
            pass
    text_lines = []
    previous = None
    for key in order:
        if previous is not None and key[:2] != previous[:2]:
            text_lines.append("")  # blank line between paragraphs
        text_lines.append(" ".join(lines[key]))
        previous = key
    confidence = round(sum(confidences) / len(confidences), 2) if confidences else None
    return "\n".join(text_lines).strip(), confidence
