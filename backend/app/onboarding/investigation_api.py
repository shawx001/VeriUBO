"""Investigation lifecycle exposed to the onboarding UI."""
from typing import Literal

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field

from . import investigation as agent
from .models import Name, Status

Mode = Literal["local_llm","rules"]


class Start(BaseModel):
    mode: Mode = "local_llm"
    actor: Name


class Observation(BaseModel):
    check: str
    status: Status
    reason_codes: list[str]
    evidence_refs: list[str]
    facts: list[str]
    owner: str
    request_note: str


class Trace(BaseModel):
    step: int
    epoch: int
    at: str
    tool: str
    candidates: list[str]
    engine: str
    model: str
    explanation: str
    latency_ms: int
    result: dict


class ReviewItem(BaseModel):
    check: str
    question: str
    evidence_refs: list[str]


class Brief(BaseModel):
    application_state: str
    application_version: int
    ownership_fingerprint: str
    summary: str
    blockers: list[str]
    citations: dict[str,list[str]]
    open_request_ids: list[str]
    review_items: list[ReviewItem]
    human_decision: str | None = None


class Investigation(BaseModel):
    run_id: str
    application_id: str
    mode: Mode
    state: Literal["queued","running","awaiting_input","ready_for_decision","closed","planner_unavailable","failed"]
    refresh_pending: bool
    pending_checks: list[str]
    started_by: str
    started_at: str
    epoch: int
    observations: dict[str,Observation]
    trace: list[Trace]
    handoffs: list[ReviewItem]
    brief: Brief | None
    error: str | None
    metrics: dict[str,int]
    automatic: bool = False
    planner_events: list[dict] = Field(default_factory=list)


def present(store, app_id, after_step):
    with store.connection() as db:
        run = agent.fetch_run(db,app_id)
        dirty = bool(db.execute("SELECT dirty FROM investigations WHERE application_id=?",(app_id,)).fetchone()[0])
        pending = []
        a = agent.workflow.read(db,app_id)
        names = agent.check_names(a)
        if dirty or (agent.assurance.enhanced(a) and run["state"] in {"closed","ready_for_decision","awaiting_input"}):
            pending = [n for n in names if run["evidence_keys"].get(n)!=agent.evidence_key(store,db,a,n)]
    if pending and not dirty:
        # A clock deadline can invalidate a brief without a database write.
        # Only wake a closed case if it now requires reassessment.
        with store.connection(True) as db:
            current = agent.workflow.read(db,app_id)
            if run["state"] != "closed" or agent.workflow.view(store,db,current)["state"] == "needs_reassessment":
                db.execute("UPDATE investigations SET dirty=1,revision=revision+1 WHERE application_id=? AND dirty=0",(app_id,))
                dirty = True
    trace = run["trace"]
    epoch = run["epoch"]
    checked = {s["tool"] for s in trace if s["epoch"]==epoch and s["tool"].startswith("inspect_")}
    run["metrics"] = {
        "total_tool_calls":len(trace),
        "local_model_calls":sum(s["engine"]=="local_llm" for s in trace),
        "model_latency_ms":sum(s["latency_ms"] for s in trace if s["engine"]=="local_llm"),
        "requests_created":sum(len(s["result"]["created_requests"]) for s in trace if s["tool"]=="request_evidence"),
        "checks_reused_in_completed_epoch":len(names)-len(checked) if run["state"] in {"awaiting_input","ready_for_decision"} and not dirty else 0}
    run["trace"] = [s for s in trace if s["step"]>after_step]
    run["refresh_pending"] = dirty
    run["pending_checks"] = pending
    if dirty:
        run.update(state="running" if trace else "queued",brief=None,handoffs=[])
        run["observations"]={n:v for n,v in run["observations"].items() if n not in pending}
    return run


router = APIRouter(prefix="/onboarding/applications/{application_id}/investigation",tags=["Investigation agent"])


@router.post("", status_code=202, response_model=Investigation)
def launch(application_id: str, body: Start, request: Request):
    """Start or retrieve the one investigation for this case; retry failed planners explicitly."""
    store=request.app.state.store
    agent.start(store,application_id,body.mode,body.actor)
    request.app.state.investigator.signal.set()
    return present(store,application_id,0)


@router.get("", response_model=Investigation)
def progress(application_id: str, request: Request, after_step: int=Query(0,ge=0)):
    """Poll current status and tool results. after_step limits only the trace array."""
    return present(request.app.state.store,application_id,after_step)
