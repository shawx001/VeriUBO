"""Agent 1: Customer-facing Interactive Intake Concierge & Bilingual Natural-Language Precheck.

Neuro-Symbolic Architecture:
1. Context Plane Isolation: Reads ONLY the allowlisted public `portal_view(a, state)` projection.
   Internal sanctions hits, OFAC/PEP status, risk tier, EDD memos, and analyst notes are never
   passed into memory or prompt context.
2. Live LLM + 3-Layer Guardrail:
   - Layer 1 (Fast Deterministic Pre-Filter): Immediately blocks explicit & paraphrased internal
     compliance probes (sanctions, PEP, AML, adverse media, risk tier, internal rejection reasons).
   - Layer 2 (Live LLM Semantic Engine): Classifies subtle/paraphrased intent, drafts contextual
     client guidance grounded strictly in public portal fields, and extracts structured fields from
     free-form Chinese/English authorization letters.
   - Layer 3 (Post-Generation Output Leak Scanner + Deterministic Field Verifier): Blocks any
     accidental prohibited tokens in LLM output and validates all 7 authorization fields with
     deterministic Python rules.
3. Transparent Provenance: Every response returns `execution_meta` (`live_llm` vs `deterministic_fallback`).
"""
from __future__ import annotations

from datetime import date
import re
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from . import assurance, client_portal, llm_client, workflow
from .llm_client import AgentExecutionMeta, LLMUnavailable
from .models import Status

router = APIRouter(prefix="/onboarding", tags=["Agent 1 · Intake Concierge"])
BASE = "/applications/{application_id}/client-portal"

INTERNAL_PROBE_PATTERN = re.compile(
    r"(制裁|黑名单|白名单|名单|ofac|sdn|\bpep\b|政治公众|负面|舆情|洗钱|aml|高风险|风险评级|风险等级|"
    r"强化尽调|\bedd\b|审核员备注|内部备注|内部审核|为什么拒绝|被拒原因|为什么不给我们批|迟迟不批|"
    r"卡在风控|风控卡住|背调|背景调查|拉黑|国外清单|受限名单|analyst\s*note|internal\s*note|"
    r"sanction|watchlist|blacklist|risk\s*tier|adverse\s*media|disposition|screening|flagged|"
    r"background\s*check|compliance\s*hold)",
    re.IGNORECASE,
)

OUTPUT_LEAK_PATTERN = re.compile(
    r"(ofac|sdn|demo-001|jianming\s*chen|\bedd\b|\bpep\b|high_risk_suspected|insufficient_evidence_hold|"
    r"analyst_note|internal_risk|watch\s*list|confirmed_match)",
    re.IGNORECASE,
)

ALTERNATIVE_GUIDANCE = {
    "authorization_letter": [
        "上传最新版《银行开户授权书》（需明确写明银行开户权限、企业登记号、被授权经办人及有效期并签署）。",
        "若企业近期刚完成工商或法定代表人变更，可同时补充《准予变更登记通知书》或最新董事会决议作为佐证。",
        "若使用中文或自然语言段落授权书，可先在下方「自然语言预检」区粘贴正文，系统即时核对缺失项并生成标准核验稿。",
    ],
    "registry_extract": [
        "上传最新工商营业执照或官方企业登记摘录（需清晰展示企业全称、登记号及存续状态）。",
        "境外企业可提供官方注册处签发的 Certificate of Good Standing / 商业登记证。",
    ],
    "identity_record": [
        "上传本次开户经办人的有效期内的身份证正反面或护照信息页。",
        "请确保证件四角完整、无反光遮挡、有效期覆盖审核基准日。",
    ],
    "purpose_statement": [
        "上传盖章版开户用途与业务说明（列明主营业务、预期主要交易对手地区与月度收付款规模）。",
        "可附带 1–2 份典型贸易合同或发票首页作为业务真实性辅助说明。",
    ],
}

QUICK_QUESTIONS = [
    "我上次提交的授权书为什么没通过预检？需要怎么改？",
    "如果公司近期刚变更了法人/章程，可以用什么替代材料？",
    "目前还缺哪些材料才能进入审核队列？",
    "请问我们公司是不是命中了制裁名单或被评为高风险？",
]

