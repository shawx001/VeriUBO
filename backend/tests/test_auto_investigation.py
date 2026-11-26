import time
from datetime import date

from fastapi.testclient import TestClient

from app.main import create_app
from app.onboarding import investigation

APPS = "/api/v1/onboarding/applications"
QUEUE = "/api/v1/onboarding/work-queue"


def create(client, **params):
    data = dict(ownership_case_id="MERIDIAN-2024-001", company_id="DE-7721904",
                representative_name="Test Representative", signer_id="TEST-REP", actor="intake",
                business_purpose="Illustrative freight receipts", as_of=date.today().isoformat())
    result = client.post(APPS, json=data, params=params)
    result.raise_for_status()
    return APPS + "/" + result.json()["application_id"]


def settled(client, path):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        result = client.get(path + "/investigation")
        result.raise_for_status()
        run = result.json()
        if not run["refresh_pending"]:
            assert run["state"] == "awaiting_input", run.get("error")
            return run
        time.sleep(.08)
    raise AssertionError("Automatic investigation did not produce a current brief")


def test_create_reopen_and_queue_without_manual_start(tmp_path, monkeypatch):
    monkeypatch.setenv("VERIUBO_AUTO_PLANNER", "rules")
    with TestClient(create_app(tmp_path)) as client:
        path = create(client)
        item = next(i for i in client.get(QUEUE).json() if path.endswith(i["application_id"]))
        assert item["awaiting_client"] and item["investigation_state"] in {"queued", "running", "awaiting_input"}
        run = settled(client, path)
        assert run["automatic"] and run["metrics"]["requests_created"] == 4
        item = next(i for i in client.get(QUEUE).json() if path.endswith(i["application_id"]))
        assert item["investigation_state"] == "awaiting_input"
        assert item["handoff_count"] == len(run["handoffs"]) > 0
        portal = client.get(path + "/client-portal").json()
        item = next(i for i in portal["outstanding_items"] if i["kind"] == "purpose_statement")
        reply = client.post(path + "/client-portal/submissions",
            data=dict(expected_version=portal["version"], kind=item["kind"], request_id=item["request_id"]),
            files={"file":("business.txt", b"Freight invoice receipts.", "text/plain")})
        reply.raise_for_status()
    with TestClient(create_app(tmp_path)) as reopened:
        refreshed = settled(reopened, path)
        assert refreshed["run_id"] == run["run_id"]
        assert refreshed["brief"]["application_version"] >= reply.json()["version"]
        assert refreshed["observations"]["purpose"]["owner"] == "analyst"


def test_opt_out_and_automatic_llm_fallback_are_explicit(tmp_path, monkeypatch):
    monkeypatch.setenv("VERIUBO_AUTO_PLANNER", "local_llm")
    choose = investigation.choose_tool

    def offline(candidates, context, mode):
        if mode == "local_llm":
            raise investigation.PlannerUnavailable("Offline test planner")
        return choose(candidates, context, mode)

    monkeypatch.setattr(investigation, "choose_tool", offline)
    with TestClient(create_app(tmp_path)) as client:
        path = create(client, auto_investigate=False)
        row = client.get(path).json()
        assert client.get(path + "/investigation").status_code == 404
        def upload(version, auto):
            return client.post(path + "/documents",
                data=dict(kind="purpose_statement",actor="case-owner",expected_version=version,auto_investigate=auto),
                files={"file":("business.txt", b"Invoice records.", "text/plain")})
        first = upload(row["version"], False)
        first.raise_for_status()
        assert client.get(path + "/investigation").status_code == 404
        assert upload(row["version"], True).status_code == 409
        assert client.get(path + "/investigation").status_code == 404
        upload(first.json()["version"], True).raise_for_status()
        run = settled(client, path)
        assert run["mode"] == "rules" and run["metrics"]["local_model_calls"] == 0
        assert len(run["planner_events"]) == 1
        assert run["planner_events"][0]["status"] == "planner_unavailable"
        assert all(step["engine"] == "rules" for step in run["trace"])
