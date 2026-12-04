"""Agent 2: Sanctions Pre-Disambiguation Bucketing + Executive Risk Brief + Batch Confirm.

Neuro-Symbolic Safety Architecture (P0 Zero-False-Negative Guardrail):
1. Deterministic Compliance Floor FIRST:
   - Never silently drops any sanctions candidate.
   - For Individual hits, `low_risk_suggested_exclude` is ONLY permitted when there is a hard
     entity-type conflict OR a verified birth-year conflict (>= 5 years) with no country overlap.
   - Country/jurisdiction difference ALONE without a contradicting birth-year anchor NEVER
     auto-excludes (offshore shell companies controlled by foreign sanctioned individuals are a
     classic AML/sanctions evasion pattern); it is strictly held in `insufficient_evidence_hold`.
2. Live LLM Semantic Review with Asymmetric Anti-Downgrade Invariant:
   - Live LLM reviews anchor comparisons, alias/transliteration nuance, and dossier context to
     generate analyst-grade Chinese compliance rationales & executive risk synthesis.
   - The LLM MAY escalate a hit to a higher-risk bucket (e.g. spotting offshore shell / alias
     risk), but is STRICTLY BLOCKED from downgrading any hit below the deterministic P0 floor.
3. Server-side `batch-exclude` endpoint strictly enforces `bucket == low_risk_suggested_exclude`
   and returns HTTP 409 for any high-risk or insufficient-evidence candidate.
"""
from __future__ import annotations

import re
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from ..services.case_store import now
from . import assurance as c, llm_client, models as m, workflow as w
from .assurance_api import AssuranceDetail, detail as assurance_detail, require_document, require_policy
from .llm_client import AgentExecutionMeta, LLMUnavailable

router = APIRouter(prefix="/onboarding", tags=["Agent 2 · Disambiguation & Risk Brief"])

DisambiguationBucket = Literal[
    "high_risk_suspected",
    "insufficient_evidence_hold",
    "low_risk_suggested_exclude",
]

BUCKET_SEVERITY: dict[DisambiguationBucket, int] = {
    "low_risk_suggested_exclude": 0,
    "insufficient_evidence_hold": 1,
    "high_risk_suspected": 2,
}

COUNTRY_ALIASES = {
    "us": "united states",
    "usa": "united states",
    "united states": "united states",
    "united states of america": "united states",
    "delaware": "united states",
    "us-de": "united states",
    "new york": "united states",
    "sg": "singapore",
    "singapore": "singapore",
    "uk": "united kingdom",
    "gb": "united kingdom",
    "united kingdom": "united kingdom",
    "hk": "hong kong",
    "hong kong": "hong kong",
    "cn": "china",
    "china": "china",
    "ky": "cayman islands",
    "cayman islands": "cayman islands",
    "vg": "british virgin islands",
    "bvi": "british virgin islands",
    "ca": "canada",
    "canada": "canada",
}


class AnchorComparison(BaseModel):
    field: Literal["record_type", "birth_year", "country"]
    subject_value: str | None = None
    candidate_value: str | None = None
    verdict: Literal["conflict", "match", "insufficient"]
    detail: str


class DisambiguatedHit(BaseModel):
    subject_id: str
    subject_name: str
    subject_role: str
    candidate_id: str
    listed_name: str
    matched_name: str
    match_type: str
    record_type: str
    score: float
    programs: list[str]
    birth_dates: list[str]
    countries: list[str]
    bucket: DisambiguationBucket
    confidence: float
    batch_eligible: bool
    dispositioned: bool
    disposition_outcome: str | None = None
    anchor_comparisons: list[AnchorComparison]
    rationale: str
    recommended_action: str
    llm_escalated: bool = False
    guardrail_override: bool = False


class DisambiguationSummary(BaseModel):
    application_id: str
    version: int
    total_hits: int
    high_risk_count: int
    insufficient_evidence_count: int
    low_risk_suggested_exclude_count: int
    batch_eligible_count: int
    estimated_minutes_saved: float
    guardrail_policy: str
    items: list[DisambiguatedHit]
    execution_meta: AgentExecutionMeta


class BatchExcludeItem(BaseModel):
    subject_id: m.Name
    candidate_id: m.Name


