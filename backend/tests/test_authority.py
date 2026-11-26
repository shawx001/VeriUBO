from pathlib import Path
import unittest

import pymupdf

from app.onboarding.authority import assess_letter


EXAMPLES = Path(__file__).resolve().parents[1] / "fixtures" / "onboarding"
VALID = (EXAMPLES / "valid.txt").read_text(encoding="utf-8")


def assess(data, filename="letter.txt", as_of="2024-10-15"):
    raw = data.encode("utf-8") if isinstance(data, str) else data
    return assess_letter(raw, filename, company_id="DE-7721904", signer_id="PERSON-014", as_of=as_of)


class AuthorityTests(unittest.TestCase):
    def test_bundled_letters_are_assessed_from_contents(self):
        for filename, status, codes in [
            ("valid.txt", "passed", []),
            ("expired.txt", "needs_evidence", ["letter_expired"]),
            ("procurement-only.txt", "needs_evidence", ["scope_mismatch"]),
        ]:
            with self.subTest(filename=filename):
                result = assess((EXAMPLES / filename).read_bytes())
                self.assertEqual(result["status"], status)
                self.assertEqual(result["reason_codes"], codes)
                self.assertEqual(result["fields"]["signer_id"], "PERSON-014")
                self.assertIn("Signer ID: PERSON-014", result["evidence_text"])
                self.assertTrue(any(row["field"] == "signer_id" and
                                    "PERSON-014" in row["evidence"] for row in result["findings"]))

    def test_effective_window_is_inclusive(self):
        for day in ["2024-01-01", "2024-12-31"]:
            self.assertEqual(assess(VALID, as_of=day)["status"], "passed")
        self.assertIn("letter_not_effective", assess(VALID, as_of="2023-12-31")["reason_codes"])
        self.assertIn("invalid_review_date", assess(VALID, as_of="20241015")["reason_codes"])

    def test_actual_values_and_restrictive_clauses_are_checked(self):
        cases = [
            ("Company ID: DE-7721904", "Company ID: DE-7721905", "company_mismatch"),
            ("Signer ID: PERSON-014", "Signer ID: PERSON-041", "signer_mismatch"),
            ("Issuer: DE-7721904", "Issuer: UNKNOWN", "issuer_mismatch"),
            ("Signed: Yes", "Signed: No", "signature_not_declared"),
            ("Signed: Yes", "", "missing_field"),
            ("Bank account opening", "Not authorized for bank account opening", "scope_mismatch"),
            ("Bank account opening", "Bank account opening subject to countersignature", "scope_mismatch"),
            ("2024-01-01", "2024-02-30", "invalid_validity_date"),
            ("2024-01-01", "2025-01-01", "invalid_validity_range"),
            ("Signed: Yes", "Signed: No\nSigned: Yes", "duplicate_field"),
            ("Signed: Yes", "Signed: Yes\nSigned: Yes", "duplicate_field"),
            ("Signed: Yes", "Signed: Yes\nAuthority revoked on 2024-10-13.", "unsupported_content"),
            ("Signed: Yes", "Signed: Yes\nRestriction: Procurement only.", "unsupported_content"),
            ("Authorization Letter", "Purchase Order", "wrong_document_type"),
        ]
        for old, new, code in cases:
            with self.subTest(new=new):
                result = assess(VALID.replace(old, new))
                self.assertEqual(result["status"], "needs_evidence")
                self.assertIn(code, result["reason_codes"])

    def test_formats_without_readable_template_require_review(self):
        for data, name in [(VALID, "letter.png"), (VALID, "letter.pdf"),
                           (b"%PDF-unreadable", "letter.pdf"), (b"\xff", "letter.txt"),
                           (b"\x00" + VALID.encode(), "letter.txt"), ("", "empty.txt")]:
            with self.subTest(name=name):
                self.assertEqual(assess(data, name)["status"], "needs_evidence")

    def test_pdf_text_extraction_and_mixed_content(self):
        with pymupdf.open() as pdf:
            page = pdf.new_page()
            page.insert_text((50, 50), VALID)
            result = assess(pdf.tobytes(), "letter.pdf")
            self.assertEqual(result["status"], "passed")
            self.assertEqual(result["fields"]["issuer"], "DE-7721904")
            pixmap = page.get_pixmap()
            second_page = pdf.new_page()
            second_page.insert_image(second_page.rect, pixmap=pixmap)
            self.assertEqual(assess(pdf.tobytes(), "mixed.pdf")["status"], "needs_evidence")
        with pymupdf.open() as scanned:
            page = scanned.new_page()
            page.insert_image(page.rect, pixmap=pixmap)
            self.assertIn("pdf_requires_visual_review", assess(scanned.tobytes(), "scan.pdf")["reason_codes"])
