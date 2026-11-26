import React, { useState } from 'react';
import {
  AlertCircle,
  Bot,
  ChevronDown,
  ChevronUp,
  Cpu,
  Loader2,
  Play,
  RefreshCw,
  Wrench,
  X,
} from 'lucide-react';
import {
  BLOCKER_LABEL,
  INVESTIGATION_STATE_LABEL,
  formatShortTime,
} from '../lib/kybLabels';
import type {
  CheckKey,
  Investigation,
  InvestigationMode,
} from '../types/onboarding';

interface InvestigationDrawerProps {
  isOpen: boolean;
  investigation: Investigation | null;
  running: boolean;
  onClose: () => void;
  onStart: (mode: InvestigationMode) => Promise<void>;
  onJumpToCheck: (check: CheckKey) => void;
}

const VALID_CHECKS = new Set<string>([
  'registration',
  'external_registry',
  'purpose',
  'authority',
  'ownership',
  'identity',
  'sanctions',
  'customer_risk',
  'monitoring',
]);

/**
 * Right-side slide-over drawer for the AI Investigation Agent.
 * Keeps the main Dossier calm and uncluttered while making the AI brief,
 * clickable handoffs, and full tool trace 1 click away anytime.
 */
export const InvestigationPanel: React.FC<InvestigationDrawerProps> = ({
  isOpen,
  investigation,
  running,
  onClose,
  onStart,
  onJumpToCheck,
}) => {
  const [mode, setMode] = useState<InvestigationMode>('local_llm');
  const [traceOpen, setTraceOpen] = useState(false);
  const [expandedStep, setExpandedStep] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const isBusy =
    running || investigation?.state === 'queued' || investigation?.state === 'running';

  const handleRun = async (overrideMode?: InvestigationMode) => {
    setError(null);
    const chosen = overrideMode ?? mode;
    if (overrideMode) setMode(overrideMode);
    try {
      await onStart(chosen);
    } catch (err) {
      setError(err instanceof Error ? err.message : '启动 AI 调查失败');
    }
  };

  const stateMeta = investigation
    ? INVESTIGATION_STATE_LABEL[investigation.state]
    : null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-[#0B1220]/35 backdrop-blur-[1px]">
      <div className="flex-1" onClick={onClose} />
      <aside className="w-full max-w-[490px] bg-white h-full border-l border-[#DDD6C8] shadow-2xl flex flex-col">
        {/* 抽屉顶栏 */}
        <div className="px-6 py-4 bg-[#0B1220] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Bot className="w-4 h-4 text-[#C59B43] shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">AI 尽调调查助手</div>
              <div className="text-[11px] text-slate-400">
                自动核验材料、发现阻断并追踪工具调用轨迹
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-400 hover:text-white cursor-pointer"
            aria-label="关闭 AI 助手"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 模式选择与运行栏 */}
        <div className="px-6 py-4 bg-[#FAF8F3] border-b border-[#E3DDD0] space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[#6B665C]">推理引擎</span>
            <div className="inline-flex rounded-[3px] border border-[#D4CCB8] bg-white overflow-hidden text-[11px]">
              <button
                type="button"
                onClick={() => setMode('local_llm')}
                disabled={isBusy}
                className={`px-2.5 py-1 font-medium cursor-pointer ${
                  mode === 'local_llm'
                    ? 'bg-[#0B1220] text-white'
                    : 'text-[#524E46] hover:bg-[#FAF8F3]'
                }`}
              >
                本机模型 (local_llm)
              </button>
              <button
                type="button"
                onClick={() => setMode('rules')}
                disabled={isBusy}
                className={`px-2.5 py-1 font-medium cursor-pointer border-l border-[#D4CCB8] ${
                  mode === 'rules'
                    ? 'bg-[#0B1220] text-white'
                    : 'text-[#524E46] hover:bg-[#FAF8F3]'
                }`}
              >
                确定性编排 (rules)
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleRun()}
            disabled={isBusy}
            className="w-full py-2 rounded-[3px] bg-[#0B1220] hover:bg-[#1B2740] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {isBusy ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C59B43]" />
                正在调用工具核查中…
              </>
            ) : investigation ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 text-[#C59B43]" />
                重新核查并刷新简报
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 text-[#C59B43]" />
                开始 AI 自主调查
              </>
            )}
          </button>

          {stateMeta && (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className={`px-2 py-0.5 rounded-[2px] border font-medium ${stateMeta.tone}`}>
                {stateMeta.label}
              </span>
              {investigation?.automatic && (
                <span className="px-1.5 py-0.5 rounded-[2px] bg-[#0B1220] text-[#E6C57A] text-[10px] font-mono">
                  后台自动调度
                </span>
              )}
              {investigation?.refresh_pending && !isBusy && (
                <span className="text-[#9A6B2F]">· 证据已更新，审批前请重跑</span>
              )}
            </div>
          )}
        </div>

        {/* 内容滚动区 */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {(error ||
            investigation?.state === 'planner_unavailable' ||
            investigation?.state === 'failed') && (
            <div className="rounded-[3px] bg-[#FDF2F4] border border-[#9F1239]/25 p-3.5 text-xs text-[#9F1239] space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  {error ??
                    investigation?.error ??
                    '本机推理模型暂不可用，您可以重试或切换确定性编排 (rules)。'}
                </span>
              </div>
              {investigation?.state === 'planner_unavailable' && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRun('rules')}
                    className="px-3 py-1.5 rounded-[2px] bg-[#0B1220] text-white text-[11px] font-medium cursor-pointer"
                  >
                    改用 rules 编排继续
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRun('local_llm')}
                    className="px-3 py-1.5 rounded-[2px] border border-[#9F1239]/40 bg-white text-[#9F1239] text-[11px] font-medium cursor-pointer"
                  >
                    重试本机模型
                  </button>
                </div>
              )}
            </div>
          )}

          {!investigation && !isBusy && (
            <div className="py-10 text-center space-y-2 text-xs text-[#6B665C]">
              <Bot className="w-7 h-7 mx-auto text-[#9A6B2F]" />
              <div className="font-medium text-[#0B1220]">尚未启动本案 AI 调查</div>
              <p className="leading-relaxed">
                点击上方按钮后，Agent 会按序检查九项材料、自动为过期授权书生成补件单，并梳理出需要你人工处理的清单。
              </p>
            </div>
          )}

          {investigation?.planner_events && investigation.planner_events.length > 0 && (
            <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] px-3.5 py-2.5 text-[11px] text-[#524E46] space-y-1">
              <div className="font-semibold text-[#0B1220]">
                自动调度引擎记录 ({investigation.planner_events.length})
              </div>
              {investigation.planner_events.slice(-3).map((ev, idx) => (
                <div key={idx} className="font-mono text-[10px] break-all">
                  {typeof ev.reason === 'string'
                    ? ev.reason
                    : typeof ev.message === 'string'
                    ? ev.message
                    : JSON.stringify(ev)}
                </div>
              ))}
            </div>
          )}

          {investigation?.brief && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[#6B665C]">
                <span className="font-semibold text-[#0B1220]">AI 调查简报</span>
                <span className="font-mono">
                  v{investigation.brief.application_version} · {investigation.trace.length} 步调用
                </span>
              </div>
              <p className="text-xs text-[#2B2823] leading-relaxed bg-[#FAF8F3] border border-[#EDE7DB] rounded-[3px] p-3.5 whitespace-pre-wrap">
                {investigation.brief.summary}
              </p>
            </div>
          )}

          {investigation && investigation.handoffs.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-[#0B1220]">
                待你人工处理的核查项 ({investigation.handoffs.length})
              </div>
              <div className="space-y-2">
                {investigation.handoffs.map((h, i) => {
                  const canJump = VALID_CHECKS.has(h.check);
                  return (
                    <div
                      key={`${h.check}-${i}`}
                      className="rounded-[3px] border border-[#E3DDD0] bg-white p-3.5 flex items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="text-[11px] font-semibold text-[#9F1239]">
                          {BLOCKER_LABEL[h.check] ?? h.check}
                        </div>
                        <div className="text-xs text-[#2B2823] leading-snug">{h.question}</div>
                      </div>
                      {canJump && (
                        <button
                          type="button"
                          onClick={() => {
                            onJumpToCheck(h.check as CheckKey);
                            onClose();
                          }}
                          className="px-2.5 py-1 rounded-[2px] bg-[#0B1220] text-white text-[11px] font-medium shrink-0 cursor-pointer"
                        >
                          去处理 →
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {investigation && investigation.trace.length > 0 && (
            <div className="pt-2 border-t border-[#EDE7DB]">
              <button
                type="button"
                onClick={() => setTraceOpen((v) => !v)}
                className="text-xs font-medium text-[#0B1220] hover:text-[#7C5320] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5 text-[#9A6B2F]" />
                {traceOpen ? '收起' : '查看'}工具调用轨迹（{investigation.trace.length} 步）
                {traceOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>

              {traceOpen && (
                <div className="mt-3 divide-y divide-[#EDE7DB] border border-[#E3DDD0] rounded-[3px] bg-white">
                  {investigation.trace
                    .slice()
                    .reverse()
                    .map((step) => {
                      const isExp = expandedStep === step.step;
                      return (
                        <div key={step.step} className="px-3 py-2.5 text-xs">
                          <div
                            onClick={() => setExpandedStep(isExp ? null : step.step)}
                            className="flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-mono text-[11px] text-[#6B665C]">
                                #{step.step}
                              </span>
                              <span className="font-mono font-semibold text-[#0B1220] truncate">
                                {step.tool}
                              </span>
                            </div>
                            <span className="font-mono text-[10px] text-[#6B665C] shrink-0">
                              {step.latency_ms}ms
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-[10px] font-mono text-[#6B665C]">
                            <span className="inline-flex items-center gap-1">
                              <Cpu className="w-2.5 h-2.5 text-[#9A6B2F]" />
                              {step.engine} · {step.model}
                            </span>
                            <span>{formatShortTime(step.at)}</span>
                          </div>
                          {step.explanation && (
                            <div className="mt-1 text-[11px] text-[#524E46]">
                              {step.explanation}
                            </div>
                          )}
                          {isExp && (
                            <pre className="mt-2 p-2 rounded-[2px] bg-[#FAF8F3] border border-[#EDE7DB] text-[10px] font-mono overflow-x-auto max-h-44">
                              {JSON.stringify(step.result, null, 2)}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
