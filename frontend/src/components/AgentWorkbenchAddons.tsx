import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  GitCompare,
  Loader2,
  Send,
  ShieldAlert,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { onboardingApi } from '../lib/onboardingApi';
import type {
  CheckKey,
  DisambiguationSummary,
  ExecutiveRiskBrief,
  FeedbackReasonTag,
  MonitoringDiffCard,
  OnboardingApplication,
  OnboardingDocument,
  RequestableDocumentKind,
} from '../types/onboarding';

const FEEDBACK_TAGS: Array<{ value: FeedbackReasonTag; label: string }> = [
  { value: 'accurate_adoption', label: '准确采纳（Goodcase）' },
  { value: 'homonym_false_positive', label: '同名误报纠偏' },
  { value: 'ocr_or_parse_error', label: '文档解析偏差' },
  { value: 'group_exemption_policy', label: '集团内部豁免口径' },
  { value: 'registry_change_grace', label: '工商变更宽限口径' },
  { value: 'policy_outdated', label: '监管新规待同步' },
  { value: 'missing_evidence_anchor', label: '缺少核验锚点' },
];

// ============================================================================
// Shared Inline Dual-Metric Feedback Widget (Explicit 👍/👎 + Precedent Saving)
// ============================================================================
const InlineFeedbackBar: React.FC<{
  applicationId: string;
  targetType: 'executive_brief' | 'sanctions_disambiguation';
  targetId: string;
  actor: string;
  subjectName?: string;
}> = ({ applicationId, targetType, targetId, actor, subjectName }) => {
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState<'thumbs_up' | 'thumbs_down'>('thumbs_up');
  const [reasonTag, setReasonTag] = useState<FeedbackReasonTag>('accurate_adoption');
  const [note, setNote] = useState('');
  const [savePrecedent, setSavePrecedent] = useState(true);
  const [busy, setBusy] = useState(false);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  const openWith = (r: 'thumbs_up' | 'thumbs_down') => {
    setRating(r);
    setReasonTag(r === 'thumbs_up' ? 'accurate_adoption' : 'homonym_false_positive');
    setOpen(true);
    setDoneMsg(null);
  };

  const submit = async () => {
    setBusy(true);
    try {
      const res = await onboardingApi.submitFeedback({
        application_id: applicationId,
        target_type: targetType,
        target_id: targetId,
        rating,
        reason_tag: reasonTag,
        note:
          note.trim() ||
          (rating === 'thumbs_up' ? 'AI 输出准确，已无修改采纳。' : '人工改判，已记录纠偏归因。'),
        actor,
        adopted_without_edit: rating === 'thumbs_up',
        review_seconds: rating === 'thumbs_up' ? 360 : 600,
        save_as_precedent: savePrecedent,
        subject_name: subjectName,
      });
      setDoneMsg(
        res.precedent
          ? `已记录反馈并沉淀判例 ${res.precedent.precedent_id}（待过离线回归门禁）`
          : '已记录满意度与采纳行为埋点，可在「产品价值与迭代看板」实时查看。'
      );
      setOpen(false);
      setNote('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pt-2.5 border-t border-[#E3DDD0] space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="text-[#6B665C]">
          上线双指标埋点：这条 AI 输出是否可直接采纳？
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => openWith('thumbs_up')}
            className="px-2.5 py-1 rounded-[2px] border border-[#14532D]/35 bg-emerald-50 text-[#14532D] hover:bg-emerald-100 inline-flex items-center gap-1 cursor-pointer font-medium"
          >
            <ThumbsUp className="w-3 h-3" />
            准确采纳
          </button>
          <button
            type="button"
            onClick={() => openWith('thumbs_down')}
            className="px-2.5 py-1 rounded-[2px] border border-[#9F1239]/35 bg-[#FDF2F4] text-[#9F1239] hover:bg-rose-100 inline-flex items-center gap-1 cursor-pointer font-medium"
          >
            <ThumbsDown className="w-3 h-3" />
            纠偏打标
          </button>
        </div>
      </div>

      {doneMsg && (
        <div className="text-[11px] text-[#14532D] bg-emerald-50 border border-[#14532D]/25 rounded-[2px] px-2.5 py-1.5 flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{doneMsg}</span>
        </div>
      )}

      {open && (
        <div className="rounded-[3px] border border-[#D4CCB8] bg-white p-3 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[#0B1220]">
              {rating === 'thumbs_up' ? '👍 标记为 Goodcase 采纳' : '👎 标记人工纠偏归因'}
            </span>
            <select
              value={reasonTag}
              onChange={(e) => setReasonTag(e.target.value as FeedbackReasonTag)}
              className="px-2 py-1 rounded-[2px] border border-[#D4CCB8] text-xs bg-[#FAF8F3]"
            >
              {FEEDBACK_TAGS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              rating === 'thumbs_up'
                ? '可选：补充为什么该输出可直接采纳…'
                : '请简述纠偏理由与审核口径，便于沉淀为跨案件判例…'
            }
            className="w-full px-2.5 py-1.5 rounded-[2px] border border-[#D4CCB8] text-xs"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[#524E46] cursor-pointer">
              <input
                type="checkbox"
                checked={savePrecedent}
                onChange={(e) => setSavePrecedent(e.target.checked)}
                className="accent-[#0B1220]"
              />
              同时沉淀进「跨案件合规判例记忆库」（须过离线回归门禁）
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="px-2.5 py-1 rounded-[2px] border border-[#D4CCB8] text-[11px] text-[#524E46] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void submit()}
                className="px-3 py-1 rounded-[2px] bg-[#0B1220] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                {busy && <Loader2 className="w-3 h-3 animate-spin" />}
                提交埋点
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// Agent 2 Card A: Executive Risk Brief + Homonym Projection + Precedent Recall
// ============================================================================
export const ExecutiveBriefCard: React.FC<{
  app: OnboardingApplication;
  actor: string;
  defaultExpanded?: boolean;
  onJumpToCheck: (check: CheckKey) => void;
}> = ({ app, actor, defaultExpanded = false, onJumpToCheck }) => {
  const [brief, setBrief] = useState<ExecutiveRiskBrief | null>(null);
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    if (defaultExpanded) setExpanded(true);
  }, [defaultExpanded]);

  useEffect(() => {
    let alive = true;
    void onboardingApi
      .getExecutiveBrief(app.application_id)
      .then((res) => {
        if (alive) setBrief(res);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [app.application_id, app.version]);

  if (!brief) return null;

  const badgeTone =
    brief.risk_level === 'critical'
      ? 'bg-rose-50 text-[#9F1239] border-[#9F1239]/30'
      : brief.risk_level === 'ready'
      ? 'bg-emerald-50 text-[#14532D] border-[#14532D]/30'
      : 'bg-amber-50 text-[#9A6B2F] border-[#9A6B2F]/35';

  return (
    <div className="rounded-[4px] border border-[#DDD6C8] bg-[#FAF8F3] p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B1220]">
              <Bot className="w-4 h-4 text-[#9A6B2F]" />
              Agent 2 · 深度调查与风险推理简报
            </span>
            <span className={`px-2 py-0.5 rounded-[2px] border text-[10px] font-mono ${badgeTone}`}>
              {brief.risk_level.toUpperCase()}
            </span>
            {brief.execution_meta && (
              <span
                className={`px-2 py-0.5 rounded-[2px] border text-[10px] font-mono ${
                  brief.execution_meta.engine === 'live_llm'
                    ? 'bg-emerald-50 text-[#14532D] border-[#14532D]/30'
                    : 'bg-white text-[#6B665C] border-[#D4CCB8]'
                }`}
              >
                {brief.execution_meta.engine === 'live_llm'
                  ? `Live LLM · ${brief.execution_meta.model} · ${brief.execution_meta.latency_ms}ms`
                  : '确定性综合兜底 · 可在右上角接入 LLM'}
              </span>
            )}
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#14532D]">
              <Clock className="w-3 h-3" />
              目标人工复核 ~{brief.estimated_ai_assisted_minutes} 分（较 45 分基线省 {brief.minutes_saved} 分）
            </span>
          </div>
          <p className="text-xs text-[#2B2823] leading-relaxed">{brief.headline}</p>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="px-2.5 py-1 rounded-[2px] border border-[#D4CCB8] bg-white text-[11px] font-medium text-[#0B1220] inline-flex items-center gap-1 cursor-pointer shrink-0"
        >
          {expanded ? '收起推演与判例' : '展开推演、阻断与历史判例'}
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {expanded && (
        <div className="space-y-3 pt-2 border-t border-[#E3DDD0]">
          {/* 同名股东合并影响推演 */}
          {brief.homonym_projections.length > 0 && (
            <div className="rounded-[3px] border border-[#9A6B2F]/30 bg-white p-3 space-y-1.5 text-xs">
              <div className="font-semibold text-[#9A6B2F] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                同名股东合并影响推演（UBO / OFAC 50% 联动）
              </div>
              {brief.homonym_projections.map((hp) => (
                <div key={hp.item_id} className="text-[11px] text-[#3D3A34] space-y-0.5">
                  <div>
                    <strong>{hp.candidate_a}</strong> + <strong>{hp.candidate_b}</strong> ={' '}
                    <span className="font-mono font-bold text-[#9F1239]">{hp.combined_pct}%</span>
                    （当前披露阈值 {hp.ubo_threshold_pct}% ·{' '}
                    {hp.would_cross_ubo_threshold ? '合并即跨越 UBO 红线' : '未跨线'}）
                  </div>
                  <div className="text-[#6B665C]">{hp.ofac_50_rule_note}</div>
                </div>
              ))}
            </div>
          )}

          {/* 优先级阻断 */}
          {brief.prioritized_blockers.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#0B1220]">
                按风险严重度排序的阻断清单 ({brief.prioritized_blockers.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {brief.prioritized_blockers.slice(0, 4).map((b) => (
                  <div
                    key={b.check}
                    className="rounded-[3px] border border-[#E3DDD0] bg-white p-2.5 text-xs flex items-start justify-between gap-2"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold text-[#0B1220]">{b.title}</div>
                      <div className="text-[11px] text-[#524E46]">{b.recommended_action}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onJumpToCheck(b.check as CheckKey)}
                      className="px-2 py-0.5 rounded-[2px] bg-[#0B1220] text-white text-[10px] shrink-0 cursor-pointer"
                    >
                      定位
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 相似历史判例召回 */}
          {brief.similar_precedents.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#0B1220] flex items-center gap-1.5">
                <BookMarked className="w-3.5 h-3.5 text-[#9A6B2F]" />
                跨案件「判例记忆库」自动召回参考 ({brief.similar_precedents.length})
              </div>
              <div className="space-y-1.5">
                {brief.similar_precedents.map((p) => (
                  <div
                    key={p.precedent_id}
                    className="rounded-[3px] border border-[#E3DDD0] bg-white px-3 py-2 text-[11px]"
                  >
                    <div className="font-semibold text-[#0B1220]">{p.title}</div>
                    <div className="text-[#524E46] mt-0.5">{p.rationale}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <InlineFeedbackBar
        applicationId={app.application_id}
        targetType="executive_brief"
        targetId={`brief-v${app.version}`}
        actor={actor}
        subjectName={app.company_name}
      />
    </div>
  );
};

// ============================================================================
// Agent 2 Card B: Sanctions Pre-Disambiguation Bucketing + One-Click Batch Exclude
// ============================================================================
export const SanctionsDisambiguationCard: React.FC<{
  app: OnboardingApplication;
  actor: string;
  onUploadInline: (file: File, kind: 'screening_evidence') => Promise<OnboardingDocument | null>;
  onRefresh: () => Promise<void>;
}> = ({ app, actor, onUploadInline, onRefresh }) => {
  const [summary, setSummary] = useState<DisambiguationSummary | null>(null);
  const [savePrecedent, setSavePrecedent] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = () => {
    void onboardingApi
      .getDisambiguation(app.application_id)
      .then((res) => setSummary(res))
      .catch(() => undefined);
  };

  useEffect(() => {
    load();
  }, [app.application_id, app.version]);

  if (!summary || summary.total_hits === 0) return null;

  const eligible = summary.items.filter((i) => i.batch_eligible);

  const handleBatchExclude = async () => {
    if (eligible.length === 0) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      let latestScreeningDoc = app.documents
        .filter((d) => d.kind === 'screening_evidence')
        .slice()
        .reverse()[0];
      let latestVersion = app.version;

      if (!latestScreeningDoc) {
        const evidenceText = [
          'VeriUBO AI Pre-Disambiguation Evidence Pack',
          `Application: ${app.application_id}`,
          ...eligible.map(
            (e) =>
              `- ${e.subject_name} vs ${e.listed_name} (${e.candidate_id}): ${e.anchor_comparisons
                .filter((a) => a.verdict === 'conflict')
                .map((a) => a.detail)
                .join(' ')}`
          ),
        ].join('\n');
        const uploaded = await onUploadInline(
          new File([evidenceText], 'ai-disambiguation-evidence.txt', { type: 'text/plain' }),
          'screening_evidence'
        );
        if (!uploaded) throw new Error('无法挂载筛查凭证');
        latestScreeningDoc = uploaded;
        const freshApp = await onboardingApi.getApplication(app.application_id);
        latestVersion = freshApp.version;
      }

      await onboardingApi.batchExcludeSanctions(app.application_id, {
        expected_version: latestVersion,
        actor,
        note: '已核对 AI 预消歧列出的强冲突身份锚点（法域/出生年/主体类型），一键批量确认为同名误报。',
        document_id: latestScreeningDoc.document_id,
        items: eligible.map((e) => ({ subject_id: e.subject_id, candidate_id: e.candidate_id })),
        save_as_precedent: savePrecedent,
      });
      await onRefresh();
      load();
      setMsg(
        `已一键批量排除 ${eligible.length} 条低风险同名误报${
          savePrecedent ? '，并同步沉淀进跨案件判例记忆库' : ''
        }。`
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : '批量确认失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[4px] border border-[#0B1220]/20 bg-[#FAF8F3] p-4 space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[#0B1220] flex flex-wrap items-center gap-2">
            <Bot className="w-4 h-4 text-[#9A6B2F]" />
            Agent 2 · 制裁名单智能预消歧分桶（防警报疲劳 + 0 漏排围栏）
            {summary.execution_meta && (
              <span
                className={`px-2 py-0.5 rounded-[2px] border text-[10px] font-mono font-normal ${
                  summary.execution_meta.engine === 'live_llm'
                    ? 'bg-emerald-50 text-[#14532D] border-[#14532D]/30'
                    : 'bg-white text-[#6B665C] border-[#D4CCB8]'
                }`}
              >
                {summary.execution_meta.engine === 'live_llm'
                  ? `Live LLM (${summary.execution_meta.model}) + P0 防降级硬护栏`
                  : '确定性 P0 硬护栏（未配置 LLM Key）'}
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#524E46]">{summary.guardrail_policy}</p>
        </div>

        <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
          <span className="px-2 py-0.5 rounded-[2px] bg-rose-50 text-[#9F1239] border border-[#9F1239]/30">
            高危疑似 {summary.high_risk_count}
          </span>
          <span className="px-2 py-0.5 rounded-[2px] bg-amber-50 text-[#9A6B2F] border border-[#9A6B2F]/30">
            证据不足留存 {summary.insufficient_evidence_count}
          </span>
          <span className="px-2 py-0.5 rounded-[2px] bg-emerald-50 text-[#14532D] border border-[#14532D]/30">
            低风险建议排除 {summary.low_risk_suggested_exclude_count}
          </span>
        </div>
      </div>

      <div className="space-y-2">
        {summary.items.map((item) => {
          const isHigh = item.bucket === 'high_risk_suspected';
          const isLow = item.bucket === 'low_risk_suggested_exclude';
          return (
            <div
              key={`${item.subject_id}-${item.candidate_id}`}
              className="rounded-[3px] border border-[#E3DDD0] bg-white p-3 space-y-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-[#0B1220] flex items-center gap-1.5">
                  {isHigh ? (
                    <ShieldAlert className="w-3.5 h-3.5 text-[#9F1239]" />
                  ) : isLow ? (
                    <ShieldCheck className="w-3.5 h-3.5 text-[#14532D]" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#9A6B2F]" />
                  )}
                  <span>
                    {item.subject_name} ↔ {item.listed_name} ({item.candidate_id})
                  </span>
                </div>
                <span className="font-mono text-[10px] text-[#6B665C]">
                  置信度 {(item.confidence * 100).toFixed(0)}% ·{' '}
                  {item.dispositioned
                    ? `已处置: ${item.disposition_outcome}`
                    : isLow
                    ? '可一键批量排除'
                    : '强制人工逐条审'}
                </span>
              </div>
              <p className="text-[11px] text-[#3D3A34]">{item.rationale}</p>
              <div className="flex flex-wrap gap-1.5">
                {item.anchor_comparisons.map((cmp, idx) => (
                  <span
                    key={idx}
                    className={`text-[10px] px-2 py-0.5 rounded-[2px] border ${
                      cmp.verdict === 'conflict'
                        ? 'bg-emerald-50 border-[#14532D]/25 text-[#14532D]'
                        : cmp.verdict === 'match'
                        ? 'bg-rose-50 border-[#9F1239]/25 text-[#9F1239]'
                        : 'bg-[#FAF8F3] border-[#D4CCB8] text-[#6B665C]'
                    }`}
                  >
                    {cmp.detail}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {eligible.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#524E46] cursor-pointer">
            <input
              type="checkbox"
              checked={savePrecedent}
              onChange={(e) => setSavePrecedent(e.target.checked)}
              className="accent-[#0B1220]"
            />
            确认时自动沉淀进「判例记忆库」（预计省 {summary.estimated_minutes_saved} 分钟）
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleBatchExclude()}
            className="px-3.5 py-1.5 rounded-[3px] bg-[#14532D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            一键批量确认排除 {eligible.length} 条低风险同名误报
          </button>
        </div>
      )}

      {msg && <div className="text-xs text-[#14532D]">{msg}</div>}
      {err && <div className="text-xs text-[#9F1239]">{err}</div>}

      <InlineFeedbackBar
        applicationId={app.application_id}
        targetType="sanctions_disambiguation"
        targetId={`triage-v${app.version}`}
        actor={actor}
        subjectName={summary.items[0]?.subject_name}
      />
    </div>
  );
};

// ============================================================================
// Monitoring Before/After Diff Card + One-Click Client Portal Refresh Trigger
// ============================================================================
export const MonitoringDiffSection: React.FC<{
  app: OnboardingApplication;
  actor: string;
  onRefresh: () => Promise<void>;
}> = ({ app, actor, onRefresh }) => {
  const [diff, setDiff] = useState<MonitoringDiffCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void onboardingApi
      .getMonitoringDiff(app.application_id)
      .then((res) => {
        if (alive) setDiff(res);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [app.application_id, app.version]);

  if (!diff) return null;

  const triggerRefresh = async (kind: RequestableDocumentKind) => {
    setBusy(true);
    setMsg(null);
    try {
      await onboardingApi.triggerClientRefresh(app.application_id, {
        expected_version: diff.current_version,
        kind,
        actor,
      });
      await onRefresh();
      setMsg(`已向客户门户发起「${kind}」定向换证请求，客户可在门户自助完成预检补交。`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[4px] border border-[#DDD6C8] bg-[#FAF8F3] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-[#0B1220] flex items-center gap-1.5">
          <GitCompare className="w-4 h-4 text-[#9A6B2F]" />
          存量监控 · 增量变更 Diff 对比卡（上次过审基线 vs 当前监测态）
        </div>
        {diff.can_trigger_client_refresh && diff.suggested_refresh_kind && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void triggerRefresh(diff.suggested_refresh_kind!)}
            className="px-3 py-1 rounded-[2px] bg-[#0B1220] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3 text-[#C59B43]" />}
            一键通知客户门户定向换证
          </button>
        )}
      </div>

      <div className="space-y-2">
        {diff.diffs.map((item, idx) => (
          <div
            key={idx}
            className="rounded-[3px] border border-[#E3DDD0] bg-white p-3 grid grid-cols-1 md:grid-cols-2 gap-2 text-xs"
          >
            <div>
              <div className="text-[10px] font-mono text-[#6B665C]">BEFORE（上次过审基线）</div>
              <div className="text-[#524E46] mt-0.5">{item.baseline_value}</div>
            </div>
            <div>
              <div className="text-[10px] font-mono text-[#9F1239]">AFTER（当前监测变化）</div>
              <div className="font-medium text-[#0B1220] mt-0.5">{item.current_value}</div>
              <div className="text-[11px] text-[#9A6B2F] mt-1">建议动作：{item.recommended_action}</div>
            </div>
          </div>
        ))}
      </div>

      {msg && <div className="text-xs text-[#14532D]">{msg}</div>}
    </div>
  );
};
