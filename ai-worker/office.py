"""Text of Word (.docx) and Excel (.xlsx) files that came with a letter.

Both are zip files with XML inside. They come from outside, so sizes are limited and files
with a document type (used for "XML bombs") are refused.
"""

from __future__ import annotations

import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree

MAX_XML_BYTES = 40 * 1024 * 1024
MAX_TEXT_CHARS = 400_000
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
S = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


class OfficeError(Exception):
    pass


def _xml(archive: zipfile.ZipFile, name: str) -> ElementTree.Element:
    with archive.open(name) as file:
        data = file.read(MAX_XML_BYTES + 1)  # the size written in the zip can be a lie
    if len(data) > MAX_XML_BYTES:
        raise OfficeError("The file is too large to read")
    if b"<!DOCTYPE" in data or b"<!ENTITY" in data or data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        raise OfficeError("The file is not a normal Word or Excel file")
    return ElementTree.fromstring(data)


def office_text(path: Path) -> str:
    try:
        with zipfile.ZipFile(path) as archive:
            text = _docx(archive) if path.suffix == ".docx" else _xlsx(archive)
    except (zipfile.BadZipFile, KeyError, ElementTree.ParseError, RuntimeError, NotImplementedError, RecursionError) as error:
        raise OfficeError("The file is damaged or protected and cannot be opened") from error
    return text[:MAX_TEXT_CHARS].strip()


def _paragraph(p) -> str:
    out = []
    for node in p.iter():
        if node.tag == W + "t":
            out.append(node.text or "")
        elif node.tag == W + "tab":
            out.append("\t")
        elif node.tag in (W + "br", W + "cr"):
            out.append("\n")
    return "".join(out)


def _docx(archive: zipfile.ZipFile) -> str:
    body = _xml(archive, "word/document.xml").find(W + "body")
    lines: list[str] = []

    def walk(parent) -> None:
        for node in parent:
            if node.tag == W + "p":
                lines.append(_paragraph(node))
            elif node.tag == W + "tbl":  # one line per table row, so amounts stay beside their item
                for row in node.iter(W + "tr"):
                    cells = [" ".join(_paragraph(p) for p in cell.iter(W + "p")).strip() for cell in row.findall(W + "tc")]
                    lines.append(" | ".join(cells))
            elif node.tag in (W + "sdt", W + "sdtContent", W + "ins"):
                walk(node)

    if body is not None:
        walk(body)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines))


def _xlsx(archive: zipfile.ZipFile) -> str:
    names = set(archive.namelist())
    shared: list[str] = []
    if "xl/sharedStrings.xml" in names:
        for item in _xml(archive, "xl/sharedStrings.xml").findall(S + "si"):
            shared.append("".join(t.text or "" for t in item.iter(S + "t")))
    sheets = sorted((n for n in names if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)),
                    key=lambda n: int(re.search(r"\d+", n.rsplit("/", 1)[1]).group()))
    out: list[str] = []
    size = 0
    for number, name in enumerate(sheets, 1):
        out.append(f"--- Sheet {number} ---")
        for row in _xml(archive, name).iter(S + "row"):
            cells = []
            for cell in row.findall(S + "c"):
                kind = cell.get("t")
                value = cell.findtext(S + "v")
                if kind == "s" and value and value.isdigit() and int(value) < len(shared):
                    value = shared[int(value)]
                elif kind == "inlineStr":
                    value = "".join(t.text or "" for t in cell.iter(S + "t"))
                if value:
                    cells.append(value.strip())
            if cells:
                out.append(" | ".join(cells))
                size += len(out[-1])
            if size > MAX_TEXT_CHARS:
                return "\n".join(out)
    return "\n".join(out)
