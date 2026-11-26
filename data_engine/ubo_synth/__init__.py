"""Immutable filing artifacts and CPU-only inspection for VeriUBO milestone one."""

import base64
import hashlib
import io
import json
import math
import re
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import pymupdf as fitz
from PIL import Image, ImageOps

from .pdf_renderer import write_seed


def _id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", value):
        raise ValueError("Invalid artifact identifier")
    return value


def page_png(case_id, page_id, root):
    return Path(root) / _id(case_id) / (_id(page_id) + ".png")


def document_pdf(case_id, doc_id, root):
    return Path(root) / _id(case_id) / (_id(doc_id) + ".pdf")


def document_path(case_id, doc_id, root):
    pdf = document_pdf(case_id, doc_id, root)
    source = pdf.with_suffix(".source")
    return source if source.is_file() else pdf


def _publish(root, case_id, signature, build):
    root = Path(root)
    root.mkdir(parents=True, exist_ok=True)
    final = root / _id(case_id)
    if not final.exists():
        with TemporaryDirectory(dir=root, prefix=".stage-") as temp:
            stage = Path(temp) / "packet"
            stage.mkdir()
            case = build(stage)
            (stage / "packet.json").write_text(json.dumps({"source": signature, "case": case}), encoding="utf-8")
            try:
                stage.rename(final)
            except OSError:
                if not final.exists():
                    raise
    entry = json.loads((final / "packet.json").read_text(encoding="utf-8"))
    if entry["source"] != signature:
        raise ValueError("Case identifier already holds a different filing packet")
    return entry["case"]


def render_seed(case, root):
    signature = hashlib.sha256(json.dumps(case, sort_keys=True).encode()).hexdigest()
    return _publish(root, case["case_id"], signature, lambda directory: write_seed(case, directory))


def _png_image_pdf(data, pdf_path):
    with Image.open(io.BytesIO(data)) as img:
        if img.format not in {"PNG", "JPEG"} or img.width * img.height > 40_000_000:
            raise ValueError("Upload a PNG or JPEG of at most 40 megapixels")
        density = img.info.get("dpi", (150, 150))
        dpi = density[0] if isinstance(density, tuple) and 36 <= density[0] <= 1200 else 150
        oriented = ImageOps.exif_transpose(img).convert("RGBA")
        rgb = Image.new("RGB", oriented.size, "white")
        rgb.paste(oriented, mask=oriented.getchannel("A"))
        stream = io.BytesIO()
        rgb.save(stream, format="PNG")
        with fitz.open() as pdf:
            page = pdf.new_page(width=rgb.width * 72 / dpi, height=rgb.height * 72 / dpi)
            page.insert_image(page.rect, stream=stream.getvalue())
            pdf.save(pdf_path, no_new_id=True)


def _write_upload(case_id, files, company, directory):
    documents, page_count = [], 0
    created = datetime.now(timezone.utc).isoformat()
    for number, (filename, data) in enumerate(files, start=1):
        doc_id = f"doc_{number:03}"
        pdf_path = directory / f"{doc_id}.pdf"
        filename = Path(filename.replace("\\", "/")).name
        if not filename or not data:
            raise ValueError("Empty filing")
        try:
            if b"%PDF-" in data[:1024]:
                pdf_path.write_bytes(data)
            else:
                _png_image_pdf(data, pdf_path)
                pdf_path.with_suffix(".source").write_bytes(data)
            with fitz.open(pdf_path) as pdf:
                if pdf.needs_pass or not pdf.is_pdf or not len(pdf):
                    raise ValueError("A readable, unencrypted PDF is required")
                page_count += len(pdf)
                if page_count > 300:
                    raise ValueError("Packet exceeds 300 pages")
                pages = []
                for page in pdf:
                    if page.rect.is_empty or page.rect.get_area() * (150 / 72) ** 2 > 32_000_000:
                        raise ValueError("Filing page exceeds raster limits")
                    page_no = page.number + 1
                    pid = f"{doc_id}_p{page_no}"
                    page.get_pixmap(dpi=150, alpha=False).save(str(directory / (pid + ".png")))
                    pages.append({"doc_id": doc_id, "page_id": pid, "page_number": page_no,
                        "total_pages_in_doc": len(pdf), "title": f"{filename} / page {page_no}",
                        "filing_date": "", "scan_quality": "medium_scan", "skew_deg": 0,
                        "image_url": f"/api/v1/cases/{case_id}/pages/{pid}/image", "bboxes": []})
        except (OSError, RuntimeError, ValueError, Image.DecompressionBombError) as error:
            raise ValueError(f"Could not render {filename}: {error}") from error
        documents.append({"doc_id": doc_id, "filename": filename, "doc_type": "registry_extract",
            "filing_date": "", "sha256_short": hashlib.sha256(data).hexdigest()[:12], "pages": pages})
    note = ("Pages are available for manual inspection. OCR and VLM weights are unloaded. "
            "Filing type, date, scan quality and ownership have not been assessed.")
    return {"case_id": case_id, "target_company": company, "target_entity_id": "uploaded_target",
        "jurisdiction": "Unspecified", "filing_bundle_label": f"{len(documents)} files / {page_count} pages",
        "created_at": created, "decision": "escalated_blocked", "ubo_threshold_pct": 25,
        "max_mismerge_rate": .01, "conformal_tau": 0, "available_snapshots": ["Intake"],
        "active_snapshot": "Intake", "tags": ["Uploaded packet", "Manual extraction required"],
        "documents": documents, "entities": [{"entity_id": "uploaded_target", "name": company,
            "kind": "target", "tier": 0}], "edges": [], "crops": [], "ubos": [],
        "agent_trace": [], "verifier_checks": [{"check_id": "awaiting_extraction",
            "category": "evidence_grounding", "title": "Ownership extraction pending",
            "status": "blocked", "detail": note}],
        "hitl_queue": [{"item_id": "upload_review", "kind": "low_confidence_numeric", "severity": "high",
            "title": "Inspect uploaded filing packet", "summary": note,
            "impact_note": "Ownership and UBOs require verified filing evidence.", "status": "open",
            "recommended_actions": [{"action": "escalate_senior", "label": "Route for manual extraction",
                "description": "Assign the source packet to an analyst.", "variant": "primary"}]}],
        "cycle_math": {"has_cycle": False, "cycle_entities": [], "matrix_m_latex": "",
            "inverse_entries": [], "explanation": "Awaiting verified ownership data."}}


