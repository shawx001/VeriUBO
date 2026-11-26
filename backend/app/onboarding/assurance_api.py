"""Local CDD source refresh, review and evidence export."""
import json
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, HttpUrl

from ..services.case_store import canonical, now
from . import assurance as c, models as m, monitoring, registry_check, sanctions, workflow as w
from .business_profile import profile_risk_signals
from .client_portal import awaiting_client
from .ofac_ownership import OfacAggregation

router = APIRouter(prefix="/onboarding", tags=["Corporate due diligence"])
BASE = "/applications/{application_id}/assurance"


class Lookup(m.Mutation):
    lei: m.Name


class RegisterReview(m.Mutation):
    document_id: m.Name
    official_register_url: HttpUrl
    authority: m.Name
    registered_as: m.Name
    legal_name: m.Name
    standing: Literal["active","inactive","inconclusive"]


class Disposition(m.Mutation):
    document_id: m.Name
    subject_id: m.Name
    candidate_id: m.Name
    outcome: Literal["false_positive","confirmed_match"]


class Risk(m.Mutation):
    document_id: m.Name
    pep: Literal["clear","identified","unknown"]
    adverse_media: Literal["clear","identified","unknown"]
    elevated_exposure: bool


class EDD(m.Mutation):
    document_id: m.Name
    source_of_funds: m.Note
    source_of_wealth: m.Note


class AssuranceDetail(BaseModel):
    application_id: str
    version: int
    source_mode: Literal["demo","live"]
    registry: dict
    subjects: list[dict]
    screening: dict | None
    dispositions: list[dict]
    risk: dict | None
    edd: dict | None
    checks: dict[str,m.Check]
    profile_risk_signals: list[m.ProfileRiskSignal]
    sanctions_ownership_aggregation: OfacAggregation


class WorkItem(BaseModel):
    application_id: str
    company_name: str
    state: m.State
    priority: int
    owner: str
    reason: str
    blockers: list[str]
    next_actions: list[str]
    source_mode: str
    handoff_count: int
    investigation_state: str | None
    awaiting_client: bool


@router.get("/work-queue", response_model=list[WorkItem])
def work_queue(request: Request):
    """Prioritize open enhanced cases, including approved cases whose evidence has since changed."""
    store = request.app.state.store
    items = []
    with store.connection() as db:
        rows = db.execute("""
            SELECT c.payload, i.dirty, json_extract(i.payload,'$.state'),
                   json_array_length(i.payload,'$.handoffs'), json_extract(i.payload,'$.invocations')
            FROM onboarding_cases c LEFT JOIN investigations i ON c.id=i.application_id ORDER BY c.rowid
        """)
        for payload, dirty, investigation_state, handoffs, invocations in rows:
            a = json.loads(payload)
            if not c.enhanced(a):
                continue
            report = w.view(store, db, a)
            state = report["state"]
            if state in {"approved","rejected"}:
                continue
            codes = report["checks"]["sanctions"]["reason_codes"]
            if "confirmed_sanctions_match" in codes:
                routing = (1,"senior_reviewer","confirmed_sanctions_match")
            elif state == "escalated":
                routing = (1,"senior_reviewer","escalated")
            elif state == "needs_reassessment" or "unresolved_name_match" in codes:
                routing = (2,"compliance_analyst","reassessment" if state == "needs_reassessment" else "name_match")
            elif state == "ready_for_decision":
                risk = a.get("assurance_record", {}).get("risk", {})
                routing = (3,"senior_reviewer" if risk.get("tier")=="high" else "reviewer","decision_due")
            elif state == "awaiting_evidence":
                routing = (4,"case_analyst","follow_up_open_request")
            else:
                routing = (4,"case_analyst","investigate")
            if dirty:
                investigation_state = "running" if invocations else "queued"
            items.append({**report,"priority":routing[0],"owner":routing[1],"reason":routing[2],
                          "handoff_count":(handoffs or 0) if investigation_state=="awaiting_input" else 0,
                          "investigation_state":investigation_state,"awaiting_client":awaiting_client(a, state)})
    return sorted(items, key=lambda item:(item["priority"],item["application_id"]))


def require_policy(a):
    if not c.enhanced(a):
        raise HTTPException(409, "This archived workflow uses the five-check policy. Select a corporate CDD case.")


