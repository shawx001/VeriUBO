from pathlib import Path
from tempfile import TemporaryDirectory

import pytest
from starlette.testclient import TestClient

from app.main import PREFIX, create_app


APPLICATIONS = PREFIX + "/onboarding/applications"
APPLICATION = APPLICATIONS + "/KYB-MERIDIAN-001"
CASE = PREFIX + "/cases/MERIDIAN-2024-001"
LETTERS = Path(__file__).resolve().parents[1] / "fixtures" / "onboarding"


@pytest.fixture
def client():
    with TemporaryDirectory() as root, TestClient(create_app(root)) as api:
        yield api


def detail(client, path=APPLICATION):
    response = client.get(path)
    assert response.status_code == 200, response.text
    return response.json()


def require_success(response):
    assert response.is_success, response.text


def request_letter(client, version):
    return client.post(APPLICATION + "/requests", json={
        "kind": "authorization_letter",
        "actor": "analyst",
        "note": "Provide a current letter authorizing bank account opening.",
        "expected_version": version,
    })


def upload(client, path, version, kind, filename, raw, request_id=None):
    form = {"kind": kind, "actor": "analyst", "expected_version": str(version)}
    if request_id:
        form["request_id"] = request_id
    return client.post(path + "/documents", data=form, files={"file": (filename, raw, "text/plain")})


def submit_letter(client, version, sample, request_id=None, path=APPLICATION):
    raw = (LETTERS / sample).read_bytes()
    return upload(client, path, version, "authorization_letter", "letter.txt", raw, request_id)


def approve(client, application, path=APPLICATION, **overrides):
    return client.post(path + "/decisions", json={
        "action": "approve",
        "actor": "analyst",
        "note": "Reviewed the evidence and the ownership case.",
        "expected_version": application["version"],
        "ownership_fingerprint": application["ownership_fingerprint"],
        **overrides,
    })


def attest(client, path, kind, doc_id, version):
    return client.post(path + "/attestations", json={
        "kind": kind,
        "document_id": doc_id,
        "expected_version": version,
        "outcome": "confirmed",
        "actor": "case-reviewer",
        "note": "Compared the supplied document with the application.",
    })


def resolve_ownership(client):
    queue = detail(client, CASE)["hitl_queue"]
    item = next(i for i in queue if i["kind"] == "homonym_entity" and i["status"] == "open")
    require_success(client.post(CASE + "/review", json={
        "item_id": item["item_id"],
        "action": "confirm_merge",
        "reviewer_note": "Reviewed the identifiers in the source documents.",
    }))


def test_wrong_scope_blocks_approval_even_after_ownership_is_resolved(client):
    seed = detail(client)
    assert seed["application_id"] == "KYB-MERIDIAN-001"
    assert seed["checks"]["ownership"]["status"] == "needs_review"
    assert seed["checks"]["authority"]["status"] == "needs_evidence"
    for key in ("registration", "identity", "purpose"):
        assert seed["checks"][key]["status"] == "passed"
    assert seed["next_actions"]

    resolve_ownership(client)
    before = detail(client)
    require_success(submit_letter(client, before["version"], "procurement-only.txt"))
    after = detail(client)
    assert after["checks"]["ownership"]["status"] == "passed"
    assert after["checks"]["authority"]["status"] == "needs_evidence"
    assert "scope_mismatch" in after["checks"]["authority"]["reason_codes"]
    assert approve(client, after).status_code == 409
    assert detail(client)["events"] == after["events"]


def test_stale_request_and_upload_leave_application_unchanged(client):
    seed = detail(client)
    require_success(request_letter(client, seed["version"]))
    current = detail(client)
    assert current["version"] > seed["version"]
    assert len(current["requests"]) == len(seed["requests"]) + 1
    assert request_letter(client, seed["version"]).status_code == 409
    assert submit_letter(client, seed["version"], "valid.txt").status_code == 409
    assert detail(client) == current


def test_approval_binds_current_evidence_and_reassesses_after_policy_change(client):
    seed = detail(client)
    require_success(submit_letter(client, seed["version"], "valid.txt"))
    unresolved = detail(client)
    assert unresolved["checks"]["authority"]["status"] == "passed"
    assert approve(client, unresolved).status_code == 409

    resolve_ownership(client)
    ready = detail(client)
    assert all(check["status"] == "passed" for check in ready["checks"].values())
    assert ready["ownership_fingerprint"] != unresolved["ownership_fingerprint"]
    assert approve(client, ready, ownership_fingerprint=unresolved["ownership_fingerprint"]).status_code == 409
    assert approve(client, ready, expected_version=seed["version"]).status_code == 409
    require_success(approve(client, ready))
    approved = detail(client)
    assert approved["state"] == "approved"
    assert len(approved["events"]) > len(ready["events"])

    require_success(client.post(CASE + "/risk-policy", json={
        "max_mismerge_rate": 0.01, "ubo_threshold_pct": 10,
    }))
    changed = detail(client)
    assert changed["ownership_fingerprint"] != approved["ownership_fingerprint"]
    assert changed["state"] == "needs_reassessment"
    assert changed["decisions"] == approved["decisions"]


