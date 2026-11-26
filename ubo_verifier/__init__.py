"""Deterministic review and verification entry points for the workbench."""
from copy import deepcopy
from datetime import datetime, timezone
import json
from math import isfinite

from .conformal import replay_threshold
from .entity_guard import action, homonyms
from .graph_models import evidence_index, refs, select_snapshot
from .invariants import (check, conservation, crop_for, ctc_metrics,
                         denominator_errors, grounded, has_pct)
from .leontief import solve


def numeric_card(edge, kind, reason, crop, existing):
    prior = next((i for i in existing if i["status"] == "open" and i["kind"] == kind
                  and i.get("linked_edge_id") == edge["edge_id"]), None)
    if prior:
        return prior
    actions = []
    if crop and has_pct(crop["reinspected_text"], edge["pct"]):
        actions.append({**action("accept_reinspection", "Confirm reinspected value", "primary"),
                        "override_pct": edge["pct"]})
    actions.append(action("override_value", "Correct the percentage"))
    actions.append(action("escalate_senior", "Escalate to senior reviewer", "danger"))
    item = dict(item_id=f"{kind}-{edge['edge_id']}", kind=kind, severity="high",
                title=f"Review {edge['edge_id']}", summary=reason,
                impact_note="This ownership row requires analyst verification.", status="open",
                linked_edge_id=edge["edge_id"], recommended_actions=actions)
    if crop:
        item["linked_crop_id"] = crop["crop_id"]
    return item


def recompute(case):
    """Return a fresh CaseDetail. Input filings and previous decisions remain auditable."""
    case = deepcopy(case)
    active, deferred = select_snapshot(case)
    entities = {e["entity_id"]: e for e in case["entities"]}
    boxes = evidence_index(case)
    old = case["hitl_queue"]
    resolved = [i for i in old if i["status"] == "resolved"]
    reviews = {i["linked_edge_id"]: i["resolution_applied"]["action"] for i in resolved
               if i.get("linked_edge_id") and i.get("resolution_applied") and i["kind"] != "homonym_entity"}
    case["ubos"], case["cycle_math"], error = solve(case["entities"], active, case["target_entity_id"], case["ubo_threshold_pct"])
    handles = homonyms(case, active, case["ubos"], old)
    collisions = {i[k]["entity_id"] for i in handles for k in ("candidate_a", "candidate_b")}
    row_boxes = {e["edge_id"]: next(refs(e, boxes), None) for e in active}
    crops = {eid: crop_for(box, case["crops"]) for eid, box in row_boxes.items()}
    metrics = {eid: ctc_metrics(c) for eid, c in crops.items()}
    failed_rows, residuals, totals = conservation(active, boxes, metrics)
    bad_denom, denominators = denominator_errors(active, boxes)
    bad_ground = {e["edge_id"] for e in active if not grounded(e, entities.get(e["source_id"]), boxes,
                                                              case["crops"], case["entities"])}
    uncertain = {eid for eid, (_, unclear) in metrics.items() if unclear and
                 reviews.get(eid) not in ("accept_reinspection", "override_value")}
    case["conformal_tau"] = replay_threshold(case["max_mismerge_rate"])
    failed_ids = {e["edge_id"] for e in failed_rows}
    cards = list(handles)
    if not case["edges"]:
        cards.extend(i for i in old if i["status"] == "open" and not i.get("linked_edge_id"))
    for e in active:
        eid = e["edge_id"]
        entropy, _ = metrics[eid]
        identity = e["source_id"] in collisions
        confirmed = reviews.get(eid) in ("accept_reinspection", "override_value")
        risk = max(1-e["confidence"], 0.5 * entropy, 0.8 if identity else 0, min(1.0, residuals[eid]))
        if confirmed:
            risk = min(1.0, residuals[eid])
        e["risk_score"] = round(risk, 8)
        bad = eid in bad_ground or eid in bad_denom
        reason = ""
        if bad:
            reason = "The active row lacks matching source evidence or uses the wrong issued denominator."
        elif eid in uncertain:
            reason = "ABSTAIN_FOR_REVIEW: the numeric CTC margin at 300 DPI is below 0.20."
        elif eid in failed_ids:
            reason = "The register does not reconcile. Check the least certain numeric cell."
        elif risk > case["conformal_tau"] and not identity:
            reason = "Edge risk exceeds the synthetic replay calibration threshold."
        if bad or identity:
            e["status"] = "conflict"
        elif reason:
            e["status"] = "needs_review"
        else:
            e["status"] = "active_zoom_resolved" if crops[eid] and not confirmed else "verified"
        if reason and not identity:
            kind = "denominator_ambiguity" if eid in bad_denom else "low_confidence_numeric"
            card = numeric_card(e, kind, reason, crops[eid], old)
            # A new, unresolved discrepancy may follow a completed review.
            while any(i["item_id"] == card["item_id"] for i in resolved):
                card["item_id"] += "-followup"
            cards.append(card)

    def sample(ids):
        return next((row_boxes[k] for k in sorted(ids) if row_boxes[k]), None)
    excluded = len(case["edges"]) - len(active)
    checks = [
        check("conservation", "conservation", "Equity conservation", "warning" if failed_ids else ("pass" if active else "blocked"), totals, sample(failed_ids)),
        check("temporal", "temporal_superseding", "Effective filing snapshot", "pass",
              f"Snapshot {case['active_snapshot']}: {len(active)} active rows, {excluded} excluded."),
        check("denominator", "denominator_class", "Issued and outstanding denominator", "blocked" if bad_denom else "pass",
              f"Issued share counts: {denominators}. Incorrect rows: {sorted(bad_denom)}." if denominators else "No issued/authorized comparison applies in the supplied filings.", sample(bad_denom)),
        check("identity", "entity_resolution", "Natural-person identity", "warning" if handles else "pass",
              f"{len(handles)} unresolved candidate identity pair(s)."),
        check("grounding", "evidence_grounding", "Ownership evidence grounding", "blocked" if bad_ground or not active else "pass",
              f"{len(active)-len(bad_ground)}/{len(active)} active ownership rows cite matching evidence. Unmatched: {sorted(bad_ground)}.", sample(bad_ground)),
        check("anti_fabrication", "evidence_grounding", "Critical-digit CTC margin", "warning" if uncertain else "pass",
              ("ABSTAIN_FOR_REVIEW: ambiguous 300 DPI numeric evidence on " + ", ".join(sorted(uncertain)))
              if uncertain else "No unreviewed 300 DPI crop has a critical digit margin below 0.20.", sample(uncertain)),
        check("leontief", "cycle_leontief", "Effective ownership propagation", "blocked" if error else "pass",
              error or case["cycle_math"]["explanation"], None),
    ]
    if deferred:
        temporal = next(c for c in checks if c["check_id"] == "temporal")
        temporal["formula"] = "Rows awaiting their effective dates: " + json.dumps(deferred)
    # The contract has no calibration category. Label the replay origin in the
    # risk-gate trace, so exported figures are distinguishable from field data.
    trace = [s for s in case["agent_trace"] if s["tool_name"] != "conformal_risk_gate"]
    trace.append(dict(step_index=max((s["step_index"] for s in trace), default=0)+1, tool_name="conformal_risk_gate",
                      title="CPU risk gate / synthetic replay calibration", latency_ms=0,
                      status="abstained" if cards or error else "ok",
                      summary="Finite-sample accepted-error bound on 5,000 simulated calibration observations.",
                      payload_preview=f"alpha={case['max_mismerge_rate']:.4f}, tau={case['conformal_tau']:.6f}"))
    case["agent_trace"] = trace
    case["verifier_checks"] = checks
    case["hitl_queue"] = resolved + cards
    escalated = any(i.get("resolution_applied", {}).get("action") == "escalate_senior" for i in resolved)
    if error or escalated or bad_ground or bad_denom:
        case["decision"] = "escalated_blocked"
    else:
        case["decision"] = "surgical_review" if cards or failed_ids else "auto_cleared"

    # Synchronize the interactive evidence canvas with each projected row.
    by_id = {e["edge_id"]: e for e in case["edges"]}
    ranks = {"superseded": 0, "verified": 1, "active_zoom_resolved": 2, "needs_review": 3, "conflict": 4}
    for box in boxes.values():
        states = [by_id[k]["status"] for k in box["linked_edge_ids"] if k in by_id]
        if states:
            box["status"] = max(states, key=ranks.get)
    return case


