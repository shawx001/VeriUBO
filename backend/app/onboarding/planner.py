"""Choose one currently eligible investigation tool from a case summary."""
import json
import os
from http.client import HTTPConnection, HTTPException
from ipaddress import ip_address
from time import monotonic
from urllib.parse import urlsplit


PURPOSE = {
    "inspect_registration": "Inspect the company's registration evidence.",
    "inspect_identity": "Inspect the representative's identity evidence.",
    "inspect_purpose": "Inspect the stated business purpose and its evidence.",
    "inspect_ownership": "Inspect beneficial ownership and linked evidence.",
    "inspect_authority": "Inspect the representative's signing authority.",
    "inspect_external_registry": "Check the independent registry evidence.",
    "inspect_sanctions": "Screen the case roster against the available SDN list and inspect dispositions.",
    "inspect_customer_risk": "Evaluate the customer risk assessment and enhanced review requirements.",
    "inspect_monitoring": "Check incoming change events and the periodic review schedule.",
    "request_evidence": "Request missing evidence for an observed gap.",
    "refer_to_reviewer": "Refer an observed issue for human review.",
    "prepare_brief": "Prepare an investigation brief from recorded observations.",
}
CHECKS = ("registration", "identity", "purpose", "ownership", "authority", "external_registry", "sanctions",
          "customer_risk", "monitoring")
STATUSES = ("needs_evidence", "needs_review", "passed")
COUNTS = {"step_count": 100, "remaining_steps": 100, "document_count": 1000,
          "open_request_count": 1000}
MAX_RESPONSE_BYTES = 65536


class PlannerUnavailable(RuntimeError):
    """The caller may retry the local model or explicitly select rules."""


def _case_summary(context):
    statuses = context.get("check_statuses")
    statuses = statuses if isinstance(statuses, dict) else {}
    pending = context.get("pending_checks")
    pending = pending if isinstance(pending, (list, tuple)) else []
    summary = {
        "check_statuses": {key: statuses[key] for key in CHECKS if statuses.get(key) in STATUSES},
        "pending_checks": [key for key in CHECKS if key in pending],
    }
    for key, limit in COUNTS.items():
        count = context.get(key)
        if type(count) is int and 0 <= count <= limit:
            summary[key] = count
    return summary


def _endpoint():
    url = os.getenv("VERIUBO_LLM_BASE_URL", "http://127.0.0.1:8187/v1")
    try:
        parts = urlsplit(url)
        host = "127.0.0.1" if parts.hostname == "localhost" else parts.hostname
        if (parts.scheme == "http" and host and ip_address(host).is_loopback
                and parts.path.rstrip("/") == "/v1" and not parts.query and not parts.fragment
                and parts.username is None and parts.password is None and parts.port != 0):
            return host, parts.port or 80
    except ValueError:
        pass
    raise PlannerUnavailable("The local planner requires an HTTP loopback endpoint ending in /v1.")


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key.")
        result[key] = value
    return result


def _request(endpoint, path, payload=None):
    # Direct sockets keep localhost requests off HTTP proxies and never follow redirects.
    connection = HTTPConnection(*endpoint, timeout=2.5)
    try:
        connection.connect()
        connection.sock.settimeout(75 if payload is not None else 5)
        body = json.dumps(payload).encode() if payload is not None else None
        connection.request("POST" if body else "GET", "/v1/" + path, body=body,
                           headers={"Content-Type": "application/json"})
        response = connection.getresponse()
        if response.status != 200:
            raise PlannerUnavailable(f"Local planner returned HTTP {response.status}.")
        raw = response.read(MAX_RESPONSE_BYTES + 1)
        if len(raw) > MAX_RESPONSE_BYTES:
            raise PlannerUnavailable("Local planner response exceeded the size limit.")
        return json.loads(raw, object_pairs_hook=_unique_object)
    except (HTTPException, OSError, ValueError, RecursionError) as exc:
        raise PlannerUnavailable("Local planner could not return a valid response.") from exc
    finally:
        connection.close()


def _valid_model_id(value):
    return isinstance(value, str) and 0 < len(value) <= 256 and value.isprintable() and bool(value.strip())


def _model_choice(candidates, summary):
    endpoint = _endpoint()
    try:
        model = os.getenv("VERIUBO_LLM_MODEL") or _request(endpoint, "models")["data"][0]["id"]
        if not _valid_model_id(model):
            raise ValueError("Invalid model identifier.")
        schema = {"type": "object", "properties": {"tool": {"type": "string", "enum": candidates}},
                  "required": ["tool"], "additionalProperties": False}
        messages = [
            {"role": "system", "content": "Choose the next eligible investigation tool. Prioritize "
             "uninspected checks with missing evidence or review needs. Request missing evidence or "
             "refer review issues after inspection. Prepare the brief when checks are complete. "
             "Return a JSON object with the selected tool."},
            {"role": "user", "content": json.dumps({"case": summary, "eligible_tools": candidates},
                                                   separators=(",", ":"))},
        ]
        result = _request(endpoint, "chat/completions", {
            "model": model, "messages": messages, "temperature": 0, "max_tokens": 48,
            "stream": False, "response_format": {"type": "json_schema", "json_schema": {
                "name": "investigation_tool", "strict": True, "schema": schema}},
        })
        choices = result["choices"]
        if not isinstance(choices, list) or len(choices) != 1 or choices[0]["finish_reason"] != "stop":
            raise ValueError("Incomplete or ambiguous model selection.")
        selection = json.loads(choices[0]["message"]["content"], object_pairs_hook=_unique_object)
        if not isinstance(selection, dict) or set(selection) != {"tool"} or selection["tool"] not in candidates:
            raise ValueError("Ineligible model selection.")
        actual_model = result.get("model", model)
        if not _valid_model_id(actual_model):
            raise ValueError("Invalid model identifier.")
        return selection["tool"], actual_model
    except (KeyError, IndexError, TypeError, ValueError, RecursionError) as exc:
        raise PlannerUnavailable("Local planner returned an invalid model or tool selection.") from exc


def _rules_choice(candidates, summary):
    def priority(tool):
        if tool.startswith("inspect_"):
            check = tool.removeprefix("inspect_")
            status = summary["check_statuses"].get(check)
            return (0, status == "passed", check not in summary["pending_checks"], CHECKS.index(check))
        return (1, ("request_evidence", "refer_to_reviewer", "prepare_brief").index(tool))

    return min(candidates, key=priority)


def choose_tool(candidates: list[str], context: dict, mode: str) -> dict:
    """Return one bounded selection and its provenance. Model failures are retryable."""
    if not candidates or any(not isinstance(tool, str) or tool not in PURPOSE for tool in candidates):
        raise ValueError("Provide at least one eligible investigation tool.")
    candidates = list(dict.fromkeys(candidates))
    summary = _case_summary(context)
    started = monotonic()
    if mode == "local_llm":
        tool, model = _model_choice(candidates, summary)
    elif mode == "rules":
        tool, model = _rules_choice(candidates, summary), "deterministic-v1"
    else:
        raise ValueError("Planner mode must be local_llm or rules.")
    return {"tool": tool, "engine": mode, "model": model, "explanation": PURPOSE[tool],
            "latency_ms": round((monotonic() - started) * 1000)}
