"""Onboarding state and evidence. All mutations use the ownership database transaction."""
import hashlib
import json
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException

from ..services.case_store import canonical, now
from .authority import assess_letter
from .ownership import ownership_check
from . import assurance, monitoring
from .business_profile import profile_for


FIXTURES = Path(__file__).resolve().parents[2] / "fixtures" / "onboarding"
KINDS = {"registry_extract": "registration", "identity_record": "identity",
         "purpose_statement": "purpose", "authorization_letter": "authority"}
SEED_ID = "KYB-MERIDIAN-001"


def event(a, actor, action, note, reference=None, assessment=None):
    entry = dict(at=now(), actor=actor, action=action, note=note, reference=reference)
    if assessment is not None:
        entry["assessment"] = assessment
    a["events"].append(entry)


def pending(code, refs=()):
    return dict(status="needs_evidence", reason_codes=[code], evidence_refs=list(refs))


def make_application(store, db, data, application_id):
    linked = store.read(db, data["ownership_case_id"])
    target = next(e for e in linked["entities"] if e["entity_id"] == linked["target_entity_id"])
    if target.get("registry_id") and target["registry_id"] != data["company_id"]:
        raise HTTPException(422, "company_id does not match the ownership target's registry ID.")
    jurisdiction = (target.get("jurisdiction") or "").strip()
    known = {"delaware, usa":"US-DE", "united kingdom":"GB", "taiwan":"TW"}.get(jurisdiction.casefold())
    if len(jurisdiction) == 2 and jurisdiction.isalpha():
        known = jurisdiction.upper()
    supplied = data.get("registry_jurisdiction")
    if known and supplied and supplied != known:
        raise HTTPException(422, "Registration jurisdiction conflicts with the linked target.")
    # An onboarding case uses the latest filing in the supplied ownership packet.
    # Switching the investigation UI to an older view cannot redefine intake.
    snapshot = max(linked["available_snapshots"], default=linked["active_snapshot"])
    if any(e["effective_date"] > data["as_of"] for e in linked["edges"]):
        raise HTTPException(422, "This intake date predates the latest ownership packet. Supply an as-of packet.")
    a = {**data, "registry_jurisdiction":known or supplied, "company_name": linked["target_company"], "application_id": application_id,
         "version": 1, "expected_snapshot": snapshot, "documents": [], "requests": [],
         "decisions": [], "events": [], "local_checks": {k:pending("missing_document") for k in KINDS.values()}}
    event(a, a.pop("actor"), "intake", "Created corporate onboarding application.", linked["case_id"])
    return a


def read(db, application_id):
    row = db.execute("SELECT payload FROM onboarding_cases WHERE id=?", (application_id,)).fetchone()
    if row is None:
        raise KeyError(application_id)
    return json.loads(row[0])


def save(db, a):
    db.execute("INSERT INTO onboarding_cases VALUES (?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
               (a["application_id"], canonical(a)))


def view(store, db, a):
    case = store.read(db, a["ownership_case_id"])
    ownership = ownership_check(case, a["expected_snapshot"])
    checks = {**a["local_checks"], "ownership": ownership}
    if checks["authority"]["status"] == "passed":
        fields = checks["authority"].get("fields", {})
        day = assurance.review_day(a)
        if not fields.get("valid_from", "") <= day <= fields.get("valid_to", ""):
            checks["authority"] = {**checks["authority"], "status":"needs_evidence", "reason_codes":["letter_expired"]}
    if assurance.enhanced(a):
        from .party_identity import gate
        checks["identity"] = assurance.combine_identity(checks["identity"], gate(case, a))
        checks.update(assurance.gates(store, db, a, case))
    blockers = [k for k, v in checks.items() if v["status"] != "passed"]
    if not assurance.enhanced(a) and monitoring.monitor_gate(a):
        blockers.append("monitoring")
    open_requests = [r for r in a["requests"] if r["status"] == "open"]
    state = "awaiting_evidence" if open_requests else "in_review" if blockers else "ready_for_decision"
    if a["decisions"]:
        last = a["decisions"][-1]
        current = (last["application_version"] == a["version"] and
                   last["ownership_fingerprint"] == ownership["fingerprint"])
        if last["action"] == "approve" and blockers:
            current = False
        state = {"approve":"approved","reject":"rejected","escalate":"escalated"}[last["action"]] if current else "needs_reassessment"
    actions = []
    actions.extend("review_" + key for key in blockers if key in assurance.CONTROLS)
    if "ownership" in blockers:
        actions.append("review_linked_ownership_case")
    for kind, key in KINDS.items():
        if key in blockers:
            if key == "identity" and a["local_checks"]["identity"]["status"] == "passed":
                actions.append("verify_required_party_identities")
                continue
            actions.append("review_" + kind if checks[key]["status"] == "needs_review" else "obtain_" + kind)
    if not blockers and not open_requests and state not in ("approved","rejected","escalated"):
        actions.append("record_manual_decision")
    mode = ("demo" if assurance.demo(a) else "live") if assurance.enhanced(a) else "legacy"
    return {**a, "business_profile":profile_for(a), "source_mode": mode, "state":state, "checks":checks, "blockers":blockers,
            "next_actions":actions, "ownership_fingerprint":ownership["fingerprint"]}


def mutate(store, application_id, expected, fn):
    with store.connection(True) as db:
        a = read(db, application_id)
        if a["version"] != expected:
            raise HTTPException(409, "Application changed. Refresh its detail before retrying.")
        fn(db, a)
        a["version"] += 1
        save(db, a)
        return view(store, db, a)