class BatchExcludeRequest(m.Mutation):
    document_id: m.Name
    items: list[BatchExcludeItem] = Field(..., min_length=1, max_length=50)
    save_as_precedent: bool = False


class PrioritizedBlocker(BaseModel):
    severity: Literal["critical", "high", "medium"]
    check: str
    title: str
    reason: str
    recommended_action: str
    evidence_refs: list[str]


class HomonymProjection(BaseModel):
    item_id: str
    title: str
    candidate_a: str
    candidate_b: str
    combined_pct: float
    ubo_threshold_pct: float
    would_cross_ubo_threshold: bool
    ofac_50_rule_note: str


class ExecutiveRiskBrief(BaseModel):
    agent_name: str = "VeriUBO EDD & Disambiguation Agent"
    application_id: str
    application_version: int
    application_state: str
    risk_level: Literal["critical", "elevated", "standard", "ready"]
    headline: str
    estimated_manual_minutes_baseline: float = 45.0
    estimated_ai_assisted_minutes: float
    minutes_saved: float
    prioritized_blockers: list[PrioritizedBlocker]
    homonym_projections: list[HomonymProjection]
    sanctions_triage: dict[str, int]
    similar_precedents: list[dict]
    recommended_next_step: str
    execution_meta: AgentExecutionMeta


def enforce_disambiguation_floor(
    deterministic_floor: DisambiguationBucket,
    llm_proposed: str | None,
) -> tuple[DisambiguationBucket, bool, bool]:
    """Asymmetric neuro-symbolic guardrail: LLM may escalate risk, NEVER downgrade below P0 floor.

    Returns (final_bucket, llm_escalated, guardrail_override).
    """
    if llm_proposed not in BUCKET_SEVERITY:
        return deterministic_floor, False, False
    proposed: DisambiguationBucket = llm_proposed  # type: ignore[assignment]
    floor_sev = BUCKET_SEVERITY[deterministic_floor]
    prop_sev = BUCKET_SEVERITY[proposed]
    if prop_sev > floor_sev:
        return proposed, True, False
    if prop_sev < floor_sev:
        return deterministic_floor, False, True
    return deterministic_floor, False, False


def _extract_year(raw: str | None) -> int | None:
    if not raw:
        return None
    m_yr = re.search(r"\b(19\d{2}|20\d{2})\b", str(raw))
    return int(m_yr.group(1)) if m_yr else None


def _norm_country(raw: str | None) -> str | None:
    if not raw:
        return None
    cleaned = raw.strip().casefold()
    if cleaned in COUNTRY_ALIASES:
        return COUNTRY_ALIASES[cleaned]
    for token, canonical in COUNTRY_ALIASES.items():
        if token in cleaned:
            return canonical
    return cleaned


def _subject_profile(case: dict, a: dict, subject_row: dict) -> dict:
    """Gather durable identifying anchors for a screened subject from the case dossier."""
    sid = subject_row["subject_id"]
    role = subject_row.get("role", "")
    entities = {e["entity_id"]: e for e in case.get("entities", [])}
    profile: dict = {
        "expected_record_type": "Entity" if role in {"company", "legal_entity"} else "Individual",
        "birth_year": None,
        "country": None,
    }
    if sid.startswith("entity:"):
        ent = entities.get(sid.removeprefix("entity:"), {})
        if ent.get("kind") == "natural_person":
            profile["expected_record_type"] = "Individual"
        elif ent.get("kind"):
            profile["expected_record_type"] = "Entity"
        profile["birth_year"] = _extract_year(ent.get("dob"))
        profile["country"] = _norm_country(ent.get("jurisdiction") or ent.get("address"))
    elif sid.startswith("representative:"):
        profile["expected_record_type"] = "Individual"
        profile["country"] = _norm_country(a.get("registry_jurisdiction"))

    if not profile["country"] and role == "company":
        profile["country"] = _norm_country(a.get("registry_jurisdiction"))
    return profile


