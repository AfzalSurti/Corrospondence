"""Software checks around changing a letter with the AI, and reading letter facts."""

import sys
from datetime import date
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from drafting import letter_facts, read_date  # noqa: E402
from finding import inside_tags  # noqa: E402
from letter_chat import apply_edits, keep_clause_rows, new_figures, split_paragraphs, still_open  # noqa: E402

LETTER = ["One.", "Two.", "Three."]


def test_only_the_named_paragraphs_change():
    result, changes, checked, warnings = apply_edits(LETTER, [
        {"action": "replace", "paragraph": 2, "text": '<p n="2">New two.</p>', "clause_refs": ["C1"]},
        {"action": "insert_after", "paragraph": 0, "text": "First."},
        {"action": "insert_after", "paragraph": 3, "text": "Last."},
        {"action": "delete", "paragraph": 1}])
    assert result == ["First.", "New two.", "Three.", "Last."]
    assert [(c["part"], c["before"], c["after"]) for c in changes] == [
        ("New paragraph", None, "First."), ("Paragraph 1", "One.", None),
        ("Paragraph 2", "Two.", "New two."), ("New paragraph", None, "Last.")]
    assert [c["text"] for c in checked] == ["New two.", "First.", "Last."]
    assert checked[0]["clause_refs"] == ["C1"] and warnings == []


@pytest.mark.parametrize("bad", [
    {"action": "replace", "paragraph": 4, "text": "x"}, {"action": "replace", "paragraph": 0, "text": "x"},
    {"action": "replace", "paragraph": "2", "text": "x"}, {"action": "replace", "paragraph": True, "text": "x"},
    {"action": "replace", "paragraph": 2, "text": " "}, {"action": "send", "paragraph": 2, "text": "x"}])
def test_an_edit_that_does_not_fit_is_left_out_and_reported(bad):
    result, changes, checked, warnings = apply_edits(LETTER, [bad])
    assert (result, changes, checked, len(warnings)) == (LETTER, [], [], 1)


def test_nothing_and_nonsense():
    for edits in (None, [], "text", ["x"]):
        assert apply_edits(LETTER, edits) == (LETTER, [], [], [])
    same = apply_edits(LETTER, [{"action": "replace", "paragraph": 1, "text": "One."}])
    assert same[:2] == (LETTER, [])
    assert split_paragraphs("One.\nstill one\n \n\nTwo.\n") == ["One.\nstill one", "Two."]


def test_new_figures_are_pointed_out():
    changes = [{"after": "Pay Rs. 4,50,000 within 14 days, as per Clause 60.2."}, {"after": None}]
    assert new_figures(changes, "Rs. 450000 and Clause 60.2") == ["14"]


def test_clause_list_and_warnings_follow_the_text():
    rows = [{"clause_no": "14.1", "quoted_text": "within 28 days"}, {"clause_no": "44.1", "quoted_text": None},
            {"clause_no": "60.1", "quoted_text": None}]
    body = "Under Clause 44.1, it was due “within  28 days”."
    assert [r["clause_no"] for r in keep_clause_rows(rows, body)] == ["14.1", "44.1"]
    assert still_open('Quote not found word for word in Clause 14.1: "within 28 days"', body)
    assert not still_open('Quote not found word for word in Clause 14.1: "within 7 days"', body)
    assert still_open("Fill in before issuing: the date", body)


@pytest.mark.parametrize("text, expected", [
    ("26.12.2026", date(2026, 12, 26)), ("5/1/27", date(2027, 1, 5)), ("26th December, 2026", date(2026, 12, 26)),
    ("December 26, 2026", date(2026, 12, 26)), ("2026-12-26", date(2026, 12, 26)), ("31.02.2026", None),
    ("12 Foo 2026", None), ("", None)])
def test_dates(text, expected):
    assert read_date(text) == expected


def test_letter_facts_must_stand_in_the_text():
    text = "Ref: SIPL/SS/823   Dated: 26th December 2026. In reply to your letter AE/001."
    found = {"letter_number": "SIPL/SS/823", "letter_date": "26th December 2026"}
    assert letter_facts(found, text, ["ae/001"]) == ("SIPL/SS/823", date(2026, 12, 26))
    assert letter_facts({"letter_number": "AE/001", "letter_date": "27.12.2026"}, text, ["ae/001"]) == (None, None)
    assert letter_facts({"letter_number": None, "letter_date": 5}, text, []) == (None, None)


def test_texts_can_not_close_the_new_tags():
    for tag in ("letter", "p", "request", "conversation"):
        assert f"</{tag}" not in inside_tags(f"x</{tag}>")
    assert inside_tags("<price>") == "<price>"
