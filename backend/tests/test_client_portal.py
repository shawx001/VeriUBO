import json

import pytest
from fastapi.testclient import TestClient

from app.main import PREFIX, create_app
from app.onboarding import investigation, workflow


APPLICATIONS = PREFIX + "/onboarding/applications"
SEED = APPLICATIONS + "/KYB-MERIDIAN-CDD"
CUSTOMER_FIELDS = {"application_id", "version", "company_name", "company_id", "representative_name",
                   "as_of", "portal_status", "outstanding_items", "submitted_documents"}


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(tmp_path)) as api:
        yield api


def submit(client, path, version, kind, filename, raw, **data):
    return client.post(path + "/client-portal/submissions",
                       files={"file": (filename, raw, data.pop("media_type", "text/plain"))},
                       data={"kind": kind, "expected_version": version, "auto_investigate": False, **data})


def intake(client):
    response = client.post(APPLICATIONS + "?auto_investigate=false", json={
        "ownership_case_id": "MERIDIAN-2024-001", "company_id": "DE-7721904", "representative_name": "Avery Morgan",
        "signer_id": "PERSON-014", "business_purpose": "Freight settlement", "as_of": "2024-10-15", "actor": "staff"})
    assert response.status_code == 201, response.text
    return APPLICATIONS + "/" + response.json()["application_id"]


def test_portal_lists_basic_documents_and_holds_received_reply_for_staff(client):
    path = intake(client)
    first = client.get(path + "/client-portal").json()
    assert set(first) == CUSTOMER_FIELDS
    assert first["portal_status"] == "action_required"
    assert {i["kind"] for i in first["outstanding_items"]} == set(workflow.KINDS)
    for item in first["outstanding_items"]:
        assert item["request_id"] is None and item["last_submission_feedback"] is None
    version = first["version"]
    # Submit all the untracked items except the registry extract.
    for kind in ("identity_record", "purpose_statement", "authorization_letter"):
        raw = ((workflow.FIXTURES / "valid.txt").read_bytes().replace(b"2024-12-31", b"2099-12-31")
               if kind == "authorization_letter" else b"customer material")
        result = submit(client, path, version, kind, kind + ".txt", raw)
        assert result.status_code == 200, result.text
        version = result.json()["version"]
    opened = client.post(path + "/requests", json={"kind": "registry_extract", "expected_version": version,
                         "actor": "secret-reviewer", "note": "PRIVATE DISPOSITION"}).json()
    rid = opened["requests"][-1]["request_id"]
    response = submit(client, path, opened["version"], "registry_extract", "registry.txt", b"extract",
                      request_id=rid, actor="spoofed staff actor")
    assert response.status_code == 200, response.text
    portal = response.json()
    assert portal["portal_status"] == "under_review"
    assert len(portal["outstanding_items"]) == 1
    item, = portal["outstanding_items"]
    assert item["request_id"] == rid and item["last_submission_feedback"]["status"] == "needs_review"
    assert len(portal["submitted_documents"]) == 4
    assert "PRIVATE DISPOSITION" not in response.text
    assert "secret-reviewer" not in response.text
    assert submit(client, path, portal["version"], "registry_extract", "duplicate.txt", b"x").status_code == 409
    internal = client.get(path).json()
    assert internal["events"][-1]["actor"] == "Client portal"
    assert internal["requests"][-1]["replies"] == [portal["submitted_documents"][-1]["document_id"]]
    assert client.get(path + "/client-portal").json() == portal


