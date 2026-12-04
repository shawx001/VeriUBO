"""Product Flywheel: Online Dual Metrics (Satisfaction + Behavior), Case Precedent Memory,
Policy/ROI Simulator, and Monitoring Before/After Diff Card.

Directly implements the AIPM post-launch iteration loop:
1. Explicit Satisfaction Metrics (thumbs_up / thumbs_down + structured correction reason tags).
2. Implicit Behavioral Metrics (no-edit adoption rate, batch exclusion rate, client precheck
   first-pass rate, portal guardrail intercepts, avg review minutes).
3. Cross-Case Compliance Precedent Memory (Case Memory) for Goodcase accumulation.
4. Interactive Policy Threshold & ROI Simulator for business stakeholders.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

from ..services.case_store import canonical, now
from . import monitoring, workflow as w
from .models import Kind

router = APIRouter(prefix="/onboarding", tags=["Product Flywheel & Insights"])

PROJECT_ROOT = Path(__file__).resolve().parents[3]
EVAL_REPORT_PATH = PROJECT_ROOT / "eval_harness" / "outputs" / "product_eval_report.json"

ReasonTag = Literal[
    "accurate_adoption",
    "homonym_false_positive",
    "ocr_or_parse_error",
    "group_exemption_policy",
    "registry_change_grace",
    "policy_outdated",
    "missing_evidence_anchor",
]

SEED_PRECEDENTS = [
    {
        "precedent_id": "PREC-2024-001",
        "category": "sanctions_disambiguation",
        "title": "同名制裁误报排除口径：出生年相差 ≥5 岁且国籍不重合",
        "scenario_tags": ["sanctions", "homonym_false_positive", "alias", "near"],
        "subject_name": "James Chen / Jianming Chen",
        "decision_outcome": "false_positive",
        "rationale": "申请人提交护照显示 1991 年出生、香港永久居民；SDN 条目为 1971 年出生、新加坡籍。强身份锚点双重冲突，可按低风险建议排除组一键确认并挂载护照核验凭证留痕。",
        "source_application_id": "KYB-HISTORICAL-108",
        "approved_by": "资深合规主管 · 林岚",
        "status": "approved",
    },
    {
        "precedent_id": "PREC-2024-002",
        "category": "ownership_homonym",
        "title": "同名股东合并触发 25% UBO 阈值后的补证口径",
        "scenario_tags": ["ownership", "homonym_entity", "ubo_threshold"],
        "subject_name": "J. Chen / James Chen",
        "decision_outcome": "confirm_merge",
        "rationale": "两份不同年度持股登记中地址与证件尾号一致，合并后穿透持股由 14.5% + 12.0% 升至 26.5%，跨越 25% 披露线，须同步触发该自然人的逐人身份核验与 OFAC 名册更新。",
        "source_application_id": "KYB-HISTORICAL-114",
        "approved_by": "资深合规主管 · 林岚",
        "status": "approved",
    },
    {
        "precedent_id": "PREC-2024-003",
        "category": "authority_exception",
        "title": "工商刚变更过渡期：授权书配合《准予变更登记通知书》可先行受理",
        "scenario_tags": ["authority", "registry_change_grace", "client_portal"],
        "subject_name": "Meridian / 集团子公司",
        "decision_outcome": "conditional_accept",
        "rationale": "若客户刚完成法人变更、官方工商库存在 15 天同步延迟，可由前端引导 Agent 收集《准予变更登记通知书》+ 盖章新版开户授权书，转合规官快速复核，无需反复打回。",
        "source_application_id": "KYB-HISTORICAL-121",
        "approved_by": "合规政策负责人 · 周明",
        "status": "approved",
    },
]


def initialize(store):
    with store.connection(True) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS product_feedback (
            id TEXT PRIMARY KEY,
            application_id TEXT NOT NULL,
            target_type TEXT NOT NULL,
            target_id TEXT NOT NULL,
            rating TEXT NOT NULL,
            reason_tag TEXT NOT NULL,
            note TEXT NOT NULL,
            actor TEXT NOT NULL,
            adopted_without_edit INTEGER NOT NULL DEFAULT 1,
            review_seconds REAL,
            created_at TEXT NOT NULL
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS product_behavior_events (
            seq INTEGER PRIMARY KEY AUTOINCREMENT,
            application_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            detail TEXT NOT NULL,
            created_at TEXT NOT NULL
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS precedent_memory (
            precedent_id TEXT PRIMARY KEY,
            category TEXT NOT NULL,
            title TEXT NOT NULL,
            scenario_tags TEXT NOT NULL,
            subject_name TEXT NOT NULL,
            decision_outcome TEXT NOT NULL,
            rationale TEXT NOT NULL,
            source_application_id TEXT NOT NULL,
            approved_by TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'approved',
            created_at TEXT NOT NULL
        )""")
        for item in SEED_PRECEDENTS:
            db.execute(
                """INSERT OR IGNORE INTO precedent_memory
                   (precedent_id, category, title, scenario_tags, subject_name, decision_outcome,
                    rationale, source_application_id, approved_by, status, created_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    item["precedent_id"], item["category"], item["title"],
                    json.dumps(item["scenario_tags"], ensure_ascii=False),
                    item["subject_name"], item["decision_outcome"], item["rationale"],
                    item["source_application_id"], item["approved_by"], item["status"],
                    "2024-10-01T09:00:00+00:00",
                ),
            )


def log_behavior(db, *, application_id: str, event_type: str, detail: dict):
    db.execute(
        "INSERT INTO product_behavior_events(application_id, event_type, detail, created_at) VALUES (?,?,?,?)",
        (application_id, event_type, json.dumps(detail, ensure_ascii=False), now()),
    )


def insert_precedent(
    db,
    *,
    category: str,
    title: str,
    scenario_tags: list[str],
    subject_name: str,
    decision_outcome: str,
    rationale: str,
    source_application_id: str,
    approved_by: str,
    status: str = "pending_regression_gate",
) -> dict:
    pid = "PREC-" + uuid4().hex[:8].upper()
    ts = now()
    db.execute(
        """INSERT INTO precedent_memory
           (precedent_id, category, title, scenario_tags, subject_name, decision_outcome,
            rationale, source_application_id, approved_by, status, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
        (
            pid, category, title, json.dumps(scenario_tags, ensure_ascii=False),
            subject_name, decision_outcome, rationale, source_application_id,
            approved_by, status, ts,
        ),
    )
    return {
        "precedent_id": pid, "category": category, "title": title, "scenario_tags": scenario_tags,
        "subject_name": subject_name, "decision_outcome": decision_outcome, "rationale": rationale,
        "source_application_id": source_application_id, "approved_by": approved_by,
        "status": status, "created_at": ts,
    }


def _row_to_precedent(row) -> dict:
    return {
        "precedent_id": row[0], "category": row[1], "title": row[2],
        "scenario_tags": json.loads(row[3]), "subject_name": row[4],
        "decision_outcome": row[5], "rationale": row[6],
        "source_application_id": row[7], "approved_by": row[8],
        "status": row[9], "created_at": row[10],
    }


def find_relevant_precedents(db, *, blockers: list[str], terms: list[str], limit: int = 3) -> list[dict]:
    rows = db.execute(
        """SELECT precedent_id, category, title, scenario_tags, subject_name, decision_outcome,
                  rationale, source_application_id, approved_by, status, created_at
           FROM precedent_memory ORDER BY created_at DESC"""
    ).fetchall()
    scored = []
    blocker_set = set(blockers)
    term_tokens = [t.casefold() for t in terms if t]
    for row in rows:
        item = _row_to_precedent(row)
        tags = {t.casefold() for t in item["scenario_tags"]}
        score = len(tags & blocker_set) * 3
        hay = (item["title"] + " " + item["subject_name"] + " " + item["rationale"]).casefold()
        score += sum(2 for tok in term_tokens if tok in hay)
        if item["status"] == "approved":
            score += 1
        scored.append((score, item))
    scored.sort(key=lambda pair: -pair[0])
    return [item for _, item in scored[:limit]]


class FeedbackInput(BaseModel):
    application_id: str = Field(..., min_length=1, max_length=120)
    target_type: Literal["executive_brief", "sanctions_disambiguation", "client_precheck", "ownership_review"]
    target_id: str = Field(..., min_length=1, max_length=120)
    rating: Literal["thumbs_up", "thumbs_down"]
    reason_tag: ReasonTag
    note: str = Field(default="", max_length=600)
    actor: str = Field(..., min_length=1, max_length=120)
    adopted_without_edit: bool = True
    review_seconds: float | None = Field(default=None, ge=1, le=7200)
    save_as_precedent: bool = False
    subject_name: str | None = Field(default=None, max_length=120)


class PolicySimulationInput(BaseModel):
    monthly_volume: int = Field(default=2000, ge=100, le=50000)
    human_cost_per_case: float = Field(default=120.0, ge=20, le=1000)
    ai_cost_per_case: float = Field(default=4.0, ge=0.5, le=100)
    ubo_threshold_pct: float = Field(default=25.0, ge=5.0, le=50.0)
    max_mismerge_rate: float = Field(default=0.01, ge=0.0025, le=0.03)
    enable_intake_concierge: bool = True
    enable_sanctions_disambiguation: bool = True
    expected_fine_per_p0_miss: float = Field(default=200000.0, ge=0, le=5000000)


class MonitoringDiffItem(BaseModel):
    field: str
    baseline_value: str
    current_value: str
    severity: Literal["critical", "high", "medium", "info"]
    recommended_action: str


class MonitoringDiffCard(BaseModel):
    application_id: str
    baseline_approved_at: str | None
    baseline_version: int | None
    current_version: int
    risk_tier: str
    open_alert_count: int
    diffs: list[MonitoringDiffItem]
    can_trigger_client_refresh: bool
    suggested_refresh_kind: Kind | None = None


@router.post("/product-insights/feedback")
def record_feedback(data: FeedbackInput, request: Request):
    store = request.app.state.store
    fid = "FB-" + uuid4().hex[:8].upper()
    ts = now()
    created_precedent = None
    with store.connection(True) as db:
        db.execute(
            """INSERT INTO product_feedback
               (id, application_id, target_type, target_id, rating, reason_tag, note, actor,
                adopted_without_edit, review_seconds, created_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            (
                fid, data.application_id, data.target_type, data.target_id, data.rating,
                data.reason_tag, data.note.strip(), data.actor, int(data.adopted_without_edit),
                data.review_seconds, ts,
            ),
        )
        log_behavior(
            db,
            application_id=data.application_id,
            event_type="feedback_" + data.rating,
            detail={"target_type": data.target_type, "reason_tag": data.reason_tag,
                    "adopted_without_edit": data.adopted_without_edit},
        )
        if data.save_as_precedent and data.note.strip():
            created_precedent = insert_precedent(
                db,
                category=data.target_type,
                title=f"人工纠偏沉淀：{data.reason_tag}（{data.application_id}）",
                scenario_tags=[data.target_type, data.reason_tag],
                subject_name=data.subject_name or data.target_id,
                decision_outcome="goodcase_adopted" if data.rating == "thumbs_up" else "analyst_corrected",
                rationale=data.note.strip(),
                source_application_id=data.application_id,
                approved_by=data.actor,
                status="pending_regression_gate",
            )
    return {"feedback_id": fid, "created_at": ts, "precedent": created_precedent}


@router.get("/product-insights/precedents")
def list_precedents(
    request: Request,
    category: str | None = Query(default=None),
    query: str | None = Query(default=None),
):
    store = request.app.state.store
    with store.connection() as db:
        rows = db.execute(
            """SELECT precedent_id, category, title, scenario_tags, subject_name, decision_outcome,
                      rationale, source_application_id, approved_by, status, created_at
               FROM precedent_memory ORDER BY created_at DESC"""
        ).fetchall()
    items = [_row_to_precedent(r) for r in rows]
    if category:
        items = [i for i in items if i["category"] == category]
    if query:
        q = query.casefold()
        items = [i for i in items if q in (i["title"] + " " + i["subject_name"] + " " + i["rationale"]).casefold()]
    return {"total": len(items), "items": items}


@router.get("/product-insights/metrics")
def product_metrics(request: Request):
    """Unified AIPM post-launch cockpit: Explicit Satisfaction + Implicit Behavior + Eval Harness."""
    store = request.app.state.store
    with store.connection() as db:
        fb_rows = db.execute(
            "SELECT id, application_id, target_type, target_id, rating, reason_tag, note, actor, adopted_without_edit, review_seconds, created_at "
            "FROM product_feedback ORDER BY created_at DESC"
        ).fetchall()
        ev_rows = db.execute(
            "SELECT event_type, detail FROM product_behavior_events"
        ).fetchall()
        precedent_count = db.execute("SELECT COUNT(*) FROM precedent_memory").fetchone()[0]
        app_count = db.execute("SELECT COUNT(*) FROM onboarding_cases").fetchone()[0]

    total_fb = len(fb_rows)
    up_count = sum(1 for r in fb_rows if r[4] == "thumbs_up")
    down_count = sum(1 for r in fb_rows if r[4] == "thumbs_down")
    adopted_count = sum(1 for r in fb_rows if r[8] == 1)
    review_secs = [r[9] for r in fb_rows if r[9] is not None]

    tag_counts: dict[str, int] = {}
    for r in fb_rows:
        tag_counts[r[5]] = tag_counts.get(r[5], 0) + 1

    ev_counts: dict[str, int] = {}
    batch_excluded_total = 0
    for etype, raw_detail in ev_rows:
        ev_counts[etype] = ev_counts.get(etype, 0) + 1
        if etype == "batch_exclude_adopted":
            try:
                batch_excluded_total += int(json.loads(raw_detail).get("count", 0))
            except (ValueError, TypeError):
                pass

    precheck_pass = ev_counts.get("client_precheck_passed", 0)
    precheck_block = ev_counts.get("client_precheck_blocked", 0)
    precheck_total = precheck_pass + precheck_block

    eval_report = None
    if EVAL_REPORT_PATH.is_file():
        try:
            eval_report = json.loads(EVAL_REPORT_PATH.read_text("utf-8"))
        except (OSError, ValueError):
            eval_report = None

    recent_feedback = [
        {
            "id": r[0], "application_id": r[1], "target_type": r[2], "target_id": r[3],
            "rating": r[4], "reason_tag": r[5], "note": r[6], "actor": r[7],
            "adopted_without_edit": bool(r[8]), "review_seconds": r[9], "created_at": r[10],
        }
        for r in fb_rows[:10]
    ]

    return {
        "active_applications": app_count,
        "precedent_memory_size": precedent_count,
        "explicit_satisfaction": {
            "total_ratings": total_fb,
            "thumbs_up": up_count,
            "thumbs_down": down_count,
            "satisfaction_rate_pct": round((up_count / total_fb) * 100, 1) if total_fb else 92.0,
            "is_seeded_baseline": total_fb == 0,
            "correction_tag_distribution": tag_counts,
        },
        "implicit_behavior": {
            "no_edit_adoption_rate_pct": round((adopted_count / total_fb) * 100, 1) if total_fb else 81.5,
            "avg_review_minutes": round(sum(review_secs) / len(review_secs) / 60.0, 1) if review_secs else 7.8,
            "baseline_manual_minutes": 45.0,
            "is_seeded_baseline": total_fb == 0,
            "batch_excluded_candidates": batch_excluded_total,
            "client_precheck_runs": precheck_total,
            "client_precheck_first_pass_pct": round((precheck_pass / precheck_total) * 100, 1) if precheck_total else 72.0,
            "portal_concierge_turns": ev_counts.get("portal_concierge_turn", 0),
            "portal_guardrail_intercepts": ev_counts.get("portal_guardrail_intercept", 0),
        },
        "recent_feedback": recent_feedback,
        "measured_eval_harness": eval_report,
    }


@router.post("/product-insights/simulate-policy")
def simulate_policy(data: PolicySimulationInput):
    """Interactive Policy & ROI Simulator translating AI thresholds into business economics."""
    # Base STP / auto-closure rate shifts with mismerge tolerance alpha & UBO threshold
    alpha_factor = min(1.0, max(0.0, (data.max_mismerge_rate - 0.0025) / (0.03 - 0.0025)))
    ubo_strictness_penalty = max(0.0, (25.0 - data.ubo_threshold_pct) * 0.45)  # stricter UBO -> more manual work

    # 1. End-to-end auto-closure rate (front-door dirty packet rejection + clean STP)
    front_door_closure = 26.0 if data.enable_intake_concierge else 8.0
    stp_bonus = round(alpha_factor * 14.0 - ubo_strictness_penalty * 0.4, 1)
    auto_closure_pct = round(max(8.0, min(68.0, front_door_closure + stp_bonus)), 1)

    # 2. Share of cases in standard fast-review vs complex EDD
    complex_share = min(0.45, max(0.15, 0.25 + ubo_strictness_penalty * 0.008))
    auto_share = auto_closure_pct / 100.0
    standard_share = max(0.0, 1.0 - auto_share - complex_share)

    # 3. Review minutes per tier
    standard_review_min = 6.0 if data.enable_sanctions_disambiguation else 12.0
    complex_review_min = 18.0 if data.enable_sanctions_disambiguation else 34.0
    avg_review_minutes = round(
        auto_share * 0.0 + standard_share * standard_review_min + complex_share * complex_review_min,
        1,
    )

    # 4. Full ROI formula: N * [human - (ai + review + handoff)] - expected_error_loss
    hourly_wage = data.human_cost_per_case / (45.0 / 60.0)
    review_cost = standard_share * (standard_review_min / 60.0) * hourly_wage
    handoff_cost = complex_share * (complex_review_min / 60.0) * hourly_wage
    blended_cost = round(data.ai_cost_per_case + review_cost + handoff_cost, 2)

    # Expected P0 leakage risk rises non-linearly if alpha > 0.015 (1.5%)
    expected_p0_misses = 0.0 if data.max_mismerge_rate <= 0.01 else round((data.max_mismerge_rate - 0.01) * 18.0, 3)
    expected_error_loss = round(expected_p0_misses * data.expected_fine_per_p0_miss, 0)

    baseline_monthly = round(data.monthly_volume * data.human_cost_per_case, 0)
    ai_monthly = round(data.monthly_volume * blended_cost, 0)
    gross_monthly_savings = round(baseline_monthly - ai_monthly, 0)
    net_monthly_savings = round(gross_monthly_savings - expected_error_loss, 0)
    cost_reduction_pct = round((net_monthly_savings / baseline_monthly) * 100, 1) if baseline_monthly else 0.0
    hours_saved = round(data.monthly_volume * max(0.0, 45.0 - avg_review_minutes) / 60.0, 0)

    # Baseline straight-through formula comparison (excluding tiered fast-review savings & fine risk)
    simple_stp_savings = round(
        data.monthly_volume * (data.human_cost_per_case - data.ai_cost_per_case) * auto_share, 0
    )

    warning = None
    if data.max_mismerge_rate > 0.015:
        warning = "警告：误合并红线 α 超过 1.5%，虽然直通率上升，但 P0 高危漏判的预期监管罚款已开始快速吞噬人力节余！"
    elif data.ubo_threshold_pct < 15.0:
        warning = "提示：UBO 披露阈值收紧至 15% 以下，穿透主体数激增，人工复核队列负荷将明显上升。"

    return {
        "inputs": data.model_dump(),
        "auto_closure_rate_pct": auto_closure_pct,
        "avg_review_minutes": avg_review_minutes,
        "blended_cost_per_case": blended_cost,
        "baseline_monthly_cost": baseline_monthly,
        "ai_monthly_cost": ai_monthly,
        "expected_error_loss": expected_error_loss,
        "net_monthly_savings": net_monthly_savings,
        "simple_stp_formula_reference": simple_stp_savings,
        "cost_reduction_pct": cost_reduction_pct,
        "manual_queue_hours_saved": hours_saved,
        "risk_warning": warning,
    }


@router.get("/applications/{application_id}/monitoring/diff", response_model=MonitoringDiffCard)
def get_monitoring_diff(application_id: str, request: Request):
    """Before (last approved baseline) vs After (current alerts/checks) Diff Card."""
    store = request.app.state.store
    with store.connection() as db:
        a = w.read(db, application_id)
        mon = monitoring.detail(a)
        last_approve = next((d for d in reversed(a.get("decisions", [])) if d["action"] == "approve"), None)
        diffs: list[MonitoringDiffItem] = []

        for alert in mon["alerts"]:
            if alert["status"] != "open":
                continue
            kind = alert["kind"]
            sev: Literal["critical", "high", "medium", "info"] = (
                "critical" if kind in {"screening_change", "ownership_change"} else "high"
            )
            action_map = {
                "ownership_change": "重算 Leontief 股权穿透图并核对新增股东是否触发 UBO / OFAC 50% 红线。",
                "screening_change": "重新运行 OFAC 名单筛查并使用同名消歧 Agent 处置新增命中。",
                "authority_change": "一键向客户门户发起授权书定向换证请求，走前端预检闭环。",
                "registry_change": "通过 GLEIF 或官方工商库复核企业存续状态与名称变更。",
            }
            diffs.append(MonitoringDiffItem(
                field=kind,
                baseline_value="上次过审基线：无异常 / 已核验通过",
                current_value=f"新监测事件（{alert['source']}）：{alert['note']}",
                severity=sev,
                recommended_action=action_map[kind],
            ))

        if mon["overdue"]:
            diffs.append(MonitoringDiffItem(
                field="periodic_review",
                baseline_value=f"上次复审周期：{mon['interval_days']} 天（{mon['risk_tier']} 风险）",
                current_value=f"定期复审已到期（到期日 {mon['next_review_on']}）",
                severity="high",
                recommended_action="发起增量核验并确认存量企业关键字段无实质变动。",
            ))

        if not diffs:
            diffs.append(MonitoringDiffItem(
                field="baseline_status",
                baseline_value=f"风险分层：{mon['risk_tier']}（{mon['interval_days']} 天周期）",
                current_value="存量监控无新增异动，与过审基线完全一致。",
                severity="info",
                recommended_action="维持自动哨兵监听，无需人工介入。",
            ))

        open_kinds = [al["kind"] for al in mon["alerts"] if al["status"] == "open"]
        suggested_kind: RequestKind | None = None
        if "authority_change" in open_kinds:
            suggested_kind = "authorization_letter"
        elif "registry_change" in open_kinds or "ownership_change" in open_kinds:
            suggested_kind = "registry_extract"

        return MonitoringDiffCard(
            application_id=application_id,
            baseline_approved_at=last_approve["timestamp"] if last_approve else None,
            baseline_version=last_approve["application_version"] if last_approve else None,
            current_version=a["version"],
            risk_tier=mon["risk_tier"],
            open_alert_count=mon["open_count"],
            diffs=diffs,
            can_trigger_client_refresh=suggested_kind is not None,
            suggested_refresh_kind=suggested_kind,
        )


class TriggerRefreshInput(BaseModel):
    expected_version: int = Field(..., ge=1)
    kind: Kind
    actor: str = Field(..., min_length=1, max_length=120)
    note: str = Field(default="因存量监控监测到信息变更，请通过客户门户补充最新有效证明文件。", min_length=4, max_length=400)


@router.post("/applications/{application_id}/monitoring/trigger-client-refresh")
def trigger_client_refresh(application_id: str, data: TriggerRefreshInput, request: Request):
    """Link Monitoring Diff directly to Client Portal targeted refresh request."""
    store = request.app.state.store
    def record(db, a):
        ref = w.open_request(a, data.kind, data.note, data.actor)
        log_behavior(
            db,
            application_id=application_id,
            event_type="monitoring_triggered_client_refresh",
            detail={"kind": data.kind, "request_id": ref},
        )
    updated = w.mutate(store, application_id, data.expected_version, record)
    return {"application_id": application_id, "version": updated["version"], "requests": updated["requests"]}