def classify_candidate(
    subject_row: dict,
    candidate: dict,
    profile: dict,
    *,
    disposition_outcome: str | None = None,
) -> DisambiguatedHit:
    """Deterministic P0 compliance floor for sanctions pre-disambiguation.

    Key invariant:
    - Missing birth year on an Individual hit ALWAYS prevents automatic exclusion
      (even if jurisdictions differ and match_type is alias/near).
    """
    comparisons: list[AnchorComparison] = []
    strong_conflicts = 0

    # 1. Entity / Individual type comparison
    expected_type = profile.get("expected_record_type")
    cand_type = (candidate.get("record_type") or "").strip()
    if expected_type and cand_type:
        if expected_type.casefold() != cand_type.casefold():
            strong_conflicts += 1
            comparisons.append(AnchorComparison(
                field="record_type",
                subject_value=expected_type,
                candidate_value=cand_type,
                verdict="conflict",
                detail=f"主体类型硬冲突：案件主体为 {expected_type}，名单条目为 {cand_type}。",
            ))
        else:
            comparisons.append(AnchorComparison(
                field="record_type",
                subject_value=expected_type,
                candidate_value=cand_type,
                verdict="match",
                detail=f"主体类型一致（{cand_type}）。",
            ))
    else:
        comparisons.append(AnchorComparison(
            field="record_type",
            subject_value=expected_type,
            candidate_value=cand_type or None,
            verdict="insufficient",
            detail="缺少主体类型锚点。",
        ))

    # 2. Birth year comparison (Individual only)
    subj_year = profile.get("birth_year")
    cand_years = [y for raw in candidate.get("birth_dates", []) if (y := _extract_year(raw)) is not None]
    if expected_type == "Individual":
        if subj_year and cand_years:
            min_diff = min(abs(subj_year - cy) for cy in cand_years)
            if min_diff >= 5:
                strong_conflicts += 1
                comparisons.append(AnchorComparison(
                    field="birth_year",
                    subject_value=str(subj_year),
                    candidate_value=", ".join(str(y) for y in cand_years),
                    verdict="conflict",
                    detail=f"出生年份强冲突：案件主体 {subj_year} 年生，名单条目为 {cand_years}（相差 ≥ {min_diff} 岁）。",
                ))
            elif min_diff <= 2:
                comparisons.append(AnchorComparison(
                    field="birth_year",
                    subject_value=str(subj_year),
                    candidate_value=", ".join(str(y) for y in cand_years),
                    verdict="match",
                    detail=f"出生年份高度接近（相差 {min_diff} 年），存在高危重合。",
                ))
            else:
                comparisons.append(AnchorComparison(
                    field="birth_year",
                    subject_value=str(subj_year),
                    candidate_value=", ".join(str(y) for y in cand_years),
                    verdict="insufficient",
                    detail=f"出生年份相差 {min_diff} 年（未达 ≥5 年强排除阈值），需人工核对证件原件。",
                ))
        else:
            comparisons.append(AnchorComparison(
                field="birth_year",
                subject_value=str(subj_year) if subj_year else None,
                candidate_value=", ".join(str(y) for y in cand_years) if cand_years else None,
                verdict="insufficient",
                detail="案件或名单缺少出生日期锚点，安全围栏严格禁止自动排除。",
            ))

    # 3. Country / jurisdiction comparison
    subj_country = profile.get("country")
    cand_countries = sorted({nc for raw in candidate.get("countries", []) if (nc := _norm_country(raw))})
    if subj_country and cand_countries:
        if subj_country in cand_countries:
            comparisons.append(AnchorComparison(
                field="country",
                subject_value=subj_country,
                candidate_value=", ".join(cand_countries),
                verdict="match",
                detail=f"法域/国籍重合（{subj_country}），风险升高。",
            ))
        else:
            strong_conflicts += 1
            comparisons.append(AnchorComparison(
                field="country",
                subject_value=subj_country,
                candidate_value=", ".join(cand_countries),
                verdict="conflict",
                detail=f"法域/国籍不重合：案件主体为 {subj_country}，名单条目为 {', '.join(cand_countries)}。",
            ))
    else:
        comparisons.append(AnchorComparison(
            field="country",
            subject_value=subj_country,
            candidate_value=", ".join(cand_countries) if cand_countries else None,
            verdict="insufficient",
            detail="缺少双向国籍/法域锚点，保守留存人工核查。",
        ))

    # Strict P0 zero-false-negative decision floor:
    # - Hard entity-type conflict OR (DOB conflict >= 5 yrs AND no country overlap) -> low_risk_suggested_exclude.
    # - Country difference alone WITHOUT DOB conflict NEVER auto-excludes an Individual (prevents shell-company evasion).
    has_type_conflict = any(x.field == "record_type" and x.verdict == "conflict" for x in comparisons)
    has_dob_conflict = any(x.field == "birth_year" and x.verdict == "conflict" for x in comparisons)
    has_dob_match = any(x.field == "birth_year" and x.verdict == "match" for x in comparisons)
    has_country_match = any(x.field == "country" and x.verdict == "match" for x in comparisons)

    if has_type_conflict or (has_dob_conflict and not has_country_match):
        bucket: DisambiguationBucket = "low_risk_suggested_exclude"
        confidence = 0.95 if (has_type_conflict or strong_conflicts >= 2) else 0.89
        rationale = "存在强排他性身份锚点冲突（主体类型冲突或出生年份相差 ≥5 岁且法域不重合），大概率为同名误报；已折叠至建议排除区，请核对依据后一键确认。"
        rec_action = "建议挂载核验凭证后一键批量确认为误报"
    elif has_dob_match or (has_country_match and candidate.get("match_type") in {"exact", "alias"}):
        bucket = "high_risk_suspected"
        confidence = 0.92 if has_dob_match else 0.83
        rationale = "姓名与关键身份锚点高度重合，属于高危疑似命中，严禁批量排除，必须逐条人工尽调。"
        rec_action = "立即升级人工核验原件与外部佐证，确认是否触发 OFAC 阻断"
    else:
        bucket = "insufficient_evidence_hold"
        confidence = 0.64
        rationale = "缺少足够强排他锚点（如自然人出生日期冲突依据；仅凭法域不同不可排除跨境空壳控股风险），安全围栏强制留存人工核查。"
        rec_action = "调阅身份原件补齐出生日期/护照国籍后人工逐条处置"

    return DisambiguatedHit(
        subject_id=subject_row["subject_id"],
        subject_name=subject_row["name"],
        subject_role=subject_row["role"],
        candidate_id=candidate["candidate_id"],
        listed_name=candidate["listed_name"],
        matched_name=candidate["matched_name"],
        match_type=candidate["match_type"],
        record_type=candidate.get("record_type", ""),
        score=float(candidate.get("score", 1.0)),
        programs=list(candidate.get("programs", [])),
        birth_dates=list(candidate.get("birth_dates", [])),
        countries=list(candidate.get("countries", [])),
        bucket=bucket,
        confidence=confidence,
        batch_eligible=(bucket == "low_risk_suggested_exclude" and disposition_outcome is None),
        dispositioned=disposition_outcome is not None,
        disposition_outcome=disposition_outcome,
        anchor_comparisons=comparisons,
        rationale=rationale,
        recommended_action=rec_action,
    )


