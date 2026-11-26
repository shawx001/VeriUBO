"""Attributed identity receipt reviews for the current representative and beneficial owners/controllers."""
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from ..services.case_store import now
from . import assurance, models, workflow

router = APIRouter(prefix="/onboarding", tags=["Party identity"])
BASE = "/applications/{application_id}/party-identities"


class Attestation(models.Mutation):
    subject_id: models.Name
    subject_name: models.Name
    document_id: models.Name
    verified_on: date
    expires_on: date
    method: Literal["document_review", "provider_receipt", "in_person"]
    outcome: Literal["verified", "inconclusive", "mismatch"]
    source: models.Name


class Subject(BaseModel):
    subject_id: str
    name: str
    role: str
    status: models.Status
    reason_codes: list[str]
    document_ids: list[str]
    attestation: dict | None


class PartyDetail(BaseModel):
    application_id: str
    version: int
    review_day: date
    check: models.Check
    subjects: list[Subject]
    unassigned_document_ids: list[str]


def roster(case, a):
    people = {e["entity_id"]: e for e in case["entities"] if e["kind"] == "natural_person"}
    rows = [{"subject_id": "representative:" + a["signer_id"], "name": a["representative_name"],
             "role": "representative"}]
    for ubo in case["ubos"]:
        if ubo["kind"] == "natural_person" and (ubo["is_ubo"] or ubo.get("is_control_prong")):
            ident = ubo["entity_id"]
            rows.append({"subject_id": "entity:" + ident, "name": people.get(ident, {}).get("name", ""),
                         "role": "ubo" if ubo["is_ubo"] else "controller"})
    return rows


def detail(case, a):
    day = assurance.review_day(a)
    docs = [d for d in a["documents"] if d["kind"] == "party_identity"]
    pending = [d["document_id"] for d in docs if not d.get("party_subject_id")]
    reviews = {r["subject_id"]: r for r in a.get("party_identity_reviews", []) if not r.get("superseded")}
    reasons = {"unassigned_party_evidence"} if pending else set()
    rows, refs = [], list(pending)
    for subject in roster(case, a):
        sid = subject["subject_id"]
        evidence = [d for d in docs if d.get("party_subject_id") == sid]
        latest = next((d for d in reversed(evidence) if not d.get("party_superseded")), {})
        if latest:
            refs.append(latest["document_id"])
        review = reviews.get(sid)
        codes = []
        if not review:
            codes.append("party_verification_required")
        else:
            refs.append(review["document_id"])
            if review["subject_name"] != subject["name"]:
                codes.append("party_name_changed")
            if (review["document_id"] != latest.get("document_id") or
                    review["sha256"] != latest.get("sha256")):
                codes.append("party_evidence_replaced")
            if review["verified_on"] > day:
                codes.append("party_verification_future")
            if review["expires_on"] < day:
                codes.append("party_evidence_expired")
            if review["outcome"] != "verified":
                codes.append("party_identity_" + review["outcome"])
        reasons.update(codes)
        rows.append({**subject, "status": "passed" if not codes else "needs_review" if review else "needs_evidence",
                     "reason_codes": codes, "attestation": review, "document_ids": [d["document_id"] for d in evidence]})
    verified = sum(r["status"] == "passed" for r in rows)
    status = "passed" if not reasons else "needs_evidence" if "party_verification_required" in reasons else "needs_review"
    check = assurance.pack(status, sorted(reasons), list(dict.fromkeys(refs)),
                           required_parties=len(rows), verified_parties=verified,
                           roster_fingerprint=assurance.digest([(s["subject_id"], s["name"], s["role"]) for s in rows]),
                           pending_subjects=", ".join(s["name"] for s in rows if s["status"] != "passed"))
    return dict(application_id=a["application_id"], version=a["version"], review_day=day,
                check=check, subjects=rows, unassigned_document_ids=pending)


def gate(case, a):
    return detail(case, a)["check"]


