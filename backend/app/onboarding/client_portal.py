"""Customer-facing evidence requests, receipts and document prechecks."""
from datetime import date
from typing import Literal

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel

from . import assurance, investigation, workflow
from .models import Kind, Status
from .routes import read_evidence_upload

class PortalRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request):
            try:
                return await handler(request)
            except RequestValidationError as exc:
                raise HTTPException(422, "Supply a supported document kind, file and application version.") from exc

        return handle


router = APIRouter(prefix="/onboarding", tags=["Client portal"], route_class=PortalRoute)
BASE = "/applications/{application_id}/client-portal"


class PortalFinding(BaseModel):
    code: str
    field: str
    status: Status
    message: str


class SubmissionFeedback(BaseModel):
    filename: str
    status: Status
    reason_codes: list[str]
    findings: list[PortalFinding]


class OutstandingItem(BaseModel):
    kind: Kind
    request_id: str | None
    status: Literal["open"] = "open"
    instruction: str
    last_submission_feedback: SubmissionFeedback | None


class SubmittedDocument(BaseModel):
    document_id: str
    kind: Kind
    filename: str
    received_at: str
    status: Literal["received", "accepted", "needs_replacement"]


class ClientPortal(BaseModel):
    application_id: str
    version: int
    company_name: str
    company_id: str
    representative_name: str
    as_of: date
    portal_status: Literal["action_required", "under_review", "completed"]
    outstanding_items: list[OutstandingItem]
    submitted_documents: list[SubmittedDocument]


INSTRUCTIONS = {
    "registry_extract": "请提供载明企业名称、登记号及登记状态的登记摘录。",
    "identity_record": "请提供本次申请经办人的身份证明。",
    "purpose_statement": "请提供说明开户用途和预期交易活动的业务材料。",
    "authorization_letter": "请提供在审核日 {day} 有效的企业授权书，载明获授权的经办人及银行开户权限。",
}
# Each output string comes from this public vocabulary, never from an audit note,
# extracted document line, finding message or dynamically generated agent request.
GUIDANCE = {
    "scope_mismatch": ("scope", "请提供明确授予银行开户权限的授权书。"),
    "company_mismatch": ("company_id", "请核对授权书中的申请企业登记号。"),
    "issuer_mismatch": ("issuer", "请核对授权书的出具企业。"),
    "signer_mismatch": ("signer_id", "请核对授权书所列经办人的身份。"),
    "signature_not_declared": ("signed", "请补全授权书中的签署情况。"),
    "letter_expired": ("valid_to", "授权书已过期，请提供当前有效的授权书。"),
    "letter_not_effective": ("valid_from", "授权书尚未生效，请提供当前有效的授权书。"),
    "invalid_validity_date": ("validity", "请提供清晰、完整的有效期日期。"),
    "invalid_validity_range": ("validity", "请核对授权书生效日与截止日的先后顺序。"),
    "missing_field": ("document", "请补齐授权书中的企业、经办人、权限、签署情况及有效期。"),
    "duplicate_field": ("document", "请提供各项授权信息唯一且清晰的原件。"),
    "wrong_document_type": ("document", "请提供可识别的企业开户授权书。"),
    "invalid_pdf": ("document", "无法读取此 PDF，请重新导出并提交。"),
    "unsupported_pdf": ("document", "请提供未加密且不超过八页的 PDF。"),
    "invalid_encoding": ("document", "请以 UTF-8 编码重新保存文本文件。"),
    "analyst_inconclusive": ("document", "请补交内容完整、清晰可读的材料。"),
    "replacement_required": ("document", "请重新提交清晰、完整的材料。"),
}
RECEIVED = "材料已收到，正在核对，无需重复提交。"
COMPLETED = {"approved", "rejected"}
INACTIVE = COMPLETED | {"escalated"}


def _check_status(kind, check, review_day):
    status = check.get("status", "needs_review")
    codes = check.get("reason_codes", [])
    if kind == "authorization_letter":
        fields = check.get("fields", {})
        if status == "passed" and fields.get("valid_to", "") < review_day:
            return "needs_evidence", ["letter_expired"]
        if status == "passed" and fields.get("valid_from", "") > review_day:
            return "needs_evidence", ["letter_not_effective"]
        if set(codes) & {"unsupported_format", "pdf_requires_visual_review"} or codes == ["unsupported_content"]:
            return "needs_review", []
    if status == "needs_evidence":
        return status, [code for code in codes if code in GUIDANCE] or ["replacement_required"]
    return status, []