def _enrich_hits_with_llm(items: list[DisambiguatedHit], company_name: str) -> tuple[list[DisambiguatedHit], AgentExecutionMeta]:
    """Use live LLM to synthesize analyst-grade rationale & check subtle escalation risks,
    strictly bounded by `enforce_disambiguation_floor` so P0 redlines can never be downgraded.
    """
    if not items:
        return items, llm_client.fallback_meta("No sanctions hits to triage.", guardrail_layer="p0_zero_fn_floor")

    payload = {
        "company_name": company_name,
        "hits": [
            {
                "key": f"{h.subject_id}::{h.candidate_id}",
                "subject_name": h.subject_name,
                "subject_role": h.subject_role,
                "listed_name": h.listed_name,
                "matched_name": h.matched_name,
                "match_type": h.match_type,
                "deterministic_floor_bucket": h.bucket,
                "anchors": [cmp.model_dump() for cmp in h.anchor_comparisons],
            }
            for h in items
        ],
    }
    system_prompt = (
        "You are VeriUBO Agent 2 (Senior AML/Sanctions Pre-Disambiguation Analyst). "
        "Review each sanctions hit and its deterministic_floor_bucket. "
        "You MAY escalate risk (e.g. from low_risk_suggested_exclude to insufficient_evidence_hold or high_risk_suspected) "
        "if you spot subtle evasion/transliteration/shell-company risk, but you must NEVER downgrade below the deterministic floor. "
        "For each hit key, produce a concise, professional Chinese compliance rationale (1-2 sentences) citing exact anchors and a concrete next action. "
        'Return strict JSON: {"reviews": [{"key": string, "recommended_bucket": "high_risk_suspected"|"insufficient_evidence_hold"|"low_risk_suggested_exclude", "rationale": string, "recommended_action": string}]}.'
    )
    try:
        parsed, meta = llm_client.complete_json(
            system_prompt=system_prompt,
            user_payload=payload,
            max_tokens=700,
            temperature=0.0,
            guardrail_layer="llm_review_plus_p0_anti_downgrade_floor",
        )
        reviews = {
            r.get("key"): r
            for r in (parsed.get("reviews") or [])
            if isinstance(r, dict) and isinstance(r.get("key"), str)
        }
        updated: list[DisambiguatedHit] = []
        for hit in items:
            key = f"{hit.subject_id}::{hit.candidate_id}"
            rev = reviews.get(key)
            if not rev:
                updated.append(hit)
                continue
            final_bucket, escalated, overridden = enforce_disambiguation_floor(
                hit.bucket,
                rev.get("recommended_bucket"),
            )
            new_rationale = str(rev.get("rationale") or "").strip() or hit.rationale
            if overridden:
                new_rationale = f"[确定性围栏拦截 LLM 降级建议，维持 {final_bucket}] {hit.rationale}"
            elif escalated:
                new_rationale = f"[LLM 语义复核上调风险等级 → {final_bucket}] {new_rationale}"
            new_action = str(rev.get("recommended_action") or "").strip() or hit.recommended_action
            updated.append(
                hit.model_copy(
                    update={
                        "bucket": final_bucket,
                        "batch_eligible": (final_bucket == "low_risk_suggested_exclude" and not hit.dispositioned),
                        "rationale": new_rationale,
                        "recommended_action": new_action,
                        "llm_escalated": escalated,
                        "guardrail_override": overridden,
                    }
                )
            )
        return updated, meta
    except LLMUnavailable as exc:
        return items, llm_client.fallback_meta(str(exc), guardrail_layer="deterministic_p0_zero_fn_floor")