def people(store, db, a):
    return c.subjects(store.read(db, a["ownership_case_id"]), a)


def detail(store, db, a):
    require_policy(a)
    rec = a.get("assurance_record", {})
    scan = rec.get("screening", {})
    case = store.read(db, a["ownership_case_id"])
    return dict(application_id=a["application_id"], version=a["version"],
                source_mode="demo" if c.demo(a) else "live", registry=c.registry_result(a),
                subjects=c.subjects(case, a), screening=scan.get("result"),
                dispositions=scan.get("dispositions", []), risk=rec.get("risk"), edd=rec.get("edd"),
                checks=c.gates(store, db, a, case), profile_risk_signals=profile_risk_signals(a),
                sanctions_ownership_aggregation=c.ofac_aggregation(db, a, case))


def mutate(request, app_id, data, fn):
    store = request.app.state.store
    with store.connection(True) as db:
        a = w.read(db, app_id)
        require_policy(a)
        if a["version"] != data.expected_version:
            raise HTTPException(409, "Refresh the application before retrying.")
        fn(store, db, a)
        a["version"] += 1
        w.save(db, a)
        return detail(store, db, a)


def require_document(a, ident, kind):
    doc = next((d for d in a["documents"] if d["document_id"] == ident and d["kind"] == kind), None)
    if not doc:
        raise HTTPException(422, "Reference a case attachment of type " + kind)
    return doc


@router.get(BASE, response_model=AssuranceDetail)
def get_assurance(application_id: str, request: Request):
    store = request.app.state.store
    with store.connection() as db:
        return detail(store, db, w.read(db, application_id))


@router.post(BASE + "/registry", response_model=AssuranceDetail)
def lookup_registry(application_id: str, data: Lookup, request: Request):
    store = request.app.state.store
    with store.connection() as db:
        a = w.read(db, application_id)
        require_policy(a)
        if c.demo(a) or a["version"] != data.expected_version:
            raise HTTPException(409, "Live lookup requires a current live application version.")
    record = registry_check.lookup(data.lei)
    def apply(store, db, a):
        c.save_registry(a, record)
        w.event(a, data.actor, "registry_lookup", data.note, record.get("evidence_url"))
    return mutate(request, application_id, data, apply)


@router.post(BASE + "/registry-reviews", response_model=AssuranceDetail)
def review_register(application_id: str, data: RegisterReview, request: Request):
    """Record a human's direct register check for companies without a suitable LEI."""
    def apply(store, db, a):
        require_document(a, data.document_id, "registry_confirmation")
        match = (data.registered_as == a["company_id"] and data.legal_name.casefold() == a["company_name"].casefold()
                 and data.standing == "active")
        c.save_registry(a, {**data.model_dump(mode="json", exclude={"expected_version"}), "source":"analyst_registry_extract",
                            "status":"passed" if match else "needs_review", "reason_codes":[] if match else ["registry_details_inconclusive"],
                            "as_of":a["as_of"] if c.demo(a) else now()[:10], "evidence_url":str(data.official_register_url)})
        w.event(a, data.actor, "independent_register_reviewed", data.note, data.document_id)
    return mutate(request, application_id, data, apply)


@router.post("/sources/ofac-sdn/refresh")
def refresh_source(request: Request):
    """Fetch public SDN records. Subject names stay local. Release a complete snapshot atomically."""
    store = request.app.state.store
    file = "ofac-" + uuid4().hex + ".json"
    try:
        provenance = sanctions.refresh_ofac(store.root / file)
    except sanctions.SanctionsSourceError as exc:
        raise HTTPException(503, str(exc)) from exc
    with store.connection(True) as db:
        old = c.source(db)
        if old and (provenance["as_of"], provenance["retrieved_at"]) < (old["as_of"], old["retrieved_at"]):
            raise HTTPException(409, "A newer list snapshot has already been published locally.")
        db.execute("INSERT OR REPLACE INTO config VALUES (?,?)", ("current_ofac_sdn", canonical({**provenance,"file":file})))
        db.execute("UPDATE investigations SET dirty=1,revision=revision+1 WHERE application_id IN "
                   "(SELECT id FROM onboarding_cases WHERE json_extract(payload,'$.policy')=? AND id!=?)", (c.POLICY,c.DEMO_ID))
    return provenance


