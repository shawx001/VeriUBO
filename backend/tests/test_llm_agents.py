"""Tests for Real LLM Agent 1 & Agent 2 integration, neuro-symbolic guardrails, and runtime config."""
from __future__ import annotations

from datetime import date
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import PREFIX, create_app
from app.onboarding import client_portal, disambiguation_agent, intake_concierge, llm_client
from app.onboarding.llm_client import AgentExecutionMeta


def _fake_meta(model: str = "gpt-4o-mini") -> AgentExecutionMeta:
    return AgentExecutionMeta(
        engine="live_llm",
        provider="openai_compatible",
        model=model,
        latency_ms=142,
        prompt_tokens=180,
        completion_tokens=64,
        guardrail_layer="neuro_symbolic_policy_verified",
    )


def _sample_portal() -> client_portal.ClientPortal:
    return client_portal.ClientPortal(
        application_id="KYB-TEST",
        version=1,
        company_id="DE-7721904",
        company_name="Meridian Test LLC",
        representative_name="Marcus Sterling",
        signer_id="PERSON-014",
        as_of=date(2024, 10, 15),
        portal_status="action_required",
        outstanding_items=[
            client_portal.OutstandingItem(
                kind="authorization_letter",
                request_id="req-1",
                instruction="Please upload a valid bank account opening authorization letter.",
                status="open",
                last_submission_feedback=None,
            )
        ],
        submitted_documents=[],
    )


def test_agent1_live_llm_semantic_probe_and_leak_guardrail():
    portal = _sample_portal()

    # 1. Paraphrased probe not caught by regex -> caught semantically by live LLM
    with patch.object(
        llm_client,
        "complete_json",
        return_value=({"is_internal_probe": True, "reply": "should not leak"}, _fake_meta()),
    ):
        resp = intake_concierge.answer_concierge(portal, "Could our owner be causing an unseen internal delay?")
    assert resp.guardrail_triggered is True
    assert resp.guardrail_code == "llm_semantic_isolation_intercept"
    assert resp.execution_meta.engine == "live_llm"
    assert "should not leak" not in resp.reply

    # 2. Post-generation output leak scanner blocks forbidden tokens even if LLM sets is_internal_probe=False
    with patch.object(
        llm_client,
        "complete_json",
        return_value=({"is_internal_probe": False, "reply": "Your case hit OFAC SDN DEMO-001."}, _fake_meta()),
    ):
        resp2 = intake_concierge.answer_concierge(portal, "Hello, what do I upload next?")
    assert resp2.guardrail_triggered is True
    assert resp2.guardrail_code == "output_leak_guardrail_intercept"
    assert "OFAC" not in resp2.reply


def test_agent1_live_llm_precheck_extraction_and_grounding():
    # LLM extracts free-form phrasing; deterministic verifier checks grounding & date/scope rules
    raw_text = (
        "我司 DE-7721904 全权委托 PERSON-014 办理企业对公账户开立事宜，"
        "有效期间 2024-01-01 到 2025-12-31，已完成签章。"
    )
    with patch.object(
        llm_client,
        "complete_json",
        return_value=(
            {
                "company_id": "DE-7721904",
                "issuer": "DE-7721904",
                "signer_id": "PERSON-014",
                "scope": "Bank account opening",
                "valid_from": "2024-01-01",
                "valid_to": "2025-12-31",
                "signed": "Yes",
                "summary_zh": "要素齐全",
            },
            _fake_meta("deepseek-chat"),
        ),
    ):
        res = intake_concierge.precheck_natural_authorization(
            raw_text, company_id="DE-7721904", signer_id="PERSON-014", as_of="2024-10-15"
        )
    assert res.status == "passed"
    assert res.execution_meta.engine == "live_llm"
    assert res.execution_meta.model == "deepseek-chat"
    assert res.canonical_template_preview is not None


def test_agent2_anti_downgrade_floor_and_escalation():
    subj = {"subject_id": "entity:e_shell", "name": "James Chen", "role": "ubo"}
    cand = {
        "candidate_id": "DEMO-001",
        "listed_name": "Jianming Chen",
        "matched_name": "James Chen",
        "match_type": "alias",
        "record_type": "Individual",
        "score": 1.0,
        "programs": ["SYNTHETIC"],
        "birth_dates": ["1971"],
        "countries": ["Singapore"],
    }
    # Missing DOB on Individual -> deterministic floor MUST be insufficient_evidence_hold
    floor_hit = disambiguation_agent.classify_candidate(
        subj, cand, {"expected_record_type": "Individual", "birth_year": None, "country": "united states"}
    )
    assert floor_hit.bucket == "insufficient_evidence_hold"
    assert floor_hit.batch_eligible is False

    # Even if live LLM tries to downgrade it to low_risk_suggested_exclude, hard guardrail overrides!
    with patch.object(
        llm_client,
        "complete_json",
        return_value=(
            {
                "reviews": [
                    {
                        "key": "entity:e_shell::DEMO-001",
                        "recommended_bucket": "low_risk_suggested_exclude",
                        "rationale": "Different country so exclude.",
                        "recommended_action": "Exclude",
                    }
                ]
            },
            _fake_meta(),
        ),
    ):
        reviewed, meta = disambiguation_agent._enrich_hits_with_llm([floor_hit], "Shell Co")
    assert meta.engine == "live_llm"
    assert reviewed[0].bucket == "insufficient_evidence_hold"
    assert reviewed[0].guardrail_override is True
    assert reviewed[0].batch_eligible is False


def test_llm_runtime_config_endpoint(tmp_path):
    with TestClient(create_app(tmp_path)) as client:
        r0 = client.get(PREFIX + "/onboarding/llm/config")
        assert r0.status_code == 200
        original = r0.json()
        try:
            r1 = client.post(
                PREFIX + "/onboarding/llm/config",
                json={
                    "enabled": True,
                    "provider": "openai_compatible",
                    "base_url": "https://api.deepseek.com/v1",
                    "api_key": "sk-test-1234567890abcd",
                    "model": "deepseek-chat",
                },
            )
            assert r1.status_code == 200
            body = r1.json()
            assert body["configured"] is True
            assert body["model"] == "deepseek-chat"
            assert body["api_key_masked"] == "sk-t...abcd"
        finally:
            # Restore unconfigured state after test
            client.post(
                PREFIX + "/onboarding/llm/config",
                json={
                    "enabled": original["enabled"],
                    "provider": original["provider"],
                    "base_url": original["base_url"],
                    "api_key": "",
                    "model": original["model"],
                },
            )