def disambiguate_application(case: dict, a: dict, *, allow_llm: bool = True) -> DisambiguationSummary:
    scan = a.get("assurance_record", {}).get("screening", {})
    result = scan.get("result") or {}
    dispositions = {(d["subject_id"], d["candidate_id"]): d["outcome"] for d in scan.get("dispositions", [])}

    items: list[DisambiguatedHit] = []
    for s_row in result.get("subjects", []):
        profile = _subject_profile(case, a, s_row)
        for cand in s_row.get("candidates", []):
            outcome = dispositions.get((s_row["subject_id"], cand["candidate_id"]))
            items.append(classify_candidate(s_row, cand, profile, disposition_outcome=outcome))

    if allow_llm and items:
        items, exec_meta = _enrich_hits_with_llm(items, a.get("company_name", ""))
    else:
        exec_meta = llm_client.fallback_meta(
            "Deterministic P0 floor evaluation.",
            guardrail_layer="deterministic_p0_zero_fn_floor",
        )

    order = {"high_risk_suspected": 0, "insufficient_evidence_hold": 1, "low_risk_suggested_exclude": 2}
    items.sort(key=lambda x: (x.dispositioned, order[x.bucket], -x.score, x.candidate_id))

    high_cnt = sum(1 for x in items if x.bucket == "high_risk_suspected")
    hold_cnt = sum(1 for x in items if x.bucket == "insufficient_evidence_hold")
    low_cnt = sum(1 for x in items if x.bucket == "low_risk_suggested_exclude")
    batch_cnt = sum(1 for x in items if x.batch_eligible)
    saved_minutes = round(low_cnt * 6.5, 1)

    return DisambiguationSummary(
        application_id=a["application_id"],
        version=a["version"],
        total_hits=len(items),
        high_risk_count=high_cnt,
        insufficient_evidence_count=hold_cnt,
        low_risk_suggested_exclude_count=low_cnt,
        batch_eligible_count=batch_cnt,
        estimated_minutes_saved=saved_minutes,
        guardrail_policy=(
            "P0 零漏排硬围栏：永不静默丢弃；自然人缺少出生年份强冲突锚点（仅法域不同）严格留存人工核查；"
            "LLM 仅允许上调风险等级，严禁降级突破确定性底线。"
        ),
        items=items,
        execution_meta=exec_meta,
    )


