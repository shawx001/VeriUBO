"""CDD acceptance via the same endpoints used by the portfolio application."""
import json
import os
from pathlib import Path
import time

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


APPLICATIONS = "/api/v1/onboarding/applications"
CASE = APPLICATIONS + "/KYB-MERIDIAN-CDD"
EXAMPLE = "/api/v1/onboarding/examples/valid.txt"
WORK_QUEUE = "/api/v1/onboarding/work-queue"
JAMES = "entity:ent_james_chen"


@pytest.fixture
def api(tmp_path):
    with TestClient(create_app(tmp_path)) as client:
        yield client


def get(api, path=CASE):
    response = api.get(path)
    assert response.status_code == 200, response.text
    return response.json()


def post(api, path, data, expected=200):
    response = api.post(path, json=data)
    assert response.status_code == expected, response.text
    return response.json()


def update(api, path, actor, note, *, expected=200, **fields):
    data = dict(expected_version=get(api)["version"], actor=actor, note=note, **fields)
    return post(api, CASE + path, data, expected)


def document(api, kind):
    return next(doc for doc in get(api)["documents"] if doc["kind"] == kind)


def work_item(api):
    return next((row for row in get(api, WORK_QUEUE) if row["application_id"] == "KYB-MERIDIAN-CDD"), None)


def settle(api, target):
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        run = get(api, CASE + "/investigation")
        assert run["state"] not in {"failed", "planner_unavailable"}, run["error"]
        if run["state"] == target and not run["refresh_pending"]:
            return run
        time.sleep(.12)
    pytest.fail(f"Expected {target}, received {run['state']}: {run['brief']}")


def start(api, mode):
    post(api, CASE + "/investigation", {"actor": "demo-intake", "mode": mode}, 202)
    return settle(api, "awaiting_input")


def clear_ownership(api):
    linked = "/api/v1/cases/" + get(api)["ownership_case_id"]
    item = next(i for i in get(api, linked)["hitl_queue"] if i["kind"] == "homonym_entity" and i["status"] == "open")
    post(api, linked + "/review", {"item_id": item["item_id"], "action": "confirm_merge",
                                   "reviewer_note": "Reviewed identifiers in the synthetic ownership exhibits."})


def supply_letter(api):
    a = get(api)
    req = next(r for r in a["requests"] if r["kind"] == "authorization_letter" and r["status"] == "open")
    letter = api.get(EXAMPLE)
    letter.raise_for_status()
    response = api.post(CASE + "/documents",
                        data={"expected_version": a["version"], "actor": "demo-applicant",
                              "kind": "authorization_letter", "request_id": req["request_id"]},
                        files={"file": ("valid.txt", letter.content, "text/plain")})
    assert response.status_code == 200, response.text
    assert response.json()["checks"]["authority"]["status"] == "passed"


def candidates(api):
    screening = get(api, CASE + "/assurance")["screening"]
    return [(subject["subject_id"], candidate["candidate_id"]) for subject in screening["subjects"]
            for candidate in subject["candidates"]]


def disposition(api, subject, candidate, outcome, expected=200, doc=None):
    return update(api, "/assurance/dispositions", "screening-reviewer",
                  "Compared the date of birth and country in the case exhibit with the candidate.",
                  document_id=doc or document(api, "screening_evidence")["document_id"],
                  subject_id=subject, candidate_id=candidate, outcome=outcome, expected=expected)


def risk(api, pep, elevated):
    return update(api, "/assurance/risk", "risk-analyst",
                  "Recorded the case-specific PEP, media and geographic exposure review.",
                  document_id=document(api, "risk_memo")["document_id"],
                  pep=pep, adverse_media="clear", elevated_exposure=elevated)


def approve(api, actor, tier, expected=200):
    return update(api, "/decisions", actor, "Reviewed the current decision brief and cited exhibits.",
                  expected=expected, ownership_fingerprint=get(api)["ownership_fingerprint"],
                  action="approve", review_tier=tier)


