from copy import deepcopy

import pytest

from app.onboarding.ownership import ownership_check
from test_verifier import fixture
from ubo_verifier import apply_review, recompute


@pytest.fixture(scope="module")
def cleared():
    return recompute(fixture("HELIOS"))


def evaluate(case, required=None):
    return ownership_check(case, case["active_snapshot"] if required is None else required)


def test_cleared_case_cites_document_rows(cleared):
    result = evaluate(cleared)
    assert result["status"] == "passed"
    assert result["reason_codes"] == []
    assert result["case_id"] == cleared["case_id"]
    assert result["snapshot"] == cleared["active_snapshot"]
    assert len(result["fingerprint"]) == 64
    assert result["evidence_refs"] == sorted({
        "/".join((ref["doc_id"], ref["page_id"], ref["bbox_id"]))
        for edge in cleared["edges"] if edge["is_active"] for ref in edge["evidence_refs"]
    })


def test_historical_clearance_cannot_substitute_for_intake_snapshot():
    case = recompute(fixture("MERIDIAN"))
    past = recompute({**case, "active_snapshot": "2021-03-14"})
    assert past["decision"] == "auto_cleared"
    result = evaluate(past, case["active_snapshot"])
    assert result["status"] == "needs_review"
    assert "snapshot_mismatch" in result["reason_codes"]


@pytest.mark.parametrize("changed", ["decision", "open_review", "checks", "warning", "edges",
                                     "edge_status", "ubos", "evidence", "stale_evidence"])
def test_incomplete_or_conflicting_clearance_needs_review(cleared, changed):
    case = deepcopy(cleared)
    if changed == "decision":
        case["decision"] = "surgical_review"
    elif changed == "open_review":
        case["hitl_queue"].append({"item_id": "later", "status": "open"})
    elif changed == "checks":
        case["verifier_checks"].pop()
    elif changed == "warning":
        case["verifier_checks"][0]["status"] = "warning"
    elif changed == "edges":
        case["edges"] = []
    elif changed == "edge_status":
        case["edges"][0]["status"] = "needs_review"
    elif changed == "ubos":
        case["ubos"] = []
    elif changed == "evidence":
        case["edges"][0]["evidence_refs"] = []
    else:
        case["edges"][0]["pct"] += 1
    result = evaluate(case)
    assert result["status"] == "needs_review"
    assert result["reason_codes"]
    assert result["fingerprint"] != evaluate(cleared)["fingerprint"]


def test_fingerprint_ignores_telemetry_and_unrelated_inspection(cleared):
    inspected = deepcopy(cleared)
    inspected["agent_trace"][0]["latency_ms"] += 1
    inspected["crops"].append({"doc_id": "other", "page_id": "extra", "crop_id": "manual"})
    assert evaluate(inspected) == evaluate(cleared)


def test_reviewed_digit_evidence_changes_the_fingerprint():
    case = recompute(fixture("CRESTVIEW"))
    item = next(i for i in case["hitl_queue"] if i["status"] == "open")
    reviewed = apply_review(case, {"item_id": item["item_id"], "action": "accept_reinspection"})
    accepted = evaluate(reviewed)
    assert accepted["status"] == "passed"
    crop = next(c for c in reviewed["crops"] if c["crop_id"] == item["linked_crop_id"])
    crop["reinspected_text"] = "99.99%"
    changed = evaluate(reviewed)
    assert changed["status"] == "needs_review"
    assert changed["fingerprint"] != accepted["fingerprint"]


@pytest.mark.parametrize("changed", ["threshold", "review", "source"])
def test_fingerprint_tracks_changes_even_when_clearance_still_passes(cleared, changed):
    case = deepcopy(cleared)
    if changed == "threshold":
        case["ubo_threshold_pct"] = 10
        case = recompute(case)
    elif changed == "review":
        case["hitl_queue"].append({
            "item_id": "checked", "kind": "low_confidence_numeric", "status": "resolved",
            "resolution_applied": {"action": "accept_reinspection", "note": "Confirmed the filing"},
        })
    else:
        case["documents"][0]["sha256_short"] = "aaaaaaaaaaaa"
    result = evaluate(case)
    assert result["status"] == "passed"
    assert result["fingerprint"] != evaluate(cleared)["fingerprint"]
