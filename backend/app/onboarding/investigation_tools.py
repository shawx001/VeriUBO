"""Read-only investigation tools. Each observation is scoped to one check's current sources."""
from decimal import Decimal
from hashlib import sha256
from pathlib import Path

from ..services.case_store import canonical
from .authority import LABELS, assess_letter
from .ownership import ownership_check
from . import assurance


# Document kind, evidence to request, case fields the investigation compares.
DOCUMENTS = {
    "registration": ("registry_extract", "载明企业名称、登记号及登记状态的登记摘录", ("company_name", "company_id")),
    "identity": ("identity_record", "载明经办人姓名及身份编号的身份证明", ("representative_name", "signer_id")),
    "purpose": ("purpose_statement", "说明开户用途和预期交易活动的业务材料", ("business_purpose",)),
    "authority": ("authorization_letter", "列明签署人、开户权限和有效期的授权书", ("company_id", "signer_id", "as_of")),
}
OWNERS = {"passed": "none", "needs_review": "analyst", "needs_evidence": "applicant"}
SOURCE_NAMES = {"user_upload": "上传材料", "synthetic_fixture": "合成演示材料"}
ATTESTATIONS = {"manual_check_confirmed", "manual_check_inconclusive", "authority_transcribed"}


def _result(name, status, reasons, refs, facts, note=""):
    return dict(check=name, status=status, reason_codes=list(reasons), evidence_refs=list(refs),
                facts=facts, owner=OWNERS[status], request_note=note)


def _source(db, application, name):
    kind = DOCUMENTS[name][0]
    doc = next((d for d in reversed(application["documents"]) if d["kind"] == kind), None)
    if not doc:
        return None, None, None
    row = db.execute("SELECT content FROM onboarding_files WHERE sha256=?", (doc["sha256"],)).fetchone()
    audit = next((e for e in reversed(application["events"]) if e.get("reference") == doc["document_id"]
                  and e.get("action") in ATTESTATIONS), None)
    return doc, row[0] if row else None, audit


def _ownership(store, db, application):
    case_id = application["ownership_case_id"]
    try:
        case = store.read(db, case_id)
    except KeyError:
        case = {"case_id": case_id}
    return case, ownership_check(case, application["expected_snapshot"])


def evidence_key(store, db, application: dict, name: str) -> str:
    """Fingerprint exactly the local sources relevant to this tool in the caller's transaction."""
    if name in assurance.CONTROLS:
        gate = assurance.gates(store,db,application)[name]
        record = application.get("assurance_record", {})
        if name == "sanctions":
            people = assurance.subjects(store.read(db, application["ownership_case_id"]), application)
            basis = [assurance.scan_key(db, application, people), record.get("screening")]
        elif name == "external_registry":
            basis = record.get("registry")
        elif name == "customer_risk":
            basis = [record.get("risk"), record.get("edd")]
        else:
            basis = application.get("monitoring_record")
        return assurance.digest([gate, basis])
    if name == "ownership":
        return _ownership(store, db, application)[1]["fingerprint"]
    doc, raw, audit = _source(db, application, name)
    dependencies = {
        "check": name, "attachment": doc, "actual_sha256": sha256(raw).hexdigest() if raw is not None else None,
        "assessment": application["local_checks"].get(name), "review": audit,
        "intake": {k: application.get(k) for k in DOCUMENTS[name][2]},
    }
    if name == "authority":
        dependencies["intake"]["as_of"] = assurance.review_day(application)
    if name == "identity" and assurance.enhanced(application):
        from .party_identity import gate
        dependencies["required_identities"] = gate(store.read(db, application["ownership_case_id"]), application)
    return sha256(canonical(dependencies)).hexdigest()


def _homonym_question(item, cutoff):
    first = item.get("candidate_a") or {}
    second = item.get("candidate_b") or {}
    amounts = (first.get("pct"), second.get("pct"), cutoff)
    if not first.get("label") or not second.get("label") or not all(
            type(value) in (int, float) and 0 <= value <= 100 for value in amounts):
        return ""
    first_pct, second_pct, threshold = (Decimal(str(value)).normalize() for value in amounts)
    total = first_pct + second_pct
    if total > 100:
        return "请先核对两笔持股记录的计算分母、期间和可能的重叠。"
    comparison = "达到" if total >= threshold else "低于"
    return (f"{first['label']}（{first_pct:f}%）与 {second['label']}（{second_pct:f}%）是否为同一人？"
            f"若两者为同一人且两笔权益互不重叠，合计 {total:f}%，{comparison}当前披露阈值 {threshold:f}%。"
            "请核对识别信息后选择合并或保留独立记录。")


