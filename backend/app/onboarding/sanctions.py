"""Local, name-only SDN candidate generation for corporate onboarding."""
from __future__ import annotations

from collections.abc import Mapping
from datetime import date, datetime, timedelta, timezone
import hashlib
import http.client
from io import BytesIO
import json
import math
import os
from pathlib import Path
import re
import tempfile
import threading
import time
import unicodedata
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree as ET
import zipfile


OFAC_EXPORT = "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/"
OFAC_URL = OFAC_EXPORT + "SDN_XML.ZIP"
NS = {"s": OFAC_EXPORT + "XML"}
BYTE_LIMIT = 64 * 1024 * 1024
_refresh_lock = threading.Lock()

# Fictional subjects and identifiers for a repeatable disconnected demonstration.
_FIXTURE = [
    {"candidate_id": "DEMO-001", "listed_name": "Jianming Chen", "aliases": ["James Chen"],
     "record_type": "Individual", "programs": ["SYNTHETIC"], "birth_dates": ["1971"],
     "countries": ["Singapore"]},
    {"candidate_id": "DEMO-002", "listed_name": "Winterglass Trading Limited",
     "aliases": ["Winterglass Exports"], "record_type": "Entity", "programs": ["SYNTHETIC"],
     "birth_dates": [], "countries": []},
]


class SanctionsSourceError(ValueError):
    """A complete, trusted screening snapshot could not be verified."""


def _digest(data):
    raw = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def _now(now):
    value = now or datetime.now(timezone.utc)
    if value.tzinfo is None:
        raise ValueError("Use a timezone-aware screening time.")
    return value.astimezone(timezone.utc)