def record(case, a, data):
    subject = next((s for s in roster(case, a) if s["subject_id"] == data.subject_id), None)
    if not subject or data.subject_name != subject["name"]:
        raise HTTPException(409, "Review the name and subject from the current ownership roster.")
    docs = [d for d in a["documents"] if d["kind"] == "party_identity"]
    doc = next((d for d in docs if d["document_id"] == data.document_id), None)
    if not doc:
        raise HTTPException(422, "Cite a party identity receipt from this application.")
    if any(d["sha256"] == doc["sha256"] and d.get("party_subject_id") not in (None, data.subject_id) for d in docs):
        raise HTTPException(409, "This evidence is already attributed to another individual.")
    reviewed = a.get("party_identity_reviews", [])
    if any(r["sha256"] == doc["sha256"] and r["subject_name"] != data.subject_name for r in reviewed):
        raise HTTPException(409, "A changed name requires new documentary evidence.")
    current_docs = [d for d in docs if d.get("party_subject_id") == data.subject_id and not d.get("party_superseded")]
    # A newly uploaded copy of a previously superseded receipt is historical
    # evidence, even when it now has a later upload date.
    historical_copy = (any(r["sha256"] == doc["sha256"] for r in reviewed) and current_docs and
                       current_docs[-1]["sha256"] != doc["sha256"])
    superseded = bool(doc.get("party_superseded") or historical_copy or
                      any(d in current_docs for d in docs[docs.index(doc) + 1:]))
    if superseded and doc.get("party_subject_id"):
        raise HTTPException(409, "Review the latest receipt for this individual.")
    day = date.fromisoformat(assurance.review_day(a))
    if data.verified_on > day or data.expires_on < data.verified_on:
        raise HTTPException(422, "Check the verification date and receipt expiry against the review date.")
    previous = next((r for r in reversed(reviewed) if r["sha256"] == doc["sha256"]), None)
    if previous and (previous["verified_on"] != data.verified_on.isoformat() or
                     previous["expires_on"] != data.expires_on.isoformat()):
        raise HTTPException(409, "Updated receipt dates require a new exhibit.")
    if previous and previous["outcome"] != "verified" and data.outcome == "verified" and not superseded:
        raise HTTPException(409, "Resolving an unsuccessful identity review requires a new exhibit.")
    doc["party_subject_id"] = data.subject_id
    doc["party_superseded"] = superseded
    # Analysts may attribute previously unassigned uploads out of order.
    # An earlier upload stays in the audit trail without replacing a newer review.
    rec = {**data.model_dump(mode="json", exclude={"expected_version"}), "sha256": doc["sha256"],
           "at": now(), "superseded": superseded}
    a.setdefault("party_identity_reviews", []).append(rec)
    action = "party_identity_prior_receipt" if superseded else "party_identity_" + data.outcome
    workflow.event(a, data.actor, action, data.subject_name + ". " + data.note, data.document_id)


def seed_demo(db, a, case):
    if not assurance.demo(a) or a.get("party_identity_reviews"):
        return
    subjects = roster(case, a)
    james = next((e for e in case["entities"] if e["entity_id"] == "ent_james_chen"), None)
    pending = []
    if james and not any(s["subject_id"] == "entity:ent_james_chen" for s in subjects):
        pending.append({"subject_id": "entity:ent_james_chen", "name": james["name"]})
    for s in [*subjects, *pending]:
        day = date.fromisoformat(a["as_of"])
        expiry = day + timedelta(days=365)
        raw = (f"Synthetic identity verification receipt\nPerson: {s['name']}\nCase subject: {s['subject_id']}\n"
               f"Mock document review: {day}\nReceipt valid through: {expiry}\n"
               "Fictional training exhibit. No external identity check performed.\n")
        ident = workflow.attach(db, a, s["name"] + " - synthetic receipt.txt", raw.encode(),
                                "party_identity", "demo-intake", "synthetic_fixture")
        a["documents"][-1]["party_subject_id"] = s["subject_id"]
        if s in subjects:
            record(case, a, Attestation(actor="demo-analyst", note="Reviewed the illustrated identity receipt.",
                   subject_id=s["subject_id"], subject_name=s["name"], document_id=ident,
                   expected_version=a["version"], verified_on=day, expires_on=expiry, method="document_review",
                   outcome="verified", source="Synthetic verification receipt"))


def checked_application(db, application_id):
    a = workflow.read(db, application_id)
    if not assurance.enhanced(a):
        raise HTTPException(409, "Select an application using the corporate CDD policy.")
    return a


@router.get(BASE, response_model=PartyDetail)
def get_identities(application_id: str, request: Request):
    store = request.app.state.store
    with store.connection() as db:
        a = checked_application(db, application_id)
        return detail(store.read(db, a["ownership_case_id"]), a)


@router.post(BASE, response_model=PartyDetail)
def submit(application_id: str, data: Attestation, request: Request):
    store = request.app.state.store
    with store.connection(True) as db:
        a = checked_application(db, application_id)
        if a["version"] != data.expected_version:
            raise HTTPException(409, "Refresh the application before recording a party review.")
        case = store.read(db, a["ownership_case_id"])
        record(case, a, data)
        a["version"] += 1
        workflow.save(db, a)
        return detail(case, a)