def _inspect_ownership(store, db, application):
    case, check = _ownership(store, db, application)
    facts = [f"股权案件 {check['case_id']}。开户时指定快照 {application['expected_snapshot']}，"
             f"当前快照 {check['snapshot'] or '缺失'}。",
             f"持股链共引用 {len(check['evidence_refs'])} 处原件定位。"]
    outstanding = [i for i in case.get("hitl_queue", [])
                   if i.get("status") != "resolved" or not i.get("resolution_applied")
                   or i["resolution_applied"].get("action") == "escalate_senior"]
    facts += [f"待复核事项：{i.get('title') or i.get('item_id', '未命名事项')}" for i in outstanding]
    questions = [_homonym_question(i, case.get("ubo_threshold_pct")) for i in outstanding
                 if i.get("kind") == "homonym_entity"]
    instructions = {
        "snapshot_mismatch": "将股权案件切换至开户时指定的快照，再核对持股链。",
        "ownership_review_outstanding": "打开股权案件，逐项核对待复核记录引用的原件并登记结论。",
        "ownership_record_incomplete": "补齐关联股权案件及其核查记录。",
        "ownership_integrity_checks": "查看股权完整性检查中未通过或缺失的项目。",
        "no_active_ownership": "核对目标企业的生效持股关系。",
        "no_identified_owner": "核对持股链是否追溯到自然人。",
        "ownership_edge_unverified": "逐笔核对尚未确认的持股关系。",
        "ownership_evidence_missing": "给缺少定位的持股关系补上原始文件、页码和行框。",
        "ownership_verification_changed": "重新运行股权核验并核对变更后的结果。",
    }
    note = "".join(questions) + "".join(instructions[r] for r in check["reason_codes"] if r in instructions)
    if not note and check["status"] != "passed":
        note = "复核关联股权案件的未清事项并记录处理结果。"
    return _result("ownership", check["status"], check["reason_codes"], check["evidence_refs"], facts, note)


def _manual(name, application, doc, raw, audit, facts):
    check = application["local_checks"].get(name, {})
    fields = check.get("fields", {})
    refs = [doc["document_id"]]
    # Plain-text comparisons expose where a claimed identifier/purpose actually appears.
    # PDF/image exhibits are reviewed through the recorded human assessment.
    if Path(doc["filename"]).suffix.lower() == ".txt":
        text = raw[:65536].decode("utf-8-sig", errors="replace")
        expected = [str(application.get(k) or "").strip().rstrip(".").casefold() for k in DOCUMENTS[name][2]]
        for number, line in enumerate(text.splitlines(), 1):
            if any(value and value in line.casefold() for value in expected):
                facts.append(f"{doc['filename']} 第 {number} 行：{line.strip()[:240]}")
                if len(facts) >= 5:
                    break
    kind_label = DOCUMENTS[name][1]
    reviewer, note = fields.get("reviewer"), fields.get("note")
    if (audit and audit["action"] in {"manual_check_confirmed", "manual_check_inconclusive"}
            and audit.get("actor") == reviewer and reviewer and audit.get("note") == note and note
            and audit.get("assessment") == check and check.get("evidence_refs") == refs):
        facts.append(f"{reviewer} 对此附件的审核记录：{note}")
        if audit["action"] == "manual_check_inconclusive" and check["status"] == "needs_evidence":
            return _result(name, "needs_evidence", ["analyst_inconclusive"], refs, facts,
                           f"请补交{kind_label}。审核员记录的缺口：{note}")
        if audit["action"] == "manual_check_confirmed" and check["status"] == "passed":
            return _result(name, "passed", ["analyst_confirmed"], refs, facts)
    return _result(name, "needs_review", ["analyst_verification_required"], refs, facts,
                   f"请审核员对照申请信息核对{kind_label}，在最新附件上记录依据和结论。")


