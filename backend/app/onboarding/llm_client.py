"""Unified Live LLM Client & Runtime Configuration for VeriUBO Agents.

Architecture principle (Neuro-Symbolic AI):
- Real LLMs handle semantic understanding, intent classification, multilingual
  unstructured extraction, and risk-brief synthesis.
- Deterministic Python verifiers & policy gates ALWAYS own P0 compliance
  redlines (context isolation, zero-false-negative sanctions floor, Leontief
  ownership math, HTTP 409 state invariants).
- Every agent response exposes transparent execution provenance (`engine`,
  `provider`, `model`, `latency_ms`, `guardrail_layer`, `fallback_reason`).

Supported providers (configured via env vars, `.env`, or runtime API):
1. OpenAI-compatible (`/chat/completions`): OpenAI, DeepSeek, Qwen/DashScope,
   OpenRouter, Groq, Ollama, vLLM, llama.cpp.
2. Google Gemini REST API (`generateContent` with JSON mode).
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import threading
from time import monotonic
from typing import Any, Literal

from fastapi import APIRouter, HTTPException
import httpx
from pydantic import BaseModel, Field

router = APIRouter(prefix="/onboarding", tags=["LLM Engine Configuration"])

ProviderType = Literal["openai_compatible", "gemini"]

PROJECT_ROOT = Path(__file__).resolve().parents[3]
DOTENV_PATH = PROJECT_ROOT / ".env"

_LOCK = threading.Lock()


class LLMUnavailable(RuntimeError):
    """Raised when live LLM is unconfigured, unreachable, or returns invalid JSON."""


class AgentExecutionMeta(BaseModel):
    engine: Literal["live_llm", "deterministic_fallback"]
    provider: str
    model: str
    latency_ms: int = 0
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    guardrail_layer: str = "neuro_symbolic_policy_verified"
    fallback_reason: str | None = None


class LLMConfigPublic(BaseModel):
    enabled: bool
    configured: bool
    provider: ProviderType
    base_url: str
    model: str
    api_key_masked: str | None = None
    timeout_sec: float
    active_agents: list[str]
    config_hint: str


class LLMConfigUpdate(BaseModel):
    enabled: bool = True
    provider: ProviderType = "openai_compatible"
    base_url: str = Field(default="https://api.openai.com/v1", max_length=300)
    api_key: str | None = Field(default=None, max_length=300)
    model: str = Field(default="gpt-4o-mini", min_length=1, max_length=120)
    timeout_sec: float = Field(default=18.0, ge=2.0, le=90.0)


class LLMTestResponse(BaseModel):
    ok: bool
    provider: str
    model: str
    latency_ms: int
    message: str


def _load_dotenv_into_env() -> None:
    if not DOTENV_PATH.is_file():
        return
    try:
        for raw_line in DOTENV_PATH.read_text("utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError:
        return


def _mask_key(key: str | None) -> str | None:
    if not key:
        return None
    clean = key.strip()
    if len(clean) <= 8:
        return "*" * len(clean)
    return f"{clean[:4]}...{clean[-4:]}"


def _detect_initial_config() -> dict[str, Any]:
    _load_dotenv_into_env()

    explicit_url = os.getenv("VERIUBO_LLM_BASE_URL", "").strip()
    explicit_key = os.getenv("VERIUBO_LLM_API_KEY", "").strip()
    explicit_model = os.getenv("VERIUBO_LLM_MODEL", "").strip()
    explicit_provider = os.getenv("VERIUBO_LLM_PROVIDER", "").strip().lower()

    if explicit_provider == "gemini" or (not explicit_url and os.getenv("GEMINI_API_KEY")):
        api_key = explicit_key or os.getenv("GEMINI_API_KEY", "").strip()
        return {
            "enabled": bool(api_key),
            "provider": "gemini",
            "base_url": explicit_url or "https://generativelanguage.googleapis.com/v1beta",
            "api_key": api_key,
            "model": explicit_model or "gemini-2.5-flash",
            "timeout_sec": float(os.getenv("VERIUBO_LLM_TIMEOUT_SEC", "18")),
        }

    if explicit_url or explicit_key:
        return {
            "enabled": True,
            "provider": "openai_compatible",
            "base_url": (explicit_url or "https://api.openai.com/v1").rstrip("/"),
            "api_key": explicit_key,
            "model": explicit_model or "gpt-4o-mini",
            "timeout_sec": float(os.getenv("VERIUBO_LLM_TIMEOUT_SEC", "18")),
        }

    presets = [
        ("OPENAI_API_KEY", "https://api.openai.com/v1", "gpt-4o-mini"),
        ("DEEPSEEK_API_KEY", "https://api.deepseek.com/v1", "deepseek-chat"),
        ("DASHSCOPE_API_KEY", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen-plus"),
        ("OPENROUTER_API_KEY", "https://openrouter.ai/api/v1", "openai/gpt-4o-mini"),
    ]
    for env_name, base_url, default_model in presets:
        key = os.getenv(env_name, "").strip()
        if key:
            return {
                "enabled": True,
                "provider": "openai_compatible",
                "base_url": base_url,
                "api_key": key,
                "model": explicit_model or default_model,
                "timeout_sec": float(os.getenv("VERIUBO_LLM_TIMEOUT_SEC", "18")),
            }

    return {
        "enabled": False,
        "provider": "openai_compatible",
        "base_url": "https://api.openai.com/v1",
        "api_key": "",
        "model": explicit_model or "gpt-4o-mini",
        "timeout_sec": float(os.getenv("VERIUBO_LLM_TIMEOUT_SEC", "18")),
    }


_CONFIG: dict[str, Any] = _detect_initial_config()


def _is_loopback(url: str) -> bool:
    low = url.lower()
    return "127.0.0.1" in low or "localhost" in low


def _is_configured(cfg: dict[str, Any]) -> bool:
    if not cfg.get("enabled"):
        return False
    if cfg.get("provider") == "gemini":
        return bool((cfg.get("api_key") or "").strip())
    # Local OpenAI-compatible servers (Ollama / vLLM / llama.cpp) do not require an API key
    if _is_loopback(cfg.get("base_url", "")):
        return bool(cfg.get("base_url")) and bool(cfg.get("model"))
    return bool((cfg.get("api_key") or "").strip()) and bool(cfg.get("base_url")) and bool(cfg.get("model"))


def get_public_config() -> LLMConfigPublic:
    with _LOCK:
        cfg = dict(_CONFIG)
    configured = _is_configured(cfg)
    return LLMConfigPublic(
        enabled=bool(cfg["enabled"]),
        configured=configured,
        provider=cfg["provider"],
        base_url=cfg["base_url"],
        model=cfg["model"],
        api_key_masked=_mask_key(cfg.get("api_key")),
        timeout_sec=float(cfg["timeout_sec"]),
        active_agents=[
            "Agent 1 · 客户进件引导与自然语言预检",
            "Agent 2 · 制裁预消歧分析与深度风险简报",
        ],
        config_hint=(
            "已接入实时 LLM 推理引擎；所有 P0 合规红线仍受确定性护栏兜底校验。"
            if configured
            else "当前未配置 LLM API Key（或本地推理端点），Agent 自动运行于确定性护栏兜底模式；可在右上角「LLM 引擎设置」中实时接入 OpenAI / DeepSeek / 通义千问 / Gemini / Ollama。"
        ),
    )


def update_runtime_config(update: LLMConfigUpdate) -> LLMConfigPublic:
    with _LOCK:
        _CONFIG["enabled"] = update.enabled
        _CONFIG["provider"] = update.provider
        _CONFIG["base_url"] = update.base_url.strip().rstrip("/")
        _CONFIG["model"] = update.model.strip()
        _CONFIG["timeout_sec"] = float(update.timeout_sec)
        # Preserve existing API key if UI leaves api_key blank during model switch
        if update.api_key is not None and update.api_key.strip() != "":
            _CONFIG["api_key"] = update.api_key.strip()
        elif update.api_key == "":
            _CONFIG["api_key"] = ""
    return get_public_config()


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    text = (raw_text or "").strip()
    if not text:
        raise LLMUnavailable("LLM returned empty response.")
    # Strip markdown code fences if present
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL)
    if fenced:
        text = fenced.group(1)
    else:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end != -1 and end > start:
            text = text[start : end + 1]
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError as exc:
        raise LLMUnavailable(f"LLM returned malformed JSON: {exc}") from exc
    if not isinstance(parsed, dict):
        raise LLMUnavailable("LLM JSON payload must be an object.")
    return parsed


def complete_json(
    *,
    system_prompt: str,
    user_payload: dict[str, Any] | str,
    max_tokens: int = 700,
    temperature: float = 0.0,
    guardrail_layer: str = "neuro_symbolic_policy_verified",
) -> tuple[dict[str, Any], AgentExecutionMeta]:
    """Execute a live structured-JSON LLM completion with strict timeout and provenance."""
    with _LOCK:
        cfg = dict(_CONFIG)

    if not _is_configured(cfg):
        raise LLMUnavailable("LLM engine not configured (no API key or local endpoint enabled).")

    user_content = (
        user_payload
        if isinstance(user_payload, str)
        else json.dumps(user_payload, ensure_ascii=False, separators=(",", ":"))
    )
    started = monotonic()
    timeout = httpx.Timeout(float(cfg["timeout_sec"]), connect=5.0)

    try:
        if cfg["provider"] == "gemini":
            base = cfg["base_url"].rstrip("/")
            model = cfg["model"]
            url = f"{base}/models/{model}:generateContent"
            body = {
                "system_instruction": {"parts": [{"text": system_prompt}]},
                "contents": [{"role": "user", "parts": [{"text": user_content}]}],
                "generationConfig": {
                    "temperature": temperature,
                    "maxOutputTokens": max_tokens,
                    "responseMimeType": "application/json",
                },
            }
            with httpx.Client(timeout=timeout) as client:
                resp = client.post(url, params={"key": cfg["api_key"]}, json=body)
            if resp.status_code != 200:
                raise LLMUnavailable(f"Gemini API HTTP {resp.status_code}: {resp.text[:180]}")
            data = resp.json()
            candidates = data.get("candidates") or []
            if not candidates:
                raise LLMUnavailable("Gemini returned no candidates.")
            parts = candidates[0].get("content", {}).get("parts") or []
            raw_text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
            usage = data.get("usageMetadata") or {}
            parsed = _extract_json_object(raw_text)
            meta = AgentExecutionMeta(
                engine="live_llm",
                provider="gemini",
                model=model,
                latency_ms=round((monotonic() - started) * 1000),
                prompt_tokens=usage.get("promptTokenCount"),
                completion_tokens=usage.get("candidatesTokenCount"),
                guardrail_layer=guardrail_layer,
            )
            return parsed, meta

        # OpenAI-compatible Chat Completions
        base = cfg["base_url"].rstrip("/")
        url = f"{base}/chat/completions"
        headers = {"Content-Type": "application/json"}
        if cfg.get("api_key"):
            headers["Authorization"] = f"Bearer {cfg['api_key']}"
        body = {
            "model": cfg["model"],
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_content},
            ],
            "temperature": temperature,
            "max_tokens": max_tokens,
            "response_format": {"type": "json_object"},
        }
        with httpx.Client(timeout=timeout) as client:
            resp = client.post(url, headers=headers, json=body)
        # Some local servers reject response_format=json_object; retry once without it
        if resp.status_code == 400 and "response_format" in resp.text:
            body.pop("response_format", None)
            with httpx.Client(timeout=timeout) as client:
                resp = client.post(url, headers=headers, json=body)
        if resp.status_code != 200:
            raise LLMUnavailable(f"LLM endpoint HTTP {resp.status_code}: {resp.text[:180]}")
        data = resp.json()
        choices = data.get("choices") or []
        if not choices:
            raise LLMUnavailable("LLM endpoint returned empty choices.")
        raw_text = choices[0].get("message", {}).get("content", "")
        usage = data.get("usage") or {}
        actual_model = data.get("model") or cfg["model"]
        parsed = _extract_json_object(raw_text)
        meta = AgentExecutionMeta(
            engine="live_llm",
            provider="openai_compatible",
            model=str(actual_model),
            latency_ms=round((monotonic() - started) * 1000),
            prompt_tokens=usage.get("prompt_tokens"),
            completion_tokens=usage.get("completion_tokens"),
            guardrail_layer=guardrail_layer,
        )
        return parsed, meta
    except LLMUnavailable:
        raise
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        raise LLMUnavailable(f"LLM request failed: {exc}") from exc


def fallback_meta(reason: str, guardrail_layer: str = "deterministic_hard_guardrail") -> AgentExecutionMeta:
    return AgentExecutionMeta(
        engine="deterministic_fallback",
        provider="deterministic_verifier",
        model="veriubo-guardrail-v2",
        latency_ms=1,
        guardrail_layer=guardrail_layer,
        fallback_reason=reason,
    )


@router.get("/llm/config", response_model=LLMConfigPublic)
def get_llm_config():
    return get_public_config()


@router.post("/llm/config", response_model=LLMConfigPublic)
def set_llm_config(data: LLMConfigUpdate):
    return update_runtime_config(data)


@router.post("/llm/test", response_model=LLMTestResponse)
def test_llm_connection():
    cfg = get_public_config()
    if not cfg.configured:
        raise HTTPException(400, "请先填写有效的 API Key 或本地模型端点后再测试连通性。")
    try:
        parsed, meta = complete_json(
            system_prompt='You are a connectivity check. Return JSON {"status":"ok","ack":"ready"}.',
            user_payload={"ping": "veriubo"},
            max_tokens=48,
            temperature=0.0,
        )
        ok = str(parsed.get("status", "")).lower() == "ok" or bool(parsed)
        return LLMTestResponse(
            ok=ok,
            provider=meta.provider,
            model=meta.model,
            latency_ms=meta.latency_ms,
            message=f"实时 LLM 连通成功（{meta.model} · {meta.latency_ms} ms），Agent 1 & Agent 2 已自动切换为真实模型推理 + 硬护栏校验模式。",
        )
    except LLMUnavailable as exc:
        return LLMTestResponse(
            ok=False,
            provider=cfg.provider,
            model=cfg.model,
            latency_ms=0,
            message=f"连接失败：{exc}",
        )
