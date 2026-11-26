from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from io import BytesIO
from urllib.request import Request
import zipfile

import pytest

from app.onboarding import sanctions


NOW = datetime(2026, 11, 26, 9, tzinfo=timezone.utc)
XML = b'''<sdnList xmlns="https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/XML">
<publshInformation><Publish_Date>11/23/2026</Publish_Date><Record_Count>1</Record_Count></publshInformation>
<sdnEntry><uid>245</uid><firstName>Eva</firstName><lastName>North</lastName><sdnType>Individual</sdnType>
<akaList><aka><uid>322</uid><firstName>Erin</firstName><lastName>West</lastName></aka></akaList>
<programList><program>TEST</program></programList></sdnEntry></sdnList>'''


def subject(name, role="ubo", subject_id="s-1"):
    return {"role": role, "subject_id": subject_id, "name": name}


@pytest.fixture
def cache(tmp_path, monkeypatch):
    path = tmp_path / "sdn-cache.json"
    monkeypatch.setattr(sanctions, "_download", lambda: XML)
    sanctions.refresh_ofac(path, now=NOW)
    return path


def screen_live(path, name="Alba Miller", **opts):
    return sanctions.screen_subjects([subject(name)], mode="live", cache_path=path, **opts)


def test_demo_distinguishes_fixture_and_reviews_ambiguous_name():
    people = [subject("Indigo Candy Co.", "company", "org"), subject("James Chen", "representative", "rep"),
              subject("Andre Hill")]
    result = sanctions.screen_subjects(people)
    assert result["mode"] == "demo"
    assert result["status"] == "needs_review"
    assert result["provenance"]["freshness"] == "fixture"
    assert len(result["provenance"]["sha256"]) == 64
    assert [row["status"] for row in result["subjects"]] == ["clear", "needs_review", "clear"]
    assert result["subjects"][1]["candidates"][0]["candidate_id"].startswith("DEMO-")


@pytest.mark.parametrize("name,match", [("Eva North", "exact"), ("West, Érin", "alias"),
                                        ("Erin Wset", "near"), ("Erinn West", "near")])
def test_live_primary_alias_and_near_names(cache, name, match):
    result = screen_live(cache, name, now=NOW)
    assert result["status"] == "needs_review"
    p = result["provenance"]
    assert p["sha256"] == sha256(XML).hexdigest()
    assert p["as_of"] == "2026-11-23" and p["freshness"] == "fresh"
    assert p["record_count"] == 1
    hit, = result["subjects"][0]["candidates"]
    assert (hit["candidate_id"], hit["match_type"], hit["listed_name"]) == ("OFAC-SDN-245", match, "Eva North")
    assert hit["source_url"] == "https://sanctionssearch.ofac.treas.gov/Details.aspx?id=245"


def test_no_candidate_requires_available_current_source(cache):
    assert screen_live(cache, now=NOW)["status"] == "clear"
    stale = screen_live(cache, now=NOW + timedelta(days=2))
    assert stale["status"] == stale["subjects"][0]["status"] == "unavailable"
    assert stale["provenance"]["freshness"] == "stale"
    assert screen_live(cache, now=NOW - timedelta(minutes=1))["status"] == "unavailable"
    assert screen_live(cache.with_suffix(".missing"), now=NOW)["status"] == "unavailable"


def test_changed_cache_data_fails_closed(cache):
    cache.write_text(cache.read_text(encoding="utf8").replace("Eva North", "Another Name"), encoding="utf8")
    assert screen_live(cache, "Eva North", now=NOW)["status"] == "unavailable"
    cache.write_text(json.dumps({"cache": None}), encoding="utf8")
    assert screen_live(cache, now=NOW)["status"] == "unavailable"


@pytest.mark.parametrize("broken", [
    XML.replace(b"<Record_Count>1", b"<Record_Count>2"), b"<html>maintenance</html>",
    XML.replace(b"11/23/2026", b"12/23/2026"), XML[:-20]
])
def test_failed_refresh_preserves_last_complete_cache(cache, monkeypatch, broken):
    before = cache.read_bytes()
    monkeypatch.setattr(sanctions, "_download", lambda: broken)
    with pytest.raises(sanctions.SanctionsSourceError):
        sanctions.refresh_ofac(cache, now=NOW)
    assert cache.read_bytes() == before


def test_invalid_subject_set_cannot_return_clear():
    for subjects in [[], [subject("")], [subject("---")], [subject("John"), subject("Sally")]]:
        assert sanctions.screen_subjects(subjects)["status"] == "unavailable"


def test_accepts_only_published_govcloud_archive_redirect():
    handler = sanctions._PublicationRedirect()
    req = Request(sanctions.OFAC_URL)
    host = "wc2h-sls-prod-public-published.s3.us-gov-west-1.amazonaws.com"
    path = "/Published/edition/SDN_XML.ZIP"
    allowed = f"https://{host}{path}"
    assert handler.redirect_request(req, None, 302, "", {}, allowed).full_url == allowed
    for url in [f"http://{host}{path}", f"https://{host}.example.org{path}", f"https://{host}/wrong"]:
        with pytest.raises(sanctions.SanctionsSourceError):
            handler.redirect_request(req, None, 302, "", {}, url)


def test_unpacks_only_expected_xml_member():
    def zipped(filename):
        raw = BytesIO()
        with zipfile.ZipFile(raw, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr(filename, XML)
        return raw.getvalue()

    assert sanctions._unpack(zipped("SDN.XML")) == XML
    with pytest.raises(sanctions.SanctionsSourceError):
        sanctions._unpack(zipped("OTHER.XML"))
