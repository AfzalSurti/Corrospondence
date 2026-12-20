"""Tests for the software checks in drafting (step 4). Run: python -m unittest discover tests"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ai import AiError, parse_json_answer  # noqa: E402
from drafting import check_paragraphs, clause_numbers_in, format_date, quote_matches  # noqa: E402

CLAUSES = {
    "C1": {"clause_id": 11, "clause_no": "14.1", "pending": False,
           "text": "The Contractor shall, within 28 days after receiving the Letter of Acceptance,\nsubmit a programme."},
    "C2": {"clause_id": 12, "clause_no": "60.2", "pending": True,
           "text": "The Engineer shall within 5 days recommend up to 75%."},
}


class DraftCheckTests(unittest.TestCase):
    def test_quote_matching_ignores_spacing_and_case(self):
        self.assertTrue(quote_matches("within 28 days after receiving the letter of acceptance, submit",
                                      CLAUSES["C1"]["text"]))
        self.assertTrue(quote_matches("“within 28 days”", CLAUSES["C1"]["text"]))
        self.assertFalse(quote_matches("within 30 days", CLAUSES["C1"]["text"]))
        self.assertFalse(quote_matches("", CLAUSES["C1"]["text"]))

    def test_check_paragraphs(self):
        paragraphs = [
            {"text": "As per Clause 14.1, the programme was due.", "clause_refs": ["C1"],
             "quotes": [{"ref": "C1", "text": "within 28 days after receiving the Letter of Acceptance"}]},
            {"text": "Under Clause 60.2 the IPC follows.", "clause_refs": ["C2"],
             "quotes": [{"ref": "C2", "text": "within 7 days"}]},
            {"text": "Clause 99.9 also applies.", "clause_refs": ["C9"]},
            {"text": "  "},
        ]
        clean, rows, warnings = check_paragraphs(paragraphs, CLAUSES)
        self.assertEqual(len(clean), 3)
        good = [r for r in rows if r["quoted_text"] and r["quote_matches"]]
        bad = [r for r in rows if r["quoted_text"] and not r["quote_matches"]]
        self.assertEqual(len(good), 1)
        self.assertEqual(len(rows), 2)  # one row per clause used, not a second bare row
        self.assertEqual(bad[0]["clause_no"], "60.2")
        joined = " ".join(warnings)
        self.assertIn("C9", joined)
        self.assertIn("99.9", joined)
        self.assertIn("within 7 days", joined)
        self.assertIn("60.2 has suggested changes", joined)

    def test_clause_numbers_and_dates(self):
        self.assertEqual(clause_numbers_in("see Sub-Clause 60.2 and clause 14.1; clause 60.2"), ["60.2", "14.1"])
        self.assertEqual(format_date("2019-03-12"), "12.03.2019")
        self.assertEqual(format_date(None), "[____]")

    def test_json_answers(self):
        self.assertEqual(parse_json_answer('```json\n{"a": 1}\n```'), {"a": 1})
        with self.assertRaises(AiError):
            parse_json_answer("no json here")


if __name__ == "__main__":
    unittest.main()