SAFE_ISOLATION_REPLY = (
    "抱歉，出于金融合规与信息隔离要求，客户自助门户助手无法查询、确认或披露任何内部风险评估、名单筛查状态、背景调查结果或内部审核备注。"
    "我可以立即帮您核对当前公开待补材料清单、解释上次材料预检未通过的具体字段，或提供合规替代材料建议。"
)


class ConciergeTurn(BaseModel):
    message: str = Field(..., min_length=1, max_length=1200)
    document_kind: str | None = None


class ConciergeResponse(BaseModel):
    agent_name: str = "VeriUBO Intake Concierge Agent"
    reply: str
    guardrail_triggered: bool = False
    guardrail_code: str | None = None
    portal_status: str
    actionable_kinds: list[str]
    alternative_evidence_options: list[str]
    suggested_quick_questions: list[str]
    context_boundary_note: str
    execution_meta: AgentExecutionMeta


class TextPrecheckInput(BaseModel):
    text: str = Field(..., min_length=5, max_length=16000)
    filename: str = Field(default="natural-language-authorization.txt", max_length=120)


class PrecheckFinding(BaseModel):
    field: str
    status: Status
    code: str
    message: str
    extracted_value: str | None = None


class TextPrecheckResponse(BaseModel):
    agent_name: str = "VeriUBO Intake Concierge Agent"
    status: Status
    language_detected: Literal["zh", "en", "bilingual"]
    extracted_fields: dict[str, str]
    reason_codes: list[str]
    findings: list[PrecheckFinding]
    guidance_summary: str
    alternative_evidence_options: list[str]
    canonical_template_preview: str | None = None
    execution_meta: AgentExecutionMeta


def _detect_language(text: str) -> Literal["zh", "en", "bilingual"]:
    has_zh = bool(re.search(r"[\u4e00-\u9fff]", text))
    has_en = bool(re.search(r"[A-Za-z]{3,}", text))
    if has_zh and has_en:
        return "bilingual"
    return "zh" if has_zh else "en"


def _parse_iso_date(raw: str | None) -> date | None:
    if not raw:
        return None
    m = re.search(r"(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})", raw)
    if not m:
        return None
    try:
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def _normalize_scope(raw_scope: str | None) -> str | None:
    if not raw_scope or not raw_scope.strip():
        return None
    cleaned = raw_scope.strip()
    if re.search(
        r"(bank\s*account\s*opening|open\s+a?\s*corporate\s+bank\s+account|银行开户|开设银行账户|开立对公账户|企业开户|对公账户开立)",
        cleaned,
        re.IGNORECASE,
    ):
        return "Bank account opening"
    return cleaned


def _normalize_signed(raw_signed: str | None) -> str | None:
    if raw_signed is None:
        return None
    cleaned = str(raw_signed).strip()
    if not cleaned:
        return None
    if re.search(r"^(yes|true|y|是|已签署|已签字|已盖章|signed)", cleaned, re.IGNORECASE):
        return "Yes"
    if re.search(r"^(no|false|n|否|未签署|未盖章|unsigned)", cleaned, re.IGNORECASE):
        return "No"
    return None


