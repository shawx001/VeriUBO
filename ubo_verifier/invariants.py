"""Evidence-based checks on the selected filing snapshot."""
from collections import defaultdict
from math import log
import re

from .entity_guard import words
from .graph_models import refs

PERCENT = re.compile(r"(?<![\d.])(\d+(?:\.\d+)?)\s*%")
COUNT = r"(\d[\d,]*)"


def check(key, category, title, status, detail, box=None):
    result = dict(check_id=key, category=category, title=title, status=status, detail=detail)
    if box:
        result.update(linked_page_id=box["page_id"], linked_bbox_id=box["bbox_id"])
    return result


def crop_for(box, crops):
    if not box:
        return None
    same_page = [c for c in crops if c["doc_id"] == box["doc_id"] and c["page_id"] == box["page_id"]
                 and c["dpi"] >= 300 and (c["reinspected_text"] or c["ctc_tokens"])]
    def embedded(c):
        x, y, r, b = c["bbox"]
        left, top, right, bottom = box["bbox"]
        area = (r-x)*(b-y)
        overlap = max(0, min(r, right)-max(x, left)) * max(0, min(b, bottom)-max(y, top))
        return area > 0 and overlap >= 0.75 * area
    candidates = [c for c in same_page if embedded(c)]
    return candidates[-1] if candidates else None


def ctc_metrics(crop):
    if not crop:
        return 0.0, False
    entropies = []
    ambiguous = False
    for token in crop["ctc_tokens"]:
        if not token["char"].isdigit() or token.get("alt_prob") is None:
            continue
        p, q = token["prob"], token["alt_prob"]
        if p + q > 0:
            entropies.append(-sum(v/(p+q)*log(v/(p+q), 2) for v in (p, q) if v > 0))
        ambiguous |= p - q < 0.20 - 1e-12
    return max(entropies, default=0.0), ambiguous


def name_in(text, entity):
    tokens = words(text)
    ignored = {"ltd", "llc", "inc", "lp", "limited", "trust", "reserve", "of", "the", "dr"}
    for name in [entity["name"], *(entity.get("aliases") or [])]:
        raw = words(name)
        if raw and " ".join(raw) in " ".join(tokens):
            return True
        significant = [w for w in raw if w not in ignored]
        matched = [w for w in significant if w in tokens]
        if len(matched) >= min(2, len(significant)) and matched:
            return True
    return False


def has_pct(text, pct):
    return any(abs(float(value) - pct) <= 0.1000000001 for value in PERCENT.findall(text))


def grounded(edge, entity, boxes, crops, all_entities):
    if not entity:
        return False
    for box in refs(edge, boxes):
        text = box["ocr_text"]
        # If a register spans multiple owner entries in one bbox, the number
        # must occur in the source holder's entry, not another holder's row.
        parts = re.split(r"[;\n|]", text)
        owners = [part for part in parts if any(name_in(part, e) for e in all_entities)]
        if len(owners) >= 2 and all(PERCENT.search(p) for p in owners):
            if any(name_in(p, entity) and has_pct(p, edge["pct"]) for p in owners):
                return True
            continue
        if not name_in(text, entity):
            continue
        crop = crop_for(box, crops)
        if crop and PERCENT.search(crop["reinspected_text"]):
            if has_pct(crop["reinspected_text"], edge["pct"]):
                return True
        elif has_pct(text, edge["pct"]):
            return True
    return False


def denominator_errors(active, boxes):
    # Denominators belong to the filing that declared them.
    docs = defaultdict(list)
    for box in boxes.values():
        docs[box["doc_id"]].append(box["ocr_text"])
    denominators = {}
    for doc_id, lines in docs.items():
        content = " ".join(lines)
        if re.search(r"authori[sz]ed", content, re.I):
            match = re.search(r"issued\s*(?:&|and)\s*outstanding(?:\s+shares)?\s*[:=]?\s*" + COUNT, content, re.I)
            if match:
                denominators[doc_id] = int(match[1].replace(",", ""))
    bad = set()
    for e in active:
        for ref in e["evidence_refs"]:
            if ref["doc_id"] not in denominators:
                continue
            box = boxes.get((ref["doc_id"], ref["page_id"], ref["bbox_id"]))
            if not box:
                continue
            text = box["ocr_text"]
            amounts = re.findall(COUNT + r"\s*(?:(?:ordinary|common|preferred)\s+)?(?:shares?\b|sh\b)", text, re.I)
            if re.search(r"\bor\b", text):
                amounts += re.findall(COUNT + r"\s+or\s+", text, re.I)
            if re.search(r"authori[sz]ed", text, re.I):
                continue
            denominator = denominators[ref["doc_id"]]
            if amounts and (denominator <= 0 or not any(abs(int(n.replace(",", ""))*100/denominator - e["pct"]) <= 0.10000001 for n in amounts)):
                bad.add(e["edge_id"])
    return bad, denominators


def conservation(active, boxes, metrics):
    # All percentages in the contract are fractions of target equity. A and B
    # classes therefore share the issued-equity denominator. Upstream imports
    # may identify independent denominators explicitly with share_class_group.
    groups = defaultdict(list)
    for e in active:
        groups[e["target_id"], e.get("share_class_group", "issued equity")].append(e)
    totals, failing, residuals, details = [], [], {}, []
    for (target, group), rows in sorted(groups.items()):
        evidence = {b["bbox_id"]: b for e in rows for b in refs(e, boxes)}
        balance = sum(float(v) for b in evidence.values() for v in re.findall(
            r"other holders omitted from (?:the )?extract\s*:\s*(\d+(?:\.\d+)?)\s*%", b["ocr_text"], re.I))
        total = sum(e["pct"] for e in rows) + balance
        totals.append(total)
        suffix = f" (includes {balance:.2f}% disclosed for omitted holders)" if balance else ""
        details.append(f"{target} / {group}: {total:.2f}%{suffix}")
        for e in rows:
            residuals[e["edge_id"]] = abs(total - 100)/100
        if abs(total - 100) > 0.5 + 1e-10:
            # Select the most ambiguous numeric row in each failing register.
            failing.append(max(rows, key=lambda e: (metrics[e["edge_id"]][0], 1-e["confidence"])))
    return failing, residuals, ". ".join(details) or "No active equity rows to reconcile."
