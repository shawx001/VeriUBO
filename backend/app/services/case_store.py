"""Case changes, audit events and job state commit together in local SQLite."""
import hashlib
import hmac
import json
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from data_engine.ubo_synth import document_path, render_seed
from ubo_verifier import recompute


def now():
    return datetime.now(timezone.utc).isoformat()


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


class Store:
    def __init__(self, root: Path, fixtures: Path):
        self.root = root
        self.fixtures = fixtures
        root.mkdir(parents=True, exist_ok=True)
        self.db = root / "veriubo.sqlite3"

    @contextmanager
    def connection(self, write=False):
        db = sqlite3.connect(self.db, timeout=90, isolation_level=None)
        try:
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def initialize(self):
        with self.connection(True) as db:
            db.execute("CREATE TABLE IF NOT EXISTS cases (id TEXT PRIMARY KEY, payload TEXT NOT NULL, manifest TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, case_id TEXT, payload TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS review_templates (case_id TEXT, item_id TEXT, payload TEXT NOT NULL, PRIMARY KEY(case_id,item_id))")
            db.execute("CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, payload TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value BLOB NOT NULL)")
            db.execute("INSERT OR IGNORE INTO config VALUES ('signing_key', ?)", (secrets.token_bytes(32),))
            # This local service runs a single worker. Its in-memory upload jobs
            # cannot continue across a shutdown; give polling clients a terminal result.
            for (raw_job,) in db.execute("SELECT payload FROM jobs").fetchall():
                job = json.loads(raw_job)
                if job["status"] in {"queued", "running"}:
                    job.update(status="failed", current_step="Interrupted", error="Service restarted during intake. Resubmit the packet.")
                    self.set_job(db, job)
            for raw in json.loads((self.fixtures / "cases.json").read_text("utf-8")):
                if db.execute("SELECT 1 FROM cases WHERE id=?", (raw["case_id"],)).fetchone():
                    continue
                detail = recompute(render_seed(raw, self.root))
                self.insert(db, detail, "Generated synthetic evidence; extraction and CTC annotations are fixture labels.")

    def insert(self, db, case, message):
        manifest = {}
        for doc in case["documents"]:
            path = document_path(case["case_id"], doc["doc_id"], self.root)
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            manifest[doc["doc_id"]] = digest
            doc["sha256_short"] = digest[:12]
        db.execute("INSERT INTO cases VALUES (?,?,?)", (case["case_id"], canonical(case), canonical(manifest)))
        self.event(db, case["case_id"], "ingest", {"message": message})

    @staticmethod
    def event(db, cid, action, data):
        db.execute("INSERT INTO events(case_id,payload) VALUES (?,?)",
                   (cid, canonical({"time": now(), "action": action, "detail": data})))

    @staticmethod
    def read(db, cid):
        row = db.execute("SELECT payload FROM cases WHERE id=?", (cid,)).fetchone()
        if not row:
            raise KeyError(cid)
        return json.loads(row[0])

    def case(self, cid):
        with self.connection() as db:
            return self.read(db, cid)

    def all(self):
        with self.connection() as db:
            return [json.loads(v) for (v,) in db.execute("SELECT payload FROM cases ORDER BY rowid")]

    def change(self, cid, action, request, transform):
        with self.connection(True) as db:
            before = self.read(db, cid)
            old = canonical(before)
            # A snapshot can hide a review card. Preserve its identity, source
            # anchors and actions when the analyst returns to the original date.
            if action == "risk-policy":
                cards = before["hitl_queue"]
                present = {item["item_id"] for item in cards}
                for item in cards:
                    if item["status"] == "open":
                        db.execute("INSERT OR IGNORE INTO review_templates VALUES (?,?,?)",
                                   (cid, item["item_id"], canonical(item)))
                cards.extend(json.loads(value) for item_id, value in db.execute(
                    "SELECT item_id,payload FROM review_templates WHERE case_id=?", (cid,)
                ) if item_id not in present)
            updated = transform(before)
            if old != canonical(updated):
                db.execute("UPDATE cases SET payload=? WHERE id=?", (canonical(updated), cid))
                self.event(db, cid, action, request)
            return updated

    def dossier(self, cid):
        with self.connection() as db:
            case = self.read(db, cid)
            events = [json.loads(v) for (v,) in db.execute("SELECT payload FROM events WHERE case_id=? ORDER BY seq", (cid,))]
            hashes = json.loads(db.execute("SELECT manifest FROM cases WHERE id=?", (cid,)).fetchone()[0])
            key = db.execute("SELECT value FROM config WHERE key='signing_key'").fetchone()[0]
        payload = {"schema_version": 1, "case_id": cid, "case": case, "events": events, "document_sha256": hashes,
                   "models": {"verifier": "cpu-m1", "ocr": "unloaded", "vlm": "unloaded"},
                   "canonicalization": "UTF-8 JSON; recursively sorted keys; no insignificant whitespace"}
        content = canonical(payload)
        return {"payload": payload, "sha256": hashlib.sha256(content).hexdigest(),
                "signature": {"algorithm": "HMAC-SHA256", "value": hmac.digest(key, content, "sha256").hex()}}

    def set_job(self, db, job):
        db.execute("INSERT OR REPLACE INTO jobs VALUES (?,?)", (job["job_id"], canonical(job)))

    def job(self, jid):
        with self.connection() as db:
            row = db.execute("SELECT payload FROM jobs WHERE id=?", (jid,)).fetchone()
            if row is None:
                raise KeyError(jid)
            return json.loads(row[0])
