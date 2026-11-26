import React, { useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  Gavel,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import type { CaseDetail, ReviewActionType } from '../types/kyc';

interface RightInspectorProps {
  caseData: CaseDetail;
  saving: boolean;
  onResolveHitl: (itemId: string, action: ReviewActionType, overridePct?: number) => void;
  onResetCaseDemo?: () => void;
  onJumpToEvidence: (pageId: string, bboxId?: string, cropId?: string) => void;
  onChangeRiskCap: (maxMismergeRate: number) => Promise<void>;
}

const SEVERITY_LABEL: Record<string, string> = {
  critical: '关键阻断',
  high: '高优先级',
  medium: '待核查',
};

const KIND_LABEL: Record<string, string> = {
  homonym_entity: '同名自然人归属争议',
  ocr_ambiguity: '扫描数字歧义',
  equity_mismatch: '股权比例守恒异常',
  stale_filing: '历史申报冲突',
};

const ACTION_CHINESE: Record<string, { label?: string; desc?: string }> = {
  keep_separate: {
    label: '确认为不同自然人（保持拆分）',
    desc: '两笔持股分属不同法域的不同人士，均未达到 25% 受益人阈值。',
  },
  confirm_merge: {
    label: '确认为同一自然人（合并持股 → 触发 26.5% UBO）',
    desc: '将两笔权益合并并重算穿透图谱，达到阈值后自动加入卷宗「06 人员身份」必核名单。',
  },
  escalate_senior: {
    label: '要求客户补充身份材料 / 升级复核',
    desc: '暂不自动合并，保持案件拦截状态并交由高级合规官或客户补件确认。',
  },
  accept_reinspection: {
    label: '采纳 300 DPI 高清复核数值',
    desc: '确认局部高清识别结果并重新验证股权守恒。',
  },
  override_value: {
    label: '人工核定持股比例并记录审计',
    desc: '以审核员人工核对的持股比例覆盖识别结果并重算 UBO。',
  },
};

const VERIFIER_STATUS_LABEL: Record<string, { label: string; style: string }> = {
  pass: { label: '通过', style: 'bg-[#EEF7F1] text-[#14532D]' },
  repaired_via_zoom: { label: '300 DPI 已修', style: 'bg-[#FBF7EF] text-[#7C5320]' },
  warning: { label: '告警', style: 'bg-[#FBF7EF] text-[#7C5320]' },
  fail: { label: '阻断', style: 'bg-[#FDF2F4] text-[#9F1239]' },
};

export const RightInspector: React.FC<RightInspectorProps> = ({
  caseData,
  saving,
  onResolveHitl,
  onResetCaseDemo,
  onJumpToEvidence,
  onChangeRiskCap,
}) => {
  const openCount = caseData.hitl_queue.filter((i) => i.status === 'open').length;
  const draggingCap = useRef(false);
  const [draftCap, setDraftCap] = useState<number | null>(null);
  const commitCap = async (cap: number) => {
    draggingCap.current = false;
    if (cap !== caseData.max_mismerge_rate) await onChangeRiskCap(cap);
    setDraftCap(null);
  };
  const [activeTab, setActiveTab] = useState<'hitl' | 'trace' | 'risk'>(
    openCount > 0 ? 'hitl' : 'trace'
  );

  const activeEdges = caseData.edges.filter((e) => e.is_active && e.status !== 'superseded');
  const isCleared = (edge: CaseDetail['edges'][number]) =>
    edge.risk_score <= caseData.conformal_tau &&
    (edge.status === 'verified' || edge.status === 'active_zoom_resolved');
  const autoClearedEdges = activeEdges.filter(isCleared);

  return (
    <div className="flex flex-col h-full bg-white border-l border-[#DDD6C8] overflow-hidden">
      {/* 顶部三栏切换（暖象牙 + 深海蓝下划线） */}
      <div className="px-2 pt-2 border-b border-[#E3DDD0] flex items-center gap-1 bg-[#FAF8F3] shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab('hitl')}
          className={`flex-1 px-2 py-2 text-xs font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
            activeTab === 'hitl'
              ? 'border-[#0B1220] text-[#0B1220] bg-white'
              : 'border-transparent text-[#6B665C] hover:text-[#0B1220]'
          }`}
        >
          <Gavel className="w-3.5 h-3.5" />
          人工复核
          {openCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-[2px] text-[10px] font-mono bg-[#9F1239] text-white">
              {openCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('trace')}
          className={`flex-1 px-2 py-2 text-xs font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
            activeTab === 'trace'
              ? 'border-[#0B1220] text-[#0B1220] bg-white'
              : 'border-transparent text-[#6B665C] hover:text-[#0B1220]'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          执行轨迹
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('risk')}
          className={`flex-1 px-2 py-2 text-xs font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
            activeTab === 'risk'
              ? 'border-[#0B1220] text-[#0B1220] bg-white'
              : 'border-transparent text-[#6B665C] hover:text-[#0B1220]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          风控红线
        </button>
      </div>

      {/* 内容区 */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
        {activeTab === 'hitl' && (
          <>
            {caseData.hitl_queue.length === 0 && caseData.decision !== 'auto_cleared' ? (
              <p className="text-xs text-[#7C5320]">
                请查阅下方规则校验结果，本案存在需审核员关注的事项。
              </p>
            ) : caseData.hitl_queue.length === 0 ? (
              <div className="rounded-[3px] border border-[#14532D]/30 bg-[#EEF7F1]/70 p-4 text-center space-y-2">
                <ShieldCheck className="w-7 h-7 text-[#14532D] mx-auto" />
                <div className="text-sm font-semibold text-[#14532D]">股权核验全部直通放行</div>
                <p className="text-xs text-[#2B593F] leading-relaxed">
                  全部 {activeEdges.length} 条持股关系均满足共形风险门控（τ ={' '}
                  <span className="font-mono font-semibold">{caseData.conformal_tau}</span>，误合并上限 α ≤{' '}
                  <span className="font-mono font-semibold">
                    {(caseData.max_mismerge_rate * 100).toFixed(1)}%
                  </span>
                  ），无需额外人工介入。
                </p>
              </div>
            ) : (
              caseData.hitl_queue.map((item) => (
                <div
                  key={item.item_id}
                  className={`rounded-[3px] border p-3.5 space-y-3 ${
                    item.status === 'resolved'
                      ? 'border-[#14532D]/30 bg-[#EEF7F1]/40'
                      : item.severity === 'critical'
                      ? 'border-[#9F1239]/35 bg-[#FDF2F4]/40'
                      : 'border-[#9A6B2F]/40 bg-[#FBF7EF]/50'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded-[2px] text-[10px] font-semibold ${
                          item.status === 'resolved'
                            ? 'bg-[#14532D] text-white'
                            : item.severity === 'critical'
                            ? 'bg-[#9F1239] text-white'
                            : 'bg-[#9A6B2F] text-white'
                        }`}
                      >
                        {item.status === 'resolved'
                          ? '已裁定'
                          : SEVERITY_LABEL[item.severity] ?? item.severity}
                      </span>
                      <span className="text-[11px] text-[#6B665C]">
                        {KIND_LABEL[item.kind] ?? item.kind.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <h4 className="text-xs font-bold text-[#0B1220] leading-snug">
                      {item.title}
                    </h4>
                  </div>

                  <p className="text-xs text-[#524E46] leading-relaxed">{item.summary}</p>

                  <div className="rounded-[2px] bg-white border border-[#E3DDD0] px-2.5 py-2 text-[11px] text-[#3D3A34] leading-relaxed">
                    <span className="font-semibold text-[#9F1239] mr-1">合规影响：</span>
                    {item.impact_note}
                  </div>

                  {/* 同名候选记录左右对照 */}
                  {item.candidate_a && item.candidate_b && (
                    <div className="grid grid-cols-2 gap-2">
                      {[item.candidate_a, item.candidate_b].map((cand, idx) => (
                        <button
                          key={cand.entity_id}
                          type="button"
                          onClick={() => onJumpToEvidence(cand.page_id, cand.bbox_id)}
                          className="text-left rounded-[3px] bg-white border border-[#DDD6C8] hover:border-[#0B1220] p-2.5 transition-colors cursor-pointer group"
                        >
                          <div className="flex items-center justify-between text-[10px] font-mono text-[#6B665C]">
                            <span>出处 {idx === 0 ? 'A' : 'B'}</span>
                            <ExternalLink className="w-3 h-3 text-[#8C867A] group-hover:text-[#0B1220]" />
                          </div>
                          <div className="text-[11.5px] font-semibold text-[#0B1220] mt-0.5 leading-tight">
                            {cand.label}
                          </div>
                          <div className="font-mono text-xs font-bold text-[#9A6B2F] mt-1">
                            {cand.pct.toFixed(1)}%
                          </div>
                          <div className="text-[10px] text-[#6B665C] mt-0.5 leading-tight">
                            {cand.evidence}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}

                  {item.linked_crop_id && (
                    <button
                      type="button"
                      onClick={() => {
                        const crop = caseData.crops.find((c) => c.crop_id === item.linked_crop_id);
                        if (crop) onJumpToEvidence(crop.page_id, undefined, crop.crop_id);
                      }}
                      className="w-full py-1.5 px-2.5 rounded-[3px] border border-[#9A6B2F]/40 bg-[#FBF7EF] text-[#7C5320] text-xs font-medium hover:bg-[#F5ECD9] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ScanSearch className="w-3.5 h-3.5" />
                      查看 300 DPI 高清放大裁切与置信度
                    </button>
                  )}

                  {/* 裁定结果或一键裁定按钮 */}
                  {item.status === 'resolved' && item.resolution_applied ? (
                    <div className="rounded-[3px] bg-white border border-[#14532D]/30 p-2.5 flex items-center justify-between gap-2">
                      <div className="text-[11px]">
                        <div className="font-semibold text-[#14532D] flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {ACTION_CHINESE[item.resolution_applied.action]?.label ??
                            item.resolution_applied.label}
                        </div>
                        <div className="text-[10px] text-[#6B665C] mt-0.5">
                          股权图谱与 UBO 已重算，并同步至企业尽调卷宗
                        </div>
                      </div>
                      {onResetCaseDemo && (
                        <button
                          type="button"
                          onClick={onResetCaseDemo}
                          className="px-2 py-1 rounded-[2px] border border-[#D4CCB8] text-[10.5px] font-medium text-[#524E46] hover:bg-[#FAF8F3] flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3 h-3" />
                          撤销
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1.5 pt-1">
                      <div className="text-[11px] font-semibold text-[#524E46]">
                        请审核员裁定（立即重算图谱并联动卷宗）：
                      </div>
                      {item.recommended_actions.map((act) => {
                        const zh = ACTION_CHINESE[act.action];
                        return (
                          <button
                            key={act.action}
                            type="button"
                            disabled={saving}
                            onClick={() =>
                              onResolveHitl(item.item_id, act.action, act.override_pct)
                            }
                            className={`w-full text-left px-3 py-2.5 rounded-[3px] border text-xs transition-all cursor-pointer disabled:opacity-50 ${
                              act.variant === 'primary'
                                ? 'bg-[#0B1220] text-white border-[#0B1220] hover:bg-[#1B2740]'
                                : act.variant === 'danger'
                                ? 'bg-white text-[#9F1239] border-[#9F1239]/35 hover:bg-[#FDF2F4]'
                                : 'bg-white text-[#0B1220] border-[#D4CCB8] hover:bg-[#FAF8F3]'
                            }`}
                          >
                            <div className="font-semibold flex items-center justify-between gap-2">
                              <span>{zh?.label ?? act.label}</span>
                              <ChevronRight className="w-3.5 h-3.5 opacity-70 shrink-0" />
                            </div>
                            <div
                              className={`text-[10.5px] mt-0.5 leading-snug ${
                                act.variant === 'primary' ? 'text-slate-300' : 'text-[#6B665C]'
                              }`}
                            >
                              {zh?.desc ?? act.description}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))
            )}

            {/* 确定性规则校验摘要 */}
            <div className="pt-3 border-t border-[#E3DDD0] space-y-2">
              <div className="text-[11px] font-semibold text-[#6B665C]">
                确定性股权规则校验器
              </div>
              {caseData.verifier_checks.map((chk) => {
                const st = VERIFIER_STATUS_LABEL[chk.status] ?? {
                  label: chk.status,
                  style: 'bg-[#FAF8F3] text-[#524E46]',
                };
                return (
                  <button
                    key={chk.check_id}
                    type="button"
                    onClick={() => {
                      if (chk.linked_page_id) {
                        onJumpToEvidence(chk.linked_page_id, chk.linked_bbox_id);
                      }
                    }}
                    className="w-full text-left rounded-[3px] border border-[#E3DDD0] hover:border-[#0B1220] bg-[#FAF8F3] p-2.5 space-y-1 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-semibold text-[#0B1220]">
                        {chk.title}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-[2px] text-[10px] font-semibold shrink-0 ${st.style}`}
                      >
                        {st.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#524E46] leading-snug">{chk.detail}</p>
                    {chk.formula && (
                      <div className="font-mono text-[10.5px] text-[#0B1220] bg-white border border-[#E3DDD0] rounded-[2px] px-2 py-1">
                        {chk.formula}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {activeTab === 'trace' && (
          <div className="space-y-2.5">
            <div className="text-[11px] text-[#6B665C] leading-snug">
              可回溯的多轮提取与取证轨迹。点击任意步骤可立即定位至左侧对应扫描页或 300 DPI 放大裁切。
            </div>
            {caseData.agent_trace.map((step) => (
              <button
                key={step.step_index}
                type="button"
                onClick={() => {
                  if (step.linked_page_id) {
                    onJumpToEvidence(
                      step.linked_page_id,
                      step.linked_bbox_id,
                      step.linked_crop_id
                    );
                  }
                }}
                className="w-full text-left rounded-[3px] border border-[#E3DDD0] hover:border-[#0B1220] bg-white p-2.5 space-y-1.5 transition-all cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-5 h-5 rounded-full bg-[#0B1220] text-[#E6C57A] font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
                      {step.step_index}
                    </span>
                    <span className="text-[10.5px] font-mono font-semibold text-[#7C5320] truncate">
                      {step.tool_name}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#6B665C] shrink-0">
                    <Clock className="w-2.5 h-2.5" />
                    {step.latency_ms}ms
                  </span>
                </div>
                <div className="text-xs font-semibold text-[#0B1220]">{step.title}</div>
                <p className="text-[11px] text-[#524E46] leading-snug">{step.summary}</p>
                <pre className="text-[10px] font-mono bg-[#0B1220] text-[#F8F6F1] rounded-[2px] px-2 py-1.5 overflow-x-auto whitespace-pre-wrap break-all">
                  {step.payload_preview}
                </pre>
              </button>
            ))}
          </div>
        )}

        {activeTab === 'risk' && (
          <div className="space-y-4">
            <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#0B1220]">
                  允许最大误合并率红线 (α)
                </span>
                <span className="font-mono text-sm font-bold text-[#9A6B2F]">
                  {((draftCap ?? caseData.max_mismerge_rate) * 100).toFixed(2)}%
                </span>
              </div>

              <input
                type="range"
                aria-label="允许最大误合并率"
                disabled={saving}
                min={0.002}
                max={0.03}
                step={0.001}
                value={draftCap ?? caseData.max_mismerge_rate}
                onPointerDown={(e) => {
                  draggingCap.current = true;
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerUp={(e) => void commitCap(e.currentTarget.valueAsNumber)}
                onPointerCancel={() => {
                  draggingCap.current = false;
                  setDraftCap(null);
                }}
                onChange={(e) => {
                  const cap = e.currentTarget.valueAsNumber;
                  setDraftCap(cap);
                  if (!draggingCap.current) void commitCap(cap);
                }}
                className="w-full accent-[#0B1220] cursor-pointer"
              />

              <div className="flex justify-between text-[10px] font-mono text-[#6B665C]">
                <span>0.2% 极严反洗钱</span>
                <span>1.0% 标准</span>
                <span>3.0% 宽松</span>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="bg-white rounded-[2px] border border-[#E3DDD0] p-2">
                  <div className="text-[10px] text-[#6B665C]">共形拦截阈值 τ</div>
                  <div className="text-sm font-mono font-bold text-[#0B1220]">
                    {caseData.conformal_tau.toFixed(3)}
                  </div>
                </div>
                <div className="bg-white rounded-[2px] border border-[#E3DDD0] p-2">
                  <div className="text-[10px] text-[#6B665C]">自动直通放行边</div>
                  <div className="text-sm font-mono font-bold text-[#14532D]">
                    {autoClearedEdges.length} / {activeEdges.length}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#6B665C]">
                各持股边风险评分 vs 阈值 τ ({caseData.conformal_tau.toFixed(3)})
              </div>
              {activeEdges
                .slice()
                .sort((a, b) => b.risk_score - a.risk_score)
                .map((edge) => {
                  const srcName =
                    caseData.entities.find((e) => e.entity_id === edge.source_id)?.name ??
                    edge.source_id;
                  const escalated = !isCleared(edge);
                  return (
                    <div
                      key={edge.edge_id}
                      className="rounded-[3px] border border-[#E3DDD0] p-2.5 bg-white space-y-1"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-[#0B1220] truncate max-w-[165px]">
                          {srcName} ({edge.pct.toFixed(1)}%)
                        </span>
                        <span
                          className={`px-1.5 py-0.2 rounded-[2px] text-[10px] font-semibold ${
                            escalated
                              ? 'bg-[#FDF2F4] text-[#9F1239]'
                              : 'bg-[#EEF7F1] text-[#14532D]'
                          }`}
                        >
                          {escalated ? '转人工复核' : '自动放行'}
                        </span>
                      </div>
                      <div className="relative h-2 bg-[#F4F1EA] rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            escalated ? 'bg-[#9F1239]' : 'bg-[#14532D]'
                          }`}
                          style={{ width: `${Math.min(100, edge.risk_score * 180)}%` }}
                        />
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-[#0B1220]"
                          style={{ left: `${Math.min(98, caseData.conformal_tau * 180)}%` }}
                          title={`阈值 τ = ${caseData.conformal_tau}`}
                        />
                      </div>
                      <div className="flex justify-between font-mono text-[10px] text-[#6B665C]">
                        <span>风险分 {edge.risk_score.toFixed(3)}</span>
                        <span>置信度 {(edge.confidence * 100).toFixed(0)}%</span>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