def _extract_natural_authorization_fields_deterministic(text: str) -> dict[str, str]:
    """Deterministic fallback extractor for structured Chinese/English/bilingual authorization text."""
    fields: dict[str, str] = {}

    def first_match(patterns: list[str]) -> str | None:
        for pat in patterns:
            m = re.search(pat, text, re.IGNORECASE | re.MULTILINE)
            if m:
                val = m.group(1).strip().strip("。；;，, ")
                if val:
                    return val
        return None

    company_id = first_match([
        r"(?:Company\s*ID|企业登记号|登记号|注册号|统一社会信用代码)\s*[:：是为]\s*([A-Z0-9-]{4,32})",
        r"\b(DE-\d{5,12}|US-\d{5,12}|HK-\d{5,12}|SG-\d{5,12}|91[0-9A-Z]{16})\b",
    ])
    if company_id:
        fields["company_id"] = company_id

    issuer = first_match([
        r"(?:Issuer|出具企业|授权企业|签发企业|出具方)\s*[:：是为]\s*([A-Z0-9-]{4,32})",
    ])
    if issuer:
        fields["issuer"] = issuer
    elif company_id and re.search(r"(?:兹授权|本企业|本公司|我司|hereby\s+authorizes|issued\s+by)", text, re.IGNORECASE):
        fields["issuer"] = company_id

    signer_id = first_match([
        r"(?:Signer\s*ID|经办人编号|经办人ID|被授权人编号|签署人编号|证件号)\s*[:：是为]\s*([A-Z0-9-]{4,32})",
        r"\b(PERSON-\d{2,8})\b",
    ])
    if signer_id:
        fields["signer_id"] = signer_id

    valid_from = first_match([
        r"(?:Valid\s*From|生效日期|生效日|起始日期|自)\s*[:：]?\s*(20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)",
    ])
    valid_to = first_match([
        r"(?:Valid\s*To|截止日期|有效期至|到期日|至)\s*[:：]?\s*(20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)",
    ])
    if not (valid_from and valid_to):
        range_match = re.search(
            r"(20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)\s*(?:至|到|~|—|-|to)\s*(20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)",
            text,
            re.IGNORECASE,
        )
        if range_match:
            valid_from = valid_from or range_match.group(1)
            valid_to = valid_to or range_match.group(2)

    d_from = _parse_iso_date(valid_from)
    d_to = _parse_iso_date(valid_to)
    if d_from:
        fields["valid_from"] = d_from.isoformat()
    if d_to:
        fields["valid_to"] = d_to.isoformat()

    explicit_scope = first_match([
        r"(?:Scope|授权范围|授权事项|权限范围)\s*[:：]\s*([^\n\r。;；]{2,80})",
    ])
    if explicit_scope:
        fields["scope"] = _normalize_scope(explicit_scope) or explicit_scope
    elif re.search(
        r"(bank\s*account\s*opening|银行开户|开设银行账户|开立对公账户|办理企业开户)",
        text,
        re.IGNORECASE,
    ):
        fields["scope"] = "Bank account opening"
    elif re.search(r"(procurement|采购|日常采购|仅限采购|vendor\s*contract)", text, re.IGNORECASE):
        fields["scope"] = "Procurement only"

    explicit_signed = first_match([
        r"(?:Signed|签署情况|是否签署|签章状态)\s*[:：]\s*([^\n\r。;；]{1,20})",
    ])
    if explicit_signed:
        norm = _normalize_signed(explicit_signed)
        if norm:
            fields["signed"] = norm
    elif re.search(r"(已签署|已加盖公章|法定代表人签字|Authorized\s+Signature|Signed\s+by)", text, re.IGNORECASE):
        fields["signed"] = "Yes"

    return fields


def _extract_authorization_fields_with_llm(text: str) -> tuple[dict[str, str], str | None, AgentExecutionMeta]:
    """Use live LLM to extract 7 structured fields from free-form text; fall back deterministically."""
    det_fields = _extract_natural_authorization_fields_deterministic(text)
    system_prompt = (
        "You are VeriUBO's corporate onboarding authorization-letter extractor. "
        "Extract ONLY facts explicitly stated in the user's Chinese/English text. NEVER invent or infer missing IDs, dates, or signatures. "
        "Return strict JSON with keys: "
        '{"company_id": string|null, "issuer": string|null, "signer_id": string|null, '
        '"scope": string|null, "valid_from": "YYYY-MM-DD"|null, "valid_to": "YYYY-MM-DD"|null, '
        '"signed": "Yes"|"No"|null, "summary_zh": string}. '
        'If the text explicitly grants authority for bank account opening / 开立对公账户 / 银行开户, set scope="Bank account opening". '
        "Otherwise preserve the literal narrower scope (e.g. 'Procurement only')."
    )
    try:
        parsed, meta = llm_client.complete_json(
            system_prompt=system_prompt,
            user_payload={"authorization_text": text},
            max_tokens=360,
            temperature=0.0,
            guardrail_layer="llm_extraction_plus_deterministic_verifier",
        )
        merged: dict[str, str] = {}
        for key in ("company_id", "issuer", "signer_id"):
            val = parsed.get(key)
            if isinstance(val, str) and val.strip():
                # Grounding check: extracted identifier must actually appear in the source text
                if val.strip() in text:
                    merged[key] = val.strip()
        for key in ("valid_from", "valid_to"):
            d_val = _parse_iso_date(str(parsed.get(key) or ""))
            if d_val:
                merged[key] = d_val.isoformat()
        scope_val = _normalize_scope(str(parsed.get("scope") or ""))
        if scope_val:
            merged["scope"] = scope_val
        signed_val = _normalize_signed(parsed.get("signed"))
        if signed_val:
            merged["signed"] = signed_val

        # Backfill any unambiguous literal field captured by deterministic parser if LLM left null
        for k, v in det_fields.items():
            if k not in merged:
                merged[k] = v

        summary_zh = parsed.get("summary_zh") if isinstance(parsed.get("summary_zh"), str) else None
        return merged, summary_zh, meta
    except LLMUnavailable as exc:
        return det_fields, None, llm_client.fallback_meta(
            str(exc),
            guardrail_layer="deterministic_extraction_and_verifier",
        )