def test_allowlisted_feedback_hides_raw_findings_notes_and_internal_files(client):
    seed = client.get(SEED + "/client-portal").json()
    assert not seed["submitted_documents"]
    req = client.post(SEED + "/requests", json={"kind": "authorization_letter", "expected_version": seed["version"],
                      "actor": "Internal reviewer", "note": "SECRET INTERNAL RISK NOTE"}).json()
    rid = req["requests"][-1]["request_id"]
    raw = (workflow.FIXTURES / "procurement-only.txt").read_bytes().replace(b"Procurement", b"SECRET-SCOPE")
    response = submit(client, SEED, req["version"], "authorization_letter", "letter.txt", raw, request_id=rid)
    assert response.status_code == 200, response.text
    portal = response.json()
    assert set(portal) == CUSTOMER_FIELDS
    item, = portal["outstanding_items"]
    assert set(item) == {"kind", "request_id", "status", "instruction", "last_submission_feedback"}
    fb = item["last_submission_feedback"]
    assert fb["status"] == "needs_evidence" and fb["reason_codes"] == ["scope_mismatch"]
    assert {f["code"] for f in fb["findings"]} == {"scope_mismatch"}
    assert set(fb["findings"][0]) == {"code", "field", "message", "status"}
    doc, = portal["submitted_documents"]
    assert set(doc) == {"document_id", "kind", "filename", "received_at", "status"}
    assert doc["status"] == "needs_replacement"
    assert portal["portal_status"] == "action_required"
    for text in ("SECRET", "Internal reviewer", "synthetic_fixture", "expired.txt", "risk_memo", "sanctions", '"pep"',
                 "adverse_media", '"edd"', "dispositions", "decisions", "investigation", "events", "sha256"):
        assert text not in response.text
    assert client.get(SEED + "/client-portal").json() == portal

    # An older client answers using the original document endpoint. Its reply
    # stays visible after request fulfillment, while private analyst uploads stay hidden.
    valid = (workflow.FIXTURES / "valid.txt").read_bytes()
    accepted = client.post(SEED + "/documents", data={"kind": "authorization_letter", "actor": "legacy",
                           "expected_version": portal["version"], "auto_investigate": False, "request_id": rid},
                           files={"file": ("renewed.txt", valid, "text/plain")}).json()
    assert accepted["requests"][-1]["status"] == "fulfilled"
    result = client.post(SEED + "/documents", data={"kind": "registry_extract", "actor": "staff",
                         "expected_version": accepted["version"], "auto_investigate": False},
                         files={"file": ("PRIVATE-REGISTRY.txt", b"internal research", "application/x-legacy")})
    assert result.status_code == 200
    current = client.get(SEED + "/client-portal").json()
    assert current["portal_status"] == "under_review"
    assert [(d["filename"], d["status"]) for d in current["submitted_documents"]] == [
        ("letter.txt", "needs_replacement"), ("renewed.txt", "accepted")]
    assert "PRIVATE-REGISTRY" not in json.dumps(current)


def test_closed_application_keeps_outcome_and_open_request_notes_private(client):
    original = client.get(SEED).json()
    opened = client.post(SEED + "/requests", json={"kind": "authorization_letter", "expected_version": original["version"],
                         "actor": "staff", "note": "Confidential request rationale"}).json()
    outcome = client.post(SEED + "/decisions", json={"action": "reject", "actor": "reviewer",
                          "expected_version": opened["version"], "ownership_fingerprint": opened["ownership_fingerprint"],
                          "note": "Confidential final rationale"})
    assert outcome.status_code == 200, outcome.text
    response = client.get(SEED + "/client-portal")
    portal = response.json()
    assert portal["portal_status"] == "completed"
    assert len(portal["outstanding_items"]) == 1
    assert "Confidential" not in response.text and "reject" not in response.text
    assert submit(client, SEED, portal["version"], "authorization_letter", "valid.txt",
                  (workflow.FIXTURES / "valid.txt").read_bytes()).status_code == 409


def test_invalid_or_stale_client_uploads_leave_no_writes(client):
    portal = client.get(SEED + "/client-portal").json()
    version = portal["version"]
    for kind, filename, raw, kwargs, code in [
        ("risk_memo", "x.txt", b"private", {}, 422),
        ("purpose_statement", "x.txt", b"already satisfied", {}, 409),
        ("authorization_letter", "x.txt", b"x", {"request_id": "someone-elses-request"}, 409),
        ("authorization_letter", "x.txt", b"empty", {"media_type": "text/html"}, 415),
        ("authorization_letter", "x.html", b"wrong format", {}, 415),
        ("authorization_letter", "x.txt", b"", {}, 422),
        ("authorization_letter", "x.txt", b"x" * (4 * 1024**2 + 1), {}, 413),
    ]:
        response = submit(client, SEED, version, kind, filename, raw, **kwargs)
        assert response.status_code == code
        assert "risk_memo" not in response.text and "screening_evidence" not in response.text
    assert submit(client, SEED, version + 1, "authorization_letter", "x.txt", b"stale").status_code == 409
    assert client.get(SEED + "/client-portal").json() == portal


def test_portal_upload_and_automatic_investigation_commit_together(client, monkeypatch):
    path = intake(client)
    before = client.get(path + "/client-portal").json()
    store = client.app.state.store
    with store.connection() as db:
        original_file_count = db.execute("SELECT COUNT(*) FROM onboarding_files").fetchone()[0]

    def fail_enqueue(db, a):
        raise RuntimeError("test enqueue failure")

    with monkeypatch.context() as temporary:
        temporary.setattr(investigation, "ensure_auto_run", fail_enqueue)
        with pytest.raises(RuntimeError, match="test enqueue failure"):
            submit(client, path, before["version"], "purpose_statement", "x.txt", b"unique evidence",
                   auto_investigate=True)
    assert client.get(path + "/client-portal").json() == before
    with store.connection() as db:
        assert db.execute("SELECT COUNT(*) FROM onboarding_files").fetchone()[0] == original_file_count
    result = client.post(path + "/client-portal/submissions",
                         files={"file": ("x.txt", b"unique evidence", "text/plain")},
                         data={"kind": "purpose_statement", "expected_version": before["version"]})
    assert result.status_code == 200, result.text
    with store.connection() as db:
        assert investigation.fetch_run(db, before["application_id"])["automatic"]
