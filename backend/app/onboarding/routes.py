"""Local portfolio API for the scoped corporate onboarding workflow."""
from pathlib import Path
import io
from urllib.parse import quote
from uuid import uuid4

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, Response
import pymupdf
from PIL import Image

from ..services.case_store import now
from . import models as m
from . import workflow as w
from . import assurance
from .investigation import ensure_auto_run

router = APIRouter(prefix="/onboarding", tags=["Corporate onboarding"])
BASE = "/applications/{application_id}"


@router.get("/examples/{name}", response_class=FileResponse,
            responses={200: {"content": {"text/plain": {"schema": {"type": "string"}}}}})
def example_letter(name: str):
    """Download one synthetic reply for the seeded Meridian application."""
    if name not in {"expired.txt", "procurement-only.txt", "valid.txt"}:
        raise HTTPException(404, "Unknown example.")
    return FileResponse(w.FIXTURES/name, filename=name, media_type="text/plain")


@router.get("/applications", response_model=list[m.Overview])
def applications(request: Request):
    store = request.app.state.store
    with store.connection() as db:
        return [w.view(store, db, w.read(db, app_id)) for (app_id,) in
                db.execute("SELECT id FROM onboarding_cases ORDER BY rowid DESC").fetchall()]


@router.post("/applications", status_code=201, response_model=m.Application)
def intake(data: m.Intake, request: Request, auto_investigate: bool = True):
    store = request.app.state.store
    with store.connection(True) as db:
        if data.as_of.isoformat() > now()[:10]:
            raise HTTPException(422, "The ownership packet date cannot be in the future.")
        a = w.make_application(store, db, data.model_dump(mode="json"), "KYB-"+uuid4().hex)
        a["policy"] = assurance.POLICY
        w.save(db, a)
        if auto_investigate:
            ensure_auto_run(db, a)
        return w.view(store, db, a)


@router.get(BASE, response_model=m.Application)
def application(application_id: str, request: Request):
    store = request.app.state.store
    with store.connection() as db:
        return w.view(store, db, w.read(db, application_id))


@router.post(BASE+"/requests", response_model=m.Application)
def request_evidence(application_id: str, data: m.RequestEvidence, request: Request):
    """Create a tracked in-app request. No message is sent externally."""
    return w.mutate(request.app.state.store, application_id, data.expected_version,
                    lambda db, a: w.open_request(a, data.kind, data.note, data.actor))


def read_evidence_upload(file: UploadFile, *, check_media_type=False):
    filename = Path((file.filename or "").replace("\\", "/")).name
    formats = {".pdf": "application/pdf", ".txt": "text/plain", ".png": "image/png",
               ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}
    media_type = (file.content_type or "").split(";", 1)[0].strip().lower()
    expected_type = formats.get(Path(filename).suffix.lower())
    if not expected_type or len(filename) > 220:
        raise HTTPException(415, "Supported evidence formats: PDF, TXT, PNG, JPEG.")
    if check_media_type and media_type not in {"", "application/octet-stream", expected_type}:
        raise HTTPException(415, "Supported evidence formats: PDF, TXT, PNG, JPEG.")
    raw = file.file.read(4*1024*1024 + 1)
    if len(raw)>4*1024*1024:
        raise HTTPException(413, "File exceeds 4 MiB.")
    if not raw:
        raise HTTPException(422, "Empty evidence.")
    return filename, raw


@router.post(BASE+"/documents", response_model=m.Application)
def receive(application_id: str, request: Request, file: UploadFile = File(...),
            kind: m.AttachmentKind = Form(...), actor: m.Name = Form(...), expected_version: int = Form(..., ge=1),
            request_id: str | None = Form(None), auto_investigate: bool = Form(True)):
    """Attach the newest evidence for a check. Original files remain available by document ID."""
    filename, raw = read_evidence_upload(file)
    def record(db, a):
        w.attach(db, a, filename, raw, kind, actor, "user_upload", request_id)
        if auto_investigate:
            ensure_auto_run(db, a)
    return w.mutate(request.app.state.store, application_id, expected_version, record)


@router.get(BASE+"/documents/{document_id}", response_class=Response,
            responses={200: {"content": {"application/octet-stream": {"schema": {"type":"string","format":"binary"}}}}})
def original(application_id: str, document_id: str, request: Request):
    with request.app.state.store.connection() as db:
        a = w.read(db, application_id)
        doc = next((d for d in a["documents"] if d["document_id"]==document_id), None)
        if doc is None:
            raise HTTPException(404, "Document is not part of this application.")
        content = db.execute("SELECT content FROM onboarding_files WHERE sha256=?", (doc["sha256"],)).fetchone()[0]
        return Response(content=content,media_type="application/octet-stream",headers={
            "Content-Disposition":"attachment; filename*=UTF-8''"+quote(doc["filename"],safe=""), "X-Content-SHA256":doc["sha256"]})