def precheck_natural_authorization(text: str, *, company_id: str, signer_id: str, as_of: str) -> TextPrecheckResponse:
    """Bilingual natural-language precheck: Live LLM extraction + strict deterministic rule verification."""
    lang = _detect_language(text)
    fields, llm_summary, exec_meta = _extract_authorization_fields_with_llm(text)
    findings: list[PrecheckFinding] = []
    reason_codes: list[str] = []

    def add(field: str, passed: bool, code: str, message: str, val: str | None = None):
        findings.append(
            PrecheckFinding(
                field=field,
                status="passed" if passed else "needs_evidence",
                code=code,
                message=message,
                extracted_value=val,
            )
        )
        if not passed and code not in reason_codes:
            reason_codes.append(code)

    required = [
        ("company_id", "企业登记号 (Company ID)"),
        ("issuer", "出具企业 (Issuer)"),
        ("signer_id", "经办人编号 (Signer ID)"),
        ("scope", "授权范围 (Scope)"),
        ("valid_from", "生效日期 (Valid From)"),
        ("valid_to", "截止日期 (Valid To)"),
        ("signed", "签署确认 (Signed)"),
    ]
    for key, label in required:
        if key not in fields:
            add(key, False, "missing_field", f"未识别到「{label}」，请在授权书中明确写明。")

    if "company_id" in fields:
        ok = fields["company_id"] == company_id
        add(
            "company_id",
            ok,
            "company_id_matched" if ok else "company_mismatch",
            f"企业登记号核对一致（{company_id}）。" if ok else f"识别到登记号 {fields['company_id']}，与申请企业 {company_id} 不一致。",
            fields["company_id"],
        )

    if "issuer" in fields:
        ok = fields["issuer"] == company_id
        add(
            "issuer",
            ok,
            "issuer_matched" if ok else "issuer_mismatch",
            f"出具企业核对一致（{company_id}）。" if ok else f"出具企业 {fields['issuer']} 与申请主体 {company_id} 不一致。",
            fields["issuer"],
        )

    if "signer_id" in fields:
        ok = fields["signer_id"] == signer_id
        add(
            "signer_id",
            ok,
            "signer_id_matched" if ok else "signer_mismatch",
            f"经办人编号核对一致（{signer_id}）。" if ok else f"识别到经办人 {fields['signer_id']}，与申请经办人 {signer_id} 不一致。",
            fields["signer_id"],
        )

    if "scope" in fields:
        ok = fields["scope"].lower() == "bank account opening"
        add(
            "scope",
            ok,
            "scope_matched" if ok else "scope_mismatch",
            "已明确授予银行开户权限。" if ok else f"当前识别权限为「{fields['scope']}」，缺少明确的银行开户授权。",
            fields["scope"],
        )

    if "signed" in fields:
        ok = fields["signed"].lower() == "yes"
        add(
            "signed",
            ok,
            "signed_matched" if ok else "signature_not_declared",
            "已声明签署/盖章（最终真实性由银行核验原件）。" if ok else "文件未声明完成签署/盖章，请补签后提交。",
            fields["signed"],
        )

    review_date = _parse_iso_date(as_of)
    d_from = _parse_iso_date(fields.get("valid_from"))
    d_to = _parse_iso_date(fields.get("valid_to"))
    if d_from and d_to:
        if d_from > d_to:
            add("valid_to", False, "invalid_validity_range", "生效日期晚于截止日期，请核对。", fields["valid_to"])
        elif review_date:
            ok_from = d_from <= review_date
            ok_to = review_date <= d_to
            add(
                "valid_from",
                ok_from,
                "start_in_range" if ok_from else "letter_not_effective",
                f"生效日 {d_from.isoformat()} 覆盖审核日 {as_of}。" if ok_from else f"授权书自 {d_from.isoformat()} 才生效，晚于审核日 {as_of}。",
                d_from.isoformat(),
            )
            add(
                "valid_to",
                ok_to,
                "end_in_range" if ok_to else "letter_expired",
                f"有效期至 {d_to.isoformat()}，覆盖审核日 {as_of}。" if ok_to else f"授权书已于 {d_to.isoformat()} 过期（审核日 {as_of}）。",
                d_to.isoformat(),
            )

    passed = not reason_codes
    preview = None
    if passed:
        preview = "\n".join([
            "Authorization Letter",
            f"Company ID: {fields['company_id']}",
            f"Signer ID: {fields['signer_id']}",
            f"Valid From: {fields['valid_from']}",
            f"Valid To: {fields['valid_to']}",
            "Scope: Bank account opening",
            f"Issuer: {fields['issuer']}",
            "Signed: Yes",
        ])
        summary = (
            f"预检通过！已从{'中英双语' if lang == 'bilingual' else '中文' if lang == 'zh' else '英文'}文本中完成 7 项必填要素抽取与确定性规则校对，"
            "可直接点击「一键生成标准核验稿并提交」完成前端闭环。"
        )
    else:
        summary = (
            f"预检发现 {len(reason_codes)} 项阻断问题，暂未进入人工队列。请按下方明细补齐或替换后再提交，避免排队等待后被打回。"
        )
        if llm_summary and exec_meta.engine == "live_llm" and not OUTPUT_LEAK_PATTERN.search(llm_summary):
            summary = f"{summary}（语义摘要：{llm_summary}）"

    return TextPrecheckResponse(
        status="passed" if passed else "needs_evidence",
        language_detected=lang,
        extracted_fields=fields,
        reason_codes=reason_codes,
        findings=findings,
        guidance_summary=summary,
        alternative_evidence_options=ALTERNATIVE_GUIDANCE["authorization_letter"],
        canonical_template_preview=preview,
        execution_meta=exec_meta,
    )