def _authority(application, doc, raw, audit, facts):
    name = "authority"
    refs = [doc["document_id"]]
    args = {k: application[k] for k in DOCUMENTS[name][2]}
    args["as_of"] = assurance.review_day(application)
    result = assess_letter(raw, doc["filename"], **args)
    visual = "pdf_requires_visual_review" in result["reason_codes"] or (
        "unsupported_format" in result["reason_codes"] and Path(doc["filename"]).suffix.lower() in {".jpg", ".jpeg", ".png"})
    if visual:
        check = application["local_checks"].get(name, {})
        fields = check.get("fields", {})
        reviewer = fields.get("reviewer")
        findings = check.get("findings") or []
        if (audit and audit.get("action") == "authority_transcribed" and audit.get("assessment") == check
                and audit.get("actor") == reviewer and reviewer and audit.get("note")
                and check.get("evidence_refs") == refs and fields.get("transcription_method") == "human_visual_review"
                and findings and all(f.get("source", "").startswith(doc["filename"] + ", page ") for f in findings)):
            source = findings[0]["source"]
            facts.append(f"人工转录定位：{source}。复核记录：{audit['note']}")
            lines = ["Authorization Letter", *(f"{label}: {fields.get(key, '')}" for label, key in LABELS.items())]
            result = assess_letter("\n".join(lines).encode(), "human-transcription.txt", **args)
            for finding in result["findings"]:
                finding["source"] = source
        else:
            return _result(name, "needs_review", result["reason_codes"], refs, facts,
                           "请审核员打开最新授权书原件，核对图像并注明页码，转录签署主体、有效期及开户权限。")
    # Quote observations with page/line anchors. Put failed comparisons first.
    for finding in sorted(result["findings"], key=lambda f: f["status"] == "passed"):
        if finding["evidence"]:
            facts.append(f"{finding['source']} · {finding['evidence'][:240]}")
            if len(facts) >= 16:
                break
    date = args["as_of"]
    guidance = {
        "letter_expired": f"授权书已于 {result['fields'].get('valid_to')} 到期，请提供覆盖审核日 {date} 的新授权书。",
        "letter_not_effective": f"请提供在审核日 {date} 已生效的授权书。",
        "scope_mismatch": "请提供明确授予银行开户权限的授权书。",
        "company_mismatch": f"请核对企业登记号并提供属于 {args['company_id']} 的授权书。",
        "issuer_mismatch": f"请确认授权书由申请企业 {args['company_id']} 出具。",
        "signer_mismatch": f"请提供授权经办人 {args['signer_id']} 的文件。",
        "signature_not_declared": "请补交载明签署情况的授权书。",
        "invalid_validity_date": "请按年-月-日补全有效期。",
        "invalid_validity_range": "请核对生效日和截止日的先后顺序。",
        "missing_field": "请补全缺失字段：" + "、".join(f["field"] for f in result["findings"] if f["code"] == "missing_field") + "。",
        "duplicate_field": "请提供各项授权信息唯一且清晰的原件。",
        "unsupported_content": "请审核员核对原件中的非模板条款及其对授权范围的影响。",
    }
    reasons = result["reason_codes"]
    note = "".join(guidance.get(r, "请提供可读取且包含完整字段的授权书。") for r in dict.fromkeys(reasons))
    status = "needs_review" if reasons == ["unsupported_content"] else result["status"]
    return _result(name, status, reasons, refs, facts, note)


def inspect_check(store, db, application: dict, name: str) -> dict:
    """Inspect current source bytes or the linked ownership case without mutating either."""
    if name in assurance.CONTROLS:
        gate = assurance.gates(store, db, application)[name]
        result = _result(name, gate["status"], gate["reason_codes"], gate["evidence_refs"],
                         [f"{k} = {v}" for k,v in gate["fields"].items()],
                         assurance.DIRECTIONS[name] if gate["status"] != "passed" else "")
        if gate["status"] != "passed":
            result["owner"] = "analyst"
        return result
    if name == "ownership":
        return _inspect_ownership(store, db, application)
    doc, raw, audit = _source(db, application, name)
    label = DOCUMENTS[name][1]
    if doc is None:
        return _result(name, "needs_evidence", ["missing_document"], [], ["案件内尚无此类附件。"], f"请提供{label}。")
    refs = [doc["document_id"]]
    facts = [f"{doc['filename']}（{SOURCE_NAMES.get(doc.get('source'), '来源未识别')}）"]
    if not raw:
        return _result(name, "needs_evidence", ["original_unavailable"], refs, facts, f"无法读取此附件的原件，请重新上传{label}。")
    actual = sha256(raw).hexdigest()
    if actual != doc.get("sha256") or len(raw) != doc.get("size"):
        facts.append(f"收件记录：{doc.get('size')} 字节，SHA-256 {doc.get('sha256')}。")
        facts.append(f"本次读取：{len(raw)} 字节，SHA-256 {actual}。")
        return _result(name, "needs_review", ["original_integrity_mismatch"], refs, facts,
                       "请核对原件的 SHA-256 摘要和字节数，查明与收件记录不一致的原因。")
    facts.append(f"原件 {len(raw)} 字节，SHA-256 {actual}，与收件记录一致。")
    if doc.get("source") not in SOURCE_NAMES:
        return _result(name, "needs_review", ["source_unrecognized"], refs, facts, "请核实此原件的提交来源并登记。")
    if name == "authority":
        return _authority(application, doc, raw, audit, facts)
    result = _manual(name, application, doc, raw, audit, facts)
    if name == "identity" and assurance.enhanced(application):
        from .party_identity import gate
        parties = gate(store.read(db, application["ownership_case_id"]), application)
        combined = assurance.combine_identity(result, parties)
        result.update({k:combined[k] for k in ("status","reason_codes","evidence_refs")})
        result["facts"].extend(f"{k} = {v}" for k,v in parties.get("fields", {}).items())
        if result["owner"] == "none" and parties["status"] != "passed":
            result.update(owner="analyst", request_note="按当前股权图核对经办人、受益所有人和控制人的逐人身份凭证。")
    return result