def ingest(case_id, files, company, root):
    if not files:
        raise ValueError("Supply at least one filing")
    inputs = [(name, hashlib.sha256(data).hexdigest()) for name, data in files]
    signature = hashlib.sha256(json.dumps([company, inputs]).encode()).hexdigest()
    return _publish(root, case_id, signature, lambda p: _write_upload(case_id, files, company, p))


def crop(case, payload, root):
    doc = next((d for d in case["documents"] if d["doc_id"] == payload["doc_id"]), None)
    if not doc:
        raise KeyError("Unknown filing")
    page = next((p for p in doc["pages"] if p["page_number"] == payload["page_number"]), None)
    if not page or (payload.get("page_id") and page["page_id"] != payload["page_id"]):
        raise KeyError("Unknown filing page")
    bbox = list(payload["bbox"])
    if len(bbox) != 4 or not (0 <= bbox[0] < bbox[2] <= 1 and 0 <= bbox[1] < bbox[3] <= 1):
        raise ValueError("Invalid normalized bounding box")
    dpi, pad = payload.get("dpi", 300), payload.get("pad", .02)
    if not isinstance(dpi, int) or not 1 <= dpi <= 600 or not 0 <= pad <= 1:
        raise ValueError("Unsupported crop DPI or padding")
    with fitz.open(document_pdf(case["case_id"], doc["doc_id"], root)) as pdf:
        sheet = pdf[page["page_number"] - 1]
        w, h = sheet.rect.width, sheet.rect.height
        clip = fitz.Rect(max(0, bbox[0] - pad) * w, max(0, bbox[1] - pad) * h,
                         min(1, bbox[2] + pad) * w, min(1, bbox[3] + pad) * h)
        if clip.get_area() * (dpi / 72) ** 2 > 40_000_000:
            raise ValueError("Requested crop exceeds raster limits")
        data = sheet.get_pixmap(dpi=dpi, clip=clip, alpha=False).tobytes("png")
    result = {"raw_ocr_text": "", "reinspected_text": "", "raw_confidence": 0.,
              "reinspected_confidence": 0., "ctc_tokens": [],
              "trigger_reason": "Analyst requested a document crop.",
              "resolved_delta_note": "Source pixels supplied for manual inspection. OCR and VLM are unloaded."}
    # Replay applies only at its recorded resolution and corresponding cell or row.
    anchors = {box["linked_crop_id"]: box for box in page["bboxes"] if box.get("linked_crop_id")}
    for item in case["crops"]:
        anchor = anchors.get(item["crop_id"])
        if not anchor or item["dpi"] != dpi or item["page_id"] != page["page_id"]:
            continue
        if any(all(math.isclose(x, y, abs_tol=1e-6) for x, y in zip(bbox, saved))
               for saved in (item["bbox"], anchor["bbox"])):
            result.update({k: item[k] for k in result})
            break
    result.update({"crop_id": "crop_" + uuid4().hex, "doc_id": doc["doc_id"],
        "page_id": page["page_id"], "page_number": page["page_number"], "bbox": bbox, "dpi": dpi,
        "image_base64": base64.b64encode(data).decode("ascii")})
    return result
