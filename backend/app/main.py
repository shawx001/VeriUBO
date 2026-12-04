"""VeriUBO local CPU workbench. Run from backend with uvicorn app.main:app."""
import json
import logging
import os
import subprocess
import sys
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

BACKEND = Path(__file__).resolve().parents[1]
PROJECT = BACKEND.parent
if str(PROJECT) not in sys.path:
    sys.path.insert(0, str(PROJECT))

from data_engine.ubo_synth import crop, ingest, page_png
from ubo_verifier import apply_review, recompute
from . import schemas as s
from .services.case_store import Store
from .onboarding.routes import router as onboarding_router
from .onboarding.workflow import initialize as initialize_onboarding
from .onboarding import investigation
from .onboarding.investigation_api import router as investigation_router
from .onboarding.assurance_api import router as assurance_router
from .onboarding.monitoring import router as monitoring_router
from .onboarding.party_identity import router as identity_router
from .onboarding.client_portal import router as portal_router
from .onboarding.intake_concierge import router as concierge_router
from .onboarding.disambiguation_agent import router as disambiguation_router
from .onboarding.llm_client import get_public_config as get_llm_public_config, router as llm_router
from .onboarding import product_flywheel
from .onboarding.product_flywheel import router as flywheel_router

LOG = logging.getLogger("veriubo")
PREFIX = "/api/v1"
VERSION = "2.1.0"


@lru_cache(maxsize=1)
def gpu_info():
    try:
        info = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=2, check=True,
        ).stdout.splitlines()[0]
        name, mib = info.rsplit(",", 1)
        return name.strip(), round(float(mib) / 1024, 2)
    except (IndexError, OSError, ValueError, subprocess.SubprocessError):
        return None, None


def summary(case):
    edges = [e for e in case["edges"] if e["is_active"] and e["status"] != "superseded"]
    return {**{k: case[k] for k in ("case_id", "target_company", "jurisdiction", "decision", "tags")},
            "ubo_count": sum(u["is_ubo"] for u in case["ubos"]),
            "unresolved_hitl_count": sum(q["status"] == "open" for q in case["hitl_queue"]),
            "document_count": len(case["documents"]), "risk_score": max((e["risk_score"] for e in edges), default=1)}


