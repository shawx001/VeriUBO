"""Conservative natural-person identity matching and analyst review cards."""
from itertools import combinations
import re
import unicodedata


def words(name):
    normalized = unicodedata.normalize("NFKD", name).casefold()
    return re.findall(r"[^\W_]+", "".join(c for c in normalized if not unicodedata.combining(c)))


def collision(a, b):
    left, right = words(a["name"]), words(b["name"])
    if min(len(left), len(right)) < 2 or left[-1] != right[-1] or left[0][0] != right[0][0]:
        return False
    for attr in ("jurisdiction", "address", "dob", "passport", "registry_id"):
        if a.get(attr) and b.get(attr) and a[attr].casefold() != b[attr].casefold():
            return True
    # A shared surname and initial without a common durable ID never merge.
    return not any(a.get(k) and a[k] == b.get(k) for k in ("passport", "registry_id"))


def action(name, label, variant="secondary"):
    return dict(action=name, label=label, description=label, variant=variant)


def homonyms(case, active, results, existing):
    holdings = {r["entity_id"]: r["total_effective_pct"] for r in results}
    people = [e for e in case["entities"] if e["kind"] == "natural_person" and holdings.get(e["entity_id"], 0) > 0]
    items = []
    for a, b in combinations(people, 2):
        if not collision(a, b):
            continue
        pair = {a["entity_id"], b["entity_id"]}
        item = next((i for i in existing if i["kind"] == "homonym_entity" and
                     {i.get("candidate_a", {}).get("entity_id"), i.get("candidate_b", {}).get("entity_id")} == pair), None)
        if item and item["status"] == "resolved":
            continue

        def candidate(entity):
            edge = next(e for e in active if e["source_id"] == entity["entity_id"])
            ref = next(iter(edge.get("evidence_refs", [])), {})
            return dict(entity_id=entity["entity_id"], label=entity["name"], pct=holdings[entity["entity_id"]],
                        evidence=ref.get("snippet", "Evidence reference missing"), page_id=ref.get("page_id", ""),
                        bbox_id=ref.get("bbox_id", ""))

        combined = sum(holdings[key] for key in pair)
        if not item:
            item = dict(item_id="identity-" + "-".join(sorted(pair)), kind="homonym_entity", status="open",
                        title=f"Verify the identities of {a['name']} and {b['name']}",
                        summary="Name similarity and identifying records require an analyst decision.",
                        candidate_a=candidate(a), candidate_b=candidate(b),
                        recommended_actions=[action("keep_separate", "Keep separate", "primary"),
                                             action("confirm_merge", "Confirm merge"),
                                             action("escalate_senior", "Escalate to senior reviewer", "danger")])
        for slot in ("candidate_a", "candidate_b"):
            item[slot]["pct"] = holdings[item[slot]["entity_id"]]
        item["impact_note"] = f"Combined effective ownership {combined:.2f}%. Policy cutoff {case['ubo_threshold_pct']:.2f}%."
        item["severity"] = "critical" if combined >= case["ubo_threshold_pct"] else "medium"
        items.append(item)
    return items