@router.post(BASE+"/authority-transcriptions", response_model=m.Application)
def transcribe(application_id: str, data: m.VisualTranscription, request: Request):
    """An analyst reads the original scan. The server reruns all mandate rules on the attributed transcription."""
    def record(db, a):
        kind = "authorization_letter"
        doc = next((d for d in reversed(a["documents"]) if d["kind"] == kind), None)
        current = a["local_checks"]["authority"]
        if not doc or doc["document_id"] != data.document_id:
            raise HTTPException(409, "Select the current authorization letter.")
        if not (set(current["reason_codes"]) & {"pdf_requires_visual_review","unsupported_format"}
                or current.get("fields", {}).get("transcription_method") == "human_visual_review"):
            raise HTTPException(409, "Readable textual findings require new documentary evidence.")
        raw = db.execute("SELECT content FROM onboarding_files WHERE sha256=?", (doc["sha256"],)).fetchone()[0]
        suffix = Path(doc["filename"]).suffix.lower()
        try:
            if suffix == ".pdf":
                with pymupdf.open(stream=raw, filetype="pdf") as pdf:
                    page_ok = not pdf.needs_pass and data.page_number <= len(pdf)
            elif suffix in {".png",".jpg",".jpeg"}:
                with Image.open(io.BytesIO(raw)) as img:
                    img.verify()
                    page_ok = img.format in {"JPEG","PNG"} and data.page_number == 1
            else:
                page_ok = False
        except (OSError, ValueError, RuntimeError, Image.DecompressionBombError):
            page_ok = False
        if not page_ok:
            raise HTTPException(422, "The cited page must exist in a readable original image or PDF.")
        lines = ["Authorization Letter", f"Company ID: {data.company_id}", f"Signer ID: {data.signer_id}",
                 f"Valid From: {data.valid_from}", f"Valid To: {data.valid_to}", f"Scope: {data.scope}",
                 f"Issuer: {data.issuer}", "Signed: " + ("Yes" if data.signed else "No")]
        result = w.assess_letter("\n".join(lines).encode(), "human-transcription.txt",company_id=a["company_id"],
                                 signer_id=a["signer_id"],as_of=assurance.review_day(a))
        for finding in result["findings"]:
            finding["source"] = f"{doc['filename']}, page {data.page_number} (transcribed by {data.actor})"
        check = {k:result[k] for k in ("status","reason_codes","fields","findings")}
        check["fields"].update(transcription_method="human_visual_review",reviewer=data.actor)
        check["evidence_refs"] = [doc["document_id"]]
        a["local_checks"]["authority"] = check
        w.event(a,data.actor,"authority_transcribed",data.note,doc["document_id"],check)
        opened = next((r for r in a["requests"] if r["status"]=="open" and r["kind"]==kind),None)
        if opened and check["status"]=="passed":
            w.fulfill(a,opened,doc["document_id"],data.actor)
    return w.mutate(request.app.state.store,application_id,data.expected_version,record)


@router.post(BASE+"/attestations", response_model=m.Application)
def attest(application_id: str, data: m.Attest, request: Request):
    """Record an analyst's evidence-backed check of registry, identity, or purpose."""
    return w.mutate(request.app.state.store, application_id, data.expected_version,
                    lambda db,a:w.attest(a,data.kind,data.document_id,data.outcome,data.actor,data.note))


@router.post(BASE+"/decisions", response_model=m.Application)
def decide(application_id: str, data: m.Decide, request: Request):
    """Record a human decision against this application version and ownership fingerprint."""
    store = request.app.state.store
    def record(db, a):
        report = w.view(store, db, a)
        if data.ownership_fingerprint != report["ownership_fingerprint"]:
            raise HTTPException(409, "Ownership evidence or policy changed. Review the latest detail.")
        if report["state"] in {"approved", "rejected", "escalated"}:
            raise HTTPException(409, "Decision already recorded for this evidence.")
        if data.action=="approve" and (report["blockers"] or any(r["status"]=="open" for r in a["requests"])):
            raise HTTPException(409, {"reason":"unresolved_checks_or_requests","blockers":report["blockers"]})
        if data.action=="approve":
            from .investigation import require_current_brief
            require_current_brief(db, a, report["ownership_fingerprint"])
            evidence = a.get("assurance_record", {})
            if evidence.get("risk", {}).get("tier") == "high":
                reviewers = {evidence[k]["actor"].strip().casefold() for k in ("risk","edd") if k in evidence}
                if data.review_tier != "senior" or data.actor.casefold() in reviewers:
                    raise HTTPException(409, "A separate senior reviewer must approve an elevated-risk case.")
        basis = a.get("assurance_record")
        if assurance.enhanced(a):
            from .party_identity import detail
            from .business_profile import profile_risk_signals
            case = store.read(db, a["ownership_case_id"])
            basis = {**(basis or {}), "party_identities":detail(case, a),
                     "business_profile":report["business_profile"], "profile_risk_signals":profile_risk_signals(a),
                     "sanctions_ownership_aggregation":assurance.ofac_aggregation(db, a, case)}
        a["decisions"].append(dict(action=data.action,actor=data.actor,note=data.note,timestamp=now(),
                                   application_version=a["version"]+1,ownership_fingerprint=report["ownership_fingerprint"],
                                   basis=report["checks"], review_tier=data.review_tier,
                                   assurance_basis=basis))
        w.event(a, data.actor, "decision_"+data.action, data.note)
    return w.mutate(store, application_id, data.expected_version, record)
