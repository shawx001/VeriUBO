import base64
import hashlib
import io
import json
from tempfile import TemporaryDirectory

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import PREFIX, create_app
from app.schemas import CaseDetail, CropInspection, EvalSummaryResponse


@pytest.fixture(scope="module")
def client():
    with TemporaryDirectory() as root, TestClient(create_app(root), base_url="http://localhost:8000") as c:
        yield c


def get(client, tail):
    response = client.get(PREFIX + tail)
    assert response.status_code == 200, response.text[:500]
    return response.json()


def post(client, tail, **data):
    response = client.post(PREFIX + tail, json=data)
    assert response.status_code == 200, response.text[:500]
    return response.json()


MERIDIAN = "/cases/MERIDIAN-2024-001"
HELIOS = "/cases/HELIOS-2024-009"
CRESTVIEW = "/cases/CRESTVIEW-2024-014"


def test_routes_health_cors_and_schema(client):
    api = client.get("/openapi.json").json()
    assert len([k for k in api["paths"] if k.startswith(PREFIX) and not k.startswith(PREFIX + "/onboarding/")]) == 11
    assert get(client, "/health")["mode"] == "cpu_verifier"
    assert len(get(client, "/cases")["cases"]) >= 3
    response = client.get(PREFIX + HELIOS, headers={"Origin": "http://127.0.0.1:5173"})
    assert response.headers["access-control-allow-origin"] == "http://127.0.0.1:5173"
    case = CaseDetail.model_validate(response.json())
    assert case.cycle_math.has_cycle and case.decision == "auto_cleared"
    assert sorted(round(x.total_effective_pct, 2) for x in case.ubos if x.total_effective_pct > 0) == [25, 37.14, 37.86]
    assert get(client, CRESTVIEW)["decision"] != "auto_cleared"
    assert client.get(PREFIX + "/cases/nonexistent").status_code == 404


def test_rendered_page_crop_and_evaluation(client):
    case = get(client, MERIDIAN)
    page = case["documents"][0]["pages"][0]
    page_response = client.get(PREFIX + MERIDIAN + "/pages/" + page["page_id"] + "/image")
    assert page_response.headers["content-type"] == "image/png"
    with Image.open(io.BytesIO(page_response.content)) as im:
        assert im.format == "PNG" and im.width >= 600
    coords = page["bboxes"][0]["bbox"]
    payload = dict(doc_id=page["doc_id"], page_number=page["page_number"], bbox=coords, dpi=300)
    crop = CropInspection.model_validate(post(client, MERIDIAN + "/crop", **payload))
    with Image.open(io.BytesIO(base64.b64decode(crop.image_base64.split(",")[-1]))) as im:
        assert im.format == "PNG" and im.width > 15
    invalid = client.post(PREFIX + MERIDIAN + "/crop", json={**payload, "bbox": [0.8, 0.8, 0.2, 0.1]})
    assert invalid.status_code == 422
    report = EvalSummaryResponse.model_validate(get(client, "/eval/summary"))
    assert report.ablation_rows and "unmeasured" in report.benchmark_name


def test_policy_review_audit_and_restart(client):
    case = get(client, MERIDIAN)
    policy = dict(max_mismerge_rate=0.01, ubo_threshold_pct=25)
    before = case["active_snapshot"]
    historic = post(client, MERIDIAN + "/risk-policy", **policy, as_of_date=case["available_snapshots"][-1])
    assert historic["active_snapshot"] != before
    assert historic["ubos"] != case["ubos"]
    post(client, MERIDIAN + "/risk-policy", **policy, as_of_date=before)
    item = next(i for i in case["hitl_queue"] if i["kind"] == "homonym_entity")
    resolution = dict(item_id=item["item_id"], action="confirm_merge", reviewer_note="synthetic test confirmation")
    reviewed = post(client, MERIDIAN + "/review", **resolution)
    assert any(abs(u["total_effective_pct"] - 26.5) < 1e-6 for u in reviewed["ubos"])
    assert next(i for i in reviewed["hitl_queue"] if i["item_id"] == item["item_id"])["status"] == "resolved"
    assert get(client, MERIDIAN)["ubos"] == reviewed["ubos"]
    dossier = get(client, MERIDIAN + "/audit-dossier")
    content = json.dumps(dossier["payload"], ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    assert hashlib.sha256(content).hexdigest() == dossier["sha256"]
    assert len(dossier["signature"]["value"]) == 64
    assert all(len(h) == 64 for h in dossier["payload"]["document_sha256"].values())
    assert any(e["action"] == "review" for e in dossier["payload"]["events"])
    with TestClient(create_app(client.app.state.store.root)) as restarted:
        assert get(restarted, MERIDIAN + "/audit-dossier") == dossier


def test_upload_job_preserves_unknown_evidence(client):
    image = io.BytesIO()
    Image.new("RGB", (360, 480), "white").save(image, "PNG")
    response = client.post(PREFIX + "/cases/analyze", data={"target_company": "Upload example","run_mode": "fast_ocr_verifier"},
                           files={"files": ("sheet.png", image.getvalue(), "image/png")})
    assert response.status_code == 202
    job = get(client, "/jobs/" + response.json()["job_id"])
    assert job["status"] == "completed", job
    case = get(client, "/cases/" + job["case_id"])
    assert case["target_company"] == "Upload example"
    assert case["decision"] != "auto_cleared" and not case["ubos"]
    assert case["documents"][0]["pages"][0]["image_url"]
    result = client.post(PREFIX + "/cases/analyze", files={"files": ("fake.txt", b"bad", "text/plain")})
    assert result.status_code == 415
