"""Date selection and document-index helpers shared by the deterministic checks."""
from calendar import monthrange
from collections import defaultdict
from datetime import date
import json
import re


def cutoff(snapshot):
    if snapshot in ("all", "current", None):
        return date.max
    match = re.match(r"^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?(?:\s|$)", snapshot)
    if not match:
        raise ValueError("Invalid as-of date or snapshot label")
    year, month, day = match.groups()
    y, m = int(year), int(month or 12)
    return date(y, m, int(day) if day else monthrange(y, m)[1])


def evidence_index(case):
    return {(doc["doc_id"], page["page_id"], box["bbox_id"]): box for doc in case["documents"]
            for page in doc["pages"] for box in page["bboxes"]
            if box["page_id"] == page["page_id"] and box["doc_id"] == doc["doc_id"]
            and box["page_number"] == page["page_number"]}


def refs(edge, boxes):
    for ref in edge.get("evidence_refs", []):
        box = boxes.get((ref["doc_id"], ref["page_id"], ref["bbox_id"]))
        if not box:
            continue
        coords = box["bbox"]
        if (len(coords) == 4 and 0 <= coords[0] < coords[2] <= 1 and 0 <= coords[1] < coords[3] <= 1
                and box["page_number"] == ref["page_number"] and coords == ref["bbox"]):
            yield box


def select_snapshot(case):
    edges = case["edges"]
    if not edges:
        return [], []
    end = cutoff(case["active_snapshot"])
    docs = {d["doc_id"]: d for d in case["documents"]}
    dates = {e["edge_id"]: date.fromisoformat(e["effective_date"]) for e in edges}
    # Full registers replace the preceding version of that target/share class.
    # A later transfer amendment can add a holder without replacing all rows.
    registers = defaultdict(list)
    previous = next((c.get("formula") for c in case["verifier_checks"] if c["check_id"] == "temporal"), None)
    deferred_prefix = "Rows awaiting their effective dates: "
    previously_deferred = set(json.loads(previous[len(deferred_prefix):])) if previous and previous.startswith(deferred_prefix) else set()
    for e in edges:
        refs_ = e.get("evidence_refs", [])
        day = dates[e["edge_id"]]
        if any(docs.get(r["doc_id"], {}).get("doc_type") in
                              ("articles_of_incorporation", "cap_table_schedule", "registry_extract",
                               "sec_13d_filing") for r in refs_):
            registers[e["target_id"], e["share_class"]].append((day, e["edge_id"]))
    active = []
    deferred = []
    for e in edges:
        eid = e["edge_id"]
        day = dates[eid]
        replacement = dates.get(e.get("superseded_by_edge_id"))
        replaced = replacement is not None and replacement <= end
        has_successor = replacement is not None
        for ref in e.get("evidence_refs", []):
            successor = docs.get(docs.get(ref["doc_id"], {}).get("superseded_by"))
            if successor:
                has_successor = True
                replaced |= date.fromisoformat(successor["filing_date"]) <= end
        later = registers.get((e["target_id"], e["share_class"]), [])
        has_successor |= any(d > day for d, _ in later)
        replaced |= any(day < d <= end for d, _ in later)
        if not e["is_active"] and e["status"] != "superseded":
            continue
        if e["status"] == "superseded" and not has_successor and eid not in previously_deferred:
            e["is_active"] = False
            continue
        e["is_active"] = day <= end and not replaced
        if day > end:
            deferred.append(eid)
        if not e["is_active"]:
            e["status"] = "superseded"
        else:
            if e["status"] == "superseded":
                e["status"] = "verified"
            active.append(e)
    return active, sorted(deferred)
