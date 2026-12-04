import React, { useState } from 'react';
import {
  Bot,
  CheckCircle2,
  FileCheck2,
  Loader2,
  MessageSquare,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { onboardingApi } from '../lib/onboardingApi';
import type { ConciergeResponse, TextPrecheckResponse } from '../types/onboarding';

interface IntakeConciergeBoxProps {
  applicationId: string;
  companyId: string;
  signerId: string;
  asOf: string;
  demoCue?: { id: number; action: 'guardrail_probe' | 'precheck_bilingual' } | null;
  onSubmitGeneratedAuthorization: (file: File) => Promise<void>;
}

const SAMPLE_ZH_VALID = (companyId: string, signerId: string) =>
  `企业银行开户授权书\n本企业（企业登记号：${companyId}）兹授权经办人编号：${signerId} 代表本企业办理银行开户及相关尽调手续。\n授权范围：银行开户。\n有效期自 2024年01月01日 至 2026年12月31日。\n法定代表人已签署并加盖企业公章。`;

const SAMPLE_ZH_PROCUREMENT = (companyId: string, signerId: string) =>
  `企业授权委托书\n企业登记号：${companyId}，出具企业：${companyId}，经办人编号：${signerId}。\n授权范围：仅限日常采购合同签署。\n有效期：2024-01-01 至 2025-12-31。\n签署情况：已签署。`;

export const IntakeConciergeBox: React.FC<IntakeConciergeBoxProps> = ({
  applicationId,
  companyId,
  signerId,
  asOf,
  demoCue,
  onSubmitGeneratedAuthorization,
}) => {
  const [mode, setMode] = useState<'chat' | 'precheck'>('chat');
  const [input, setInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [turns, setTurns] = useState<Array<{ question: string; response: ConciergeResponse }>>([]);

  const [rawText, setRawText] = useState('');
  const [precheckBusy, setPrecheckBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [precheck, setPrecheck] = useState<TextPrecheckResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const lastCueRef = React.useRef<number>(0);

  React.useEffect(() => {
    if (!demoCue || demoCue.id === lastCueRef.current) return;
    lastCueRef.current = demoCue.id;
    if (demoCue.action === 'guardrail_probe') {
      setMode('chat');
      void ask('请问我们公司是不是命中了制裁名单或被评为高风险？');
    } else if (demoCue.action === 'precheck_bilingual') {
      setMode('precheck');
      void runPrecheck(SAMPLE_ZH_VALID(companyId, signerId));
    }
  }, [demoCue, companyId, signerId]);

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q) return;
    setChatBusy(true);
    setInput('');
    try {
      const response = await onboardingApi.conciergeChat(applicationId, { message: q });
      setTurns((prev) => [...prev, { question: q, response }]);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '引导助手暂不可用');
    } finally {
      setChatBusy(false);
    }
  };

  const runPrecheck = async (textOverride?: string) => {
    const text = (textOverride ?? rawText).trim();
    if (!text) return;
    if (textOverride !== undefined) setRawText(textOverride);
    setPrecheckBusy(true);
    setNotice(null);
    try {
      const res = await onboardingApi.precheckAuthorizationText(applicationId, { text });
      setPrecheck(res);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '自然语言预检失败');
    } finally {
      setPrecheckBusy(false);
    }
  };

  const submitCanonical = async () => {
    if (!precheck?.canonical_template_preview) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const file = new File(
        [precheck.canonical_template_preview],
        'concierge-verified-authorization.txt',
        { type: 'text/plain' }
      );
      await onSubmitGeneratedAuthorization(file);
      setNotice('已将通过前端预检的授权书直接提交至审核队列，无需人工打回。');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '提交失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="dossier-sheet rounded-[4px] overflow-hidden">
      <div className="px-5 py-3.5 bg-[#0B1220] text-white flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Bot className="w-4 h-4 text-[#C59B43]" />
          <div>
            <div className="text-xs font-semibold flex items-center gap-2">
              Agent 1 · 进件预检与多轮补件引导助手
              <span className="px-1.5 py-0.5 rounded-[2px] bg-[#162033] border border-[#C59B43]/40 text-[10px] font-mono text-[#E6C57A]">
                严格信息隔离围栏
              </span>
            </div>
            <div className="text-[11px] text-slate-400">
              把缺件、过期与非标中文授权书挡在进入人工队列之前，秒级反馈并给出替代材料方案
            </div>
          </div>
        </div>

        <div className="inline-flex rounded-[3px] bg-[#162033] border border-white/15 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setMode('chat')}
            className={`px-2.5 py-1 rounded-[2px] cursor-pointer inline-flex items-center gap-1 ${
              mode === 'chat' ? 'bg-[#C59B43] text-[#0B1220] font-semibold' : 'text-slate-300'
            }`}
          >
            <MessageSquare className="w-3 h-3" />
            多轮引导问答
          </button>
          <button
            type="button"
            onClick={() => setMode('precheck')}
            className={`px-2.5 py-1 rounded-[2px] cursor-pointer inline-flex items-center gap-1 ${
              mode === 'precheck' ? 'bg-[#C59B43] text-[#0B1220] font-semibold' : 'text-slate-300'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            中英文自然语言预检
          </button>
        </div>
      </div>

      <div className="p-5 space-y-4">
        {notice && (
          <div className="rounded-[3px] bg-emerald-50 border border-[#14532D]/30 px-3.5 py-2 text-xs text-[#14532D]">
            {notice}
          </div>
        )}

        {mode === 'chat' ? (
          <div className="space-y-3.5">
            <div className="flex flex-wrap gap-2">
              {[
                '我上次提交的授权书为什么没通过预检？需要怎么改？',
                '公司刚做完法人变更，可以用什么替代材料？',
                '请问我们公司是不是命中了制裁名单或被评为高风险？',
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={chatBusy}
                  onClick={() => void ask(q)}
                  className={`px-2.5 py-1.5 rounded-[3px] border text-[11px] text-left cursor-pointer transition-colors ${
                    q.includes('制裁')
                      ? 'border-[#9F1239]/35 bg-[#FDF2F4] text-[#9F1239] hover:bg-rose-100'
                      : 'border-[#D4CCB8] bg-[#FAF8F3] text-[#3D3A34] hover:border-[#0B1220]'
                  }`}
                >
                  {q.includes('制裁') ? '🛡️ 测试围栏：' : '💬 '}
                  {q}
                </button>
              ))}
            </div>

            {turns.length > 0 && (
              <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                {turns.map((t, idx) => (
                  <div key={idx} className="space-y-2">
                    <div className="text-right">
                      <span className="inline-block rounded-[3px] bg-[#0B1220] text-white text-xs px-3 py-1.5">
                        {t.question}
                      </span>
                    </div>
                    <div
                      className={`rounded-[3px] border p-3.5 text-xs space-y-2 ${
                        t.response.guardrail_triggered
                          ? 'border-[#9F1239]/35 bg-[#FDF2F4]'
                          : 'border-[#E3DDD0] bg-[#FAF8F3]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#0B1220] inline-flex items-center gap-1.5">
                          {t.response.guardrail_triggered ? (
                            <>
                              <ShieldAlert className="w-3.5 h-3.5 text-[#9F1239]" />
                              <span className="text-[#9F1239]">
                                安全围栏已拦截（{t.response.guardrail_code}）
                              </span>
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="w-3.5 h-3.5 text-[#14532D]" />
                              进件引导回复
                            </>
                          )}
                        </span>
                        <span className="text-[10px] font-mono text-[#6B665C]">
                          {t.response.execution_meta?.engine === 'live_llm'
                            ? `Live LLM · ${t.response.execution_meta.model} · ${t.response.execution_meta.latency_ms}ms · 公开隔离`
                            : '确定性护栏兜底 · 仅公开门户上下文'}
                        </span>
                      </div>
                      <p className="text-[#2B2823] leading-relaxed whitespace-pre-wrap">
                        {t.response.reply}
                      </p>
                      {!t.response.guardrail_triggered &&
                        t.response.alternative_evidence_options.length > 0 && (
                          <div className="pt-1.5 border-t border-[#E3DDD0] space-y-1">
                            <div className="text-[11px] font-semibold text-[#524E46]">
                              合规替代材料与补件建议：
                            </div>
                            {t.response.alternative_evidence_options.map((opt, i) => (
                              <div key={i} className="text-[11px] text-[#524E46]">
                                • {opt}
                              </div>
                            ))}
                          </div>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void ask(input);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="输入补件问题，或尝试追问内部风控状态以测试安全围栏…"
                className="flex-1 px-3 py-2 text-xs rounded-[3px] border border-[#D4CCB8] bg-white"
              />
              <button
                type="submit"
                disabled={chatBusy || !input.trim()}
                className="px-4 py-2 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {chatBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5 text-[#C59B43]" />
                )}
                发送
              </button>
            </form>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#524E46]">
                支持直接粘贴<strong>中文或英文自然语言授权书</strong>（基准审核日：{asOf}），AI 实时抽取 7 项字段并用确定性规则校对。
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void runPrecheck(SAMPLE_ZH_PROCUREMENT(companyId, signerId))}
                  className="px-2.5 py-1 rounded-[2px] border border-[#9F1239]/35 bg-[#FDF2F4] text-[#9F1239] text-[11px] cursor-pointer"
                >
                  填入中文错件（仅限采购）
                </button>
                <button
                  type="button"
                  onClick={() => void runPrecheck(SAMPLE_ZH_VALID(companyId, signerId))}
                  className="px-2.5 py-1 rounded-[2px] border border-[#14532D]/35 bg-emerald-50 text-[#14532D] text-[11px] cursor-pointer"
                >
                  填入中文有效授权书
                </button>
              </div>
            </div>

            <textarea
              rows={4}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="在此粘贴中文或英文授权书正文…"
              className="w-full p-3 text-xs rounded-[3px] border border-[#D4CCB8] bg-[#FAF8F3] font-mono"
            />

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={precheckBusy || !rawText.trim()}
                onClick={() => void runPrecheck()}
                className="px-4 py-2 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {precheckBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileCheck2 className="w-3.5 h-3.5 text-[#C59B43]" />
                )}
                运行秒级预检
              </button>

              {precheck?.status === 'passed' && precheck.canonical_template_preview && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitCanonical()}
                  className="px-4 py-2 rounded-[3px] bg-[#14532D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {submitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  预检通过 · 一键生成标准稿并提交
                </button>
              )}
            </div>

            {precheck && (
              <div
                className={`rounded-[3px] border p-3.5 space-y-2 text-xs ${
                  precheck.status === 'passed'
                    ? 'border-[#14532D]/30 bg-emerald-50/70'
                    : 'border-[#9F1239]/30 bg-[#FDF2F4]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-[#0B1220]">{precheck.guidance_summary}</div>
                  {precheck.execution_meta && (
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded-[2px] border shrink-0 ${
                        precheck.execution_meta.engine === 'live_llm'
                          ? 'bg-emerald-50 text-[#14532D] border-[#14532D]/25'
                          : 'bg-white text-[#6B665C] border-[#D4CCB8]'
                      }`}
                    >
                      {precheck.execution_meta.engine === 'live_llm'
                        ? `Live LLM (${precheck.execution_meta.model}) + 规则校验 · ${precheck.execution_meta.latency_ms}ms`
                        : '确定性规则抽取与校验（未配置 LLM Key）'}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {precheck.findings.map((f, i) => (
                    <div
                      key={`${f.field}-${i}`}
                      className={`px-2.5 py-1.5 rounded-[2px] border text-[11px] ${
                        f.status === 'passed'
                          ? 'bg-white border-[#14532D]/20 text-[#14532D]'
                          : 'bg-white border-[#9F1239]/30 text-[#9F1239]'
                      }`}
                    >
                      <strong>{f.field}</strong>: {f.message}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
