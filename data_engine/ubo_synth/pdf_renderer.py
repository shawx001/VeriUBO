"""Render the authored schedules into image-only PDFs and matching 150 DPI previews."""

import hashlib
import io
import math
import random
from copy import deepcopy

import pymupdf as fitz
from PIL import Image, ImageDraw, ImageFilter

from .filings import SCHEDULES


WIDTH, HEIGHT = 612, 792
MARGIN = 48
INK = (.12, .14, .16)
RULE = (.74, .75, .74)
THEMES = {
    "MERIDIAN": ("MEMBERSHIP RECORD", (.17, .27, .34), "tiro"),
    "HELIOS": ("GROUP SECURITIES REGISTER", (.12, .31, .27), "helv"),
    "CRESTVIEW": ("STATEMENT OF CAPITAL", (.38, .19, .20), "tiro"),
}
SOURCE_TITLES = {
    "crest_p1": "Statement of capital and issued shares",
    "meridian_2021_p1": "Initial organizational schedule",
    "meridian_amend_p2": "Second amendment and transfer ledger",
}


def put(page, x, y, text, size=10, font="helv", color=INK):
    text = text.replace("—", "-").replace("–", "-")
    page.insert_text((x, y), text, fontsize=size, fontname=font, color=color)
    return fitz.Rect(x, y - size * 1.1, x + fitz.get_text_length(text, fontname=font, fontsize=size), y + size * .31)


def rotated_box(rect, angle):
    """Match Pillow rotate(angle, expand=False) about the page center."""
    s, c = math.sin(math.radians(angle)), math.cos(math.radians(angle))
    corners = []
    for x in (rect.x0, rect.x1):
        for y in (rect.y0, rect.y1):
            dx, dy = x - WIDTH / 2, y - HEIGHT / 2
            corners.append(((WIDTH / 2 + c * dx + s * dy) / WIDTH,
                            (HEIGHT / 2 - s * dx + c * dy) / HEIGHT))
    xs, ys = zip(*corners)
    return [round(max(0, min(1, p)), 7) for p in (min(xs), min(ys), max(xs), max(ys))]


def draw_schedule(page, case, doc, item, edges, anchors):
    theme, color, face = THEMES[case["case_id"].split("-")[0]]
    page.draw_rect((0, 0, WIDTH, 11), color=color, fill=color)
    put(page, MARGIN, 55, theme, 10, "hebo", color)
    put(page, MARGIN, 89, case["target_company"], 22, face)
    page.draw_line((MARGIN, 106), (WIDTH - MARGIN, 106), color=RULE)
    title = SOURCE_TITLES.get(item["page_id"], item["title"].split(" (Scanned)")[0])
    put(page, MARGIN, 132, title, 13, "hebo")
    put(page, MARGIN, 154, f'Filing date    {doc["filing_date"]}       /       Record    {case["case_id"]}', 9)
    put(page, MARGIN, 713, "Corporate records office / Registered instrument copy", 9, face)
    page.draw_line((MARGIN, 729), (WIDTH - MARGIN, 729), color=RULE)
    put(page, MARGIN, 748, "SYNTHETIC FILING   /   VERIUBO RESEARCH COLLECTION", 8, "helv", color)
    put(page, WIDTH - 105, 748, f'{item["page_number"]}  /  {item["total_pages_in_doc"]}', 9)
    if not item["bboxes"]:
        if item["title"] == "Instrument index":
            put(page, MARGIN, 213, "Register of schedules", 15, face)
            keys = [p for p in doc["pages"] if p["bboxes"]]
            for i, key in enumerate(keys):
                name = SOURCE_TITLES.get(key["page_id"], key["title"].split(" (Scanned)")[0])
                put(page, MARGIN, 250 + i * 26, f'Page {key["page_number"]}    {name}', 9)
        elif item["title"] == "Register of terms":
            put(page, MARGIN, 213, "Form of presentation", 15, face)
            put(page, MARGIN, 249, "Holder. The person or body recorded against an interest in the schedule.")
            put(page, MARGIN, 276, "Registered interest. The share of the named issuer or trust on the filing date.")
            put(page, MARGIN, 303, "A reference to a member register identifies the issuer of the underlying interest.")
        elif item["title"] == "Schedule conventions":
            put(page, MARGIN, 213, "Reading the continuation sheets", 15, face)
            put(page, MARGIN, 249, "Schedule rows are identified by registered holder, class and interest.")
            put(page, MARGIN, 276, "Continuation sheets form part of the same dated schedule.")
            put(page, MARGIN, 303, "Parenthetical references refer to numbered notes in the instrument.")
        else:
            put(page, MARGIN, 213, "End of instrument", 15, face)
            put(page, MARGIN, 249, f'Register copy: {doc["filename"]}', 10)
            put(page, MARGIN, 276, f'This copy contains {item["total_pages_in_doc"]} numbered pages.')
        return {}

    page.draw_rect((MARGIN, 187, WIDTH - MARGIN, 212), color=color, fill=color)
    put(page, MARGIN + 10, 204, "HOLDER OR PROVISION", 8, "hebo", (1, 1, 1))
    put(page, 449, 204, "REGISTERED INTEREST", 8, "hebo", (1, 1, 1))
    original, item["bboxes"] = item["bboxes"], []
    special = {}
    i = 0
    for section in original:
        sid = section["bbox_id"]
        for j, (edge_id, holder, detail, value) in enumerate(SCHEDULES[sid]):
            top = 220 + 66 * i
            i += 1
            ext = put(page, MARGIN + 10, top + 18, holder, 13, face)
            ext |= put(page, MARGIN + 10, top + 37, detail, 9)
            cell = None
            if value:
                cell = put(page, 483, top + 19, value, 13, "hebo")
                ext |= cell
            page.draw_line((MARGIN, top + 50), (WIDTH - MARGIN, top + 50), color=RULE, width=.5)
            ext += (-2, -2, 2, 2)
            bbox_id = sid if j == 0 else f"{sid}_{j + 1}"
            # The fax master has a physically obscured digit. Its transcript exposes
            # only visible glyphs; candidate readings remain in the replay record.
            visible = "1?0,000" if sid == "bb_c_blurry_fax" else value
            transcript = " | ".join(filter(None, (holder, visible, detail)))
            box = {**section, "bbox_id": bbox_id, "ocr_text": transcript,
                   "bbox": rotated_box(ext, item["skew_deg"]),
                   "linked_edge_ids": [edge_id] if edge_id else []}
            if j or len(SCHEDULES[sid]) > 1:
                box["label"] = f"{holder}  {visible}".strip()
            item["bboxes"].append(box)
            if edge_id:
                edge = edges[edge_id]
                edge["evidence_refs"] = [{k: box[k] for k in
                    ("doc_id", "page_id", "page_number", "bbox_id", "bbox")} | {"snippet": transcript}]
            if box.get("linked_crop_id"):
                record = anchors[box["linked_crop_id"]]
                record["bbox"] = rotated_box(cell + (-2, -2, 2, 2), item["skew_deg"])
                record["trigger_reason"] = "Synthetic replay: " + record["trigger_reason"]
                special[sid] = cell
    return special


