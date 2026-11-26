import copy
import json
import unittest
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory

from data_engine.ubo_synth import render_seed
from ubo_verifier import apply_review, recompute
from ubo_verifier.conformal import calibrate_threshold


@lru_cache(maxsize=3)
def rendered_fixture(prefix):
    cases = json.loads((Path(__file__).resolve().parents[1] / "fixtures/cases.json").read_text("utf-8-sig"))
    case = next(case for case in cases if case["case_id"].startswith(prefix))
    with TemporaryDirectory() as root:
        return render_seed(case, root)


def fixture(prefix):
    return copy.deepcopy(rendered_fixture(prefix))


def totals(case):
    return {u["entity_id"]: u["total_effective_pct"] for u in case["ubos"]}


def check(case, key):
    return next(c for c in case["verifier_checks"] if c["check_id"] == key)


def first_open(case, kind):
    return next(i for i in case["hitl_queue"] if i["status"] == "open" and i["kind"] == kind)


class VerifierTests(unittest.TestCase):
    def test_manual_intake_and_empty_crop_preserve_review(self):
        case = fixture("CRESTVIEW")
        case["active_snapshot"] = "Intake"
        case["edges"] = []
        case["hitl_queue"] = [{"item_id": "upload_review", "kind": "low_confidence_numeric",
                               "status": "open", "recommended_actions": []}]
        result = recompute(case)
        self.assertEqual(result["decision"], "escalated_blocked")
        self.assertEqual(result["hitl_queue"], case["hitl_queue"])
        case = fixture("CRESTVIEW")
        case["crops"].append({**case["crops"][0], "crop_id": "manual_blank", "ctc_tokens": [],
                              "reinspected_text": ""})
        self.assertEqual(check(recompute(case), "anti_fabrication")["status"], "warning")

    def test_helios_cross_holdings_and_exact_path_attribution(self):
        case = recompute(fixture("HELIOS"))
        self.assertEqual(case["decision"], "auto_cleared")
        self.assertEqual(totals(case), {"h_lin": 37.14, "h_sato": 37.86, "h_vanguard": 25.0})
        self.assertTrue(case["cycle_math"]["has_cycle"])
        for person in case["ubos"]:
            self.assertAlmostEqual(sum(p["effective_pct"] for p in person["paths"]), person["total_effective_pct"], places=2)
        self.assertEqual(case, recompute(case))

    def test_singular_cycle_blocks(self):
        case = fixture("HELIOS")
        for e in case["edges"]:
            if e["edge_id"] in ("he_alpha_beta", "he_beta_alpha"):
                e["pct"] = 100
        result = recompute(case)
        self.assertEqual(result["decision"], "escalated_blocked")
        self.assertEqual(check(result, "leontief")["status"], "blocked")
        self.assertEqual(result["ubos"], [])

    def test_inactive_or_withdrawn_source_rows_never_reenter_current_holdings(self):
        case = fixture("HELIOS")
        source = next(e for e in case["edges"] if e["edge_id"] == "he_vanguard_target")
        for affected in (True, False):
            withdrawn = dict(source, edge_id="withdrawn-copy", pct=99, is_active=affected, status="superseded")
            altered = recompute({**case, "edges": [*case["edges"], withdrawn]})
            self.assertEqual(totals(altered)["h_vanguard"], 25)
            self.assertFalse(altered["edges"][-1]["is_active"])
            self.assertEqual(altered, recompute(altered))

    def test_homonym_decisions_recompute_and_preserve_source_rows(self):
        case = recompute(fixture("MERIDIAN"))
        original = copy.deepcopy(case)
        item = first_open(case, "homonym_entity")
        self.assertEqual(item["severity"], "critical")
        merged = apply_review(case, {"action": "confirm_merge", "item_id": item["item_id"]})
        self.assertEqual(totals(merged)[item["candidate_a"]["entity_id"]], 26.5)
        self.assertNotIn(item["candidate_b"]["entity_id"], totals(merged))
        self.assertEqual(len(merged["edges"]), len(case["edges"]))
        self.assertEqual(check(merged, "grounding")["status"], "pass")
        separate = apply_review(case, {"action": "keep_separate", "item_id": item["item_id"]})
        self.assertEqual(totals(separate)[item["candidate_a"]["entity_id"]], item["candidate_a"]["pct"])
        self.assertEqual(separate, recompute(separate))
        self.assertEqual(case, original)
        with self.assertRaises(ValueError):
            apply_review(separate, {"action": "confirm_merge", "item_id": item["item_id"]})

    def test_snapshot_round_trip_is_reversible(self):
        case = recompute(fixture("MERIDIAN"))
        historical = recompute({**case, "active_snapshot": "2021-03-14"})
        self.assertEqual(totals(historical)["ent_marcus"], 45)
        self.assertFalse(any(i["status"] == "open" for i in historical["hitl_queue"]))
        self.assertEqual(sum(e["is_active"] for e in historical["edges"]), 3)
        self.assertEqual(totals(recompute({**historical, "active_snapshot": case["active_snapshot"]})), totals(case))
        empty = recompute({**case, "active_snapshot": "2021-03-13"})
        self.assertEqual(empty["decision"], "escalated_blocked")

    def test_damaged_digit_is_not_repaired_by_conservation(self):
        case = recompute(fixture("CRESTVIEW"))
        item = first_open(case, "low_confidence_numeric")
        self.assertEqual(check(case, "anti_fabrication")["status"], "warning")
        self.assertEqual(case["decision"], "surgical_review")
        confirmed = apply_review(case, {"item_id": item["item_id"], "action": "accept_reinspection"})
        self.assertEqual(confirmed["decision"], "auto_cleared")
        overridden = apply_review(case, {"item_id": item["item_id"], "action": "override_value", "override_pct": 9})
        self.assertNotEqual(overridden["decision"], "auto_cleared")
        self.assertIn("101.00%", check(overridden, "conservation")["detail"])
        escalated = apply_review(case, {"item_id": item["item_id"], "action": "escalate_senior"})
        self.assertEqual(escalated["decision"], "escalated_blocked")

    def test_evidence_coordinates_and_wrong_denominator(self):
        case = fixture("CRESTVIEW")
        edge = next(e for e in case["edges"] if e["edge_id"] == "ce_claire_target")
        edge["pct"] = 8.4
        edge["evidence_refs"][0]["bbox"][0] += 0.01
        result = recompute(case)
        self.assertEqual(check(result, "grounding")["status"], "blocked")
        self.assertEqual(check(result, "denominator")["status"], "blocked")

    def test_conformal_bound_includes_tied_scores(self):
        sample = [(0.1, False)] * 995 + [(0.2, True)] * 3 + [(0.9, True)] * 2
        tight = calibrate_threshold(sample, 0.002)
        wide = calibrate_threshold(sample, 0.004)
        self.assertLess(tight, 0.2)
        self.assertGreaterEqual(wide, 0.2)
        self.assertLess(wide, 0.9)
        for alpha, tau in [(0.002, tight), (0.004, wide)]:
            self.assertLessEqual((sum(error and score <= tau for score, error in sample) + 1) / 1001, alpha)


if __name__ == "__main__":
    unittest.main()
