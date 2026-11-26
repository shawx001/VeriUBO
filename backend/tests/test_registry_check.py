from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.onboarding import registry_check as registry


PUBLIC_LEI = "5493001KJTIIGC8Y1R12"
PUBLIC_URL = "https://api.gleif.org/api/v1/lei-records/" + PUBLIC_LEI
NAME = "Bloomberg Finance L.P."
NUMBER = "4348344"
DEMO_NAME = "Meridian Global Logistics Holdings LLC"


def public_payload():
    now = datetime.now(timezone.utc)
    return {"data": {"type": "lei-records", "id": PUBLIC_LEI, "attributes": {
        "lei": PUBLIC_LEI,
        "entity": {"legalName": {"name": NAME}, "registeredAs": NUMBER,
                   "status": "ACTIVE", "registeredAt": {"id": "RA000602"}, "jurisdiction": "US-DE"},
        "registration": {"status": "ISSUED", "corroborationLevel": "FULLY_CORROBORATED",
                         "lastUpdateDate": (now - timedelta(days=1)).isoformat(),
                         "nextRenewalDate": (now + timedelta(days=30)).isoformat()},
    }}}


def response_lookup(monkeypatch, payload, status=200):
    def fetch(url, **kwargs):
        assert url == PUBLIC_URL
        assert kwargs.get("follow_redirects", False) is False
        return httpx.Response(status, json=payload, request=httpx.Request("GET", url))
    monkeypatch.setattr(httpx, "get", fetch)
    return registry.lookup(PUBLIC_LEI.lower())


def decision(record, name=NAME, number=NUMBER, day=None):
    return registry.assess(record, name, number, day or datetime.now(timezone.utc).date().isoformat())


def test_live_lookup_matches_the_local_registration_id_and_primary_legal_name(monkeypatch):
    result = decision(response_lookup(monkeypatch, public_payload()), "  Bloomberg  Finance L.P. ")
    assert result["status"] == "passed"
    assert result["source"] == "gleif_live" and result["evidence_url"] == PUBLIC_URL
    assert result["lei"] == PUBLIC_LEI and result["registered_as"] == NUMBER
    assert result["reason_codes"] == []


@pytest.mark.parametrize("path,value", [
    ("id", "529900T8BM49AURSDO55"),
    ("attributes.lei", "529900T8BM49AURSDO55"),
    ("attributes.entity.status", "INACTIVE"),
    ("attributes.registration.status", "LAPSED"),
    ("attributes.registration.lastUpdateDate", "2100-01-01T00:00:00Z"),
    ("attributes.registration.lastUpdateDate", None),
    ("attributes.registration.nextRenewalDate", "2020-01-01T00:00:00Z"),
    ("attributes.registration.nextRenewalDate", "not a date"),
    ("attributes.registration.corroborationLevel", "ENTITY_SUPPLIED_ONLY"),
    ("attributes.entity.registeredAt.id", "RA999999"),
    ("attributes.entity.registeredAs", None),
    ("attributes.entity.legalName", None),
])
def test_record_identity_validity_and_corroboration_are_required(monkeypatch, path, value):
    payload = public_payload()
    target = payload["data"]
    *keys, last = path.split(".")
    for key in keys:
        target = target[key]
    target[last] = value
    result = decision(response_lookup(monkeypatch, payload))
    assert result["status"] == "needs_review" and result["reason_codes"]


@pytest.mark.parametrize("name,number,day", [
    ("Bloomberg L.P.", NUMBER, None), (NAME, PUBLIC_LEI, None),
    (NAME, "", None), (NAME, "43-48344", None), (NAME, NUMBER, "2024-10-15"),
])
def test_unmatched_case_cannot_pass(monkeypatch, name, number, day):
    result = decision(response_lookup(monkeypatch, public_payload()), name, number, day)
    assert result["status"] == "needs_review"


@pytest.mark.parametrize("value", ["https://example.com/", "../../x", PUBLIC_LEI[:-1] + "3", ""])
def test_invalid_lei_never_reaches_a_network_call(monkeypatch, value):
    monkeypatch.setattr(httpx, "get", lambda *a, **kw: pytest.fail("unexpected request"))
    assert decision(registry.lookup(value))["status"] == "needs_review"


@pytest.mark.parametrize("code", [301, 404, 429, 503])
def test_http_failures_are_reported_as_unverified(monkeypatch, code):
    result = decision(response_lookup(monkeypatch, {}, status=code))
    assert result["status"] == "needs_review" and result["reason_codes"]


def test_offline_never_returns_a_fixture(monkeypatch):
    def offline(*args, **kwargs):
        raise httpx.ConnectTimeout("offline")
    monkeypatch.setattr(httpx, "get", offline)
    result = decision(registry.lookup(PUBLIC_LEI))
    assert result["source"] == "gleif_live" and result["status"] == "needs_review"


def test_synthetic_record_is_reproducible_and_bound_to_example_snapshot():
    fixture = registry.synthetic_example()
    assert fixture == registry.synthetic_example()
    result = registry.assess(fixture, DEMO_NAME, "DE-7721904", "2024-10-15")
    assert result["source"] == "synthetic_fixture" and result["evidence_url"] is None
    assert result["status"] == "passed"
    assert registry.assess(fixture, DEMO_NAME, "DE-7721904", "2024-10-16")["status"] == "needs_review"
    assert registry.assess(fixture, DEMO_NAME, "7721904", "2024-10-15")["status"] == "needs_review"
