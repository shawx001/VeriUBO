import React, { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, Loader2, ShieldCheck, Sparkles, X, XCircle } from 'lucide-react';
import { onboardingApi } from '../lib/onboardingApi';
import type { LLMConfigPublic, LLMTestResponse } from '../types/onboarding';

interface LLMSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUpdated: (cfg: LLMConfigPublic) => void;
}

const PRESETS: Array<{
  label: string;
  provider: 'openai_compatible' | 'gemini';
  base_url: string;
  model: string;
}> = [
  {
    label: 'OpenAI',
    provider: 'openai_compatible',
    base_url: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  {
    label: 'DeepSeek',
    provider: 'openai_compatible',
    base_url: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  {
    label: '通义千问 (DashScope)',
    provider: 'openai_compatible',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
  },
  {
    label: 'Google Gemini',
    provider: 'gemini',
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
  },
  {
    label: '本地 Ollama / vLLM',
    provider: 'openai_compatible',
    base_url: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
  },
];

export const LLMSettingsModal: React.FC<LLMSettingsModalProps> = ({
  isOpen,
  onClose,
  onUpdated,
}) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [cfg, setCfg] = useState<LLMConfigPublic | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [provider, setProvider] = useState<'openai_compatible' | 'gemini'>('openai_compatible');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [model, setModel] = useState('gpt-4o-mini');
  const [apiKey, setApiKey] = useState('');
  const [testRes, setTestRes] = useState<LLMTestResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setTestRes(null);
    setErr(null);
    void onboardingApi
      .getLlmConfig()
      .then((res) => {
        setCfg(res);
        setEnabled(res.enabled || true);
        setProvider(res.provider);
        setBaseUrl(res.base_url);
        setModel(res.model);
        setApiKey('');
      })
      .catch((e) => setErr(e instanceof Error ? e.message : '读取 LLM 配置失败'))
      .finally(() => setLoading(false));
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSave = async (runTestAfter = false) => {
    setSaving(true);
    setErr(null);
    setTestRes(null);
    try {
      const updated = await onboardingApi.updateLlmConfig({
        enabled,
        provider,
        base_url: baseUrl.trim(),
        model: model.trim(),
        api_key: apiKey.trim() ? apiKey.trim() : undefined,
      });
      setCfg(updated);
      onUpdated(updated);
      if (runTestAfter) {
        setTesting(true);
        try {
          const t = await onboardingApi.testLlmConnection();
          setTestRes(t);
        } finally {
          setTesting(false);
        }
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-[6px] border border-[#C59B43]/50 bg-[#FAF8F3] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 bg-[#0B1220] text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-4 h-4 text-[#C59B43]" />
            <div>
              <div className="text-sm font-semibold">实时 LLM 推理引擎与神经-符号护栏配置</div>
              <div className="text-[11px] text-slate-400">
                为 Agent 1（进件预检/隔离引导）与 Agent 2（制裁预消歧/风险简报）接入真实大模型
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {loading ? (
            <div className="py-8 flex items-center justify-center gap-2 text-[#524E46]">
              <Loader2 className="w-4 h-4 animate-spin" />
              正在读取当前推理引擎状态…
            </div>
          ) : (
            <>
              <div className="rounded-[3px] border border-[#E3DDD0] bg-white p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#0B1220] inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#14532D]" />
                    当前运行模式：
                    {cfg?.configured ? (
                      <span className="text-[#14532D]">
                        Live LLM（{cfg.model}）+ 确定性硬护栏
                      </span>
                    ) : (
                      <span className="text-[#9A6B2F]">确定性护栏兜底模式（未配置 API Key）</span>
                    )}
                  </span>
                  {cfg?.api_key_masked && (
                    <span className="font-mono text-[10px] text-[#6B665C]">
                      Key: {cfg.api_key_masked}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#524E46] leading-relaxed">
                  神经-符号分工：真实 LLM 负责多语种非标文本抽取、隐蔽语义探针识别与风险简报综合；确定性规则与 Leontief 矩阵始终兜底 P0 合规底线（防泄露、0 漏排防降级、股权精确计算）。Key 仅驻留内存，不落盘不入库。
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[#524E46]">快速填入常见服务商模板</div>
                <div className="flex flex-wrap gap-1.5">
                  {PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setProvider(p.provider);
                        setBaseUrl(p.base_url);
                        setModel(p.model);
                        setEnabled(true);
                      }}
                      className="px-2.5 py-1 rounded-[2px] border border-[#D4CCB8] bg-white hover:border-[#0B1220] text-[11px] text-[#0B1220] cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="text-[11px] font-medium text-[#524E46]">接口协议类型</span>
                  <select
                    value={provider}
                    onChange={(e) => setProvider(e.target.value as 'openai_compatible' | 'gemini')}
                    className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                  >
                    <option value="openai_compatible">OpenAI 兼容接口 (/chat/completions)</option>
                    <option value="gemini">Google Gemini REST API</option>
                  </select>
                </label>

                <label className="space-y-1 block">
                  <span className="text-[11px] font-medium text-[#524E46]">模型名称 (Model)</span>
                  <input
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="gpt-4o-mini / deepseek-chat / gemini-2.5-flash"
                    className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono text-xs"
                  />
                </label>
              </div>

              <label className="space-y-1 block">
                <span className="text-[11px] font-medium text-[#524E46]">API Base URL</span>
                <input
                  type="text"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.openai.com/v1"
                  className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono text-xs"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[11px] font-medium text-[#524E46]">
                  API Key（本地 Ollama / vLLM 可留空；若已配置 Key 且仅切换模型也可留空）
                </span>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={cfg?.api_key_masked ? `已配置 (${cfg.api_key_masked})，重新输入可覆盖` : 'sk-... / AIza...'}
                  className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono text-xs"
                />
              </label>

              <label className="inline-flex items-center gap-2 text-[11px] text-[#0B1220] cursor-pointer">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="accent-[#0B1220]"
                />
                启用实时 LLM 推理（取消勾选将强制切回纯确定性护栏兜底模式，便于面试对照演示）
              </label>

              {err && (
                <div className="rounded-[3px] border border-[#9F1239]/35 bg-[#FDF2F4] px-3 py-2 text-[#9F1239]">
                  {err}
                </div>
              )}

              {testRes && (
                <div
                  className={`rounded-[3px] border px-3 py-2 flex items-start gap-2 ${
                    testRes.ok
                      ? 'border-[#14532D]/30 bg-emerald-50 text-[#14532D]'
                      : 'border-[#9F1239]/30 bg-[#FDF2F4] text-[#9F1239]'
                  }`}
                >
                  {testRes.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{testRes.message}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E3DDD0]">
                <span className="text-[10px] font-mono text-[#6B665C]">
                  也支持根目录 .env：OPENAI_API_KEY / DEEPSEEK_API_KEY / GEMINI_API_KEY
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving || testing}
                    onClick={() => void handleSave(false)}
                    className="px-3.5 py-1.5 rounded-[3px] border border-[#0B1220] bg-white text-[#0B1220] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    仅保存配置
                  </button>
                  <button
                    type="button"
                    disabled={saving || testing}
                    onClick={() => void handleSave(true)}
                    className="px-4 py-1.5 rounded-[3px] bg-[#0B1220] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {saving || testing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 text-[#C59B43]" />
                    )}
                    保存并测试连通
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
