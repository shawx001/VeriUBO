"""An SDN confirmation changes the live gate, decision basis and dossier."""
from tempfile import TemporaryDirectory

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.onboarding import sanctions
from app.services import case_store
from data_engine.ubo_synth.filings import SCHEDULES
from test_enhanced_journey import CASE, approve, clear_ownership, disposition, get, post, update


@pytest.fixture
def store_directory():
    with TemporaryDirectory() as folder:
        yield folder


def test_fresh_confirmations_gate_and_export_then_expire(store_directory, monkeypatch):
    names = [("E", "Elena Vance"), ("E-alias", "Elena Vance"), ("M", "Marcus Sterling"),
             ("target", "Meridian Global Logistics Holdings LLC"), ("representative", "Avery Morgan")]
    fixture = [{**sanctions._FIXTURE[0], "candidate_id": key, "listed_name": name, "aliases": []}
               for key, name in names]
    monkeypatch.setattr(sanctions, "_FIXTURE", fixture)
    field = "sanctions_ownership_aggregation"
    with TestClient(create_app(store_directory)) as api:
        clear_ownership(api)
        before = get(api, CASE + "/assurance")[field]
        assert before["status"] == "screening_required" and before["combined_effective_pct"] is None
        scan = update(api, "/assurance/screening", "analyst", "Screen the current linked subjects.")
        assert scan[field]["combined_effective_pct"] == 0 and not scan[field]["triggered"]
        for subject, candidate in [("entity:ent_target", "target"), ("representative:PERSON-014", "representative")]:
            after = disposition(api, subject, candidate, "confirmed_match")
            assert after[field]["contributors"] == [] and not after[field]["triggered"]
        first = disposition(api, "entity:ent_elena", "E", "confirmed_match")
        assert first[field]["combined_effective_pct"] == 26 and first[field]["blocked_ownership_pct"] == 38
        duplicate = disposition(api, "entity:ent_elena", "E-alias", "confirmed_match")
        assert duplicate[field] == first[field]
        after = disposition(api, "entity:ent_marcus", "M", "confirmed_match")
        aggregation = after[field]
        assert aggregation["combined_effective_pct"] == 48.5 and aggregation["blocked_ownership_pct"] == 60.5
        assert {row["name"] for row in aggregation["contributors"]} == {"Elena Vance", "Marcus Sterling"}
        assert aggregation["triggered"] and "ofac_50_percent_rule_triggered" in after["checks"]["sanctions"]["reason_codes"]
        assert "sanctions" in approve(api, "senior", "senior", 409)["detail"]["blockers"]
        assert get(api, CASE + "/assurance/dossier")["assurance"][field] == aggregation
        rejected = update(api, "/decisions", "senior", "Reject after review of the confirmed sanctions evidence.",
                          ownership_fingerprint=get(api)["ownership_fingerprint"], action="reject", review_tier="senior")
        assert rejected["decisions"][-1]["assurance_basis"][field] == aggregation

    with TestClient(create_app(store_directory)) as api:
        assert get(api, CASE + "/assurance")[field] == aggregation
        post(api, CASE + "/monitoring/events", {"event_key": "screen-refresh", "kind": "screening_change",
             "source": "Synthetic source", "note": "New list evidence requires fresh screening."})
        stale = get(api, CASE + "/assurance")[field]
        assert stale["status"] == "screening_required" and stale["blocked_ownership_pct"] is None
        assert not stale["contributors"] and not stale["triggered"]
        dossier = get(api, CASE + "/assurance/dossier")
        assert dossier["application"]["decisions"][-1]["assurance_basis"][field] == aggregation


def test_direct_26_then_51_percent_blocks_approval(store_directory, monkeypatch):
    original_render = case_store.render_seed

    def render_direct_holdings(case, root):
        if case["case_id"] == "MERIDIAN-2024-001":
            # Render the test register, evidence anchors and actual filing with
            # the same verified percentages. The complete cap table still sums to 100.
            # James has two separately documented holdings of 12% and 14% after identity review.
            changes = {"e_james_chen_target": 12, "e_marcus_target": 25, "e_pacific_target": 7.5}
            for edge in case["edges"]:
                if edge["edge_id"] in changes:
                    edge["pct"] = changes[edge["edge_id"]]
                    box = edge["evidence_refs"][0]["bbox_id"]
                    row, = SCHEDULES[box]
                    monkeypatch.setitem(SCHEDULES, box, [(*row[:3], f'{edge["pct"]:.2f}%')])
        return original_render(case, root)

    monkeypatch.setattr(case_store, "render_seed", render_direct_holdings)
    names = [("J", "James Chen"), ("M", "Marcus Sterling")]
    monkeypatch.setattr(sanctions, "_FIXTURE", [
        {**sanctions._FIXTURE[0], "candidate_id": key, "listed_name": name, "aliases": []}
        for key, name in names])
    field = "sanctions_ownership_aggregation"
    with TestClient(create_app(store_directory)) as api:
        clear_ownership(api)
        verified = get(api, "/api/v1/cases/" + get(api)["ownership_case_id"])
        assert get(api)["checks"]["ownership"]["status"] == "passed", [
            check["detail"] for check in verified["verifier_checks"] if check["status"] != "pass"]
        update(api, "/assurance/screening", "analyst", "Screen the two direct equity holders.")
        first = disposition(api, "entity:ent_james_chen", "J", "confirmed_match")
        assert first[field]["combined_effective_pct"] == first[field]["blocked_ownership_pct"] == 26
        assert not first[field]["triggered"]
        codes = first["checks"]["sanctions"]["reason_codes"]
        assert "confirmed_sanctions_match" in codes and "ofac_50_percent_rule_triggered" not in codes
        assert "sanctions" in approve(api, "senior", "senior", 409)["detail"]["blockers"]
        second = disposition(api, "entity:ent_marcus", "M", "confirmed_match")
        assert second[field]["combined_effective_pct"] == second[field]["blocked_ownership_pct"] == 51
        assert second[field]["triggered"]
        assert set(second["checks"]["sanctions"]["reason_codes"]) == {
            "confirmed_sanctions_match", "ofac_50_percent_rule_triggered"}
        assert "sanctions" in approve(api, "senior", "senior", 409)["detail"]["blockers"]
