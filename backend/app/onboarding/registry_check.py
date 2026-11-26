"""Compare intake identity with a server-retrieved GLEIF Level 1 record."""
import re
import unicodedata
from datetime import date, datetime, timezone
from hashlib import sha256

import httpx


API_ROOT = "https://api.gleif.org/api/v1/lei-records/"
DEMO_DAY = "2024-10-15"
FIELDS = ("lei", "legal_name", "registered_as", "authority_id", "jurisdiction",
          "entity_status", "registration_status", "corroboration_level",
          "last_update", "next_renewal", "retrieved_at", "evidence_url", "response_sha256")


def _lei_valid(value):
    if not re.fullmatch(r"[A-Z0-9]{18}[0-9]{2}", value):
        return False
    digits = "".join(str(ord(c) - 55) if c.isalpha() else c for c in value)
    return int(digits) % 97 == 1


def _text(value):
    return value.strip() if isinstance(value, str) else ""


def lookup(lei: str) -> dict:
    """Only transmit a checksum-valid LEI. Every unavailable result remains reviewable."""
    lei = _text(lei).upper()
    record = dict.fromkeys(FIELDS)
    record.update(source="gleif_live", retrieved_at=datetime.now(timezone.utc).isoformat())
    if not _lei_valid(lei):
        return {**record, "error": "registry_lei_invalid"}
    record.update(lei=lei, evidence_url=API_ROOT + lei)
    try:
        response = httpx.get(record["evidence_url"], headers={"Accept": "application/vnd.api+json"},
                             follow_redirects=False, timeout=8.0)
    except httpx.RequestError:
        return {**record, "error": "registry_unavailable"}
    if response.status_code == 404:
        return {**record, "error": "registry_not_found"}
    if response.status_code != 200:
        return {**record, "error": "registry_unavailable"}
    record["response_sha256"] = sha256(response.content).hexdigest()
    try:
        data = response.json()["data"]
        attrs = data["attributes"]
        if data["type"] != "lei-records" or data["id"] != lei or attrs["lei"] != lei:
            return {**record, "error": "registry_lei_response_mismatch"}
        entity, registration = attrs["entity"], attrs["registration"]
        record.update(
            legal_name=_text(entity["legalName"]["name"]), registered_as=_text(entity["registeredAs"]),
            authority_id=_text(entity["registeredAt"]["id"]), jurisdiction=_text(entity["jurisdiction"]),
            entity_status=_text(entity["status"]), registration_status=_text(registration["status"]),
            corroboration_level=_text(registration["corroborationLevel"]),
            last_update=_text(registration["lastUpdateDate"]), next_renewal=_text(registration["nextRenewalDate"]),
        )
    except (ValueError, KeyError, TypeError):
        return {**record, "error": "registry_response_invalid"}
    return record


def synthetic_example() -> dict:
    """Offline replay for the dated Meridian portfolio case, with no public LEI attribution."""
    return {
        "source": "synthetic_fixture", "lei": None, "evidence_url": None, "response_sha256": None,
        "legal_name": "Meridian Global Logistics Holdings LLC", "registered_as": "DE-7721904",
        "authority_id": "DEMO-DE", "jurisdiction": "US-DE", "entity_status": "ACTIVE",
        "registration_status": "ISSUED", "corroboration_level": "FULLY_CORROBORATED",
        "last_update": "2024-09-10T00:00:00Z", "next_renewal": "2025-09-10T00:00:00Z",
        "retrieved_at": "2024-10-15T12:00:00Z",
    }


def _name(value):
    return " ".join(unicodedata.normalize("NFC", _text(value)).casefold().split())


def _instant(value):
    stamp = datetime.fromisoformat(value)
    if stamp.tzinfo is None:
        raise ValueError("timezone required")
    return stamp.astimezone(timezone.utc)


def assess(record: dict, company_name: str, company_id: str, as_of: str) -> dict:
    """Assess server-owned evidence. A current record cannot establish historical standing."""
    source = record.get("source")
    result = {field: record.get(field) for field in FIELDS}
    result.update(source=source, as_of=as_of)
    reasons = []
    if record.get("error"):
        return {**result, "status": "needs_review", "reason_codes": [record["error"]]}

    if source == "gleif_live":
        lei = _text(record.get("lei"))
        if (not _lei_valid(lei) or record.get("evidence_url") != API_ROOT + lei
                or not re.fullmatch(r"[a-f0-9]{64}", _text(record.get("response_sha256")))):
            reasons.append("registry_source_invalid")
        authority = _text(record.get("authority_id"))
        if not re.fullmatch(r"RA[0-9]{6}", authority) or authority in {"RA888888", "RA999999"}:
            reasons.append("registry_authority_missing")
    elif source == "synthetic_fixture":
        if record != synthetic_example() or as_of != DEMO_DAY:
            reasons.append("registry_fixture_out_of_scope")
    else:
        reasons.append("registry_source_invalid")
    if not _name(company_name) or _name(company_name) != _name(record.get("legal_name")):
        reasons.append("registry_name_mismatch")
    number = _text(record.get("registered_as"))
    if number.upper() in {"", "N/A", "NA", "NOT APPLICABLE"} or number != _text(company_id):
        reasons.append("registry_number_mismatch")
    if record.get("entity_status") != "ACTIVE" or record.get("registration_status") != "ISSUED":
        reasons.append("registry_status_unconfirmed")
    if record.get("corroboration_level") != "FULLY_CORROBORATED" or not _text(record.get("jurisdiction")):
        reasons.append("registry_corroboration_insufficient")
    try:
        retrieved = _instant(record["retrieved_at"])
        updated = _instant(record["last_update"])
        renews = _instant(record["next_renewal"])
        now = datetime.now(timezone.utc)
        if not updated <= retrieved < renews:
            reasons.append("registry_record_out_of_period")
        if date.fromisoformat(as_of) != retrieved.date() or (
            source == "gleif_live" and (retrieved.date() != now.date() or retrieved > now or now >= renews)
        ):
            reasons.append("registry_snapshot_mismatch")
    except (KeyError, ValueError, TypeError, OverflowError):
        reasons.append("registry_timestamp_invalid")
    return {**result, "status": "needs_review" if reasons else "passed", "reason_codes": reasons}
