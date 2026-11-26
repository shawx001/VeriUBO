import io
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient
from PIL import Image

from app.main import create_app


def test_visual_transcription_requires_original_and_approved_scope():
    base = "/api/v1/onboarding/applications/KYB-MERIDIAN-001"
    with TemporaryDirectory() as root, TestClient(create_app(root)) as client:
        a = client.get(base).json()
        photo = io.BytesIO()
        Image.new("RGB", (100, 80), "white").save(photo, "PNG")
        sent = client.post(base+"/documents", data=dict(kind="authorization_letter",actor="reviewer",expected_version=a["version"]),
                           files={"file":("scan.png",photo.getvalue(),"image/png")})
        assert sent.status_code == 200, sent.text
        a = sent.json()
        payload = dict(document_id=a["documents"][-1]["document_id"],expected_version=a["version"],actor="reviewer",
            note="Synthetic transcription test.",page_number=2,company_id=a["company_id"],signer_id=a["signer_id"],
            valid_from="2024-01-01",valid_to="2024-12-31",scope="Procurement",issuer=a["company_id"],signed=True)
        assert client.post(base+"/authority-transcriptions",json=payload).status_code == 422
        payload["page_number"] = 1
        result = client.post(base+"/authority-transcriptions",json=payload)
        assert result.status_code == 200, result.text
        check = result.json()["checks"]["authority"]
        assert check["reason_codes"] == ["scope_mismatch"]
        assert check["fields"]["transcription_method"] == "human_visual_review"
        assert check["findings"][0]["source"] == "scan.png, page 1 (transcribed by reviewer)"
