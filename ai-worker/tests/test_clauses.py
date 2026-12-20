"""Tests for clause splitting and change suggestions. Run: python -m unittest discover tests"""

import sys
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from clauses import (  # noqa: E402
    detect_change_type, find_date, heading_source, is_toc_page, parse_clause_start,
    split_clauses, suggest_change,
)
from reading import clean_page_text, find_repeated_lines, needs_ocr, parse_tesseract_tsv  # noqa: E402

# Shaped like the Sidhi-Singrauli contractor agreement, Volume I (docs/BACKBONE.md section 5).
PAGES = [
    (2, "CONTENTS\nGeneral Conditions ........ 10\nPart II ........ 160\nCorrigendum ..... 670\n"
        "14.1 Programme ....... 95\n60.1 Monthly Statements ..... 172\n60.2 Payment ...... 173\n"
        "Clause 70 ....... 180\nClause 71 ...... 181"),
    (94, "CONDITIONS OF CONTRACT PART I\nGENERAL CONDITIONS\n13.1 Work to be in Accordance with Contract\n"
         "Unless it is legally or physically impossible, the Contractor shall execute the Works."),
    (95, "14.1 Programme to be Submitted\nThe Contractor shall, within the time stated in the Appendix to Tender "
         "after the date of the Letter of Acceptance, submit to the Engineer for his consent a programme.\n"
         "The road shall be 14.5 m wide in the built-up sections."),
    (96, "CONDITIONS OF CONTRACT PART I\n14.2 Revised Programme\nIf at any time it should appear to the Engineer that "
         "the actual progress does not conform, the Contractor shall produce a revised programme."),
    (150, "60.1 Monthly Statements\nThe Contractor shall submit to the Engineer after the end of each month six copies.\n"
          "60.2 Monthly Payments\nThe Engineer shall, within 28 days of receiving such statement, certify."),
    (171, "PART II - CONDITIONS OF PARTICULAR APPLICATION"),
    (172, "60.1 Monthly Statements\nDelete the text of Sub-Clause 60.1 and substitute:\n"
          "The Contractor shall submit to the Engineer after the end of each month six copies of a statement."),
    (173, "60.2 Monthly Payments\nDelete Sub-Clause 60.2 and substitute the following:\n"
          "The Engineer shall within 5 days recommend up to 75% and issue the IPC within 21 days."),
    (670, "CORRIGENDUM-X\nDated 12.03.2019"),
    (671, "1. Clause 14.1 of Part I (GCC) shall be read as:\n"
          "The Contractor shall, within 28 days after receiving the Letter of Acceptance, submit a programme."),
    (672, "2. Clause 70.3 is added as follows: Price adjustment for bitumen shall be made monthly."),
]


class SplitTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.clauses = split_clauses(PAGES)

    def find(self, source, number):
        return [c for c in self.clauses if c["source"] == source and c["clause_no"] == number]

    def test_part_one_clauses_found_with_pages(self):
        c = self.find("part_1", "14.1")
        self.assertEqual(len(c), 1)
        self.assertEqual(c[0]["page_from"], 95)
        self.assertEqual(c[0]["title"], "Programme to be Submitted")
        self.assertIn("14.5 m wide", c[0]["text"])  # a measurement is not a new clause
        self.assertTrue(self.find("part_1", "14.2"))
        self.assertTrue(self.find("part_1", "60.2"))

    def test_contents_page_is_skipped(self):
        self.assertFalse([c for c in self.clauses if c["page_from"] == 2])

    def test_repeated_heading_does_not_start_a_new_section(self):
        # Page 96 repeats "CONDITIONS OF CONTRACT PART I"; 14.2 must still follow 14.1.
        self.assertEqual(self.find("part_1", "14.2")[0]["page_from"], 96)

    def test_part_two_clauses(self):
        c = self.find("part_2", "60.2")
        self.assertEqual(len(c), 1)
        self.assertEqual(c[0]["page_from"], 173)
        self.assertIn("75%", c[0]["text"])

    def test_corrigendum_clauses_and_date(self):
        c = self.find("corrigendum", "14.1")
        self.assertEqual(len(c), 1)
        self.assertEqual(c[0]["page_from"], 671)
        self.assertEqual(c[0]["source_date"], date(2019, 3, 12))
        self.assertIn("28 days", c[0]["text"])
        self.assertTrue(self.find("corrigendum", "70.3"))

    def test_suggested_changes(self):
        part1 = {c["clause_no"] for c in self.clauses if c["source"] == "part_1"}
        s = suggest_change(self.find("part_2", "60.1")[0], part1)
        self.assertEqual((s["target_clause_no"], s["change_type"]), ("60.1", "replace"))
        s = suggest_change(self.find("corrigendum", "14.1")[0], part1)
        self.assertEqual((s["target_clause_no"], s["change_type"]), ("14.1", "replace"))
        s = suggest_change(self.find("corrigendum", "70.3")[0], part1)
        self.assertEqual(s["change_type"], "new")
        self.assertIsNone(suggest_change(self.find("part_1", "14.1")[0], part1))