def _outstanding(a, application_state):
    """Yield each public item and whether a submission can advance it."""
    latest = {d["kind"]: d for d in a["documents"] if d["kind"] in INSTRUCTIONS}
    requests = {r["kind"]: r for r in a["requests"] if r["status"] == "open"}
    day = assurance.review_day(a)
    for kind, instruction in INSTRUCTIONS.items():
        doc, req = latest.get(kind), requests.get(kind)
        status, codes = _check_status(kind, a["local_checks"][workflow.KINDS[kind]], day)
        if not req and (application_state in INACTIVE or doc and status != "needs_evidence"):
            continue
        needs_reply = not doc or status == "needs_evidence" or (req and doc["document_id"] not in req["replies"])
        actionable = application_state not in INACTIVE and bool(needs_reply)
        feedback = None
        if doc and doc["source"] == "user_upload" and (
            doc.get("submitted_via") == "client_portal" or req and doc["document_id"] in req["replies"]
        ):
            feedback = SubmissionFeedback(filename=doc["filename"], status=status, reason_codes=codes,
                findings=[PortalFinding(code=c, field=GUIDANCE[c][0], status=status, message=GUIDANCE[c][1])
                          for c in codes])
        if application_state in INACTIVE:
            instruction = "当前无需继续提交材料。"
        elif not actionable:
            instruction = RECEIVED
        yield OutstandingItem(kind=kind, request_id=req["request_id"] if req else None,
                              instruction=instruction.format(day=day), last_submission_feedback=feedback), actionable


def awaiting_client(a, application_state):
    return any(actionable for _, actionable in _outstanding(a, application_state))


def portal_view(a, application_state):
    items = list(_outstanding(a, application_state))
    status = "action_required" if any(actionable for _, actionable in items) else "under_review"
    if application_state in COMPLETED:
        status = "completed"
    # Legacy uploads were not tagged with a channel. Only a linked customer
    # request reply establishes customer-visible provenance on older records.
    replies = {(r["kind"], doc_id) for r in a["requests"] for doc_id in r["replies"]}
    assessments = {e["reference"]: e["assessment"] for e in a["events"] if e.get("assessment")}
    day = assurance.review_day(a)
    submitted = []
    for doc in a["documents"]:
        doc_id, kind = doc["document_id"], doc["kind"]
        if kind not in INSTRUCTIONS or doc["source"] != "user_upload":
            continue
        if doc.get("submitted_via") != "client_portal" and (kind, doc_id) not in replies:
            continue
        current = a["local_checks"][workflow.KINDS[kind]]
        check = current if doc_id in current.get("evidence_refs", []) else assessments.get(doc_id, {})
        outcome, _ = _check_status(kind, check, day)
        submitted.append(SubmittedDocument(document_id=doc_id, kind=kind, filename=doc["filename"],
                         received_at=doc["received_at"], status={"passed": "accepted", "needs_evidence": "needs_replacement"}
                         .get(outcome, "received")))
    return ClientPortal(application_id=a["application_id"], version=a["version"], company_name=a["company_name"],
                        company_id=a["company_id"], representative_name=a["representative_name"], as_of=a["as_of"],
                        portal_status=status, outstanding_items=[item for item, _ in items], submitted_documents=submitted)


@router.get(BASE, response_model=ClientPortal)
def client_portal(application_id: str, request: Request):
    store = request.app.state.store
    with store.connection() as db:
        a = workflow.read(db, application_id)
        return portal_view(a, workflow.view(store, db, a)["state"])


@router.post(BASE + "/submissions", response_model=ClientPortal)
def submit(application_id: str, request: Request, file: UploadFile = File(...), kind: Kind = Form(...),
           expected_version: int = Form(..., ge=1), request_id: str | None = Form(None),
           auto_investigate: bool = Form(True)):
    filename, raw = read_evidence_upload(file, check_media_type=True)
    store = request.app.state.store
    with store.connection(True) as db:
        a = workflow.read(db, application_id)
        if a["version"] != expected_version:
            raise HTTPException(409, "Application changed. Refresh the portal before retrying.")
        state = workflow.view(store, db, a)["state"]
        item = next((item for item, actionable in _outstanding(a, state) if actionable and item.kind == kind), None)
        if not item or (request_id is not None and item.request_id != request_id):
            raise HTTPException(409, "No outstanding item matches this submission.")
        workflow.attach(db, a, filename, raw, kind, "Client portal", "user_upload", item.request_id)
        a["documents"][-1]["submitted_via"] = "client_portal"
        if auto_investigate:
            investigation.ensure_auto_run(db, a)
        a["version"] += 1
        workflow.save(db, a)
        return portal_view(a, workflow.view(store, db, a)["state"])