@router.post(BASE + "/screening", response_model=AssuranceDetail)
def run_screening(application_id: str, data: m.Mutation, request: Request):
    def apply(store, db, a):
        c.run_screen(store, db, a, people(store, db, a))
    return mutate(request, application_id, data, apply)


@router.post(BASE + "/dispositions", response_model=AssuranceDetail)
def resolve_name(application_id: str, data: Disposition, request: Request):
    def apply(store, db, a):
        require_document(a, data.document_id, "screening_evidence")
        gate = c.gates(store, db, a)["sanctions"]
        if set(gate["reason_codes"]) & {"screening_required_or_unavailable","screening_source_expired"}:
            raise HTTPException(409, "Screen the current roster and list first.")
        scan = a["assurance_record"]["screening"]
        row = next((s for s in scan["result"]["subjects"] if s["subject_id"] == data.subject_id), {})
        if not any(hit["candidate_id"] == data.candidate_id for hit in row.get("candidates", [])):
            raise HTTPException(422, "Unknown subject and candidate combination.")
        previous = next((d for d in scan["dispositions"] if (d["subject_id"],d["candidate_id"]) ==
                         (data.subject_id,data.candidate_id)), None)
        if previous:
            raise HTTPException(409, "This candidate already has a disposition for this screening.")
        item = {**data.model_dump(exclude={"expected_version"}), "at":now()}
        scan["dispositions"].append(item)
        w.event(a, data.actor, "sanctions_"+data.outcome, data.note, data.document_id)
    return mutate(request, application_id, data, apply)


@router.post(BASE + "/risk", response_model=AssuranceDetail)
def assess_risk(application_id: str, data: Risk, request: Request):
    def apply(store, db, a):
        doc = require_document(a, data.document_id, "risk_memo")
        if doc != next(d for d in reversed(a["documents"]) if d["kind"]=="risk_memo"):
            raise HTTPException(409, "Review the latest risk memo.")
        high = data.elevated_exposure or "identified" in (data.pep, data.adverse_media)
        rec = a.setdefault("assurance_record", {})
        previous = rec.get("risk", {})
        if previous.get("tier") == "high" and not high and previous.get("document_id") == data.document_id:
            raise HTTPException(409, "Attach a new risk memo documenting the reason for a downgrade.")
        if previous:
            a.setdefault("risk_review_history", []).append({"risk":previous, "edd":rec.get("edd")})
        rec["risk"] = {**data.model_dump(exclude={"expected_version"}), "tier":"high" if high else "standard",
                       "assessment_id":uuid4().hex, "key":c.risk_key(a, people(store, db, a)), "at":now()}
        rec.pop("edd", None)
        w.event(a, data.actor, "risk_assessed", data.note, data.document_id)
    return mutate(request, application_id, data, apply)


@router.post(BASE + "/edd", response_model=AssuranceDetail)
def enhanced_review(application_id: str, data: EDD, request: Request):
    def apply(store, db, a):
        require_document(a, data.document_id, "edd_memo")
        rec = a.get("assurance_record", {})
        risk = rec.get("risk", {})
        if risk.get("tier") != "high" or risk.get("key") != c.risk_key(a, people(store, db, a)):
            raise HTTPException(409, "Record a current elevated-risk assessment first.")
        rec["edd"] = {**data.model_dump(exclude={"expected_version"}), "risk_ref":risk["assessment_id"], "at":now()}
        w.event(a, data.actor, "enhanced_review_completed", data.note, data.document_id)
    return mutate(request, application_id, data, apply)


@router.get(BASE + "/dossier")
def dossier(application_id: str, request: Request):
    from .party_identity import detail as identity_detail
    store = request.app.state.store
    with store.connection() as db:
        a = w.read(db, application_id)
        report = w.view(store, db, a)
        row = db.execute("SELECT payload FROM investigations WHERE application_id=?", (application_id,)).fetchone()
        run = json.loads(row[0]) if row else {}
        return {"application":m.Application.model_validate(report).model_dump(mode="json"), "assurance":detail(store, db, a),
                "monitoring":monitoring.detail(a), "prior_risk_reviews":a.get("risk_review_history", []),
                "party_identities":identity_detail(store.read(db, a["ownership_case_id"]), a),
                "investigation_trace":run.get("trace", []), "planner_events":run.get("planner_events", [])}