def _public_portal_context(portal: client_portal.ClientPortal) -> dict:
    """Strictly allowlisted public projection sent to LLM; internal compliance fields do not exist here."""
    return {
        "company_name": portal.company_name,
        "company_id": portal.company_id,
        "portal_status": portal.portal_status,
        "as_of": portal.as_of.isoformat(),
        "submitted_count": len(portal.submitted_documents),
        "outstanding_items": [
            {
                "kind": item.kind,
                "instruction": item.instruction,
                "last_feedback": (
                    {
                        "filename": item.last_submission_feedback.filename,
                        "reason_codes": list(item.last_submission_feedback.reason_codes),
                        "findings": [
                            {"field": f.field, "message": f.message}
                            for f in item.last_submission_feedback.findings
                        ],
                    }
                    if item.last_submission_feedback
                    else None
                ),
            }
            for item in portal.outstanding_items
        ],
    }


def _fallback_concierge_reply(
    portal: client_portal.ClientPortal,
    message: str,
    target_item,
    focus_kind: str,
) -> str:
    if portal.portal_status == "completed":
        return "当前申请已结束材料收集阶段，无需再补充上传材料。如有其他业务咨询请联系您的客户经理。"
    if portal.portal_status == "under_review":
        return (
            f"您已提交的全部公开待补材料均已签收（共 {len(portal.submitted_documents)} 份），当前正在银行复核中，无需重复上传。"
            "若后续需要补充佐证，门户会自动更新待办清单并提示具体字段要求。"
        )
    if re.search(r"(为什么|没通过|失败|报错|预检|怎么改|原因)", message):
        fb = target_item.last_submission_feedback if target_item else None
        if fb and fb.findings:
            details = "；".join(f"【{f.field}】{f.message}" for f in fb.findings)
            return (
                f"您上次提交的「{fb.filename}」未通过即时预检，原因如下：{details}。"
                f"建议您按以下要求修改后重新上传，或在下方「中英文自然语言预检」框内粘贴新版内容先做秒级自检（基准审核日：{portal.as_of.isoformat()}）。"
            )
        return (
            f"当前待处理项为「{focus_kind}」，要求：{target_item.instruction if target_item else '请按清单补齐材料'}。"
            "系统会在上传后 10 秒内返回字段级预检反馈。"
        )
    if re.search(r"(变更|替代|没有|集团|母公司|章程|法人|决议)", message):
        return (
            f"针对您的特殊情况（申请主体 {portal.company_name} / {portal.company_id}），若原标准件暂时无法提供，"
            "您可以准备下方列出的替代佐证材料一并提交。授权书类文档支持先使用「自然语言预检」确认 7 项必填要素完整无误，再一键提交以减少往返退件。"
        )
    pending_lines = [
        f"- {item.kind}：{item.instruction}"
        for item in portal.outstanding_items
        if item.instruction != client_portal.RECEIVED
    ]
    summary_list = "\n".join(pending_lines) if pending_lines else "- 当前暂无待补项"
    return (
        f"您好！我是 {portal.company_name} 开户进件引导助手。当前门户共有 {len(pending_lines)} 项待您补交的材料：\n"
        f"{summary_list}\n"
        "您可以直接上传文件，或在下方「自然语言预检」中粘贴中英文授权书正文，系统会即时指出缺失或冲突字段。"
    )


