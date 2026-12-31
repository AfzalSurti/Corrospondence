"""Word, Excel and picture attachments, and how attachments are given to the AI."""

import sys
import zipfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from drafting import attachments_block  # noqa: E402
from office import OfficeError, office_text  # noqa: E402

W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'


def make(path: Path, files: dict) -> Path:
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, text in files.items():
            z.writestr(name, text)
    return path


def docx(path: Path, body: str) -> Path:
    return make(path, {"word/document.xml": f"<w:document {W}><w:body>{body}</w:body></w:document>"})


def p(text: str) -> str:
    return f"<w:p><w:r><w:t>{text}</w:t></w:r></w:p>"


def test_word_text_and_tables(tmp_path):
    row = f"<w:tr><w:tc>{p('Pole shifting')}</w:tc><w:tc>{p('Rs. 4,50,000')}</w:tc></w:tr>"
    path = docx(tmp_path / "a.docx", p("Sub: COS-02") + f"<w:tbl>{row}</w:tbl>" + p("Regards"))
    assert office_text(path) == "Sub: COS-02\nPole shifting | Rs. 4,50,000\nRegards"


def test_excel_rows(tmp_path):
    path = make(tmp_path / "a.xlsx", {
        "xl/sharedStrings.xml": f"<sst {S}><si><t>Item</t></si><si><r><t>Am</t></r><r><t>ount</t></r></si></sst>",
        "xl/worksheets/sheet1.xml": f'<worksheet {S}><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row>'
                                    f'<row><c t="inlineStr"><is><t>Pole</t></is></c><c><v>450000</v></c></row></sheetData></worksheet>'})
    assert office_text(path) == "--- Sheet 1 ---\nItem | Amount\nPole | 450000"


@pytest.mark.parametrize("body", ["not xml", '<!DOCTYPE a [<!ENTITY b "bbbb">]><a>&b;</a>'])
def test_damaged_or_hostile_files_are_refused(tmp_path, body):
    with pytest.raises(OfficeError):
        office_text(make(tmp_path / "a.docx", {"word/document.xml": body}))


def test_not_a_zip_and_zip_bomb(tmp_path, monkeypatch):
    (tmp_path / "a.docx").write_bytes(b"MZ")
    with pytest.raises(OfficeError):
        office_text(tmp_path / "a.docx")
    monkeypatch.setattr("office.MAX_XML_BYTES", 1000)
    with pytest.raises(OfficeError, match="too large"):
        office_text(docx(tmp_path / "b.docx", p("x" * 5000)))


def test_attachments_share_the_space_and_nothing_is_left_out_silently():
    rows = [{"file_name": "long.pdf", "text": "L" * 5000}, {"file_name": "short.pdf", "text": "S" * 100},
            {"file_name": "photo.jpg", "text": " "}, {"file_name": "bad.pdf", "text": None}]
    text, notes = attachments_block(rows, 1000)
    assert "S" * 100 in text and text.count("L") == 900
    assert [n.split(" could")[0].split(" is long")[0] for n in notes] == [
        "The attachment photo.jpg", "The attachment bad.pdf", "The attachment long.pdf"]
    assert attachments_block([], 1000) == ("", [])