def attach(db, a, filename, raw, kind, actor, source, request_id=None):
    opened = next((r for r in a["requests"] if r["status"]=="open" and r["kind"]==kind), None)
    if request_id and (not opened or request_id != opened["request_id"]):
        raise HTTPException(409, "Reply does not match an open request of this kind.")
    docid = uuid4().hex
    digest = hashlib.sha256(raw).hexdigest()
    doc = dict(document_id=docid, kind=kind, filename=filename, sha256=digest, size=len(raw), source=source,
               received_at=now(), download_url=f"/api/v1/onboarding/applications/{a['application_id']}/documents/{docid}")
    db.execute("INSERT OR IGNORE INTO onboarding_files VALUES (?,?)", (digest, raw))
    a["documents"].append(doc)
    if kind not in KINDS:
        event(a, actor, "supporting_evidence_received", filename, docid)
        return docid
    if kind=="authorization_letter":
        result = assess_letter(raw, filename, company_id=a["company_id"], signer_id=a["signer_id"], as_of=assurance.review_day(a))
        check = {k:result[k] for k in ("status", "reason_codes", "findings", "fields")}
        check["evidence_refs"] = [docid]
    else:
        check = dict(status="needs_review", reason_codes=["analyst_verification_required"], evidence_refs=[docid])
    a["local_checks"][KINDS[kind]] = check
    event(a, actor, "document_received", filename, docid, check)
    if opened:
        opened["replies"].append(docid)
        if check["status"]=="passed":
            fulfill(a, opened, docid, actor)
    return docid


def fulfill(a, request, docid, actor):
    request.update(status="fulfilled", fulfilled_by=docid)
    event(a, actor, "request_fulfilled", request["kind"], request["request_id"])


def open_request(a, kind, note, actor):
    if a["local_checks"][KINDS[kind]]["status"] == "passed":
        raise HTTPException(409, "This check is already satisfied.")
    if any(r["kind"] == kind and r["status"] == "open" for r in a["requests"]):
        raise HTTPException(409, "An open request already exists for this evidence.")
    ref = uuid4().hex
    a["requests"].append(dict(request_id=ref, kind=kind, note=note, actor=actor,
                              status="open", created_at=now(), replies=[], fulfilled_by=None))
    event(a, actor, "request_created", note, ref)
    return ref


def attest(a, kind, docid, outcome, actor, note):
    latest = next((d for d in reversed(a["documents"]) if d["kind"]==kind), None)
    if latest is None or latest["document_id"] != docid:
        raise HTTPException(409, "Verify the latest document of the requested kind.")
    passed = outcome == "confirmed"
    a["local_checks"][KINDS[kind]] = dict(status="passed" if passed else "needs_evidence",
        reason_codes=["analyst_confirmed" if passed else "analyst_inconclusive"], evidence_refs=[docid],
        fields={"reviewer": actor, "note": note})
    event(a, actor, "manual_check_" + outcome, note, docid, a["local_checks"][KINDS[kind]])
    opened = next((r for r in a["requests"] if r["status"]=="open" and r["kind"]==kind), None)
    if passed and opened:
        fulfill(a, opened, docid, actor)


def initialize(store):
    with store.connection(True) as db:
        db.execute("CREATE TABLE IF NOT EXISTS onboarding_cases (id TEXT PRIMARY KEY, payload BLOB NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS onboarding_files (sha256 TEXT PRIMARY KEY, content BLOB NOT NULL)")
        for seed_id in (SEED_ID, assurance.DEMO_ID):
            if not db.execute("SELECT 1 FROM onboarding_cases WHERE id=?", (seed_id,)).fetchone():
                _seed(store, db, seed_id)


def _seed(store, db, seed_id):
    a = make_application(store, db, dict(ownership_case_id="MERIDIAN-2024-001",company_id="DE-7721904",
        representative_name="Avery Morgan",signer_id="PERSON-014",as_of="2024-10-15",
        business_purpose="Collect commercial freight invoice payments.",actor="demo-intake"), seed_id)
    exhibits = {
        "registry_extract":"Synthetic registry extract\nMeridian Global Logistics Holdings LLC\nRegistry: DE-7721904\nStatus: active\n",
        "identity_record":"Synthetic identity review\nRepresentative: Avery Morgan\nReference: PERSON-014\n",
        "purpose_statement":"Synthetic onboarding statement\nPurpose: collect commercial freight invoice payments.\n",
    }
    for kind, content in exhibits.items():
        docid = attach(db, a, kind+".txt", content.encode(), kind, "demo-intake", "synthetic_fixture")
        attest(a, kind, docid, "confirmed", "demo-analyst", "Illustrative prior manual review of this synthetic exhibit.")
    attach(db, a, "expired.txt", (FIXTURES/"expired.txt").read_bytes(), "authorization_letter", "demo-intake", "synthetic_fixture")
    if seed_id == assurance.DEMO_ID:
        from .party_identity import seed_demo
        a["policy"] = assurance.POLICY
        a["business_profile"] = profile_for(a)
        seed_demo(db, a, store.read(db, a["ownership_case_id"]))
        for kind, note in {
            "screening_evidence": "Simulated identity comparison. Meridian shareholder James Chen: born 1986, Canadian passport. Fictional watchlist alias: born 1971, associated with Singapore. Review the two source records together.",
            "risk_memo": "Synthetic analyst research across the attached ownership roster and representative. Illustrative PEP and adverse media review: no identified records; freight receipts expected. Cross-border freight exposure requires analyst assessment.",
            "edd_memo": "Synthetic enhanced review. Funds: freight invoices reconciled to twelve months of receipts. Wealth: accumulated operating profits evidenced by illustrative audited accounts. Confirm against the stated activity.",
        }.items():
            attach(db, a, kind+".txt", note.encode(), kind, "demo-intake", "synthetic_fixture")
    save(db, a)
