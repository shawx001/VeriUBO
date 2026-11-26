"""Local change intake and periodic reviews against an application's evidence record."""
from datetime import date, timedelta
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from ..services.case_store import now
from . import workflow
from .models import Input, Mutation, Name, Note


router = APIRouter(prefix="/onboarding", tags=["Lifecycle monitoring"])
BASE = "/applications/{application_id}/monitoring"
Tier = Literal["low", "standard", "high"]
ChangeKind = Literal["ownership_change", "registry_change", "authority_change", "screening_change"]
Disposition = Literal["confirmed_change", "no_material_change"]
INTERVAL_DAYS = {"low": 365, "standard": 180, "high": 90}
CHANGE_DOCUMENTS = {
    "ownership_change": {"registry_extract", "registry_confirmation"},
    "registry_change": {"registry_extract", "registry_confirmation"},
    "authority_change": {"authorization_letter"},
    "screening_change": {"screening_evidence"},
}


class PolicyInput(Mutation):
    risk_tier: Tier


class ChangeInput(Input):
    event_key: Name
    kind: ChangeKind
    source: Name
    note: Note


class ReviewInput(Mutation):
    target_id: Name
    document_id: Name
    disposition: Disposition


class Alert(ChangeInput):
    alert_id: str
    received_at: str
    status: Literal["open", "resolved"]


class Review(BaseModel):
    target_id: str
    document_id: str
    disposition: Disposition
    actor: str
    note: str
    reviewed_at: str
    application_version: int


class MonitoringDetail(BaseModel):
    application_id: str
    company_name: str
    version: int
    risk_tier: Tier
    interval_days: int
    next_review_on: date | None
    periodic_target_id: str | None
    overdue: bool
    blocked: bool
    open_count: int
    alerts: list[Alert]
    reviews: list[Review]


class MonitoringQueue(BaseModel):
    items: list[MonitoringDetail]


def today():
    return date.fromisoformat(now()[:10])


def risk_tier(a):
    return a.get("monitoring_record", {}).get("risk_tier", "standard")


def schedule(a):
    profile = a.get("monitoring_record", {})
    tier = risk_tier(a)
    anchor = profile.get("last_periodic_on")
    if not anchor:
        # The first approval is durable on legacy cases too. A later approval
        # for another reason cannot silently push an unfinished review forward.
        anchor = next((d["timestamp"][:10] for d in a["decisions"] if d["action"] == "approve"), None)
    due = date.fromisoformat(anchor) + timedelta(days=INTERVAL_DAYS[tier]) if anchor else None
    return tier, due


def detail(a):
    profile = a.get("monitoring_record", {})
    tier, due = schedule(a)
    overdue = due is not None and due <= today()
    alerts = profile.get("alerts", [])
    count = sum(item["status"] == "open" for item in alerts) + int(overdue)
    return dict(application_id=a["application_id"], company_name=a["company_name"], version=a["version"],
                risk_tier=tier, interval_days=INTERVAL_DAYS[tier], next_review_on=due.isoformat() if due else None,
                periodic_target_id=f"periodic:{due}" if overdue else None,
                overdue=overdue, blocked=bool(count), open_count=count,
                alerts=alerts, reviews=profile.get("reviews", []))


def monitor_gate(a):
    """True when an open alert or a due periodic review blocks approval."""
    return detail(a)["blocked"]


def require_change_evidence(a, current, alert, document):
    if alert is None:
        # A periodic review has no intrinsic change type. Recording the change
        # separately ensures it reaches the relevant controls and review queue.
        start = current["next_review_on"] + "T00:00:00+00:00"
        kinds = {item["kind"] for item in current["alerts"] if item["received_at"] >= start}
        if not kinds:
            raise HTTPException(409, "Record the material change as an event before completing this periodic review.")
    else:
        start = alert["received_at"]
        kinds = {alert["kind"]}
    allowed = {doc_kind for kind in kinds for doc_kind in CHANGE_DOCUMENTS[kind]}
    if document["kind"] not in allowed:
        raise HTTPException(422, "Cite an exhibit of the relevant type: " + ", ".join(sorted(allowed)) + ".")
    if document["received_at"] < start or any(
        old["sha256"] == document["sha256"] and old["received_at"] < start for old in a["documents"]
    ):
        raise HTTPException(409, "A confirmed change requires new documentary evidence attached after the change was raised.")


