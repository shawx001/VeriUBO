from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.main import PREFIX, create_app
from app.onboarding import monitoring
from test_onboarding_api import APPLICATION, approve, detail, resolve_ownership, submit_letter, upload


MONITOR = APPLICATION + "/monitoring"
QUEUE = PREFIX + "/onboarding/monitoring/queue"
CHANGE = {
    "event_key": "registry-update-24",
    "source": "Local registry fixture",
    "kind": "ownership_change",
    "note": "The incoming extract reports a new controlling shareholder.",
}


def policy(api, tier):
    return api.post(MONITOR + "/policy", json={
        "expected_version": detail(api)["version"], "actor": "policy reviewer",
        "note": "Reviewed the ownership risk profile.", "risk_tier": tier,
    })


def review(api, target_id, doc_id, disposition="no_material_change"):
    return api.post(MONITOR + "/reviews", json={
        "expected_version": detail(api)["version"], "actor": "case reviewer",
        "note": "Compared the current registered shareholders with the filed extract.",
        "document_id": doc_id, "target_id": target_id, "disposition": disposition,
    })


def approved_case(api):
    resolve_ownership(api)
    assert submit_letter(api, detail(api)["version"], "valid.txt").is_success
    approved = approve(api, detail(api))
    assert approved.is_success, approved.text
    return approved.json()


def test_idempotent_delivery_resolution_and_approval_history(tmp_path):
    with TestClient(create_app(tmp_path)) as api:
        prior = approved_case(api)
        with ThreadPoolExecutor(2) as pool:
            responses = list(pool.map(lambda _: api.post(MONITOR + "/events", json=CHANGE), range(2)))
        assert all(r.status_code == 200 for r in responses)
        status = detail(api, MONITOR)
        assert responses[0].json() == responses[1].json() == status
        assert status["open_count"] == 1 and status["version"] == prior["version"] + 1
        alert, = status["alerts"]
        assert [r["application_id"] for r in detail(api, QUEUE)["items"]] == [prior["application_id"]]
        assert api.post(MONITOR + "/events", json={**CHANGE, "note": "Different event"}).status_code == 409
        assert detail(api)["state"] == "needs_reassessment"
        assert "monitoring" in detail(api)["blockers"]
        assert approve(api, detail(api)).status_code == 409
        assert review(api, alert["alert_id"], "unknown-document").status_code == 422
        assert detail(api, MONITOR) == status
    with TestClient(create_app(tmp_path)) as api:
        assert detail(api, MONITOR) == status
        doc = prior["checks"]["registration"]["evidence_refs"][0]
        stale = api.post(MONITOR + "/reviews", json={
            "expected_version": prior["version"], "actor": "case reviewer", "note": "Earlier snapshot",
            "document_id": doc, "target_id": alert["alert_id"], "disposition": "confirmed_change",
        })
        assert stale.status_code == 409 and detail(api, MONITOR) == status
        assert review(api, alert["alert_id"], doc, "confirmed_change").status_code == 409
        raw = api.get(APPLICATION + "/documents/" + doc).content
        duplicate = upload(api, APPLICATION, detail(api)["version"], "registry_confirmation", "copy.txt", raw)
        assert duplicate.is_success, duplicate.text
        duplicate_id = duplicate.json()["documents"][-1]["document_id"]
        assert review(api, alert["alert_id"], duplicate_id, "confirmed_change").status_code == 409
        new = upload(api, APPLICATION, detail(api)["version"], "registry_confirmation", "ownership.txt",
                     b"Updated ownership extract for DE-7721904. A transfer changed the controlling shareholder.")
        assert new.is_success, new.text
        doc = new.json()["documents"][-1]["document_id"]
        closed = review(api, alert["alert_id"], doc, "confirmed_change")
        assert closed.is_success, closed.text
        after = closed.json()
        assert not after["blocked"] and after["reviews"][0]["document_id"] == doc
        assert after["alerts"][0]["status"] == "resolved"
        assert api.post(MONITOR + "/events", json=CHANGE).json() == after
        assert review(api, alert["alert_id"], doc).status_code == 409
        assert detail(api, QUEUE)["items"] == []
        assert detail(api)["decisions"] == prior["decisions"]
        assert detail(api)["state"] == "needs_reassessment"
        assert approve(api, detail(api)).is_success
        assert detail(api, MONITOR)["next_review_on"] == status["next_review_on"]


def test_periodic_review_becomes_due_without_writes_and_survives_restart(tmp_path, monkeypatch):
    with TestClient(create_app(tmp_path)) as api:
        assert detail(api, MONITOR)["next_review_on"] is None
        assert policy(api, "high").is_success
        prior = approved_case(api)
        first_approval = date.fromisoformat(prior["decisions"][0]["timestamp"][:10])
        due = first_approval + timedelta(days=90)
        initial = detail(api, MONITOR)
        assert not initial["overdue"] and initial["next_review_on"] == due.isoformat()
        monkeypatch.setattr(monitoring, "today", lambda: due)
        overdue = detail(api, MONITOR)
        assert overdue["overdue"] and overdue["open_count"] == 1
        assert overdue["version"] == initial["version"]
        assert detail(api)["state"] == "needs_reassessment"
        assert approve(api, detail(api)).status_code == 409
        assert policy(api, "low").status_code == 409
        assert detail(api, QUEUE)["items"][0]["periodic_target_id"] == overdue["periodic_target_id"]
        received = api.post(MONITOR + "/events", json=CHANGE)
        assert received.json()["open_count"] == 2
        target_id = overdue["periodic_target_id"]
        doc_id = prior["checks"]["registration"]["evidence_refs"][0]
        closed = review(api, target_id, doc_id)
        assert closed.status_code == 200, closed.text
        after = closed.json()
        assert after["next_review_on"] == (due + timedelta(days=90)).isoformat()
        assert after["open_count"] == 1 and not after["overdue"]
        assert review(api, target_id, doc_id).status_code == 409
    with TestClient(create_app(tmp_path)) as api:
        assert detail(api, MONITOR) == after
        assert detail(api)["decisions"] == prior["decisions"]
