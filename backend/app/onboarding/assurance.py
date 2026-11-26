"""Case-bound CDD evidence and approval gates, shared by routes and the investigation worker."""
import hashlib
import json
from datetime import datetime, timedelta, timezone

from ..services.case_store import canonical, now
from . import monitoring, ofac_ownership, registry_check, sanctions

POLICY = "corporate_cdd_v2"
DEMO_ID = "KYB-MERIDIAN-CDD"
CONTROLS = ("external_registry", "sanctions", "customer_risk", "monitoring")
DIRECTIONS = {
    "external_registry": "核对企业登记号与独立来源，保存 GLEIF 记录或人工查册凭证。",
    "sanctions": "核对名单来源、受筛主体及候选身份；逐条记录区分身份的依据。",
    "customer_risk": "核对 PEP、负面信息及业务敞口；高风险须完成强化尽调并设置高频复审。",
    "monitoring": "在复审队列核对变化事件或到期事项，引用材料并记录处置。",
}


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def enhanced(a):
    return a.get("policy") == POLICY


def demo(a):
    return a["application_id"] == DEMO_ID


def review_day(a):
    return now()[:10] if enhanced(a) and not demo(a) else a["as_of"]


def subjects(case, a):
    # Include intermediaries and minority holders on active paths to the target.
    target = case["target_entity_id"]
    upstream = {target}
    while True:
        linked = {e["source_id"] for e in case["edges"] if e["is_active"] and
                  e["pct"] > 0 and e["target_id"] in upstream}
        if linked <= upstream:
            break
        upstream.update(linked)
    roles = {u["entity_id"]: ("ubo" if u["is_ubo"] else "controller") for u in case["ubos"]
             if u["is_ubo"] or u.get("is_control_prong")}
    rows = [{"subject_id": "representative:" + a["signer_id"], "role": "representative",
             "name": a["representative_name"]}]
    for e in case["entities"]:
        key = e["entity_id"]
        if key in upstream or key in roles:
            rows.append({"subject_id": "entity:" + key, "name": e["name"],
                         "role": "company" if key == target else roles.get(key, e["kind"])})
    return sorted(rows, key=lambda r: r["subject_id"])


def source(db):
    row = db.execute("SELECT value FROM config WHERE key='current_ofac_sdn'").fetchone()
    return json.loads(row[0]) if row else {}


def trigger_key(a, kind):
    return [e["alert_id"] for e in a.get("monitoring_record", {}).get("alerts", []) if e["kind"] == kind]


def scan_key(db, a, people):
    published = {} if demo(a) else source(db)
    return digest([people, trigger_key(a, "screening_change"), published.get("sha256"),
                   published.get("retrieved_at"), "fixture" if demo(a) else "live"])


def run_screen(store, db, a, people):
    from . import workflow
    record = a.setdefault("assurance_record", {})
    current = source(db)
    path = store.root / current.get("file", "ofac-not-loaded.json")
    result = sanctions.screen_subjects(people, mode="demo" if demo(a) else "live", cache_path=path)
    key = scan_key(db, a, people)
    disposition_key = digest([people, trigger_key(a, "screening_change"), result["provenance"].get("sha256")])
    old = record.get("screening", {})
    # A new publication or a new subject set requires fresh dispositions.
    keep = old.get("disposition_key") == disposition_key
    record["screening"] = {"key": key, "result": result, "disposition_key":disposition_key,
                           "dispositions": old.get("dispositions", []) if keep else []}
    workflow.event(a, "VeriUBO Agent", "subjects_screened", result["status"], key)


def save_registry(a, record):
    a.setdefault("assurance_record", {})["registry"] = dict(record=record, triggers=trigger_key(a, "registry_change"))


def registry_result(a):
    entry = a.get("assurance_record", {}).get("registry", {})
    rec = entry.get("record", {})
    if not rec:
        return {"status": "needs_evidence", "reason_codes": ["independent_registry_required"]}
    if rec.get("source") == "analyst_registry_extract":
        result = dict(rec)
        if result["as_of"] != (a["as_of"] if demo(a) else now()[:10]):
            result.update(status="needs_review", reason_codes=["registry_attestation_outdated"])
    else:
        result = registry_check.assess(rec, a["company_name"], a["company_id"], a["as_of"] if demo(a) else now()[:10])
        expected = a.get("registry_jurisdiction")
        if result["status"] == "passed" and (not expected or expected != result.get("jurisdiction")):
            result.update(status="needs_review", reason_codes=["registry_jurisdiction_unconfirmed"])
    if entry.get("triggers") != trigger_key(a, "registry_change"):
        result.update(status="needs_review", reason_codes=["registry_change_requires_lookup"])
    return result


def pack(status, reasons=(), refs=(), **fields):
    return {"status": status, "reason_codes": list(reasons), "evidence_refs": list(filter(None, refs)),
            "fields": {k: str(v) for k, v in fields.items() if v is not None}}


def combine_identity(basic, parties):
    # Preserve the representative's original attestation and add every currently required person.
    unresolved = [block for block in (basic, parties) if block["status"] != "passed"]
    return {**basic, "status":unresolved[0]["status"] if unresolved else "passed",
            "reason_codes":list(dict.fromkeys(code for block in unresolved for code in block["reason_codes"])),
            "evidence_refs":list(dict.fromkeys(basic["evidence_refs"] + parties["evidence_refs"])),
            "fields":{**basic.get("fields", {}), **parties.get("fields", {})}}