def test_high_risk_journey_reopens_after_monitoring_change(api):
    mode = os.environ.get("VERIUBO_CDD_ACCEPTANCE_MODE", "rules")
    phases = []

    def capture(stage, run):
        application = get(api)
        identities = get(api, CASE + "/party-identities")
        phases.append({"phase": stage, "state": application["state"], "version": application["version"],
                       "checks": {key: {"status": row["status"], "reason_codes": row["reason_codes"]}
                                  for key, row in application["checks"].items()},
                       "people_to_verify": [{key: row[key] for key in ("subject_id", "name", "role", "status")}
                                            for row in identities["subjects"]],
                       "work_queue": work_item(api),
                       "agent_state": run["state"], "metrics": run["metrics"], "brief": run["brief"]})

    initial = start(api, mode)
    assert initial["observations"]["external_registry"]["status"] == "passed"
    assert "letter_expired" in initial["observations"]["authority"]["reason_codes"]
    assert not get(api)["decisions"]
    before = get(api, CASE + "/party-identities")
    assert JAMES not in {s["subject_id"] for s in before["subjects"]}
    assert before["check"]["status"] == "passed"
    capture("intake_and_first_investigation", initial)

    supply_letter(api)
    clear_ownership(api)
    screened = settle(api, "awaiting_input")
    capture("new_mandate_and_new_ubo_identity_requirement", screened)
    assert screened["observations"]["ownership"]["status"] == "passed"
    assert screened["observations"]["sanctions"]["status"] != "passed"
    queue = work_item(api)
    assert (queue["reason"], queue["owner"]) == ("name_match", "compliance_analyst")
    pending_ids = get(api, CASE + "/party-identities")
    james = next(s for s in pending_ids["subjects"] if s["subject_id"] == JAMES)
    assert james["name"] == "James Chen" and james["status"] != "passed"
    assert pending_ids["check"]["status"] != "passed"
    assert screened["observations"]["identity"]["status"] != "passed" and "identity" in screened["brief"]["blockers"]
    approve(api, "senior-officer", "senior", 409)
    receipt_id = james["document_ids"][-1]
    original = next(doc for doc in get(api)["documents"] if doc["document_id"] == receipt_id)
    assert original["kind"] == "party_identity" and original["source"] == "synthetic_fixture"
    pairs = candidates(api)
    assert pairs
    for subject, candidate in pairs:
        disposition(api, subject, candidate, "false_positive")
    risk(api, "unknown", False)
    unknown = settle(api, "awaiting_input")
    assert "customer_risk" in unknown["brief"]["blockers"]
    assert unknown["observations"]["sanctions"]["status"] == "passed"
    approve(api, "senior-officer", "senior", 409)
    capture("candidate_resolved_pep_unknown", unknown)

    risk(api, "clear", True)
    elevated = settle(api, "awaiting_input")
    assert elevated["observations"]["customer_risk"]["status"] != "passed"
    approve(api, "senior-officer", "senior", 409)
    capture("high_risk_requires_enhanced_due_diligence", elevated)
    update(api, "/assurance/edd", "edd-analyst", "Reviewed the enhanced due diligence exhibit.",
           document_id=document(api, "edd_memo")["document_id"],
           source_of_funds="Payments for commercial freight invoices in the synthetic ledger.",
           source_of_wealth="Retained operating profits documented in the synthetic financial statements.")
    update(api, "/monitoring/policy", "monitoring-analyst", "Quarterly review for elevated exposure.", risk_tier="high")
    missing_identity = settle(api, "awaiting_input")
    assert missing_identity["brief"]["blockers"] == ["identity"]
    approve(api, "senior-officer", "senior", 409)
    capture("enhanced_review_complete_new_ubo_identity_still_blocks_approval", missing_identity)
    verified = update(api, "/party-identities", "identity-analyst",
                      "Matched the named owner to the case-bound synthetic verification receipt.",
                      subject_id=JAMES, subject_name=james["name"], document_id=receipt_id,
                      verified_on="2024-10-15", expires_on="2025-10-15", method="provider_receipt",
                      outcome="verified", source="Synthetic verification receipt")
    assert verified["check"]["status"] == "passed"
    verified_james = next(s for s in verified["subjects"] if s["subject_id"] == JAMES)
    assert verified_james["status"] == "passed" and verified_james["attestation"]["document_id"] == receipt_id
    ready = settle(api, "ready_for_decision")
    assert ready["observations"]["identity"]["status"] == "passed"
    capture("new_ubo_identity_verified_ready_for_senior_decision", ready)
    assert ready["brief"]["blockers"] == [] and not get(api)["decisions"]
    assert work_item(api)["owner"] == "senior_reviewer"
    approve(api, "senior-officer", "analyst", 409)
    approve(api, "risk-analyst", "senior", 409)
    approve(api, "edd-analyst", "senior", 409)
    approved = approve(api, "senior-officer", "senior")
    closed = settle(api, "closed")
    assert approved["state"] == "approved" and closed["brief"]["human_decision"] == "approve"
    assert get(api, CASE + "/monitoring")["interval_days"] == 90
    assert work_item(api) is None
    capture("senior_approval", closed)

    monitor = post(api, CASE + "/monitoring/events", {
        "event_key": "kyb-demo-registry", "kind": "registry_change", "source": "Example register",
        "note": "A synthetic notification reports a change in the registered address.",
    })
    reopened = settle(api, "awaiting_input")
    assert monitor["open_count"] == 1 and "monitoring" in reopened["brief"]["blockers"]
    current = get(api)
    assert current["state"] == "needs_reassessment" and current["decisions"] == approved["decisions"]
    assert work_item(api)["reason"] == "reassessment"
    capture("registry_change_reopens_review", reopened)
    assert all(step["engine"] == mode for step in reopened["trace"])

    output = os.environ.get("VERIUBO_CDD_TRACE_OUTPUT")
    if output:
        assert mode == "local_llm" and reopened["metrics"]["local_model_calls"] > 0
        evidence = get(api, CASE + "/assurance")
        artifact = {"application_id": current["application_id"], "as_of": current["as_of"],
                    "evidence_mode": "synthetic_fixture", "planner_mode": mode, "run_id": reopened["run_id"],
                    "phases": phases, "registry": evidence["registry"], "screening": evidence["screening"],
                    "risk": evidence["risk"], "enhanced_due_diligence": evidence["edd"],
                    "party_identities": get(api, CASE + "/party-identities"),
                    "dispositions": evidence["dispositions"], "monitoring": monitor,
                    "decisions": current["decisions"], "events": current["events"], "trace": reopened["trace"]}
        Path(output).write_text(json.dumps(artifact, ensure_ascii=False, indent=2), encoding="utf-8")


