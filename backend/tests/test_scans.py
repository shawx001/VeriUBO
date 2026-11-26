import base64
import hashlib
import io
import json
from pathlib import Path

import pymupdf
import pytest
from PIL import Image

from data_engine.ubo_synth import crop, document_path, ingest, page_png, render_seed


@pytest.fixture(scope="module", params=[0, 1, 2])
def seeded(request, tmp_path_factory):
    seeds = json.loads((Path(__file__).parents[1] / "fixtures" / "cases.json").read_text(encoding="utf-8"))
    root = tmp_path_factory.mktemp("scans")
    return render_seed(seeds[request.param], root), root


def test_scans_and_references(seeded):
    case, root = seeded
    boxes = {}
    for doc in case["documents"]:
        path = document_path(case["case_id"], doc["doc_id"], root)
        assert hashlib.sha256(path.read_bytes()).hexdigest().startswith(doc["sha256_short"])
        with pymupdf.open(path) as pdf:
            assert len(pdf) >= 2
            for page in doc["pages"]:
                assert page["total_pages_in_doc"] == len(pdf)
                assert pdf[page["page_number"] - 1].get_images()
                with Image.open(page_png(case["case_id"], page["page_id"], root)) as img:
                    assert img.format == "PNG"
                for box in page["bboxes"]:
                    x1, y1, x2, y2 = box["bbox"]
                    assert 0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1
                    boxes[box["bbox_id"]] = box
    names = {e["entity_id"]: e["name"] for e in case["entities"]}
    for edge in case["edges"]:
        for ref in edge["evidence_refs"]:
            box = boxes[ref["bbox_id"]]
            assert box["bbox"] == ref["bbox"] and box["ocr_text"] == ref["snippet"]
            assert edge["edge_id"] in box["linked_edge_ids"]
            assert names[edge["source_id"]] in ref["snippet"]
            if edge["status"] != "needs_review":
                assert f'{edge["pct"]:.2f}%' in ref["snippet"]


def test_crop_replay_is_spatially_anchored(seeded):
    case, root = seeded
    for anchor in case["crops"]:
        request = {key: anchor[key] for key in ("doc_id", "page_number", "bbox")}
        result = crop(case, request, root)
        assert result["ctc_tokens"] == anchor["ctc_tokens"]
        assert Image.open(io.BytesIO(base64.b64decode(result["image_base64"]))).format == "PNG"
        assert crop(case, {**request, "bbox": [0, 0, 0.01, 0.01]}, root)["ctc_tokens"] == []


def test_upload_keeps_source_and_real_pdf_resolution(tmp_path):
    with pymupdf.open() as pdf:
        page = pdf.new_page(width=144, height=72)
        page.draw_rect((0, 0, 72, 72), color=(1, 0, 0), fill=(1, 0, 0))
        pdf.new_page()
        original = pdf.tobytes()
    case = ingest("upload-1", [("../../sample.pdf", original)], "Example", tmp_path)
    doc = case["documents"][0]
    assert len(doc["pages"]) == 2 and doc["filename"] == "sample.pdf"
    assert case["hitl_queue"] and not case["edges"] and not case["ubos"]
    assert document_path(case["case_id"], doc["doc_id"], tmp_path).read_bytes() == original
    payload = dict(doc_id=doc["doc_id"], page_number=1, bbox=[0, 0, .5, 1], pad=0, dpi=300)
    result = crop(case, payload, tmp_path)
    assert not result["ctc_tokens"]
    with Image.open(io.BytesIO(base64.b64decode(result["image_base64"]))) as image:
        assert image.size == (300, 300) and image.getpixel((150, 150))[0] == 255
    with pytest.raises(ValueError):
        crop(case, {**payload, "bbox": [0, 1, 0, 0]}, tmp_path)
    with pytest.raises(ValueError):
        ingest("broken", [("good.pdf", original), ("bad.pdf", b"bad")], "Bad", tmp_path)
    assert not (tmp_path / "broken").exists()


@pytest.mark.parametrize("fmt", ["PNG", "JPEG"])
def test_uploaded_image_keeps_original_bytes_and_crop_orientation(tmp_path, fmt):
    original = Image.new("RGB", (200, 100), "white")
    original.paste((32, 112, 48), (100, 0, 200, 100))
    encoded = io.BytesIO()
    original.save(encoded, format=fmt, dpi=(150, 150))
    filename = "scan." + fmt.lower()
    case = ingest("image-case", [(filename, encoded.getvalue())], "Company", tmp_path)
    doc = case["documents"][0]
    assert document_path("image-case", doc["doc_id"], tmp_path).read_bytes() == encoded.getvalue()
    result = crop(case, dict(doc_id=doc["doc_id"], page_number=1, bbox=[.5, 0, 1, 1],
                             dpi=300, pad=0), tmp_path)
    with Image.open(io.BytesIO(base64.b64decode(result["image_base64"]))) as cut:
        assert 199 <= cut.width <= 201 and 199 <= cut.height <= 201
        r, g, b = cut.getpixel((100, 100))
        assert g > 2 * r and g > 2 * b