class _PublicationRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        destination = urlsplit(newurl)
        if (destination.scheme != "https"
                or destination.netloc != "wc2h-sls-prod-public-published.s3.us-gov-west-1.amazonaws.com"
                or not destination.path.startswith("/Published/") or not destination.path.endswith("/SDN_XML.ZIP")):
            raise SanctionsSourceError("Unexpected OFAC SDN download location.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _unpack(raw):
    with zipfile.ZipFile(BytesIO(raw)) as archive:
        files = archive.infolist()
        if len(files) != 1 or files[0].filename.upper() != "SDN.XML" or files[0].file_size > BYTE_LIMIT:
            raise SanctionsSourceError("Unrecognized or oversized OFAC SDN archive.")
        return archive.read(files[0])


def _download():
    # Fixed HTTPS endpoint. Only the list is fetched. Case names stay local.
    request = Request(OFAC_URL, headers={"User-Agent": "VeriUBO/1.0", "Cache-Control": "no-cache"})
    deadline = time.monotonic() + 60
    raw = bytearray()
    with build_opener(_PublicationRedirect).open(request, timeout=12) as response:
        if response.status != 200:
            raise SanctionsSourceError("OFAC did not return a complete SDN export.")
        while time.monotonic() < deadline:
            block = response.read1(256 * 1024)
            if not block:
                return _unpack(raw)
            raw.extend(block)
            if len(raw) > 12 * 1024 * 1024:
                raise SanctionsSourceError("OFAC export exceeds the configured size limit.")
    raise SanctionsSourceError("OFAC download exceeded the time limit.")


def _ofac_name(node):
    parts = [node.findtext("s:firstName", "", NS), node.findtext("s:lastName", "", NS)]
    name = " ".join(part.strip() for part in parts if part.strip())
    if not name:
        raise SanctionsSourceError("A listed primary name or alias is missing.")
    return name


def _values(node, path):
    return sorted({item.text.strip() for item in node.findall(path, NS) if item.text and item.text.strip()})


def _parse(raw, checked):
    if b"<!DOCTYPE" in raw.upper():
        raise SanctionsSourceError("Unexpected declaration in OFAC export.")
    root = ET.fromstring(raw)
    if root.tag != "{" + NS["s"] + "}sdnList":
        raise SanctionsSourceError("Unrecognized OFAC export schema.")
    published = datetime.strptime(root.findtext("s:publshInformation/s:Publish_Date", "", NS), "%m/%d/%Y").date()
    count = int(root.findtext("s:publshInformation/s:Record_Count", "", NS))
    if published > checked.date():
        raise SanctionsSourceError("OFAC publication date is in the future.")
    records = []
    seen = set()
    for node in root.findall("s:sdnEntry", NS):
        uid = node.findtext("s:uid", "", NS).strip()
        if not uid.isdecimal() or uid in seen:
            raise SanctionsSourceError("OFAC export has a duplicate or invalid entry identifier.")
        seen.add(uid)
        records.append({
            "candidate_id": f"OFAC-SDN-{uid}", "listed_name": _ofac_name(node),
            "source_url": f"https://sanctionssearch.ofac.treas.gov/Details.aspx?id={uid}",
            "aliases": list(dict.fromkeys(_ofac_name(aka) for aka in node.findall("s:akaList/s:aka", NS))),
            "record_type": node.findtext("s:sdnType", "", NS),
            "programs": _values(node, "s:programList/s:program"),
            "birth_dates": _values(node, "s:dateOfBirthList/s:dateOfBirthItem/s:dateOfBirth"),
            "countries": sorted(set(_values(node, "s:nationalityList/s:nationality/s:country")
                                    + _values(node, "s:addressList/s:address/s:country"))),
        })
    if not records or count != len(records):
        raise SanctionsSourceError("OFAC record count does not match its publication header.")
    provenance = {"source": "US Treasury OFAC SDN", "url": OFAC_URL, "as_of": published.isoformat(),
                  "retrieved_at": checked.isoformat(), "sha256": hashlib.sha256(raw).hexdigest(),
                  "sha256_member": "SDN.XML", "record_count": count, "freshness": "fresh"}
    return {"provenance": provenance, "records": records}


def refresh_ofac(cache_path, *, now=None):
    """Verify and atomically install a full primary/alternate-name SDN snapshot."""
    target = Path(cache_path)
    with _refresh_lock:
        try:
            raw = _download()
            snapshot = _parse(raw, _now(now))
            envelope = {"snapshot": snapshot, "checksum": _digest(snapshot)}
            target.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent,
                                             prefix=target.name + ".", delete=False) as handle:
                tmp = Path(handle.name)
                try:
                    json.dump(envelope, handle, ensure_ascii=False, separators=(",", ":"))
                    handle.flush()
                    os.fsync(handle.fileno())
                except BaseException:
                    handle.close()
                    tmp.unlink(missing_ok=True)
                    raise
            try:
                os.replace(tmp, target)
            finally:
                tmp.unlink(missing_ok=True)
            return snapshot["provenance"]
        except SanctionsSourceError:
            raise
        except (OSError, ValueError, http.client.HTTPException, ET.ParseError, zipfile.BadZipFile) as exc:
            raise SanctionsSourceError("Could not retrieve or validate the official OFAC SDN export.") from exc


def _source(mode, path, now, max_age):
    if mode == "demo":
        return {"source": "VeriUBO synthetic SDN-style fixture", "url": None, "as_of": "2024-10-15",
                "retrieved_at": None, "sha256": _digest(_FIXTURE), "record_count": len(_FIXTURE),
                "freshness": "fixture"}, _FIXTURE
    if mode != "live" or path is None:
        raise SanctionsSourceError("Select a valid mode and configure a local OFAC cache for live screening.")
    with Path(path).open("rb") as handle:
        data = handle.read(BYTE_LIMIT + 1)
    if len(data) > BYTE_LIMIT:
        raise SanctionsSourceError("Local OFAC snapshot exceeds the size limit.")
    envelope = json.loads(data)
    snapshot = envelope["snapshot"]
    if envelope["checksum"] != _digest(snapshot):
        raise SanctionsSourceError("The cached snapshot checksum does not match.")
    p = snapshot["provenance"]
    records = snapshot["records"]
    checked = datetime.fromisoformat(p["retrieved_at"])
    if (p["url"] != OFAC_URL or not records or p["record_count"] != len(records)
            or not re.fullmatch(r"[0-9a-f]{64}", p["sha256"]) or checked.tzinfo is None
            or date.fromisoformat(p["as_of"]) > checked.date() or checked > now):
        raise SanctionsSourceError("The cached snapshot provenance is invalid.")
    if not math.isfinite(max_age) or max_age <= 0:
        raise SanctionsSourceError("Live cache freshness requires a positive age limit.")
    p["freshness"] = "stale" if (now - checked) / timedelta(hours=1) > max_age else "fresh"
    return p, records