@router.get("/applications/{application_id}/assurance/disambiguation", response_model=DisambiguationSummary)
def get_disambiguation(application_id: str, request: Request):
    store = request.app.state.store
    with store.connection() as db:
        a = w.read(db, application_id)
        require_policy(a)
        case = store.read(db, a["ownership_case_id"])
        return disambiguate_application(case, a)


@router.post("/applications/{application_id}/assurance/dispositions/batch-exclude", response_model=AssuranceDetail)
def batch_exclude_low_risk(application_id: str, data: BatchExcludeRequest, request: Request):
    """Batch confirm false_positive ONLY for guardrail-approved low_risk_suggested_exclude hits."""
    from . import product_flywheel
    store = request.app.state.store
    with store.connection(True) as db:
        a = w.read(db, application_id)
        require_policy(a)
        if a["version"] != data.expected_version:
            raise HTTPException(409, "Refresh the application before retrying.")
        require_document(a, data.document_id, "screening_evidence")
        gate = c.gates(store, db, a)["sanctions"]
        if set(gate["reason_codes"]) & {"screening_required_or_unavailable", "screening_source_expired"}:
            raise HTTPException(409, "Screen the current roster and list first.")
        case = store.read(db, a["ownership_case_id"])
        # Use deterministic floor check on write path for zero latency & strict policy enforcement
        triage = disambiguate_application(case, a, allow_llm=False)
        by_pair = {(item.subject_id, item.candidate_id): item for item in triage.items}
        scan = a["assurance_record"]["screening"]
        existing = {(d["subject_id"], d["candidate_id"]) for d in scan.get("dispositions", [])}

        for req_item in data.items:
            pair = (req_item.subject_id, req_item.candidate_id)
            triaged = by_pair.get(pair)
            if triaged is None:
                raise HTTPException(422, f"Unknown screening candidate: {req_item.subject_id} / {req_item.candidate_id}")
            if pair in existing:
                raise HTTPException(409, f"Candidate {req_item.candidate_id} already has a disposition.")
            if triaged.bucket != "low_risk_suggested_exclude":
                raise HTTPException(
                    409,
                    f"Safety guardrail blocked batch exclusion for {triaged.listed_name} ({triaged.bucket}). "
                    "Only low_risk_suggested_exclude hits may be batch-confirmed.",
                )

        for req_item in data.items:
            triaged = by_pair[(req_item.subject_id, req_item.candidate_id)]
            anchors = "; ".join(cmp.detail for cmp in triaged.anchor_comparisons if cmp.verdict == "conflict")
            note = f"{data.note} [AI预消歧核验依据: {anchors}]"
            scan["dispositions"].append({
                "document_id": data.document_id,
                "subject_id": req_item.subject_id,
                "candidate_id": req_item.candidate_id,
                "outcome": "false_positive",
                "actor": data.actor,
                "note": note,
                "at": now(),
                "triage_bucket": triaged.bucket,
            })
            w.event(a, data.actor, "sanctions_batch_false_positive", note, data.document_id)
            if data.save_as_precedent:
                product_flywheel.insert_precedent(
                    db,
                    category="sanctions_disambiguation",
                    title=f"同名误报排除：{triaged.subject_name} vs {triaged.listed_name}",
                    scenario_tags=["sanctions", "homonym_false_positive", triaged.match_type],
                    subject_name=triaged.subject_name,
                    decision_outcome="false_positive",
                    rationale=note,
                    source_application_id=application_id,
                    approved_by=data.actor,
                )

        product_flywheel.log_behavior(
            db,
            application_id=application_id,
            event_type="batch_exclude_adopted",
            detail={"count": len(data.items), "actor": data.actor},
        )
        a["version"] += 1
        w.save(db, a)
        return assurance_detail(store, db, a)