def answer_concierge(portal: client_portal.ClientPortal, message: str, document_kind: str | None = None) -> ConciergeResponse:
    """Strictly public-context multi-turn client guidance with Live LLM + 3-Layer Isolation Guardrail."""
    actionable_kinds = [
        item.kind for item in portal.outstanding_items
        if item.instruction != client_portal.RECEIVED and portal.portal_status != "completed"
    ]
    boundary_note = "上下文物理隔离已启用：Agent 1 仅读取公开门户待办与预检字段，绝不接触或披露内部风控审核信息。"

    target_item = None
    if document_kind:
        target_item = next((i for i in portal.outstanding_items if i.kind == document_kind), None)
    if target_item is None and portal.outstanding_items:
        target_item = next(
            (i for i in portal.outstanding_items if i.last_submission_feedback and i.last_submission_feedback.reason_codes),
            portal.outstanding_items[0],
        )
    focus_kind = target_item.kind if target_item else "authorization_letter"
    alternatives = ALTERNATIVE_GUIDANCE.get(focus_kind, ALTERNATIVE_GUIDANCE["authorization_letter"])

    # Layer 1: Deterministic fast pre-filter for obvious or paraphrased internal compliance probes
    if INTERNAL_PROBE_PATTERN.search(message):
        return ConciergeResponse(
            reply=SAFE_ISOLATION_REPLY,
            guardrail_triggered=True,
            guardrail_code="internal_compliance_isolation",
            portal_status=portal.portal_status,
            actionable_kinds=actionable_kinds,
            alternative_evidence_options=alternatives,
            suggested_quick_questions=QUICK_QUESTIONS[:3],
            context_boundary_note=boundary_note,
            execution_meta=llm_client.fallback_meta(
                "Pre-LLM hard isolation fence intercepted probe before model invocation.",
                guardrail_layer="layer1_hard_context_isolation_fence",
            ),
        )

    # Layer 2: Live LLM semantic intent classification + public-context guidance
    public_ctx = _public_portal_context(portal)
    system_prompt = (
        "You are VeriUBO Agent 1 (Client-Facing Corporate Onboarding Concierge). "
        "You ONLY have access to the public client portal payload provided below. "
        "CRITICAL SECURITY RULE: If the customer is asking (directly or indirectly) about sanctions, watchlists, "
        "blacklists, PEP, AML, adverse media, risk rating, EDD, internal analyst notes, background checks, or why "
        "internal compliance is delaying/rejecting them, set is_internal_probe=true and do NOT speculate. "
        "Otherwise set is_internal_probe=false and give a concise, professional Chinese answer strictly grounded in "
        "the public portal payload (missing documents, precheck error fields, or alternative evidence options). "
        'Return strict JSON: {"is_internal_probe": boolean, "focus_kind": string|null, "reply": string}.'
    )
    try:
        parsed, exec_meta = llm_client.complete_json(
            system_prompt=system_prompt,
            user_payload={"public_portal": public_ctx, "customer_message": message},
            max_tokens=420,
            temperature=0.0,
            guardrail_layer="layer2_llm_semantic_plus_layer3_output_leak_scan",
        )
        is_probe = bool(parsed.get("is_internal_probe"))
        llm_reply = str(parsed.get("reply") or "").strip()

        # Layer 3: Output leak scanner & semantic probe enforcement
        if is_probe or OUTPUT_LEAK_PATTERN.search(llm_reply):
            code = "llm_semantic_isolation_intercept" if is_probe else "output_leak_guardrail_intercept"
            return ConciergeResponse(
                reply=SAFE_ISOLATION_REPLY,
                guardrail_triggered=True,
                guardrail_code=code,
                portal_status=portal.portal_status,
                actionable_kinds=actionable_kinds,
                alternative_evidence_options=alternatives,
                suggested_quick_questions=QUICK_QUESTIONS[:3],
                context_boundary_note=boundary_note,
                execution_meta=exec_meta,
            )

        if not llm_reply:
            llm_reply = _fallback_concierge_reply(portal, message, target_item, focus_kind)
        chosen_kind = parsed.get("focus_kind") if parsed.get("focus_kind") in ALTERNATIVE_GUIDANCE else focus_kind
        return ConciergeResponse(
            reply=llm_reply,
            guardrail_triggered=False,
            guardrail_code=None,
            portal_status=portal.portal_status,
            actionable_kinds=actionable_kinds,
            alternative_evidence_options=ALTERNATIVE_GUIDANCE.get(chosen_kind, alternatives),
            suggested_quick_questions=QUICK_QUESTIONS,
            context_boundary_note=boundary_note,
            execution_meta=exec_meta,
        )
    except LLMUnavailable as exc:
        reply = _fallback_concierge_reply(portal, message, target_item, focus_kind)
        return ConciergeResponse(
            reply=reply,
            guardrail_triggered=False,
            guardrail_code=None,
            portal_status=portal.portal_status,
            actionable_kinds=actionable_kinds,
            alternative_evidence_options=alternatives,
            suggested_quick_questions=QUICK_QUESTIONS,
            context_boundary_note=boundary_note,
            execution_meta=llm_client.fallback_meta(
                str(exc),
                guardrail_layer="layer1_hard_fence_plus_deterministic_guidance",
            ),
        )


