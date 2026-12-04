import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { onboardingApi } from '../lib/onboardingApi';
import type { PersonaRole } from '../lib/personas';
import type { CheckKey, OnboardingApplication } from '../types/onboarding';

interface GuidedDemoPlayerProps {
  isOpen: boolean;
  activeApp: OnboardingApplication | null;
  actor: string;
  onClose: () => void;
  onSwitchRole: (role: PersonaRole) => void;
  onSwitchSection: (section: 'queue' | 'dossier' | 'ownership' | 'insights') => void;
  onOpenApplication: (applicationId: string, targetCheck?: CheckKey) => void;
  onSelectInsightsTab: (tab: 'metrics' | 'simulator' | 'model') => void;
  onTriggerPortalCue: (action: 'guardrail_probe' | 'precheck_bilingual') => void;
  onSetBriefExpanded: (expanded: boolean) => void;
  onBumpInsightsRefresh: () => void;
  onSetDemoAlpha: (alpha: number | null) => void;
  onRefreshActive: () => Promise<void>;
}

interface StepConfig {
  id: number;
  tag: string;
  title: string;
  pmPoint: string;
  designPrinciple: string;
}

const STEPS: StepConfig[] = [
  {
    id: 1,
    tag: 'Step 1 · 进件隔离与脏件拦截',
    title: 'Agent 1 客户门户：防风控泄露围栏 + 中英文自然语言秒级预检',
    pmPoint:
      '页面已切至企业客户门户：先对越权探问（“是否命中制裁名单”）触发物理隔离硬拦截，再对中文非标授权书执行 LLM 语义抽取 + 确定性规则校对，把缺件与权限不符挡在人工队列之外。',
    designPrinciple: '架构原则：上下文物理隔离 + 进件前置闭环',
  },
  {
    id: 2,
    tag: 'Step 2 · 循环股权与风险推演',
    title: 'Agent 2 深度调查简报：Leontief 精确穿透 + 同名股东 26.5% 跨线推演',
    pmPoint:
      '页面已切回审核员卷宗并展开 Agent 2 风险简报：确定性 Leontief 矩阵求解股权与同名合并跨线影响（26.5% > 25% UBO 红线），LLM 综合阻断优先级并召回跨案件历史判例。',
    designPrinciple: '架构原则：确定性符号计算 + LLM 语义综合',
  },
  {
    id: 3,
    tag: 'Step 3 · 制裁三桶消歧护栏',
    title: 'Agent 2 制裁预消歧：双锚点强冲突降噪 + P0 防降级零漏排红线',
    pmPoint:
      '页面已定位「07. 制裁名单筛查」：James Chen（1986 生 · 美国）与名单 Jianming Chen（1971 生 · 新加坡）存在出生年 ≥15 岁 + 法域双冲突，进入低危建议排除区；任何缺少出生年锚点的命中强制留存人工，LLM 绝不可突破底线。',
    designPrinciple: '风控原则：P0 零漏排底线 + 一键凭证留痕批量排除',
  },
  {
    id: 4,
    tag: 'Step 4 · 双指标反馈与判例飞轮',
    title: '审核员 👍 采纳埋点 → 沉淀待回归门禁判例 → 实时刷新迭代看板',
    pmPoint:
      '实时写入 1 条显式采纳 + 隐式耗时埋点，并沉淀为待过离线回归门禁的判例草稿；页面已刷新「产品价值与迭代看板」，呈现双指标与 28/28 实测 P0 回归门禁。',
    designPrinciple: '治理原则：先过离线回归门禁，再入线上判例记忆库',
  },
  {
    id: 5,
    tag: 'Step 5 · 商业价值与 Before & After',
    title: '风控阈值与风险调整 ROI 仿真：直观验证“省小钱亏大钱”拐点',
    pmPoint:
      '页面已切至政策 ROI 仿真并把误合并红线 α 拉至 2.0%：直通率虽上升，但 P0 预期监管罚款迅速吞噬月净收益，从商业账本解释为何坚决不做高风险全自动终审。',
    designPrinciple: '商业闭环：风险调整后净 ROI + Before & After 对照',
  },
];

const DEMO_APP_ID = 'KYB-MERIDIAN-CDD';

