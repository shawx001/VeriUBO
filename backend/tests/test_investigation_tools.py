from copy import deepcopy
from io import BytesIO
from pathlib import Path

import pytest
from PIL import Image

from app.onboarding import workflow
from app.services.case_store import Store, canonical


@pytest.fixture(scope="module")
def store(tmp_path_factory):
    fixtures = Path(__file__).resolve().parents[1] / "fixtures"
    result = Store(tmp_path_factory.mktemp("investigation"), fixtures)
    result.initialize()
    workflow.initialize(result)
    return result


@pytest.fixture
def context(store):
    with store.connection(True) as db:
        yield store, db, workflow.read(db, workflow.SEED_ID)
        db.rollback()


def test_authority_reads_latest_original_despite_cached_pass(context):
    from app.onboarding.investigation_tools import inspect_check
    store, db, a = context
    a["local_checks"]["authority"].update(status="passed", reason_codes=[])
    result = inspect_check(store, db, a, "authority")
    assert result["status"] == "needs_evidence"
    assert result["reason_codes"] == ["letter_expired"]
    assert result["evidence_refs"] == [a["documents"][-1]["document_id"]]
    assert "2024-10-14" in " ".join(result["facts"])
    assert "2024-10-15" in result["request_note"]


@pytest.mark.parametrize(("name", "kind"), [
    ("identity", "identity_record"), ("registration", "registry_extract"), ("purpose", "purpose_statement"),
])
def test_attestation_belongs_to_latest_document(context, name, kind):
    from app.onboarding.investigation_tools import inspect_check
    store, db, a = context
    old = a["local_checks"][name]
    result = inspect_check(store, db, a, name)
    assert result["status"] == "passed"
    assert "demo-analyst" in " ".join(result["facts"])
    latest = workflow.attach(db, a, "replacement.txt", b"New exhibit", kind, "intake", "user_upload")
    a["local_checks"][name] = old
    result = inspect_check(store, db, a, name)
    assert result["status"] == "needs_review"
    assert result["evidence_refs"] == [latest]
    assert result["request_note"]
    workflow.attest(a, kind, latest, "inconclusive", "reviewer", "The filing page is absent.")
    result = inspect_check(store, db, a, name)
    assert result["status"] == "needs_evidence"
    assert "The filing page is absent." in result["request_note"]


def test_source_integrity_and_per_check_cache_invalidation(context):
    from app.onboarding.investigation_tools import evidence_key, inspect_check
    store, db, a = context
    authority = evidence_key(store, db, a, "authority")
    identity = evidence_key(store, db, a, "identity")
    ownership = evidence_key(store, db, a, "ownership")
    case = store.read(db, a["ownership_case_id"])
    case["ubo_threshold_pct"] = 10
    db.execute("UPDATE cases SET payload=? WHERE id=?", (canonical(case), case["case_id"]))
    assert evidence_key(store, db, a, "ownership") != ownership
    assert evidence_key(store, db, a, "identity") == identity
    doc = next(d for d in a["documents"] if d["kind"] == "identity_record")
    db.execute("UPDATE onboarding_files SET content=? WHERE sha256=?", (b"altered", doc["sha256"]))
    assert evidence_key(store, db, a, "identity") != identity
    assert evidence_key(store, db, a, "authority") == authority
    assert inspect_check(store, db, a, "identity")["status"] == "needs_review"
    db.execute("DELETE FROM onboarding_files WHERE sha256=?", (doc["sha256"],))
    assert inspect_check(store, db, a, "identity")["status"] == "needs_evidence"


def test_ownership_inspects_current_snapshot_and_review_items(context):
    from app.onboarding.investigation_tools import inspect_check
    store, db, a = context
    result = inspect_check(store, db, a, "ownership")
    assert "ownership_review_outstanding" in result["reason_codes"]
    assert "Chen" in " ".join(result["facts"])
    assert result["evidence_refs"]
    a["ownership_case_id"] = "unknown"
    assert inspect_check(store, db, a, "ownership")["status"] == "needs_review"


def test_homonym_handoff_uses_current_stakes_and_policy(context):
    from app.onboarding.investigation_tools import inspect_check
    store, db, a = context
    case = store.read(db, a["ownership_case_id"])
    case["ubo_threshold_pct"] = 30
    item = next(i for i in case["hitl_queue"] if i["kind"] == "homonym_entity")
    item["candidate_a"]["pct"] = 13.5
    db.execute("UPDATE cases SET payload=? WHERE id=?", (canonical(case), case["case_id"]))
    note = inspect_check(store, db, a, "ownership")["request_note"]
    for token in ("James Chen", "J. Chen", "13.5%", "14%", "27.5%", "30%", "若", "低于"):
        assert token in note


def test_unknown_provenance_and_missing_review_anchor_block_clearance(context):
    from app.onboarding.investigation_tools import inspect_check
    store, db, a = context
    doc = next(d for d in a["documents"] if d["kind"] == "registry_extract")
    doc["source"] = "unknown"
    assert inspect_check(store, db, a, "registration")["status"] == "needs_review"
    doc["source"] = "synthetic_fixture"
    a["events"] = [e for e in a["events"] if e["action"] != "manual_check_confirmed"]
    assert inspect_check(store, db, a, "registration")["status"] == "needs_review"


def test_scan_requires_review_until_a_page_attributed_transcription_exists(context):
    from app.onboarding.investigation_tools import inspect_check
    store, db, a = context
    image = BytesIO()
    Image.new("RGB", (64, 64), color="white").save(image, format="PNG")
    docid = workflow.attach(db, a, "letter.png", image.getvalue(), "authorization_letter",
                            "intake", "user_upload")
    assert inspect_check(store, db, a, "authority")["status"] == "needs_review"
    parsed = workflow.assess_letter((workflow.FIXTURES / "valid.txt").read_bytes(), "entry.txt",
                                    **{k: a[k] for k in ("company_id", "signer_id", "as_of")})
    check = {k: parsed[k] for k in ("status", "reason_codes", "findings", "fields")}
    check["fields"].update(transcription_method="human_visual_review", reviewer="Vera")
    for finding in check["findings"]:
        finding["source"] = "letter.png, page 1 (transcribed by Vera)"
    check["evidence_refs"] = [docid]
    a["local_checks"]["authority"] = check
    assert inspect_check(store, db, a, "authority")["status"] == "needs_review"
    workflow.event(a, "Vera", "authority_transcribed", "Read page 1.", docid, deepcopy(check))
    result = inspect_check(store, db, a, "authority")
    assert result["status"] == "passed"
    assert "Vera" in " ".join(result["facts"])
    a["as_of"] = "2090-01-01"
    assert "letter_expired" in inspect_check(store, db, a, "authority")["reason_codes"]