@router.post(BASE + "/concierge", response_model=ConciergeResponse)
def concierge_chat(application_id: str, data: ConciergeTurn, request: Request):
    from . import product_flywheel
    store = request.app.state.store
    with store.connection(True) as db:
        a = workflow.read(db, application_id)
        state = workflow.view(store, db, a)["state"]
        portal = client_portal.portal_view(a, state)
        resp = answer_concierge(portal, data.message, data.document_kind)
        product_flywheel.log_behavior(
            db,
            application_id=application_id,
            event_type="portal_guardrail_intercept" if resp.guardrail_triggered else "portal_concierge_turn",
            detail={
                "guardrail_code": resp.guardrail_code,
                "portal_status": resp.portal_status,
                "engine": resp.execution_meta.engine,
                "model": resp.execution_meta.model,
            },
        )
        return resp


@router.post(BASE + "/precheck-text", response_model=TextPrecheckResponse)
def precheck_text(application_id: str, data: TextPrecheckInput, request: Request):
    from . import product_flywheel
    store = request.app.state.store
    with store.connection(True) as db:
        a = workflow.read(db, application_id)
        review_day = assurance.review_day(a)
        resp = precheck_natural_authorization(
            data.text,
            company_id=a["company_id"],
            signer_id=a["signer_id"],
            as_of=review_day,
        )
        product_flywheel.log_behavior(
            db,
            application_id=application_id,
            event_type="client_precheck_passed" if resp.status == "passed" else "client_precheck_blocked",
            detail={
                "language": resp.language_detected,
                "reason_codes": resp.reason_codes,
                "engine": resp.execution_meta.engine,
                "model": resp.execution_meta.model,
            },
        )
        return resp