def apply_review(case, payload):
    """Apply exactly one allowed analyst action, then re-evaluate all invariants."""
    case = deepcopy(case)
    item = next((i for i in case["hitl_queue"] if i["item_id"] == payload.get("item_id")), None)
    if not item or item["status"] != "open":
        raise ValueError("Review item does not exist or is already resolved")
    name = payload.get("action")
    option = next((o for o in item["recommended_actions"] if o["action"] == name), None)
    if not option:
        raise ValueError("Unsupported action for this review item")
    if name == "confirm_merge":
        a, b = (item[k]["entity_id"] for k in ("candidate_a", "candidate_b"))
        entities = {e["entity_id"]: e for e in case["entities"]}
        survivor, removed = entities[a], entities[b]
        survivor["aliases"] = sorted(set([*(survivor.get("aliases") or []), removed["name"], *(removed.get("aliases") or [])]))
        if removed.get("is_control_prong"):
            survivor["is_control_prong"] = True
            survivor.setdefault("control_role", removed.get("control_role", "Controller"))
        case["entities"].remove(removed)
        for edge in case["edges"]:
            for endpoint in ("source_id", "target_id"):
                if edge[endpoint] == b:
                    edge[endpoint] = a
    elif name in ("accept_reinspection", "override_value"):
        edge = next((e for e in case["edges"] if e["edge_id"] == item.get("linked_edge_id") and e["is_active"]), None)
        if edge is None:
            raise ValueError("Review item has no active ownership row")
        pct = payload.get("override_pct")
        if pct is None:
            pct = option.get("override_pct")
        if isinstance(pct, bool) or not isinstance(pct, (int, float)) or not isfinite(pct) or not 0 <= pct <= 100:
            raise ValueError("A valid percentage between 0 and 100 is required")
        if name == "accept_reinspection":
            crop = next((c for c in case["crops"] if c["crop_id"] == item.get("linked_crop_id")), None)
            if not crop or not has_pct(crop["reinspected_text"], pct):
                raise ValueError("Accepted percentage is not supported by the linked reinspection")
        edge["pct"] = pct
    elif name not in ("keep_separate", "escalate_senior"):
        raise ValueError("Unknown analyst action")
    resolution = dict(action=name, label=option["label"], timestamp=datetime.now(timezone.utc).isoformat())
    if payload.get("reviewer_note"):
        resolution["note"] = payload["reviewer_note"]
    item.update(status="resolved", resolution_applied=resolution)
    return recompute(case)