def create_app(data_dir=None):
    root = Path(data_dir or os.environ.get("VERIUBO_DATA_DIR", BACKEND / "runtime")).resolve()

    @asynccontextmanager
    async def lifespan(app):
        app.state.store = Store(root, BACKEND / "fixtures")
        app.state.store.initialize()
        initialize_onboarding(app.state.store)
        investigation.initialize(app.state.store)
        product_flywheel.initialize(app.state.store)
        app.state.investigator = investigation.Worker(app.state.store)
        app.state.investigator.thread.start()
        try:
            yield
        finally:
            app.state.investigator.close()

    app = FastAPI(title="VeriUBO", version=VERSION, lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:5175",
            "http://127.0.0.1:5175",
        ],
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )
    api = APIRouter(prefix=PREFIX)

    @app.exception_handler(KeyError)
    async def missing(request, exc):
        return JSONResponse(status_code=404, content={"detail": "Unknown resource: " + str(exc.args[0])})

    @api.get("/health", response_model=s.HealthResponse)
    def health():
        gpu, gib = gpu_info()
        llm_cfg = get_llm_public_config()
        llm_label = f"{llm_cfg.provider}:{llm_cfg.model}" if llm_cfg.configured else "deterministic-fallback (configure API key for live LLM)"
        return {"status": "ok", "mode": "cpu_verifier", "gpu_name": gpu, "vram_gb": gib, "version": VERSION,
                "models_loaded": {"ocr": "seeded evidence replay", "vlm": llm_label, "verifier": "leontief-cpu-m1"}}

    @api.get("/cases", response_model=s.CaseListResponse)
    def list_cases():
        return {"cases": list(map(summary, app.state.store.all()))}

    def process(job, files, company, threshold, alpha, mode):
        store = app.state.store
        try:
            with store.connection(True) as db:
                store.set_job(db, {**job, "status": "running", "progress_pct": 15, "current_step": "Rendering uploaded packet"})
            if mode == "full_agent":
                raise ValueError("Full-agent weights are not loaded. Select fast_ocr_verifier for CPU intake.")
            case = ingest(job["case_id"], files, company, root)
            case.update(ubo_threshold_pct=threshold, max_mismerge_rate=alpha)
            case = recompute(case)
            s.CaseDetail.model_validate(case)
            with store.connection(True) as db:
                store.insert(db, case, "Uploaded source files rendered; analyst extraction required (CPU mode).")
                store.set_job(db, {**job, "status": "completed", "progress_pct": 100, "current_step": "Packet ready for review"})
        except Exception as exc:
            LOG.exception("Upload job %s failed", job["job_id"])
            with store.connection(True) as db:
                store.set_job(db, {**job, "status": "failed", "current_step": "Intake failed", "error": str(exc)})

    @api.post("/cases/analyze", status_code=202, response_model=s.AnalyzeJobResponse)
    async def analyze(background: BackgroundTasks, files: list[UploadFile] = File(...),
                      target_company: str = Form("", max_length=250), ubo_threshold_pct: float = Form(25, gt=0, le=100),
                      max_mismerge_rate: float = Form(0.01, ge=0.001, le=0.05),
                      run_mode: s.RunMode = Form("full_agent")):
        if not 1 <= len(files) <= 12:
            raise HTTPException(422, "Provide 1–12 files.")
        packet, total = [], 0
        for upload in files:
            filename = Path((upload.filename or "").replace("\\", "/")).name
            if Path(filename).suffix.lower() not in {".pdf", ".png", ".jpg", ".jpeg"}:
                raise HTTPException(415, "Supported packet formats are PDF, PNG and JPEG.")
            raw = await upload.read(25 * 1024**2 + 1)
            total += len(raw)
            if not raw:
                raise HTTPException(422, "Empty document.")
            if len(raw) > 25 * 1024**2 or total > 60 * 1024**2:
                raise HTTPException(413, "Packet exceeds the local intake limit.")
            packet.append((filename, raw))
        job = {"job_id": uuid4().hex, "case_id": "UPLOAD-" + uuid4().hex, "status": "queued",
               "progress_pct": 0, "current_step": "Received", "error": None}
        store = app.state.store
        with store.connection(True) as db:
            store.set_job(db, job)
        background.add_task(process, job, packet, target_company.strip() or Path(packet[0][0]).stem,
                            ubo_threshold_pct, max_mismerge_rate, run_mode)
        return {k: job[k] for k in ("job_id", "case_id", "status")}

    @api.get("/jobs/{job_id}", response_model=s.JobStatusResponse)
    def job_status(job_id: str):
        return app.state.store.job(job_id)

    @api.get("/cases/{case_id}", response_model=s.CaseDetail, response_model_exclude_unset=True)
    def case_detail(case_id: str):
        return app.state.store.case(case_id)

    @api.get("/cases/{case_id}/pages/{page_id}/image", response_class=FileResponse)
    def page_image(case_id: str, page_id: str):
        case = app.state.store.case(case_id)
        if not any(p["page_id"] == page_id for d in case["documents"] for p in d["pages"]):
            raise HTTPException(404, "Unknown page.")
        return FileResponse(page_png(case_id, page_id, root), media_type="image/png")

    @api.post("/cases/{case_id}/crop", response_model=s.CropInspection, response_model_exclude_unset=True)
    def inspect_crop(case_id: str, request: s.CropRequest):
        payload = request.model_dump(exclude_none=True)
        result = {}
        def append_crop(case):
            nonlocal result
            if not any(d["doc_id"] == payload["doc_id"] and any(p["page_number"] == payload["page_number"] for p in d["pages"]) for d in case["documents"]):
                raise HTTPException(404, "Unknown document or page.")
            try:
                result = crop(case, payload, root)
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
            s.CropInspection.model_validate(result)
            old = [c for c in case["crops"] if c["crop_id"] != result["crop_id"]]
            case["crops"] = [*old, result]
            return case
        app.state.store.change(case_id, "crop", payload, append_crop)
        return result

    @api.post("/cases/{case_id}/review", response_model=s.CaseDetail, response_model_exclude_unset=True)
    def review(case_id: str, request: s.ReviewActionRequest):
        payload = request.model_dump(exclude_none=True)
        try:
            return app.state.store.change(case_id, "review", payload, lambda case: apply_review(case, payload))
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @api.post("/cases/{case_id}/risk-policy", response_model=s.CaseDetail, response_model_exclude_unset=True)
    def risk_policy(case_id: str, request: s.RiskPolicyRequest):
        payload = request.model_dump(exclude_none=True)
        def update(case):
            stamp = payload.get("as_of_date")
            if stamp and stamp not in case["available_snapshots"]:
                from datetime import date
                try:
                    date.fromisoformat(stamp)
                except ValueError as exc:
                    raise HTTPException(422, "Use a listed snapshot or ISO date.") from exc
            if stamp:
                case["active_snapshot"] = stamp
            case.update({k: payload[k] for k in ("max_mismerge_rate", "ubo_threshold_pct")})
            return recompute(case)
        return app.state.store.change(case_id, "risk-policy", payload, update)

    @api.get("/cases/{case_id}/audit-dossier")
    def audit(case_id: str):
        return app.state.store.dossier(case_id)

    @api.get("/eval/summary", response_model=s.EvalSummaryResponse, response_model_exclude_unset=True)
    def eval_summary():
        measured = PROJECT / "eval_harness/outputs/eval_summary.json"
        if measured.is_file():
            return json.loads(measured.read_text("utf-8"))
        report = json.loads((BACKEND / "fixtures/eval_showcase.json").read_text("utf-8"))
        report["benchmark_name"] = "Showcase fixture • illustrative metrics (unmeasured)"
        report["holdout_protocol"] = "Illustrative frontend fixture; no training or held-out evaluation run in Milestone 1."
        return report

    api.include_router(onboarding_router)
    api.include_router(investigation_router)
    api.include_router(assurance_router)
    api.include_router(monitoring_router)
    api.include_router(identity_router)
    api.include_router(portal_router)
    api.include_router(concierge_router)
    api.include_router(disambiguation_router)
    api.include_router(llm_router)
    api.include_router(flywheel_router)
    app.include_router(api)
    return app


app = create_app()