def test_confirmed_match_remains_blocking_and_foreign_evidence_is_rejected(api):
    clear_ownership(api)
    start(api, "rules")
    pairs = candidates(api)
    assert pairs
    subject, candidate = pairs[0]
    foreign = get(api, APPLICATIONS + "/KYB-MERIDIAN-001")["documents"][0]["document_id"]
    assert foreign not in {doc["document_id"] for doc in get(api)["documents"]}
    response = api.post(CASE + "/assurance/dispositions", json={
        "expected_version": get(api)["version"], "actor": "screening-reviewer", "note": "Foreign exhibit.",
        "document_id": foreign, "subject_id": subject, "candidate_id": candidate, "outcome": "false_positive",
    })
    assert response.status_code in {409, 422}
    disposition(api, subject, candidate, "confirmed_match")
    blocked = settle(api, "awaiting_input")
    assert "sanctions" in blocked["brief"]["blockers"]
    assert any("confirmed" in code for code in blocked["observations"]["sanctions"]["reason_codes"])
    queue = work_item(api)
    assert (queue["reason"], queue["priority"], queue["owner"]) == ("confirmed_sanctions_match", 1, "senior_reviewer")
    approve(api, "senior-officer", "senior", 409)


def test_ordinary_intake_cannot_select_synthetic_verification(api):
    data = {"ownership_case_id": "MERIDIAN-2024-001", "company_id": "DE-7721904",
            "representative_name": "Avery Morgan", "signer_id": "PERSON-014",
            "business_purpose": "Receive freight payments", "as_of": "2024-10-15", "actor": "intake"}
    post(api, APPLICATIONS, {**data, "source_mode": "demo"}, 422)
    created = post(api, APPLICATIONS, data, 201)
    assert created["application_id"] != "KYB-MERIDIAN-CDD"
    assert "external_registry" in created["blockers"] and "sanctions" in created["blockers"]
    assert not created["documents"]
    assurance = get(api, APPLICATIONS + "/" + created["application_id"] + "/assurance")
    assert assurance["source_mode"] == "live" and assurance["screening"] is None
