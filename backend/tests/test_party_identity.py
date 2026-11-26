from copy import deepcopy
from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi import HTTPException
from starlette.testclient import TestClient

from app.main import BACKEND, PREFIX, create_app
from app.onboarding import assurance, party_identity as p, workflow
from app.services.case_store import Store
from ubo_verifier import apply_review


@pytest.fixture
def seeded(tmp_path):
    store = Store(Path(tmp_path), BACKEND / "fixtures")
    store.initialize()
    workflow.initialize(store)
    with store.connection(True) as db:
        a = workflow.read(db, assurance.DEMO_ID)
        case = store.read(db, a["ownership_case_id"])
        p.seed_demo(db, a, case)
        yield db, a, case


def attest(a, case, person, document_id, **changes):
    args = dict(actor="analyst", note="Compared the verification receipt with the party record.",
                expected_version=a["version"], subject_id=person["subject_id"], subject_name=person["name"],
                document_id=document_id, source="Recorded identity check", method="document_review",
                verified_on=a["as_of"], expires_on="2025-10-15", outcome="verified")
    p.record(case, a, p.Attestation(**{**args, **changes}))


def test_qualifying_change_and_receipt_binding(seeded):
    db, a, case = seeded
    before = p.detail(case, a)
    assert before["check"]["status"] == "passed" and len(before["subjects"]) == 3
    item = next(h for h in case["hitl_queue"] if h["kind"] == "homonym_entity")
    after = apply_review(case, {"item_id": item["item_id"], "action": "confirm_merge",
                                "reviewer_note": "Compared the registered ownership identifiers."})
    pending = p.detail(after, a)
    assert pending["check"]["status"] == "needs_evidence"
    james = next(s for s in pending["subjects"] if s["name"] == "James Chen")
    assert not james["attestation"] and james["document_ids"]
    other = next(s for s in pending["subjects"] if s["name"] == "Elena Vance")
    for invalid in (other["document_ids"][0], "unknown-document"):
        with pytest.raises(HTTPException):
            attest(a, after, james, invalid)
    doc = james["document_ids"][0]
    attest(a, after, james, doc)
    assert p.gate(after, a)["status"] == "passed"
    copy = workflow.attach(db, a, "copy.txt",
                           db.execute("SELECT content FROM onboarding_files WHERE sha256=?",
                                      (next(d["sha256"] for d in a["documents"] if d["document_id"] == doc),)).fetchone()[0],
                           "party_identity", "analyst", "user_upload")
    assert p.gate(after, a)["status"] != "passed"
    with pytest.raises(HTTPException):
        attest(a, after, other, copy)
    attest(a, after, james, copy, outcome="inconclusive")
    assert p.gate(after, a)["status"] != "passed"
    with pytest.raises(HTTPException):
        attest(a, after, james, doc)
    with pytest.raises(HTTPException):
        attest(a, after, james, copy)


def test_current_name_and_expiry_on_read(seeded, monkeypatch):
    db, a, case = seeded
    changed = deepcopy(case)
    entity = next(e for e in changed["entities"] if e["entity_id"] == "ent_elena")
    entity["name"] = "Elena Evans"
    row = next(s for s in p.detail(changed, a)["subjects"] if s["name"] == "Elena Evans")
    assert "party_name_changed" in row["reason_codes"]
    with pytest.raises(HTTPException):
        attest(a, changed, row, row["document_ids"][0])
    doc = workflow.attach(db, a, "renewal.txt", b"Distinct new corroborating receipt for Elena Evans",
                          "party_identity", "analyst", "user_upload")
    with pytest.raises(HTTPException):
        attest(a, changed, row, doc, subject_name="Wrong Name")
    attest(a, changed, row, doc, expires_on=a["as_of"])
    assert p.gate(changed, a)["status"] == "passed"
    tomorrow = date.fromisoformat(a["as_of"]) + timedelta(days=1)
    monkeypatch.setattr(assurance, "review_day", lambda _: tomorrow.isoformat())
    assert "party_evidence_expired" in p.gate(changed, a)["reason_codes"]


def test_out_of_order_uploads_cannot_reactivate_a_superseded_receipt(seeded):
    db, a, case = seeded
    row = p.detail(case, a)["subjects"][0]
    old_bytes = b"Identity review under the initially supplied record."
    def upload(raw):
        return workflow.attach(db, a, "receipt.txt", raw, "party_identity", "analyst", "user_upload")
    first = upload(old_bytes)
    second = upload(b"Updated comparison establishes a mismatch between the documents.")
    attest(a, case, row, second, outcome="mismatch")
    attest(a, case, row, first)
    assert p.gate(case, a)["reason_codes"] == ["party_identity_mismatch"]
    duplicate = upload(old_bytes)
    attest(a, case, row, duplicate)
    result = p.detail(case, a)
    assert not result["unassigned_document_ids"]
    assert result["check"]["reason_codes"] == ["party_identity_mismatch"]
    assert result["subjects"][0]["attestation"]["document_id"] == second


def test_http_audit_and_stale_write(tmp_path):
    base = PREFIX + "/onboarding/applications/" + assurance.DEMO_ID
    route = base + "/party-identities"
    with TestClient(create_app(tmp_path)) as api:
        current = api.get(route).json()
        row = current["subjects"][0]
        data = {k: v for k, v in row["attestation"].items() if k in p.Attestation.model_fields}
        data.update(expected_version=current["version"], actor="local reviewer", outcome="mismatch",
                    note="Receipt identifiers conflict with the submitted subject.")
        result = api.post(route, json=data)
        assert result.status_code == 200, result.text
        assert "party_identity_mismatch" in result.json()["check"]["reason_codes"]
        assert api.post(route, json=data).status_code == 409
        assert "identity" in api.get(base).json()["blockers"]
    with TestClient(create_app(tmp_path)) as api:
        assert api.get(route).json() == result.json()
        assert api.get(base).json()["events"][-1]["actor"] == "local reviewer"
