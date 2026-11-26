from copy import deepcopy

import pytest
from pydantic import ValidationError
from starlette.testclient import TestClient

from app.main import PREFIX, create_app
from app.onboarding.business_profile import profile_for, profile_risk_signals
from app.onboarding.models import Intake


INTAKE = {
    "ownership_case_id": "MERIDIAN-2024-001", "company_id": "DE-7721904",
    "representative_name": "Avery Morgan", "signer_id": "PERSON-014",
    "business_purpose": "Receive freight payments.", "as_of": "2024-10-15", "actor": "analyst",
}


def test_profile_allows_missing_object_and_each_missing_field():
    assert Intake.model_validate(INTAKE).model_dump().get("business_profile") is None
    for profile in [{}, {"registered_address": "1 Orange St"}, {"operating_address": "Singapore"},
                    {"expected_countries": ["US", "TW", "AX", "BQ"]},
                    {"primary_currencies": ["USD", "EUR"]}, {"expected_monthly_volume_band": "under_100k"}]:
        data = Intake.model_validate({**INTAKE, "business_profile": profile})
        assert data.business_profile.model_dump(exclude_none=True) == profile


@pytest.mark.parametrize("profile", [
    {"expected_countries": ["US", "ZZ"]}, {"expected_countries": ["UK"]},
    {"expected_countries": ["USA"]}, {"expected_monthly_volume_band": "high"},
    {"primary_currencies": ["US"]}, {"primary_currencies": ["ZZZ"]}, {"operating_address": " "},
])
def test_rejects_invalid_profile_values(profile):
    with pytest.raises(ValidationError):
        Intake.model_validate({**INTAKE, "business_profile": profile})


def test_demo_projection_is_read_only_and_limited_to_enhanced_meridian():
    old = {"application_id": "KYB-MERIDIAN-CDD", "registry_jurisdiction": "US-DE", "version": 8,
           "decisions": [{"action": "approve", "application_version": 8}]}
    before = deepcopy(old)
    assert profile_for(old)["expected_countries"] == ["US", "SG", "DE"]
    assert [s["code"] for s in profile_risk_signals(old)] == ["cross_border_high_volume"]
    assert old == before
    for app_id in ["KYB-MERIDIAN-001", "KYB-live"]:
        record = {"application_id": app_id}
        assert profile_for(record) is None
        assert profile_risk_signals(record) == []


@pytest.mark.parametrize(("address", "jurisdiction", "band", "expected"), [
    ("88 Harbour Logistics Way, Singapore 098632", "US-DE", "1m_10m", True),
    ("1 Main St, Berlin, Germany", "US", "over_10m", True),
    ("88 Harbour Logistics Way, Singapore 098632", "US-DE", "100k_1m", False),
    ("88 Harbour Logistics Way, Singapore 098632", "SG", "over_10m", False),
    ("88 Harbour Logistics Way, Singapore 098632", None, "over_10m", False),
    ("4 Singapore Road, Wilmington, DE 19801", "US-DE", "over_10m", False),
    ("14 Market St, CA", "US", "over_10m", False),
    ("14 Market St, Georgia", "US", "over_10m", False),
])
def test_cross_border_high_volume_needs_two_countries_and_upper_band(address, jurisdiction, band, expected):
    profile = {"operating_address": address, "expected_monthly_volume_band": band, "expected_countries": ["DE"]}
    signals = profile_risk_signals({"application_id": "live", "registry_jurisdiction": jurisdiction,
                                    "business_profile": profile})
    assert [s["code"] for s in signals] == (["cross_border_high_volume"] if expected else [])


def test_fatf_snapshot_distinguishes_lists_and_removed_countries():
    def signals(countries):
        return profile_risk_signals({"application_id": "live", "business_profile": {"expected_countries": countries}})

    result = signals(["KE", "IR", "MM", "KE"])
    assert result == signals(["MM", "IR", "KE"])
    assert len(result) == 2
    assert all(row["severity"] == "elevated" and "2026-10-30" in row["message"] for row in result)
    assert any("IR" in row["message"] and "MM" in row["message"] for row in result)
    assert any("KE" in row["message"] for row in result)
    assert signals(["BG", "CD", "CI", "MC", "US", "SG", "DE"]) == []


def test_explicit_registered_address_fills_unknown_registry_country():
    profile = {"registered_address": "1209 Orange Street, Wilmington, DE 19801, USA",
               "operating_address": "Munich, Germany", "expected_monthly_volume_band": "over_10m"}
    record = {"application_id": "live", "business_profile": profile}
    assert [s["code"] for s in profile_risk_signals(record)] == ["cross_border_high_volume"]
    # The linked registry jurisdiction takes precedence over an unverified declared address.
    assert profile_risk_signals({**record, "registry_jurisdiction": "DE"}) == []


def test_intake_profile_round_trip_and_advisory_only_assurance(tmp_path):
    applications = PREFIX + "/onboarding/applications"
    profile = {"registered_address": "Wilmington, USA", "operating_address": "Berlin, Germany",
               "expected_countries": ["DE", "IR"], "expected_monthly_volume_band": "over_10m",
               "primary_currencies": ["USD", "EUR"]}
    with TestClient(create_app(tmp_path)) as api:
        legacy = api.get(applications + "/KYB-MERIDIAN-001").json()
        demo = api.get(applications + "/KYB-MERIDIAN-CDD").json()
        assert legacy["business_profile"] is None
        assert demo["business_profile"]["operating_address"] == "88 Harbour Logistics Way, Singapore 098632"
        plain = api.post(applications, json=INTAKE)
        with_profile = api.post(applications, json={**INTAKE, "business_profile": profile})
        assert plain.status_code == with_profile.status_code == 201
        created = with_profile.json()
        assert created["business_profile"] == profile
        assert created["blockers"] == plain.json()["blockers"]
        base = applications + "/" + created["application_id"]
        assert api.get(base).json()["version"] == created["version"]
        assert [s["code"] for s in api.get(base + "/assurance").json()["profile_risk_signals"]] == [
            "cross_border_high_volume", "fatf_call_for_action"]
        bad = api.post(applications, json={**INTAKE, "business_profile": {"expected_countries": ["ZZ"]}})
        assert bad.status_code == 422
    with TestClient(create_app(tmp_path)) as restarted:
        assert restarted.get(base).json()["business_profile"] == profile
