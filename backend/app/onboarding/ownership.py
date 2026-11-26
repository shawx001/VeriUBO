"""Evaluate the persisted ownership case against the snapshot pinned at intake."""
from hashlib import sha256

from app.services.case_store import canonical
from ubo_verifier import recompute
from ubo_verifier.graph_models import evidence_index, refs
from ubo_verifier.invariants import crop_for


REQUIRED_CHECKS = {"conservation", "temporal", "denominator", "identity", "grounding",
                   "anti_fabrication", "leontief"}
CASE_FIELDS = ("case_id", "active_snapshot", "target_company", "target_entity_id", "jurisdiction",
               "ubo_threshold_pct", "max_mismerge_rate", "conformal_tau", "decision", "entities",
               "edges", "documents", "hitl_queue", "verifier_checks", "ubos")


def ownership_check(case: dict, expected_snapshot: str) -> dict:
    snapshot = case.get("active_snapshot") or ""
    reasons = set()
    evidence = set()
    material = {field: case.get(field) for field in CASE_FIELDS}
    material.update(required_snapshot=expected_snapshot, used_crops=[])
    if not expected_snapshot or expected_snapshot != snapshot:
        reasons.add("snapshot_mismatch")
    if case.get("decision") != "auto_cleared":
        reasons.add("ownership_not_cleared")

    try:
        if not case["case_id"] or not case["target_entity_id"]:
            reasons.add("ownership_record_incomplete")
        reviews = case["hitl_queue"]
        if any(item.get("status") != "resolved" or not item.get("resolution_applied")
               or item["resolution_applied"].get("action") == "escalate_senior" for item in reviews):
            reasons.add("ownership_review_outstanding")
        checks = case["verifier_checks"]
        if (not REQUIRED_CHECKS.issubset(c.get("check_id") for c in checks)
                or any(c.get("status") != "pass" for c in checks)):
            reasons.add("ownership_integrity_checks")

        active = [edge for edge in case["edges"] if edge["is_active"] is True]
        if not any(edge["target_id"] == case["target_entity_id"] and edge["pct"] > 0 for edge in active):
            reasons.add("no_active_ownership")
        if not any(person["kind"] == "natural_person" and person["total_effective_pct"] > 0
                   for person in case["ubos"]):
            reasons.add("no_identified_owner")
        boxes = evidence_index(case)
        used_crops = {item.get("linked_crop_id") for item in reviews} - {None}
        for edge in active:
            if edge.get("status") not in {"verified", "active_zoom_resolved"}:
                reasons.add("ownership_edge_unverified")
            anchors = list(refs(edge, boxes))
            if not anchors or len(anchors) != len(edge["evidence_refs"]):
                reasons.add("ownership_evidence_missing")
            for box in anchors:
                evidence.add("/".join((box["doc_id"], box["page_id"], box["bbox_id"])))
                crop = crop_for(box, case["crops"])
                if crop:
                    used_crops.add(crop["crop_id"])
        material["used_crops"] = [
            {key: value for key, value in crop.items() if key not in {"image_base64", "image_url"}}
            for crop in case["crops"] if crop["crop_id"] in used_crops
        ]
        if not reasons:
            # Crop inspections can be persisted independently of a verifier run.
            # Re-evaluate the source rows before accepting cached outcomes.
            fresh = recompute(case)
            if (fresh["decision"] != "auto_cleared" or fresh["ubos"] != case["ubos"]
                    or any(c["status"] != "pass" for c in fresh["verifier_checks"])):
                reasons.add("ownership_verification_changed")
    except (KeyError, TypeError, ValueError, AttributeError, IndexError):
        reasons.add("ownership_record_incomplete")

    return {
        "status": "needs_review" if reasons else "passed", "reason_codes": sorted(reasons),
        "fingerprint": sha256(canonical(material)).hexdigest(),
        "case_id": case.get("case_id") or "", "snapshot": snapshot,
        "evidence_refs": sorted(evidence),
    }
