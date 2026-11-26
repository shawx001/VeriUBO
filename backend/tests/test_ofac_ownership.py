import pytest

from app.onboarding import ofac_ownership


def graph(*rows):
    ids = sorted({item for source, target, _ in rows for item in (source, target)})
    kinds = {"T": "target", "X": "natural_person", "Y": "natural_person"}
    return {
        "target_entity_id": "T", "active_snapshot": "2024-10-15",
        "entities": [{"entity_id": key, "name": key, "kind": kinds.get(key, "corporate")} for key in ids],
        "edges": [{"edge_id": str(i), "source_id": source, "target_id": target, "pct": pct,
                   "is_active": True, "status": "verified", "effective_date": "2024-01-01"}
                  for i, (source, target, pct) in enumerate(rows)],
    }


@pytest.mark.parametrize("rows,confirmed,blocked,economic,triggered", [
    ([("X", "T", 26), ("Y", "T", 25)], ["X", "Y"], 51, 51, True),
    ([("X", "T", 26), ("Y", "T", 25)], ["X"], 26, 26, False),
    # The two-decimal report rounds up, but the legal comparison uses the source precision.
    ([("X", "T", 26), ("Y", "T", 23.999)], ["X", "Y"], 50, 50, False),
    # The five examples in US Treasury OFAC FAQ 401.
    ([("X", "A", 50), ("A", "T", 50)], ["X"], 50, 25, True),
    ([("X", "A", 50), ("X", "B", 50), ("A", "T", 25), ("B", "T", 25)], ["X"], 50, 25, True),
    ([("X", "A", 50), ("X", "T", 10), ("A", "T", 40)], ["X"], 50, 30, True),
    ([("X", "A", 50), ("X", "B", 25), ("A", "T", 25), ("B", "T", 25)], ["X"], 25, 18.75, False),
    ([("X", "A", 25), ("X", "B", 25), ("A", "T", 50), ("B", "T", 50)], ["X"], 0, 25, False),
    # The listed intermediary absorbs its upstream listed parent's overlapping exposure.
    ([("X", "A", 100), ("A", "T", 30)], ["X", "A", "X", "T"], 30, 30, False),
    # Cross holdings do not bootstrap blocked status; economic shares sum the convergent walks.
    ([("X", "A", 40), ("A", "B", 50), ("B", "A", 50), ("B", "T", 75)], ["X"], 0, 20, False),
])
def test_aggregate(rows, confirmed, blocked, economic, triggered):
    result = ofac_ownership.evaluate(graph(*rows), set(confirmed))
    assert result["status"] == "evaluated"
    assert result["blocked_ownership_pct"] == pytest.approx(blocked, rel=1e-12)
    assert result["combined_effective_pct"] == pytest.approx(economic)
    assert result["triggered"] is triggered
    assert sum(row["effective_pct"] for row in result["contributors"]) == pytest.approx(economic)
    assert "T" not in {row["entity_id"] for row in result["contributors"]}


def test_excludes_inactive_future_and_repeated_evidence():
    case = graph(("X", "T", 26), ("Y", "T", 25), ("Z", "T", 24))
    case["edges"][1]["effective_date"] = "2024-10-16"
    case["edges"][2]["is_active"] = False
    case["edges"].append(dict(case["edges"][0]))
    result = ofac_ownership.evaluate(case, {"X", "Y", "Z"})
    assert result["blocked_ownership_pct"] == result["combined_effective_pct"] == 26
    assert [row["subject_id"] for row in result["contributors"]] == ["entity:X"]


def test_invalid_total_requires_ownership_review():
    result = ofac_ownership.evaluate(graph(("X", "T", 65), ("Y", "T", 60)), {"X", "Y"})
    assert result["status"] == "ownership_unavailable"
    assert result["blocked_ownership_pct"] is None


def test_economic_instability_preserves_independent_legal_threshold():
    # The verifier declines an almost completely self-owned intermediary. Its
    # economic multiplier has no bearing on the separately evidenced direct 51%.
    case = graph(("X", "T", 51), ("Y", "A", 0.00001), ("A", "A", 99.99999), ("A", "T", 20))
    result = ofac_ownership.evaluate(case, {"X", "Y"})
    assert result["triggered"] and result["blocked_ownership_pct"] == 51
    assert result["status"] == "economic_unavailable" and result["combined_effective_pct"] is None