@router.get(BASE, response_model=MonitoringDetail)
def application_monitoring(application_id: str, request: Request):
    with request.app.state.store.connection() as db:
        return detail(workflow.read(db, application_id))


@router.get("/monitoring/queue", response_model=MonitoringQueue)
def monitoring_queue(request: Request):
    with request.app.state.store.connection() as db:
        items = []
        for (app_id,) in db.execute("SELECT id FROM onboarding_cases ORDER BY id"):
            row = detail(workflow.read(db, app_id))
            if row["blocked"]:
                items.append(row)
        return {"items": items}


@router.post(BASE + "/policy", response_model=MonitoringDetail)
def change_policy(application_id: str, data: PolicyInput, request: Request):
    def record(db, a):
        current = detail(a)
        if current["risk_tier"] == data.risk_tier:
            raise HTTPException(409, "The application already has this monitoring tier.")
        if current["overdue"]:
            raise HTTPException(409, "Complete the due periodic review before changing the risk tier.")
        a.setdefault("monitoring_record", {})["risk_tier"] = data.risk_tier
        workflow.event(a, data.actor, "monitoring_policy_changed",
                       f'{current["risk_tier"]} → {data.risk_tier}. {data.note}')
    updated = workflow.mutate(request.app.state.store, application_id, data.expected_version, record)
    return detail(updated)


@router.post(BASE + "/events", response_model=MonitoringDetail)
def receive_change(application_id: str, data: ChangeInput, request: Request):
    """Replay a case-scoped delivery without incrementing its version or duplicating work."""
    store = request.app.state.store
    with store.connection(True) as db:
        a = workflow.read(db, application_id)
        alerts = a.setdefault("monitoring_record", {}).setdefault("alerts", [])
        previous = next((item for item in alerts if item["event_key"] == data.event_key), None)
        fields = data.model_dump()
        if previous:
            if any(previous[key] != value for key, value in fields.items()):
                raise HTTPException(409, "This event key was already recorded with different content.")
            return detail(a)
        alert = dict(**fields, alert_id=uuid4().hex, status="open", received_at=now())
        alerts.append(alert)
        workflow.event(a, data.source, "monitoring_change_received", data.note, alert["alert_id"])
        a["version"] += 1
        workflow.save(db, a)
        return detail(a)


@router.post(BASE + "/reviews", response_model=MonitoringDetail)
def review_item(application_id: str, data: ReviewInput, request: Request):
    def record(db, a):
        current = detail(a)
        alert = next((item for item in current["alerts"] if item["alert_id"] == data.target_id), None)
        periodic = data.target_id == current["periodic_target_id"]
        if not periodic and (not alert or alert["status"] != "open"):
            raise HTTPException(409, "Select a currently open alert or the due periodic review.")
        document = next((doc for doc in a["documents"] if doc["document_id"] == data.document_id), None)
        if document is None:
            raise HTTPException(422, "Review evidence must reference a document attached to this application.")
        if data.disposition == "confirmed_change":
            require_change_evidence(a, current, alert, document)
        profile = a.setdefault("monitoring_record", {})
        if periodic:
            profile["last_periodic_on"] = today().isoformat()
        else:
            alert["status"] = "resolved"
        review = dict(**data.model_dump(exclude={"expected_version"}), reviewed_at=now(),
                      application_version=a["version"] + 1)
        profile.setdefault("reviews", []).append(review)
        workflow.event(a, data.actor, "monitoring_review_" + data.disposition, data.note, data.target_id)
    updated = workflow.mutate(request.app.state.store, application_id, data.expected_version, record)
    return detail(updated)