class HelperTests(unittest.TestCase):
    def test_change_words(self):
        self.assertEqual(detect_change_type("Delete the sub-clause and substitute the following")[0], "replace")
        self.assertEqual(detect_change_type("Add the following at the end of the clause")[0], "add_to")
        self.assertEqual(detect_change_type("This sub-clause stands deleted.")[0], "delete")
        self.assertEqual(detect_change_type("The amount shall be read as Rs. 10 lakh")[0], "replace")
        self.assertIsNone(detect_change_type("The Engineer shall certify the amount.")[0])

    def test_clause_start(self):
        self.assertEqual(parse_clause_start("14.1 Programme to be Submitted")[0], "14.1")
        self.assertEqual(parse_clause_start("Sub-Clause 60.2 Monthly Payments")[0], "60.2")
        self.assertIsNone(parse_clause_start("14.5 m wide carriageway"))
        self.assertIsNone(parse_clause_start("2.5 % of the contract price"))
        self.assertIsNone(parse_clause_start("12 months after the date of commencement, the"))

    def test_headings(self):
        self.assertEqual(heading_source("PART II - CONDITIONS OF PARTICULAR APPLICATION"), "part_2")
        self.assertEqual(heading_source("CONDITIONS OF CONTRACT PART I"), "part_1")
        self.assertEqual(heading_source("Corrigendum No. 3"), "corrigendum")
        self.assertEqual(heading_source("LETTER OF ACCEPTANCE"), "loa")
        self.assertIsNone(heading_source("Schedule B shall apply to the works."))

    def test_dates(self):
        self.assertEqual(find_date("dated 05/11/2018"), date(2018, 11, 5))
        self.assertEqual(find_date("on 1st March, 2019"), date(2019, 3, 1))

    def test_toc(self):
        self.assertTrue(is_toc_page(PAGES[0][1]))
        self.assertFalse(is_toc_page(PAGES[2][1]))


class ReadingTests(unittest.TestCase):
    def test_signature_text_does_not_make_a_scan_look_readable(self):
        stamp = "Digitally signed by RAJESH KUMAR\nDate: 2019.03.12 14:05:11 +05'30'\nReason: Approved"
        pages = [stamp + f"\nPage {i}" for i in range(10)]
        repeated = find_repeated_lines(pages)
        cleaned = clean_page_text(pages[3], repeated)
        self.assertTrue(needs_ocr(cleaned))

    def test_real_text_kept(self):
        text = "Digitally signed by X\n14.1 Programme\nThe Contractor shall submit a programme to the Engineer within 28 days."
        self.assertFalse(needs_ocr(clean_page_text(text, set())))

    def test_tesseract_tsv(self):
        tsv = ("level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n"
               "5\t1\t1\t1\t1\t1\t0\t0\t1\t1\t90\tClause\n5\t1\t1\t1\t1\t2\t0\t0\t1\t1\t80\t14.1\n"
               "5\t1\t1\t2\t1\t1\t0\t0\t1\t1\t70\tProgramme\n")
        text, conf = parse_tesseract_tsv(tsv)
        self.assertEqual(text, "Clause 14.1\n\nProgramme")
        self.assertEqual(conf, 80.0)


if __name__ == "__main__":
    unittest.main()
