"""Check the textual claims in a local onboarding demo authorization letter.

Accepted documents are UTF-8 TXT or text-only PDF. The first nonblank line must
read "Authorization Letter". The optional second line "Synthetic demonstration
document" identifies the bundled examples. Each label in LABELS must appear once
on its own line. Blank lines and surrounding ASCII whitespace are allowed. IDs
are case-sensitive. Issuer is the issuing company's registry ID. Scope must be
"Bank account opening" and Signed must be "Yes" (both case-insensitive).

The validator does not authenticate the issuer, signature or original document,
check revocation, or decide whether a person has legal authority. Scans,
unrecognized templates, visual content and extra clauses require human review.
"""

from datetime import date
from pathlib import Path
import re

import pymupdf


LABELS = {
    "Company ID": "company_id",
    "Signer ID": "signer_id",
    "Valid From": "valid_from",
    "Valid To": "valid_to",
    "Scope": "scope",
    "Issuer": "issuer",
    "Signed": "signed",
}
MAX_BYTES = 4 * 1024 * 1024
MAX_TEXT = 16_384
MAX_PAGES = 8


class LetterReadError(ValueError):
    def __init__(self, code, message, source=""):
        super().__init__(message)
        self.code = code
        self.source = source


def _extract_pages(raw, filename):
    if not raw or len(raw) > MAX_BYTES:
        raise LetterReadError("invalid_file_size", "Supply a nonempty file up to 4 MiB.")
    extension = Path(filename).suffix.lower()
    if extension == ".txt":
        try:
            pages = [raw.decode("utf-8-sig")]
        except UnicodeDecodeError as exc:
            raise LetterReadError("invalid_encoding", "Supply a UTF-8 text document.") from exc
    elif extension == ".pdf":
        if not raw.startswith(b"%PDF-"):
            raise LetterReadError("invalid_pdf", "The uploaded file has no PDF header.")
        try:
            with pymupdf.open(stream=raw, filetype="pdf") as document:
                if document.needs_pass or not 1 <= len(document) <= MAX_PAGES:
                    raise LetterReadError("unsupported_pdf", "Supply an unencrypted PDF of 1–8 pages.")
                pages = []
                for page in document:
                    source = f"{filename}, page {page.number + 1}"
                    text = page.get_text("text", sort=True)
                    paint = page.get_bboxlog()
                    if (not text.strip() or page.first_annot or page.first_widget or
                            page.get_links() or any(kind not in ("fill-text", "stroke-text")
                                                    for kind, _ in paint)):
                        raise LetterReadError("pdf_requires_visual_review",
                                              "A reviewer must inspect this PDF's visual content.", source)
                    pages.append(text)
        except LetterReadError:
            raise
        except (RuntimeError, ValueError, OSError) as exc:
            raise LetterReadError("invalid_pdf", "The PDF could not be read.") from exc
    else:
        raise LetterReadError("unsupported_format", "Supply a UTF-8 TXT or a text-only PDF.")
    if sum(map(len, pages)) > MAX_TEXT:
        raise LetterReadError("text_too_long", "The document exceeds the supported template length.")
    if any(re.search(r"[^\x20-\x7e\r\n\t]", page) for page in pages):
        raise LetterReadError("unsupported_content", "The English template supports printable ASCII text.")
    return pages


def _iso_date(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def assess_letter(raw: bytes, filename: str, *, company_id: str, signer_id: str, as_of: str) -> dict:
    """Return textual evidence, observed fields and deterministic checks for the review date."""
    findings = []
    reason_codes = []
    fields = {}
    sources = {}
    evidence_text = ""

    def record(field, passed, code, message, evidence="", source=None):
        findings.append({
            "field": field, "status": "passed" if passed else "needs_evidence",
            "code": code, "message": message, "evidence": evidence, "source": source or filename,
        })
        if not passed and code not in reason_codes:
            reason_codes.append(code)

    def result():
        return {
            "status": "needs_evidence" if reason_codes else "passed", "reason_codes": reason_codes,
            "findings": findings, "evidence_text": evidence_text, "fields": fields,
        }

    try:
        pages = _extract_pages(raw, filename)
    except LetterReadError as exc:
        record("document", False, exc.code, str(exc), source=exc.source)
        return result()

    evidence_text = "\n".join(pages)
    lines = []
    for page_number, page in enumerate(pages, 1):
        source = f"{filename}, page {page_number}" if filename.lower().endswith(".pdf") else filename
        lines.extend((line.strip(), f"{source}, line {number}")
                     for number, line in enumerate(page.splitlines(), 1) if line.strip())
    if not lines or lines[0][0] != "Authorization Letter":
        record("document", False, "wrong_document_type", "The Authorization Letter heading is required.",
               *(lines[0] if lines else ("", filename)))
        return result()
    body = lines[1:]
    if body and body[0][0] == "Synthetic demonstration document":
        body = body[1:]

    seen = set()
    for line, source in body:
        label, separator, value = line.partition(":")
        field = LABELS.get(label)
        if not separator or field is None:
            record("document", False, "unsupported_content", "Review the additional or unrecognized text.", line, source)
            continue
        if field in seen:
            fields.pop(field, None)
            record(field, False, "duplicate_field", f"{label} occurs more than once.", line, source)
            continue
        seen.add(field)
        if value.strip():
            fields[field] = value.strip()
            sources[field] = (line, source)
    for label, field in LABELS.items():
        if field not in sources:
            record(field, False, "missing_field", f"Supply one nonempty {label} field.")

    checks = (
        ("company_id", company_id, "company_mismatch", "Company ID must match the case."),
        ("signer_id", signer_id, "signer_mismatch", "Signer ID must match the applicant."),
        ("issuer", company_id, "issuer_mismatch", "Issuer must name the case company's registry ID."),
        ("scope", "bank account opening", "scope_mismatch", "Scope must expressly grant bank account opening."),
        ("signed", "yes", "signature_not_declared", "The letter must declare Signed: Yes."),
    )
    for field, expected, failure_code, message in checks:
        if field not in fields:
            continue
        value = fields[field].lower() if field in ("scope", "signed") else fields[field]
        passed = value == expected
        if passed:
            message = ("Signed: Yes is declared. Signature authenticity has not been verified."
                       if field == "signed" else f"Observed {field.replace('_', ' ')} matches.")
        record(field, passed, f"{field}_matched" if passed else failure_code, message, *sources[field])

    review_date = _iso_date(as_of)
    if review_date is None:
        record("as_of", False, "invalid_review_date", "Use a valid review date in YYYY-MM-DD format.")
    dates = {}
    for field in ("valid_from", "valid_to"):
        if field in fields:
            value = _iso_date(fields[field])
            if value is None:
                record(field, False, "invalid_validity_date", "Use a valid date in YYYY-MM-DD format.", *sources[field])
            else:
                dates[field] = value
    if len(dates) == 2:
        start, end = dates["valid_from"], dates["valid_to"]
        if start > end:
            record("valid_to", False, "invalid_validity_range", "Valid To precedes Valid From.", *sources["valid_to"])
        elif review_date is not None:
            record("valid_from", start <= review_date, "start_in_range" if start <= review_date else "letter_not_effective",
                   f"The letter takes effect on {start}, assessed on {as_of}.", *sources["valid_from"])
            record("valid_to", review_date <= end, "end_in_range" if review_date <= end else "letter_expired",
                   f"The letter expires on {end}, assessed on {as_of}.", *sources["valid_to"])
    return result()