def build_executive_brief(store, db, a: dict) -> ExecutiveRiskBrief:
    from . import product_flywheel
    case = store.read(db, a["ownership_case_id"])
    report = w.view(store, db, a)
    triage = disambiguate_application(case, a, allow_llm=False)

    severity_map = {
        "sanctions": ("critical", "制裁名单命中与 OFAC 50% 聚合核查"),
        "ownership": ("critical", "股权穿透与同名股东身份合并确认"),
        "authority": ("high", "开户授权书权限与有效期预检"),
        "customer_risk": ("high", "客户风险评级与强化尽调 (EDD)"),
        "monitoring": ("high", "存量变更警报或到期复审阻断"),
        "identity": ("medium", "经办人与受益所有人逐人身份核验"),
        "external_registry": ("medium", "独立工商 / LEI 登记核对"),
        "registration": ("medium", "基础登记材料确认"),
        "purpose": ("medium", "开户用途与业务合理性确认"),
    }
    action_hints = {
        "sanctions": (
            f"优先处理 {triage.high_risk_count} 条高危疑似、{triage.insufficient_evidence_count} 条证据不足命中；"
            f"{triage.batch_eligible_count} 条低风险同名误报可直接一键批量确认排除。"
            if triage.total_hits else "运行 OFAC SDN 筛查并检查新鲜度。"
        ),
        "ownership": "打开股权穿透图核对同名股东原件，确认合并或拆分后系统自动重算 Leontief 穿透比例与 OFAC 50% 规则。",
        "authority": "客户门户可引导客户通过「自然语言预检」补交含银行开户权限的有效授权书。",
        "customer_risk": "结合业务画像风险信号完成 PEP/负面舆情评级；如属高风险须补齐 EDD 备忘录并设为 90 天复审。",
        "monitoring": "查看「基线 vs 异动 Diff 对比卡」，必要时一键触发客户门户定向换证。",
        "identity": "核对股权名单中所有 ≥25% 受益所有人与控制人的身份凭证。",
        "external_registry": "通过 GLEIF LEI 接口或官方查册截图完成独立登记核验。",
        "registration": "核对企业工商登记摘录原件并登记确认结论。",
        "purpose": "核对开户用途与预期跨境交易规模说明并登记确认结论。",
    }
    sev_order = {"critical": 0, "high": 1, "medium": 2}
    blockers: list[PrioritizedBlocker] = []
    for key in report.get("blockers", []):
        chk = report["checks"].get(key, {})
        sev, title = severity_map.get(key, ("medium", key))
        reasons = ", ".join(chk.get("reason_codes", [])) or "待补充材料或人工复核"
        blockers.append(PrioritizedBlocker(
            severity=sev,
            check=key,
            title=title,
            reason=f"阻断码：{reasons}",
            recommended_action=action_hints.get(key, "打开对应核查项查看原件并登记结论。"),
            evidence_refs=list(chk.get("evidence_refs", [])),
        ))
    blockers.sort(key=lambda b: sev_order[b.severity])

    projections: list[HomonymProjection] = []
    cutoff_pct = float(case.get("ubo_threshold_pct", 25.0))
    for item in case.get("hitl_queue", []):
        if item.get("kind") == "homonym_entity" and item.get("status") != "resolved":
            ca = item.get("candidate_a") or {}
            cb = item.get("candidate_b") or {}
            combined = round(float(ca.get("pct", 0)) + float(cb.get("pct", 0)), 2)
            crosses = combined >= cutoff_pct
            ofac_note = (
                "若其中任一主体确认命中 OFAC 制裁，合并后将直接计入 FAQ 401 累计持股测算。"
                if crosses else "合并后仍低于当前 UBO 披露阈值，但仍需纳入制裁筛查名册。"
            )
            projections.append(HomonymProjection(
                item_id=item["item_id"],
                title=item.get("title", "同名股东身份核验"),
                candidate_a=f"{ca.get('label', '?')} ({ca.get('pct', 0)}%)",
                candidate_b=f"{cb.get('label', '?')} ({cb.get('pct', 0)}%)",
                combined_pct=combined,
                ubo_threshold_pct=cutoff_pct,
                would_cross_ubo_threshold=crosses,
                ofac_50_rule_note=ofac_note,
            ))

    query_terms = [a["company_name"]] + [h.subject_name for h in triage.items[:2]]
    precedents = product_flywheel.find_relevant_precedents(db, blockers=report.get("blockers", []), terms=query_terms, limit=3)

    if any(b.severity == "critical" for b in blockers) or triage.high_risk_count > 0:
        risk_level: Literal["critical", "elevated", "standard", "ready"] = "critical"
    elif blockers:
        risk_level = "elevated" if len(blockers) >= 3 else "standard"
    else:
        risk_level = "ready"

    ai_minutes = round(max(5.0, 6.0 + len(blockers) * 2.5 - min(8.0, triage.estimated_minutes_saved * 0.4)), 1)
    if not blockers:
        ai_minutes = 5.0
    saved = round(max(0.0, 45.0 - ai_minutes), 1)

    # Default deterministic executive headline
    if not blockers:
        headline = "全部 9 项合规门禁均已通过，证据链与原件溯源完整，可由审核员直接签署终审结论。"
        next_step = "打开「最终审批决定」复核摘要并签发批准结论。"
    else:
        top = blockers[0]
        headline = (
            f"当前存在 {len(blockers)} 项审批阻断（首要风险：{top.title}）。"
            f"系统已完成全量材料溯源、Leontief 股权校验与名单预消歧，目标将人工复核耗时从 45 分钟压缩至约 {ai_minutes} 分钟。"
        )
        next_step = f"优先处理【{top.title}】：{top.recommended_action}"

    # Live LLM synthesis for executive narrative (grounded strictly in deterministic figures)
    system_prompt = (
        "You are VeriUBO Agent 2 (Chief KYB/AML Risk Synthesis Assistant). "
        "Given the verified deterministic compliance facts below (blockers, exact Leontief/homonym percentages, "
        "sanctions 3-bucket counts, and recalled historical precedents), write: "
        "1) `headline`: a crisp, decision-oriented Chinese executive risk summary (2 sentences max, MUST preserve exact numbers and NEVER invent entities or approve high-risk cases). "
        "2) `recommended_next_step`: the single highest-priority concrete action for the compliance analyst in Chinese. "
        'Return strict JSON: {"headline": string, "recommended_next_step": string}.'
    )
    try:
        parsed, exec_meta = llm_client.complete_json(
            system_prompt=system_prompt,
            user_payload={
                "company_name": a["company_name"],
                "application_state": report["state"],
                "risk_level": risk_level,
                "blockers": [{"check": b.check, "severity": b.severity, "title": b.title, "reason": b.reason} for b in blockers],
                "homonym_projections": [hp.model_dump() for hp in projections],
                "sanctions_triage": {
                    "high_risk": triage.high_risk_count,
                    "insufficient_hold": triage.insufficient_evidence_count,
                    "low_risk_exclude": triage.low_risk_suggested_exclude_count,
                },
                "precedent_titles": [p["title"] for p in precedents],
                "target_review_minutes": ai_minutes,
            },
            max_tokens=320,
            temperature=0.0,
            guardrail_layer="llm_synthesis_grounded_in_deterministic_facts",
        )
        llm_headline = str(parsed.get("headline") or "").strip()
        llm_next = str(parsed.get("recommended_next_step") or "").strip()
        if llm_headline:
            headline = llm_headline
        if llm_next:
            next_step = llm_next
    except LLMUnavailable as exc:
        exec_meta = llm_client.fallback_meta(
            str(exc),
            guardrail_layer="deterministic_dossier_synthesis",
        )

    return ExecutiveRiskBrief(
        application_id=a["application_id"],
        application_version=a["version"],
        application_state=report["state"],
        risk_level=risk_level,
        headline=headline,
        estimated_ai_assisted_minutes=ai_minutes,
        minutes_saved=saved,
        prioritized_blockers=blockers,
        homonym_projections=projections,
        sanctions_triage={
            "high_risk_suspected": triage.high_risk_count,
            "insufficient_evidence_hold": triage.insufficient_evidence_count,
            "low_risk_suggested_exclude": triage.low_risk_suggested_exclude_count,
            "batch_eligible": triage.batch_eligible_count,
        },
        similar_precedents=precedents,
        recommended_next_step=next_step,
        execution_meta=exec_meta,
    )


@router.get("/applications/{application_id}/investigation/executive-brief", response_model=ExecutiveRiskBrief)
def get_executive_brief(application_id: str, request: Request):
    store = request.app.state.store
    with store.connection() as db:
        a = w.read(db, application_id)
        return build_executive_brief(store, db, a)
