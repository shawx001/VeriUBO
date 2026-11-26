import json
import os
import time
import threading
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient

from app.main import create_app
from app.onboarding.planner import PlannerUnavailable


BASE = "/api/v1/onboarding/applications/KYB-MERIDIAN-001"
RUN = BASE + "/investigation"
OWN = "/api/v1/cases/MERIDIAN-2024-001"
FIX = Path(__file__).resolve().parents[1] / "fixtures/onboarding"


def done(client, state):
    for _ in range(600):
        r = client.get(RUN)
        assert r.status_code == 200, r.text
        run = r.json()
        if run["state"] == state and not run["refresh_pending"]:
            return run
        assert run["state"] not in {"failed","planner_unavailable"}, run["error"]
        time.sleep(.12)
    raise AssertionError(f"Expected {state}, found {run['state']}: {run['trace'][-1:]}")


def upload(client, name, request_id):
    a = client.get(BASE).json()
    response = client.post(BASE+"/documents", data=dict(kind="authorization_letter",actor="tester",
        expected_version=a["version"],request_id=request_id),files={"file":(name,(FIX/name).read_bytes(),"text/plain")})
    assert response.status_code == 200, response.text


def test_agent_lifecycle_restart_and_selective_rechecks():
    mode = os.environ.get("VERIUBO_ACCEPTANCE_MODE","rules")
    history = []
    with TemporaryDirectory() as root:
        with TestClient(create_app(root)) as client:
            assert client.post(RUN,json={"actor":"demo-reviewer","mode":mode}).status_code == 202
            initial = done(client,"awaiting_input")
            history.append(initial)
            assert initial["observations"]["authority"]["reason_codes"]==["letter_expired"]
            assert initial["metrics"]["requests_created"]==1
            assert any(h["check"]=="ownership" for h in initial["handoffs"])
            last = initial["trace"][-1]["step"]
            req, = initial["brief"]["open_request_ids"]
        with TestClient(create_app(root)) as client:
            resumed=client.post(RUN,json={"actor":"demo-reviewer","mode":mode}).json()
            assert resumed["run_id"] == initial["run_id"]
            upload(client,"procurement-only.txt",req)
            wrong=done(client,"awaiting_input")
            history.append(wrong)
            assert wrong["observations"]["authority"]["reason_codes"]==["scope_mismatch"]
            assert wrong["metrics"]["requests_created"]==1
            updated=client.get(BASE).json()["requests"]
            assert len(updated)==1 and updated[0]["request_id"]==req and "开户权限" in updated[0]["note"]
            assert wrong["metrics"]["checks_reused_in_completed_epoch"]==4
            assert [s["tool"] for s in wrong["trace"] if s["step"]>last and s["tool"].startswith("inspect_")]==["inspect_authority"]
            assert client.get(RUN,params={"after_step":last}).json()["trace"][0]["step"]==last+1
            upload(client,"valid.txt",req)
            pending=done(client,"awaiting_input")
            history.append(pending)
            assert pending["brief"]["blockers"]==["ownership"]
            item=next(i for i in client.get(OWN).json()["hitl_queue"] if i["kind"]=="homonym_entity")
            assert client.post(OWN+"/review",json={"item_id":item["item_id"],"action":"confirm_merge",
                                                   "reviewer_note":"Synthetic demonstration confirmation."}).status_code==200
            ready=done(client,"ready_for_decision")
            history.append(ready)
            assert ready["metrics"]["checks_reused_in_completed_epoch"]==4
            assert ready["brief"]["blockers"]==[]
            assert not client.get(BASE).json()["decisions"]
            payload=dict(action="approve",actor="demo-reviewer",note="Reviewed all five evidence checks.",
                         expected_version=ready["brief"]["application_version"],ownership_fingerprint=ready["brief"]["ownership_fingerprint"])
            assert client.post(BASE+"/decisions",json=payload).status_code==200
            closed=done(client,"closed")
            assert closed["brief"]["human_decision"]=="approve"
            history.append(closed)
    if os.environ.get("VERIUBO_TRACE_OUTPUT"):
        Path(os.environ["VERIUBO_TRACE_OUTPUT"]).write_text(json.dumps({
            "case":"Synthetic Meridian intake","planner_mode":mode,"run_id":closed["run_id"],
            "phases":[{k:r[k] for k in ("epoch","state","brief","metrics")} for r in history],
            "trace":closed["trace"]},ensure_ascii=False,indent=2),encoding="utf-8")


def test_planner_failure_has_no_silent_fallback_or_side_effect(monkeypatch):
    from app.onboarding import investigation
    def offline(*args):
        raise PlannerUnavailable("offline test")
    monkeypatch.setattr(investigation,"choose_tool",offline)
    with TemporaryDirectory() as root, TestClient(create_app(root)) as c:
        c.post(RUN,json={"actor":"analyst","mode":"local_llm"}).raise_for_status()
        for _ in range(100):
            r=c.get(RUN).json()
            if r["state"]=="planner_unavailable":
                break
            time.sleep(.05)
        assert r["state"]=="planner_unavailable" and r["trace"]==[]
        assert c.get(BASE).json()["requests"]==[]


def test_new_evidence_during_planning_discards_stale_write(monkeypatch):
    from app.onboarding import investigation
    choose = investigation.choose_tool
    waiting, release = threading.Event(), threading.Event()
    def delayed(candidates, context, mode):
        result = choose(candidates,context,"rules")
        if result["tool"]=="request_evidence":
            waiting.set()
            assert release.wait(8)
        return result
    monkeypatch.setattr(investigation,"choose_tool",delayed)
    with TemporaryDirectory() as root, TestClient(create_app(root)) as c:
        c.post(RUN,json={"actor":"analyst","mode":"rules"}).raise_for_status()
        try:
            assert waiting.wait(8)
            a=c.get(BASE).json()
            c.post(BASE+"/documents",data=dict(kind="authorization_letter",actor="analyst",expected_version=a["version"]),
                   files={"file":("valid.txt",(FIX/"valid.txt").read_bytes(),"text/plain")}).raise_for_status()
        finally:
            release.set()
        run=done(c,"awaiting_input")
        assert run["brief"]["blockers"]==["ownership"]
        assert run["metrics"]["requests_created"]==0
        assert c.get(BASE).json()["requests"]==[]