def scan_page(page, item, special):
    pix = page.get_pixmap(dpi=300, alpha=False)
    img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    scale = 300 / 72
    if "bb_m_okafor_zoom" in special:
        rect = special["bb_m_okafor_zoom"]
        x, y = int(rect.x0 * scale), int(rect.y0 * scale)
        stamp = ImageDraw.Draw(img, "RGBA")
        stamp.ellipse((x - 115, y - 166, x + 36, y + 45), outline=(149, 33, 29, 155), width=7)
        stamp.ellipse((x - 107, y - 158, x + 28, y + 37), outline=(149, 33, 29, 120), width=3)
    if "bb_c_blurry_fax" in special:
        rect = special["bb_c_blurry_fax"]
        digit_width = fitz.get_text_length("1", fontname="hebo", fontsize=13)
        x = int((rect.x0 + digit_width) * scale)
        y = int(rect.y0 * scale)
        w, h = math.ceil(digit_width * scale), math.ceil(rect.height * scale)
        damaged = img.crop((x, y, x+w, y+h)).resize((2, 5), Image.Resampling.BOX)
        img.paste(damaged.resize((w, h), Image.Resampling.BILINEAR), (x, y))
    # Sparse toner marks and feeder streaks are seeded by page, including on clean
    # register copies. Only the supplied fax/degraded pages receive optical blur.
    rng = random.Random(item["page_id"])
    draw = ImageDraw.Draw(img)
    for _ in range(270):
        x, y = rng.randrange(img.width), rng.randrange(img.height)
        shade = rng.randrange(178, 239)
        draw.ellipse((x, y, x + 2, y + 2), fill=(shade,) * 3)
    draw.line((23, 22, 27, img.height - 20), fill=(217, 215, 210), width=2)
    if item["scan_quality"] == "degraded_scan":
        img = img.filter(ImageFilter.GaussianBlur(.68))
    img = img.rotate(item["skew_deg"], resample=Image.Resampling.BILINEAR, fillcolor="white")
    data = io.BytesIO()
    img.save(data, format="JPEG", quality=82, dpi=(300, 300))
    return data.getvalue()


def supplemental(doc, item, number):
    title = {1: "Instrument index", 2: "Register of terms", 3: "Schedule conventions"}.get(number)
    if number == item["total_pages_in_doc"]:
        title = "Record of pagination"
    return {**item, "page_id": f'{doc["doc_id"]}_p{number}', "page_number": number,
            "title": title or "Record of pagination", "bboxes": [], "skew_deg": .15,
            "scan_quality": "medium_scan", "facsimile_template_id": ""}


def write_seed(original, directory):
    case = deepcopy(original)
    edges = {e["edge_id"]: e for e in case["edges"]}
    anchors = {c["crop_id"]: c for c in case["crops"]}
    for doc in case["documents"]:
        key = {p["page_number"]: p for p in doc["pages"]}
        first = doc["pages"][0]
        pages = [key.get(i) or supplemental(doc, first, i)
                 for i in range(1, first["total_pages_in_doc"] + 1)]
        # Preserve key-page navigation order while exposing every physical page.
        doc["pages"] += [p for p in pages if p["page_number"] not in key]
        path = directory / f'{doc["doc_id"]}.pdf'
        with fitz.open() as scanned:
            for item in pages:
                with fitz.open() as master:
                    sheet = master.new_page(width=WIDTH, height=HEIGHT)
                    special = draw_schedule(sheet, case, doc, item, edges, anchors)
                    jpeg = scan_page(sheet, item, special)
                out = scanned.new_page(width=WIDTH, height=HEIGHT)
                out.insert_image(out.rect, stream=jpeg)
                png = directory / f'{item["page_id"]}.png'
                out.get_pixmap(dpi=150, alpha=False).save(str(png))
                item["image_url"] = f'/api/v1/cases/{case["case_id"]}/pages/{item["page_id"]}/image'
            scanned.save(path, no_new_id=True)
        doc["sha256_short"] = hashlib.sha256(path.read_bytes()).hexdigest()[:8]
    num_pages = sum(len(d["pages"]) for d in case["documents"])
    case["filing_bundle_label"] = f'{len(case["documents"])} filings / {num_pages} scanned pages / synthetic replay'
    for step in case["agent_trace"]:
        step["title"] = "Recorded replay / " + step["title"]
    return case