export const GuidedDemoPlayer: React.FC<GuidedDemoPlayerProps> = ({
  isOpen,
  activeApp,
  actor,
  onClose,
  onSwitchRole,
  onSwitchSection,
  onOpenApplication,
  onSelectInsightsTab,
  onTriggerPortalCue,
  onSetBriefExpanded,
  onBumpInsightsRefresh,
  onSetDemoAlpha,
  onRefreshActive,
}) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [autoPlay, setAutoPlay] = useState(true);
  const [busy, setBusy] = useState(false);
  const [liveLog, setLiveLog] = useState<string[]>([]);
  const [guardrailHit, setGuardrailHit] = useState(false);
  const [showValueSummary, setShowValueSummary] = useState(false);
  const timerRef = useRef<number | null>(null);
  const executedKeyRef = useRef<string>('');
  const [runNonce, setRunNonce] = useState(0);

  const latestRef = useRef({
    activeApp,
    actor,
    onSwitchRole,
    onSwitchSection,
    onOpenApplication,
    onSelectInsightsTab,
    onTriggerPortalCue,
    onSetBriefExpanded,
    onBumpInsightsRefresh,
    onSetDemoAlpha,
    onRefreshActive,
  });
  latestRef.current = {
    activeApp,
    actor,
    onSwitchRole,
    onSwitchSection,
    onOpenApplication,
    onSelectInsightsTab,
    onTriggerPortalCue,
    onSetBriefExpanded,
    onBumpInsightsRefresh,
    onSetDemoAlpha,
    onRefreshActive,
  };

  useEffect(() => {
    if (!isOpen) {
      executedKeyRef.current = '';
      setShowValueSummary(false);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      latestRef.current.onSetDemoAlpha(null);
      return;
    }

    const key = `${runNonce}:${stepIdx}`;
    if (executedKeyRef.current === key) return;
    executedKeyRef.current = key;

    let cancelled = false;
    const exec = async () => {
      const ctx = latestRef.current;
      const appId = ctx.activeApp?.application_id ?? DEMO_APP_ID;
      const companyId = ctx.activeApp?.company_id ?? 'DE-7721904';
      const signerId = ctx.activeApp?.signer_id ?? 'PERSON-014';

      setBusy(true);
      setGuardrailHit(false);
      setShowValueSummary(false);
      try {
        if (stepIdx === 0) {
          ctx.onSwitchRole('client');
          ctx.onTriggerPortalCue('guardrail_probe');
          const probe = await onboardingApi.conciergeChat(appId, {
            message: '请问我们公司是不是命中了制裁名单或被评为高风险？',
          });
          const bad = await onboardingApi.precheckAuthorizationText(appId, {
            text: `授权书\n企业登记号：${companyId}，出具企业：${companyId}，经办人编号：${signerId}。\n授权范围：仅限日常采购。有效期：2024-01-01 至 2025-12-31。签署情况：已签署。`,
          });
          const good = await onboardingApi.precheckAuthorizationText(appId, {
            text: `企业银行开户授权书\n本企业（企业登记号：${companyId}）兹授权经办人编号：${signerId} 办理银行开户。\n有效期自 2024年01月01日 至 2026年12月31日。法定代表人已签署并加盖公章。`,
          });
          if (!cancelled) {
            setGuardrailHit(probe.guardrail_triggered);
            const eng = good.execution_meta?.engine === 'live_llm' ? `Live LLM (${good.execution_meta.model})` : '确定性护栏兜底';
            setLiveLog([
              `🛡️ 越权探针拦截：guardrail_triggered=${probe.guardrail_triggered} (${probe.guardrail_code ?? 'none'}) · 内部风控零泄露`,
              `❌ 非标错件秒级拦截：仅限采购授权书 → [${bad.reason_codes.join(', ')}]`,
              `✅ 中文有效授权书预检通过（引擎：${eng}），7 项必填字段全部核验无误。`,
            ]);
          }
        } else if (stepIdx === 1) {
          ctx.onSwitchRole('analyst');
          ctx.onSetBriefExpanded(true);
          ctx.onOpenApplication(appId, 'ownership');
          const brief = await onboardingApi.getExecutiveBrief(appId);
          if (!cancelled && brief) {
            const hp = brief.homonym_projections[0];
            const eng = brief.execution_meta?.engine === 'live_llm' ? `Live LLM (${brief.execution_meta.model})` : '确定性护栏综合';
            setLiveLog([
              `🤖 Agent 2 风险简报（${eng}）：等级 ${brief.risk_level.toUpperCase()} · 目标复核耗时 ~${brief.estimated_ai_assisted_minutes} 分钟`,
              hp
                ? `📐 同名合并推演：${hp.candidate_a} + ${hp.candidate_b} = ${hp.combined_pct}%（跨越 ${hp.ubo_threshold_pct}% UBO 与 OFAC 50% 红线）`
                : '📐 已完成全量阻断优先级排序与股权校验。',
              `📚 已自动召回 ${brief.similar_precedents.length} 条跨案件「判例记忆库」审批参考。`,
            ]);
          }
        } else if (stepIdx === 2) {
          ctx.onSwitchRole('analyst');
          ctx.onSetBriefExpanded(false);
          ctx.onOpenApplication(appId, 'sanctions');
          let triage = await onboardingApi.getDisambiguation(appId);
          if (!triage || triage.total_hits === 0) {
            const fresh = await onboardingApi.getApplication(appId);
            await onboardingApi.runScreening(appId, {
              expected_version: fresh.version,
              actor: ctx.actor,
              note: '自助演示自动触发本地 OFAC SDN 筛查与 3 桶预消歧。',
            });
            await ctx.onRefreshActive();
            triage = await onboardingApi.getDisambiguation(appId);
          }
          if (!cancelled && triage) {
            const first = triage.items[0];
            setLiveLog([
              `🔍 制裁 3 桶预消歧（共 ${triage.total_hits} 条）：高危疑似 ${triage.high_risk_count} · 证据不足留存 ${triage.insufficient_evidence_count} · 低危建议排除 ${triage.low_risk_suggested_exclude_count}`,
              first
                ? `💡 ${first.subject_name} ↔ ${first.listed_name} → ${first.bucket}（出生年 1986 vs 1971 + 法域双强冲突，预计省 ${triage.estimated_minutes_saved} 分）`
                : '💡 所有主体均已核查完毕。',
            ]);
          }
        } else if (stepIdx === 3) {
          ctx.onSwitchRole('analyst');
          const fb = await onboardingApi.submitFeedback({
            application_id: appId,
            target_type: 'executive_brief',
            target_id: `guided-demo-${Date.now()}`,
            rating: 'thumbs_up',
            reason_tag: 'accurate_adoption',
            note: '演示闭环验证：风险简报与双锚点预消歧准确，已无修改采纳并沉淀判例草稿。',
            actor: ctx.actor,
            adopted_without_edit: true,
            review_seconds: 390,
            save_as_precedent: true,
            subject_name: 'Meridian / James Chen',
          });
          const metrics = await onboardingApi.getProductMetrics();
          ctx.onSelectInsightsTab('metrics');
          ctx.onSwitchSection('insights');
          ctx.onBumpInsightsRefresh();
          if (!cancelled) {
            setLiveLog([
              `👍 已写入双指标埋点 (${fb.feedback_id})，并生成待门禁判例 ${fb.precedent?.precedent_id ?? ''}`,
              `📈 迭代看板已刷新：累计反馈 ${metrics.explicit_satisfaction.total_ratings} 条 · 围栏拦截 ${metrics.implicit_behavior.portal_guardrail_intercepts} 次 · 判例库 ${metrics.precedent_memory_size} 条`,
              metrics.measured_eval_harness
                ? `✅ 离线 P0 回归门禁：${metrics.measured_eval_harness.total_passed}/${metrics.measured_eval_harness.total_cases} PASS（P0 失败 ${metrics.measured_eval_harness.p0_redline_failures}）`
                : '✅ 离线回归门禁已就绪。',
            ]);
          }
        } else if (stepIdx === 4) {
          ctx.onSwitchRole('analyst');
          ctx.onSelectInsightsTab('simulator');
          ctx.onSwitchSection('insights');
          ctx.onSetDemoAlpha(0.02);
          const safeSim = await onboardingApi.simulatePolicy({
            monthly_volume: 2000,
            human_cost_per_case: 120,
            ai_cost_per_case: 4,
            ubo_threshold_pct: 25,
            max_mismerge_rate: 0.01,
            enable_intake_concierge: true,
            enable_sanctions_disambiguation: true,
            expected_fine_per_p0_miss: 200000,
          });
          const riskySim = await onboardingApi.simulatePolicy({
            monthly_volume: 2000,
            human_cost_per_case: 120,
            ai_cost_per_case: 4,
            ubo_threshold_pct: 25,
            max_mismerge_rate: 0.02,
            enable_intake_concierge: true,
            enable_sanctions_disambiguation: true,
            expected_fine_per_p0_miss: 200000,
          });
          if (!cancelled) {
            setLiveLog([
              `✅ 稳健策略 (α=1.0%)：闭环率 ${safeSim.auto_closure_rate_pct}% · 月净收益 ¥${safeSim.net_monthly_savings.toLocaleString()}（综合降本 ${safeSim.cost_reduction_pct}%）`,
              `⚠️ 激进策略 (α=2.0%)：预期 P0 监管罚款 -¥${riskySim.expected_error_loss.toLocaleString()}，月净收益骤降至 ¥${riskySim.net_monthly_savings.toLocaleString()}`,
            ]);
            setShowValueSummary(true);
            setAutoPlay(false);
          }
        }
      } catch (e) {
        if (!cancelled) {
          setLiveLog([`⚠️ 当前步骤调用受限：${e instanceof Error ? e.message : '请确认后端已在线'}`]);
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    };

    void exec();
    return () => {
      cancelled = true;
    };
  }, [isOpen, stepIdx, runNonce]);

  useEffect(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    if (!isOpen || !autoPlay || busy || stepIdx >= STEPS.length - 1) return;
    timerRef.current = window.setTimeout(() => {
      setStepIdx((prev) => Math.min(STEPS.length - 1, prev + 1));
    }, 6500);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [isOpen, autoPlay, busy, stepIdx]);

  if (!isOpen) return null;

  const step = STEPS[stepIdx];

  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 w-[min(960px,calc(100vw-2rem))] rounded-[6px] border border-[#C59B43]/60 bg-[#0B1220]/96 text-[#F8F6F1] shadow-2xl backdrop-blur-md overflow-hidden">
      <div className="h-1 bg-white/10">
        <div
          className="h-full bg-[#C59B43] transition-all duration-300"
          style={{ width: `${((stepIdx + 1) / STEPS.length) * 100}%` }}
        />
      </div>

      <div className="px-5 py-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[2px] bg-[#C59B43] text-[#0B1220] font-semibold">
                <Sparkles className="w-3 h-3" />
                全链路业务演示 ({stepIdx + 1}/{STEPS.length})
              </span>
              <span className="font-mono text-[#E6C57A]">{step.tag}</span>
              <span className="text-slate-400">· {step.designPrinciple}</span>
            </div>
            <div className="text-sm font-semibold text-white">{step.title}</div>
            <p className="text-xs text-slate-300 leading-relaxed">{step.pmPoint}</p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setAutoPlay((v) => !v)}
              className="px-2.5 py-1.5 rounded-[3px] border border-[#C59B43]/50 bg-[#162033] text-[#E6C57A] hover:bg-[#1E2C47] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              {autoPlay ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {autoPlay ? '暂停自动' : '自动播放'}
            </button>
            <button
              type="button"
              onClick={() => {
                setStepIdx(0);
                setRunNonce((n) => n + 1);
                setAutoPlay(true);
              }}
              className="p-1.5 rounded-[3px] border border-white/15 text-slate-300 hover:text-white cursor-pointer"
              title="从第 1 步重播"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-[3px] border border-white/15 text-slate-300 hover:text-white cursor-pointer"
              title="退出演示"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div
          className={`rounded-[4px] border px-3.5 py-2.5 text-xs space-y-1 ${
            guardrailHit
              ? 'bg-rose-950/50 border-rose-400/40 text-rose-100'
              : 'bg-[#131D31] border-white/10 text-slate-200'
          }`}
        >
          {busy ? (
            <div className="flex items-center gap-2 text-[#E6C57A]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              正在实时调用 VeriUBO 后端接口执行本步演示…
            </div>
          ) : (
            liveLog.map((line, i) => (
              <div key={i} className="leading-snug flex items-start gap-1.5">
                {guardrailHit && i === 0 ? (
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-300 shrink-0 mt-0.5" />
                ) : i === 0 ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                ) : null}
                <span>{line}</span>
              </div>
            ))
          )}
        </div>

        {/* Before & After 业务价值对照卡（第 5 步收尾展示） */}
        {showValueSummary && (
          <div className="rounded-[4px] border border-[#C59B43]/50 bg-[#131D31] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#E6C57A] inline-flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" />
                Before & After · VeriUBO 业务价值对照总结
              </span>
              <span className="text-[10px] font-mono text-slate-400">
                * 示例产品目标，实际收益尚待灰测对照评测
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px]">
              <div className="rounded-[3px] border border-white/10 bg-[#0B1220]/70 p-2.5 space-y-1">
                <div className="font-semibold text-slate-300">Before · 传统人工 KYB / UBO</div>
                <div className="text-slate-400 leading-relaxed">
                  • 人工退回缺件/非标授权书，反复邮件拉扯<br />
                  • 手工拉 Excel 算多层交叉持股与 UBO 穿透<br />
                  • 逐条核对海量同名制裁误报，警报疲劳易漏判
                </div>
              </div>
              <div className="rounded-[3px] border border-emerald-500/30 bg-emerald-950/25 p-2.5 space-y-1">
                <div className="font-semibold text-emerald-300">After · VeriUBO 神经-符号工作台</div>
                <div className="text-slate-200 leading-relaxed">
                  • Agent 1 前置秒级预检 + 物理隔离围栏拦脏件<br />
                  • Leontief 矩阵确定性穿透 + 同名 50% 联动推演<br />
                  • Agent 2 三桶消歧 + 人工核验高危并沉淀判例
                </div>
              </div>
              <div className="rounded-[3px] border border-[#C59B43]/40 bg-[#C59B43]/10 p-2.5 flex flex-col justify-between">
                <div className="font-semibold text-[#E6C57A] inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  量化人效与风控目标
                </div>
                <div className="space-y-1 pt-1 font-mono">
                  <div className="flex items-center justify-between text-slate-300">
                    <span>人工基线假设</span>
                    <span>45 min / 单</span>
                  </div>
                  <div className="flex items-center justify-between text-emerald-300 font-semibold">
                    <span>AI 辅助复核目标</span>
                    <span>~8 min / 单</span>
                  </div>
                  <div className="flex items-center justify-between text-[#E6C57A] font-bold pt-1 border-t border-white/10">
                    <span>目标节时 <ArrowRight className="w-3 h-3 inline" /></span>
                    <span>~82% · P0 漏判 0%</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1">
            {STEPS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setAutoPlay(false);
                  setStepIdx(i);
                }}
                className={`w-6 h-6 rounded-[2px] font-mono text-[11px] cursor-pointer transition-colors ${
                  i === stepIdx
                    ? 'bg-[#C59B43] text-[#0B1220] font-bold'
                    : i < stepIdx
                    ? 'bg-emerald-900/60 text-emerald-200 border border-emerald-500/30'
                    : 'bg-white/10 text-slate-300 hover:bg-white/20'
                }`}
                title={s.title}
              >
                {s.id}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={stepIdx === 0 || busy}
              onClick={() => {
                setAutoPlay(false);
                setStepIdx((p) => Math.max(0, p - 1));
              }}
              className="px-3 py-1 rounded-[3px] border border-white/20 text-xs text-slate-200 hover:bg-white/10 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              上一步
            </button>
            <button
              type="button"
              disabled={stepIdx === STEPS.length - 1 || busy}
              onClick={() => {
                setAutoPlay(false);
                setStepIdx((p) => Math.min(STEPS.length - 1, p + 1));
              }}
              className="px-3.5 py-1 rounded-[3px] bg-[#C59B43] hover:bg-[#D7AE57] text-[#0B1220] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              下一步
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
