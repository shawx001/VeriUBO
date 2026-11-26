import json
import os
import unittest
from contextlib import contextmanager
from unittest.mock import MagicMock, patch

from app.onboarding.planner import PlannerUnavailable, choose_tool


@contextmanager
def model_server(content='{"tool":"inspect_identity"}', status=200):
    requests = []
    connection = MagicMock()
    response = connection.getresponse.return_value
    response.status = status

    def dispatch(method, path, body, headers):
        requests.append((path, json.loads(body) if body else None))
        if method == "GET":
            result = {"data": [{"id": "tiny-local-model"}]}
        else:
            result = {"choices": [{"message": {"content": content}, "finish_reason": "stop"}]}
        response.read.return_value = json.dumps(result).encode()

    connection.request.side_effect = dispatch
    env = {"VERIUBO_LLM_BASE_URL": "http://localhost:8187/v1", "VERIUBO_LLM_MODEL": ""}
    with patch.dict(os.environ, env), patch("app.onboarding.planner.HTTPConnection", return_value=connection):
        yield requests


class InvestigationPlannerTests(unittest.TestCase):
    def test_discovery_and_constrained_case_summary(self):
        candidates = ["inspect_registration", "inspect_identity"]
        context = {
            "representative_name": "Sensitive name",
            "check_statuses": {"identity": "needs_review", "registration": "Sensitive status",
                               "Sensitive field": "passed"},
            "pending_checks": ["identity", "Sensitive case note"],
            "step_count": 2, "document_count": 9999999999999,
            "documents": [{"text": "Sensitive contents"}],
        }
        with model_server() as calls:
            result = choose_tool(candidates, context, "local_llm")
        self.assertEqual([path for path, _ in calls], ["/v1/models", "/v1/chat/completions"])
        payload = calls[-1][1]
        schema = payload["response_format"]["json_schema"]["schema"]
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(schema["properties"]["tool"]["enum"], candidates)
        self.assertEqual(schema["required"], ["tool"])
        self.assertEqual(payload["model"], result["model"])
        serialized = json.dumps(payload)
        self.assertNotIn("Sensitive", serialized)
        self.assertNotIn("9999999999999", serialized)
        self.assertIn("needs_review", serialized)
        self.assertIn("step_count", serialized)
        self.assertEqual(result["tool"], "inspect_identity")
        self.assertEqual(result["engine"], "local_llm")
        self.assertGreaterEqual(result["latency_ms"], 0)

    def test_configured_model_and_unlocked_action(self):
        with model_server('{"tool":"prepare_brief"}') as calls:
            with patch.dict(os.environ, {"VERIUBO_LLM_MODEL": "local-alias"}):
                result = choose_tool(["prepare_brief"], {}, "local_llm")
        self.assertEqual([path for path, _ in calls], ["/v1/chat/completions"])
        self.assertEqual(result["model"], "local-alias")
        self.assertEqual(result["tool"], "prepare_brief")

    def test_malformed_or_out_of_scope_selection_is_recoverable(self):
        for content in ['not JSON', '{"tool":"inspect_authority"}', 'null', '{"tool":[]}',
                        '{"tool":"inspect_identity","reason":"made-up finding"}',
                        '{"tool":"wrong","tool":"inspect_identity"}']:
            with self.subTest(content=content), model_server(content):
                with self.assertRaises(PlannerUnavailable):
                    choose_tool(["inspect_identity"], {}, "local_llm")

    def test_unsafe_endpoints_and_http_failures_are_recoverable(self):
        for url in ["http://example.com/v1", "http://user@127.0.0.1/v1",
                    "http://localhost:81/v1?api_key=secret", "file:///v1"]:
            with self.subTest(url=url), patch.dict(os.environ, {"VERIUBO_LLM_BASE_URL": url}):
                with self.assertRaises(PlannerUnavailable):
                    choose_tool(["inspect_identity"], {}, "local_llm")
        with model_server(status=503), self.assertRaises(PlannerUnavailable):
            choose_tool(["inspect_identity"], {}, "local_llm")

    def test_offline_service_does_not_silently_substitute_rules(self):
        with patch("app.onboarding.planner.HTTPConnection") as connection:
            connection.return_value.connect.side_effect = ConnectionRefusedError()
            with self.assertRaises(PlannerUnavailable):
                choose_tool(["inspect_identity"], {}, "local_llm")

    def test_rules_prefer_open_checks_then_actions_without_connecting(self):
        with patch.dict(os.environ, {"VERIUBO_LLM_BASE_URL": "invalid"}):
            result = choose_tool(["request_evidence", "inspect_identity", "inspect_registration"],
                                 {"check_statuses": {"identity": "passed", "registration": "needs_evidence"}},
                                 "rules")
            self.assertEqual(result["tool"], "inspect_registration")
            self.assertEqual(result["engine"], "rules")
            self.assertEqual(result["model"], "deterministic-v1")
            result = choose_tool(["prepare_brief", "request_evidence"], {}, "rules")
            self.assertEqual(result["tool"], "request_evidence")

    def test_invalid_calls_rejected_before_planning(self):
        for candidates, mode in [([], "rules"), (["approve"], "local_llm"),
                                 (["inspect_authority"], "cloud")]:
            with self.subTest(candidates=candidates, mode=mode), self.assertRaises(ValueError):
                choose_tool(candidates, {}, mode)