def test_new_intake_requires_attestations_on_its_own_latest_documents(client):
    start = client.post(APPLICATIONS, json={
        "ownership_case_id": "MERIDIAN-2024-001",
        "company_id": "DE-7721904",
        "representative_name": "Avery Morgan",
        "signer_id": "PERSON-014",
        "business_purpose": "Receive freight payments",
        "as_of": "2024-10-15",
        "actor": "intake",
    })
    assert start.status_code == 201, start.text
    application_id = start.json()["application_id"]
    path = APPLICATIONS + "/" + application_id
    assert path != APPLICATION
    assert any(row["application_id"] == application_id for row in detail(client, APPLICATIONS))

    resolve_ownership(client)
    initial = detail(client, path)
    # Historical authority cannot authorize a present-day decision on a live application.
    require_success(submit_letter(client, initial["version"], "valid.txt", path=path))
    historical = detail(client, path)
    assert "letter_expired" in historical["checks"]["authority"]["reason_codes"]
    renewed = (LETTERS / "valid.txt").read_bytes().replace(b"2024-12-31", b"2099-12-31")
    require_success(upload(client, path, historical["version"], "authorization_letter", "renewed.txt", renewed))
    current = detail(client, path)
    additional = {"external_registry", "sanctions", "customer_risk"}
    assert set(current["blockers"]) == {"registration", "identity", "purpose"} | additional
    assert approve(client, current, path).status_code == 409

    seeded_registry = next(doc["document_id"] for doc in detail(client)["documents"]
                           if doc["kind"] == "registry_extract")
    assert client.get(path + "/documents/" + seeded_registry).status_code == 404
    assert attest(client, path, "registry_extract", seeded_registry, current["version"]).status_code == 409
    assert detail(client, path) == current

    original = upload(client, path, current["version"], "registry_extract", "old.txt", b"Historical extract.")
    require_success(original)
    old_registry = original.json()["checks"]["registration"]["evidence_refs"][0]
    current = detail(client, path)
    for kind, key, evidence in [
        ("registry_extract", "registration", b"Current registry extract: DE-7721904, active."),
        ("identity_record", "identity", b"Avery Morgan: verified case reference PERSON-014."),
        ("purpose_statement", "purpose", b"Receive freight payments under commercial contracts."),
    ]:
        require_success(upload(client, path, current["version"], kind, kind + ".txt", evidence))
        received = detail(client, path)
        assert received["checks"][key]["status"] == "needs_review"
        doc_id, = received["checks"][key]["evidence_refs"]
        if key == "registration":
            assert attest(client, path, kind, old_registry, received["version"]).status_code == 409
        assert attest(client, path, kind, doc_id, current["version"]).status_code == 409
        assert approve(client, received, path).status_code == 409
        require_success(attest(client, path, kind, doc_id, received["version"]))
        current = detail(client, path)
        if key == "identity":
            assert "party_verification_required" in current["checks"][key]["reason_codes"]
        else:
            assert current["checks"][key]["status"] == "passed"
        assert current["checks"][key]["evidence_refs"] == [doc_id]
    assert current["state"] == "in_review" and set(current["blockers"]) == additional | {"identity"}
    assert approve(client, current, path).status_code == 409
    assert not detail(client, path)["decisions"]


def test_request_and_original_evidence_survive_restart_and_stay_in_own_store():
    with TemporaryDirectory() as primary, TemporaryDirectory() as isolated:
        with TestClient(create_app(primary)) as client:
            seed = detail(client)
            require_success(request_letter(client, seed["version"]))
            requested = detail(client)
            previous_requests = {r["request_id"] for r in seed["requests"]}
            request, = (r for r in requested["requests"] if r["request_id"] not in previous_requests)
            assert request["status"] == "open"

            require_success(submit_letter(client, requested["version"], "valid.txt", request["request_id"]))
            updated = detail(client)
            assert next(r for r in updated["requests"] if r["request_id"] == request["request_id"])["status"] == "fulfilled"
            existing_docs = {d["document_id"] for d in seed["documents"]}
            doc_id, = (d["document_id"] for d in updated["documents"] if d["document_id"] not in existing_docs)
            download = APPLICATION + "/documents/" + doc_id

        with TestClient(create_app(primary)) as restarted:
            assert detail(restarted) == updated
            raw = restarted.get(download)
            assert raw.status_code == 200
            assert raw.content == (LETTERS / "valid.txt").read_bytes()

        with TestClient(create_app(isolated)) as other:
            fresh = detail(other)
            assert fresh["version"] == seed["version"]
            assert all(r["request_id"] != request["request_id"] for r in fresh["requests"])
            assert other.get(download).status_code == 404