def risk_key(a, people):
    return digest([people, a["business_purpose"], trigger_key(a, "ownership_change"),
                   [(d["kind"], d["document_id"]) for d in a["documents"] if d["kind"] in {"purpose_statement","risk_memo"}]])


def screening_freshness(db, a, people, scan):
    result = scan.get("result", {})
    if scan.get("key") != scan_key(db, a, people) or result.get("status") not in {"clear", "needs_review"}:
        return ["screening_required_or_unavailable"]
    if not demo(a):
        try:
            checked = datetime.fromisoformat(result["provenance"]["retrieved_at"].replace("Z", "+00:00"))
            age = datetime.now(timezone.utc) - checked
        except (AttributeError, KeyError, TypeError, ValueError):
            return ["screening_required_or_unavailable"]
        if age < timedelta(0) or age > timedelta(hours=24):
            return ["screening_source_expired"]
    return []


def ofac_aggregation(db, a, case, *, freshness=None):
    scan = a.get("assurance_record", {}).get("screening", {})
    if freshness is None:
        freshness = screening_freshness(db, a, subjects(case, a), scan)
    if freshness:
        return ofac_ownership.empty(case, "screening_required")
    if case["active_snapshot"] != a["expected_snapshot"]:
        return ofac_ownership.empty(case, "ownership_unavailable")
    current_pairs = {(row["subject_id"], hit["candidate_id"]) for row in scan["result"]["subjects"]
                     for hit in row["candidates"]}
    confirmed = {d["subject_id"].removeprefix("entity:") for d in scan.get("dispositions", [])
                 if d["outcome"] == "confirmed_match" and d["subject_id"].startswith("entity:")
                 and (d["subject_id"], d["candidate_id"]) in current_pairs}
    return ofac_ownership.evaluate(case, confirmed)


def gates(store, db, a, case=None):
    case = case or store.read(db, a["ownership_case_id"])
    people = subjects(case, a)
    evidence = a.get("assurance_record", {})
    reg = registry_result(a)
    registry = pack(reg["status"], reg["reason_codes"], [reg.get("evidence_url"), reg.get("document_id"),
                    "synthetic:meridian-registry" if reg.get("source") == "synthetic_fixture" else None],
                    source=reg.get("source"), legal_name=reg.get("legal_name"))

    scan = evidence.get("screening", {})
    result = scan.get("result", {})
    prov = result.get("provenance", {})
    reasons = screening_freshness(db, a, people, scan)
    aggregate = ofac_aggregation(db, a, case, freshness=reasons)
    if aggregate["triggered"]:
        reasons.append("ofac_50_percent_rule_triggered")
    elif aggregate["status"] == "ownership_unavailable":
        reasons.append("ofac_ownership_review_required")
    dispositions = {(d["subject_id"], d["candidate_id"]): d for d in scan.get("dispositions", [])}
    for row in result.get("subjects", []):
        for hit in row["candidates"]:
            disposition = dispositions.get((row["subject_id"], hit["candidate_id"]), {})
            if disposition.get("outcome") != "false_positive":
                reasons.append("confirmed_sanctions_match" if disposition else "unresolved_name_match")
    screening = pack("needs_review" if reasons else "passed", sorted(set(reasons)),
                     [prov.get("sha256"), *(d["document_id"] for d in dispositions.values())],
                     source=prov.get("source"), screened=len(result.get("subjects", [])), mode=result.get("mode"))

    risk = evidence.get("risk", {})
    edd = evidence.get("edd", {})
    reasons = []
    if risk.get("key") != risk_key(a, people):
        reasons.append("current_risk_assessment_required")
    if "unknown" in (risk.get("pep"), risk.get("adverse_media")):
        reasons.append("risk_research_inconclusive")
    if risk.get("tier") == "standard" and monitoring.risk_tier(a) == "low":
        reasons.append("monitoring_below_assessed_risk")
    if risk.get("tier") == "high":
        latest_edd = next((d["document_id"] for d in reversed(a["documents"]) if d["kind"] == "edd_memo"), None)
        if not edd or edd["risk_ref"] != risk.get("assessment_id") or edd["document_id"] != latest_edd:
            reasons.append("enhanced_due_diligence_required")
        if monitoring.risk_tier(a) != "high":
            reasons.append("high_frequency_review_required")
    risk_check = pack("needs_review" if reasons else "passed", reasons,
                      [risk.get("document_id"), edd.get("document_id")], risk_tier=risk.get("tier"),
                      pep=risk.get("pep"), adverse_media=risk.get("adverse_media"))
    monitor = monitoring.detail(a)
    alerts = [e["alert_id"] for e in monitor["alerts"] if e["status"] == "open"]
    mon = pack("needs_review" if monitor["blocked"] else "passed",
               ["monitoring_items_due"] if monitor["blocked"] else [], [*alerts, monitor["periodic_target_id"]],
               risk_tier=monitor["risk_tier"], next_review_on=monitor["next_review_on"])
    return dict(external_registry=registry, sanctions=screening, customer_risk=risk_check, monitoring=mon)