def _name_key(name):
    folded = unicodedata.normalize("NFKD", name.casefold())
    text = "".join(char for char in folded if not unicodedata.combining(char))
    return " ".join(sorted(re.findall(r"[^\W_]+", text)))


def _one_edit(left, right):
    """A substitution, insertion, deletion or adjacent transposition."""
    if abs(len(left) - len(right)) > 1 or min(len(left), len(right)) < 5:
        return False
    if len(left) > len(right):
        left, right = right, left
    pos = next((i for i, (a, b) in enumerate(zip(left, right)) if a != b), len(left))
    if len(left) < len(right):
        return left[pos:] == right[pos + 1:]
    return (left[pos + 1:] == right[pos + 1:]
            or (left[pos:pos + 2] == right[pos:pos + 2][::-1] and left[pos + 2:] == right[pos + 2:]))


def _match(queries, records):
    by_query = {query: [] for query in queries}
    for record in records:
        primary = record["listed_name"]
        names = [(name, _name_key(name)) for name in [primary, *record["aliases"]]]
        for query, hits in by_query.items():
            best = None
            for name, key in names:
                if key == query:
                    best = (name, "exact" if name == primary else "alias", 1.0)
                    break
                if best is None and _one_edit(query, key):
                    best = (name, "near", round(1 - 1 / max(len(query), len(key)), 3))
            if best:
                matched, kind, score = best
                hits.append({key: value for key, value in record.items() if key != "aliases"} |
                            {"matched_name": matched, "match_type": kind, "score": score})
    for hits in by_query.values():
        hits.sort(key=lambda hit: (-hit["score"], hit["candidate_id"]))
    return by_query


def screen_subjects(subjects, *, mode="demo", cache_path=None, max_age_hours=24, now=None):
    """Return local name candidates per subject. A name hit always requires review."""
    rows = []
    for item in subjects or []:
        row = item if isinstance(item, Mapping) else {}
        rows.append({field: row.get(field) for field in ("subject_id", "role", "name")} |
                    {"status": "unavailable", "candidates": []})
    provenance = {"source": "US Treasury OFAC SDN" if mode == "live" else None,
                  "url": OFAC_URL if mode == "live" else None, "as_of": None, "retrieved_at": None,
                  "sha256": None, "record_count": None, "freshness": "unavailable"}
    result = {"mode": mode, "status": "unavailable", "provenance": provenance, "subjects": rows, "reason": None}
    try:
        provenance, records = _source(mode, cache_path, _now(now), max_age_hours)
        result["provenance"] = provenance
        if provenance["freshness"] == "stale":
            raise SanctionsSourceError("The last successful OFAC refresh is outside the freshness window.")
        if not rows or any(not isinstance(row[k], str) or not row[k].strip()
                           for row in rows for k in ("subject_id", "name", "role")):
            raise SanctionsSourceError("Each subject requires an identifier, role and name.")
        if len({row["subject_id"] for row in rows}) != len(rows):
            raise SanctionsSourceError("Duplicate screening subject identifiers.")
        queries = [_name_key(row["name"]) for row in rows]
        if not all(queries):
            raise SanctionsSourceError("One or more subjects have no searchable name.")
        matches = _match(queries, records)
        for row, query in zip(rows, queries):
            row.update(status="needs_review" if matches[query] else "clear", candidates=matches[query])
        result["status"] = "needs_review" if any(matches.values()) else "clear"
    except SanctionsSourceError as exc:
        result["reason"] = str(exc)
    except (OSError, KeyError, TypeError, ValueError, AttributeError, RecursionError):
        result["reason"] = "The local OFAC snapshot is missing, unreadable or invalid."
    return result
