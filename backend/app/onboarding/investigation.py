"""Durable observe → choose tool → execute → observe loop for local onboarding."""
import hashlib
import json
import logging
import os
import threading
import time
from uuid import uuid4

from fastapi import HTTPException

from ..services.case_store import canonical, now
from . import workflow
from . import assurance
from .investigation_tools import evidence_key, inspect_check
from .planner import PlannerUnavailable, choose_tool

CHECKS = ("registration", "identity", "purpose", "ownership", "authority")
KINDS = {check: kind for kind, check in workflow.KINDS.items()}
LOGGER = logging.getLogger("veriubo.investigation")


def check_names(a):
    return CHECKS + assurance.CONTROLS if assurance.enhanced(a) else CHECKS


def initialize(store):
    with store.connection(True) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS investigations(
            application_id TEXT PRIMARY KEY, ownership_case_id TEXT NOT NULL, payload BLOB NOT NULL,
            dirty INTEGER NOT NULL DEFAULT 1, revision INTEGER NOT NULL DEFAULT 0,
            lease_token TEXT, lease_until REAL NOT NULL DEFAULT 0)""")
        db.execute("CREATE INDEX IF NOT EXISTS investigation_ownership ON investigations(ownership_case_id)")
        # Mutations and notifications commit together, including changes made by the existing UBO API.
        for table, column in [("onboarding_cases","application_id"), ("cases","ownership_case_id")]:
            db.execute(f"""CREATE TRIGGER IF NOT EXISTS wake_agent_{table} AFTER UPDATE OF payload ON {table}
                BEGIN UPDATE investigations SET dirty=1,revision=revision+1 WHERE {column}=NEW.id; END""")


def fetch_run(db, app_id):
    row = db.execute("SELECT payload FROM investigations WHERE application_id=?", (app_id,)).fetchone()
    if not row:
        raise KeyError("investigation:" + app_id)
    return json.loads(row[0])


def _enqueue(db, a, mode, actor, automatic=False):
    run = dict(run_id=uuid4().hex, application_id=a["application_id"], mode=mode, started_by=actor, started_at=now(),
               automatic=automatic, planner_events=[], state="queued", observations={}, evidence_keys={},
               handoffs=[], trace=[], brief=None, brief_key=None, handoff_key=None, error=None, epoch=0,
               input_stamp=None, invocations=0, calls_this_epoch=0, step_budget=20 if assurance.enhanced(a) else 12)
    # Let a batch of customer attachments commit before the first automatic inspection.
    due = time.time() + 2 if automatic else 0
    db.execute("INSERT INTO investigations(application_id,ownership_case_id,payload,lease_until) VALUES (?,?,?,?)",
               (a["application_id"],a["ownership_case_id"],canonical(run),due))
    return run


def ensure_auto_run(db, a):
    """Register work in the evidence transaction. Existing runs are woken by the case UPDATE trigger."""
    if not assurance.enhanced(a):
        return
    existing = db.execute("SELECT 1 FROM investigations WHERE application_id=?", (a["application_id"],)).fetchone()
    if not existing:
        mode = os.getenv("VERIUBO_AUTO_PLANNER", "rules")
        if mode not in {"rules", "local_llm"}:
            raise ValueError("VERIUBO_AUTO_PLANNER must be rules or local_llm")
        _enqueue(db, a, mode, "VeriUBO Agent", automatic=True)


def start(store, app_id, mode, actor):
    with store.connection(True) as db:
        a = workflow.read(db, app_id)
        existing = db.execute("SELECT payload FROM investigations WHERE application_id=?", (app_id,)).fetchone()
        if existing:
            run = json.loads(existing[0])
            if run["state"] in {"planner_unavailable","failed"} or (run.get("automatic") and mode != run["mode"]):
                run.update(mode=mode, state="queued", error=None, automatic=False, brief_key=None, calls_this_epoch=0)
                db.execute("UPDATE investigations SET payload=?,dirty=1,revision=revision+1,lease_token=NULL,lease_until=0 WHERE application_id=?",
                           (canonical(run),app_id))
            elif mode != run["mode"]:
                raise HTTPException(409, "A different planner is already assigned to this investigation.")
            return run
        return _enqueue(db, a, mode, actor)


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def require_current_brief(db, a, fingerprint):
    row = db.execute("SELECT payload,dirty FROM investigations WHERE application_id=?",(a["application_id"],)).fetchone()
    if row is None:
        if assurance.enhanced(a):
            raise HTTPException(409, "Start the investigation and review its current brief first.")
        return
    run=json.loads(row[0])
    brief=run["brief"] or {}
    if (row[1] or run["state"]!="ready_for_decision" or brief.get("application_version")!=a["version"]
            or brief.get("ownership_fingerprint")!=fingerprint):
        raise HTTPException(409, "Read the current investigation brief before approving.")


def conditions(store, db, a, run):
    keys = {name:evidence_key(store,db,a,name) for name in check_names(a)}
    pending = [name for name in keys if run["evidence_keys"].get(name)!=keys[name]]
    known = {name:row for name,row in run["observations"].items() if name not in pending}
    opened = {r["kind"]:r for r in a["requests"] if r["status"]=="open"}
    def request_needed(name, row):
        previous = opened.get(KINDS[name])
        return previous is None or (previous["actor"]=="VeriUBO Agent" and previous["note"]!=row["request_note"])
    missing = [n for n,row in known.items() if row["owner"]=="applicant" and n in KINDS and
               request_needed(n,row) and a["local_checks"][n]["status"]!="passed"]
    review = [n for n,row in known.items() if row["owner"]=="analyst" or
              (row["status"]!="passed" and (n not in KINDS or a["local_checks"][n]["status"]=="passed"))]
    candidates = ["inspect_"+n for n in pending]
    if missing:
        candidates.append("request_evidence")
    handoff_key = digest({n:keys[n] for n in review})
    if review and run["handoff_key"] != handoff_key:
        candidates.append("refer_to_reviewer")
    if not candidates:
        candidates.append("prepare_brief")
    return keys,pending,known,missing,review,handoff_key,candidates


class Worker:
    def __init__(self, store):
        self.store = store
        self.stop = threading.Event()
        self.signal = threading.Event()
        self.thread = threading.Thread(target=self.loop, name="kyb-investigator", daemon=True)

    def close(self):
        self.stop.set()
        self.signal.set()
        self.thread.join(timeout=2)

    def loop(self):
        while not self.stop.is_set():
            try:
                with self.store.connection() as db:
                    row = db.execute("""SELECT application_id FROM investigations WHERE dirty=1 AND lease_until<?
                                        ORDER BY lease_until,rowid LIMIT 1""",(time.time(),)).fetchone()
                if row:
                    self.step(row[0])
                    continue
            except Exception:
                LOGGER.exception("Investigation worker could not poll")
            self.signal.wait(0.5)
            self.signal.clear()

    def step(self, app_id):
        store = self.store
        token = uuid4().hex
        with store.connection(True) as db:
            row = db.execute("SELECT revision,dirty,lease_until FROM investigations WHERE application_id=?",(app_id,)).fetchone()
            if not row or not row[1] or row[2]>time.time():
                return
            rev = row[0]
            db.execute("UPDATE investigations SET lease_token=?,lease_until=? WHERE application_id=?",
                       (token,time.time()+180,app_id))
        try:
            with store.connection() as db:
                a = workflow.read(db,app_id)
                run = fetch_run(db,app_id)
                keys,pending,known,missing,review,handoff_key,candidates = conditions(store,db,a,run)
                report = workflow.view(store,db,a)
            stamp = digest([keys, a["decisions"][-1:] if a["decisions"] else []])
            if run["input_stamp"]!=stamp:
                run.update(epoch=run["epoch"]+1, input_stamp=stamp,calls_this_epoch=0)
            brief_key = digest([stamp, a["version"], report["state"]])
            terminal = report["state"] in {"approved","rejected","escalated"}
            context = dict(check_statuses={name:report["checks"][name]["status"] for name in keys},
                           pending_checks=pending,document_count=len(a["documents"]),
                           open_request_count=sum(r["status"]=="open" for r in a["requests"]),
                           step_count=run["calls_this_epoch"],remaining_steps=run["step_budget"]-run["calls_this_epoch"])
            if terminal or (not pending and run["brief_key"]==brief_key):
                selection = None
            elif run["calls_this_epoch"]>=run["step_budget"]:
                raise RuntimeError("Investigation step budget exhausted; analyst review required.")
            else:
                # No database lock during inference. Recheck the lease and data revision before writing.
                try:
                    selection = choose_tool(candidates,context,run["mode"])
                except PlannerUnavailable as exc:
                    if not run.get("automatic") or run["mode"] != "local_llm":
                        raise
                    run.setdefault("planner_events", []).append(dict(at=now(), status="planner_unavailable",
                        previous_mode="local_llm", selected_mode="rules", reason=str(exc)[:400]))
                    run["mode"] = "rules"
                    selection = choose_tool(candidates,context,"rules")
                if selection["tool"] not in candidates:
                    raise RuntimeError("Planner returned a tool outside the permitted actions.")
            with store.connection(True) as db:
                current = db.execute("SELECT revision,lease_token FROM investigations WHERE application_id=?",(app_id,)).fetchone()
                if current != (rev,token):
                    db.execute("UPDATE investigations SET lease_token=NULL,lease_until=0 WHERE application_id=? AND lease_token=?",(app_id,token))
                    return
                dirty = False
                if terminal:
                    run["state"] = "closed"
                    run["brief"] = {"application_state":report["state"],"human_decision":a["decisions"][-1]["action"],
                                    "summary":"人工决定已记录，本轮调查结束。","application_version":a["version"],
                                    "ownership_fingerprint":report["ownership_fingerprint"],"blockers":[],
                                    "citations":{}, "open_request_ids":[], "review_items":[]}
                elif selection:
                    tool = selection["tool"]
                    run["error"] = None
                    result = self.execute(db,a,run,tool,keys,known,missing,review,handoff_key,report)
                    run["trace"].append(dict(step=len(run["trace"])+1,epoch=run["epoch"],at=now(),
                                             candidates=candidates,**selection,result=result))
                    run["calls_this_epoch"]+=1
                    run["invocations"]+=1
                    dirty = tool!="prepare_brief"
                    if dirty:
                        run["state"]="running"
                    else:
                        run["brief_key"]=brief_key
                db.execute("UPDATE investigations SET payload=?,dirty=?,lease_token=NULL,lease_until=0 WHERE application_id=?",
                           (canonical(run),int(dirty),app_id))
        except Exception as exc:
            LOGGER.exception("Investigation step failed")
            with store.connection(True) as db:
                run = fetch_run(db,app_id)
                run.update(state="planner_unavailable" if isinstance(exc,PlannerUnavailable) else "failed",
                           error=str(exc)[:400])
                db.execute("""UPDATE investigations SET payload=?,dirty=0,lease_token=NULL,lease_until=0
                              WHERE application_id=? AND lease_token=? AND revision=?""",(canonical(run),app_id,token,rev))
                db.execute("UPDATE investigations SET lease_token=NULL,lease_until=0 WHERE application_id=? AND lease_token=?",(app_id,token))

    def execute(self, db, a, run, tool, keys, known, missing, review, handoff_key, report):
        if tool.startswith("inspect_"):
            name=tool.removeprefix("inspect_")
            if name in assurance.CONTROLS:
                rec = a.get("assurance_record", {})
                updated = False
                if name == "sanctions":
                    people = assurance.subjects(self.store.read(db, a["ownership_case_id"]), a)
                    if rec.get("screening", {}).get("key") != assurance.scan_key(db, a, people):
                        assurance.run_screen(self.store, db, a, people)
                        updated = True
                if name == "external_registry" and assurance.demo(a) and not rec.get("registry"):
                    assurance.save_registry(a, assurance.registry_check.synthetic_example())
                    workflow.event(a, "VeriUBO Agent", "registry_fixture_replayed", "Dated synthetic registry extract.")
                    updated = True
                if updated:
                    a["version"] += 1
                    workflow.save(db, a)
                    keys[name] = evidence_key(self.store, db, a, name)
            result=inspect_check(self.store,db,a,name)
            run["observations"][name]=result
            run["evidence_keys"][name]=keys[name]
            return result
        if tool=="request_evidence":
            created=[]
            revised=[]
            for name in missing:
                note=known[name]["request_note"]
                old=next((r for r in a["requests"] if r["status"]=="open" and r["kind"]==KINDS[name]),None)
                if old:
                    old["note"]=note
                    workflow.event(a,"VeriUBO Agent","request_updated",note,old["request_id"])
                    revised.append({"check":name,"request_id":old["request_id"],"note":note})
                else:
                    ref=workflow.open_request(a,KINDS[name],note,"VeriUBO Agent")
                    created.append({"check":name,"request_id":ref,"note":note})
            a["version"]+=1
            workflow.save(db,a)
            return {"created_requests":created,"updated_requests":revised}
        if tool=="refer_to_reviewer":
            run["handoff_key"]=handoff_key
            run["handoffs"]=[{"check":n,"question":known[n]["request_note"],"evidence_refs":known[n]["evidence_refs"]} for n in review]
            return {"review_items":run["handoffs"]}
        if tool!="prepare_brief":
            raise RuntimeError("Unknown tool.")
        blocked=[name for name in keys if known[name]["status"]!="passed" or report["checks"][name]["status"]!="passed"]
        blocked.extend(n for n in report["blockers"] if n not in blocked)
        open_ids=[r["request_id"] for r in a["requests"] if r["status"]=="open"]
        run["handoffs"]=[{"check":n,"question":known[n]["request_note"],"evidence_refs":known[n]["evidence_refs"]} for n in review]
        run["state"]="awaiting_input" if blocked or open_ids else "ready_for_decision"
        run["brief"]={"application_state":report["state"],"application_version":a["version"],
                      "ownership_fingerprint":report["ownership_fingerprint"],"blockers":blocked,
                      "summary":"仍有证据或审核意见待补齐。" if blocked or open_ids else "当前政策要求的检查均已核对，请审核员决定。",
                      "citations":{n:known[n]["evidence_refs"] for n in keys},
                      "review_items":run["handoffs"], "open_request_ids":open_ids}
        return run["brief"]
