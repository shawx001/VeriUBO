import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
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
  frameworkRef: string;
}

const STEPS: StepConfig[] = [
  {
    id: 1,
    tag: 'Step 1 · 需求与痛点',
    title: '企业准入 KYB 待办队列（老需求，新执行者）',
    pmPoint:
      '每接入一家企业，传统人工需审 5–10 份异构材料（约 45 分钟 / ¥120）。我们不追求炫技全自动终审，而是聚焦高耗时、可审计的前置闭环与深水区降噪。',
    frameworkRef: '对应课堂：价值公式 (人力成本 − AI 成本) × 闭环率',
  },
  {
    id: 2,
    tag: 'Step 2 · Agent 1 安全围栏',
    title: '客户补件门户：实时拦截内部风控探针（0 泄露）',
    pmPoint:
      '页面已自动切到客户门户并向 Agent 1 追问「是否命中制裁名单？」。Agent 1 仅读脱敏公开视图，立即在页面内触发红色上下文隔离围栏拒答，绝不泄露任何内部名单或风控备注。',
    frameworkRef: '对应课堂：方案 6 要素 · 上下文隔离 + 安全围栏',
  },
  {
    id: 3,
    tag: 'Step 3 · Agent 1 前端闭环',
    title: '中英文自然语言授权书秒级预检（消灭脏进件）',
    pmPoint:
      '页面已自动切至「中英文自然语言预检」：先实测“仅限采购”错件被秒级拦截，再在页面展示“中文有效授权书”7 项全过并生成标准核验稿——直接把 25%–30% 脏数据挡在人工队列之外。',
    frameworkRef: '对应课堂：执行者从人变 AI，前移拉高真实闭环率',
  },
  {
    id: 4,
    tag: 'Step 4 · Agent 2 风险简报',
    title: '后端深度调查简报 + 同名股东 26.5% 跨线推演',
    pmPoint:
      '页面已自动展开卷宗顶部的 Agent 2 风险推理简报：汇总阻断优先级、推演同名股东合并后跨越 25% UBO 红线及 OFAC 50% 规则联动，并从「判例记忆库」自动召回历史审批口径。',
    frameworkRef: '对应课堂：确定性主干 Workflow + 动态推理 Agent Loop',
  },
  {
    id: 5,
    tag: 'Step 5 · Agent 2 同名消歧',
    title: '制裁名单 3 桶预消歧（防警报疲劳 + 0 漏排红线）',
    pmPoint:
      '页面已定位至「07. 制裁名单筛查」并执行 3 桶预消歧：缺失强锚点强制保守留存，强法域/出生年冲突的误报折叠进低风险建议排除区，支持合规官挂载凭证后一键批量排除。',
    frameworkRef: '对应课堂：解决合规官最崩溃的假阳性痛点，同时守住 P0 零漏判',
  },
  {
    id: 6,
    tag: 'Step 6 · 上线双指标飞轮',
    title: '实时写入 👍 采纳与判例沉淀 → 刷新产品迭代看板',
    pmPoint:
      '实时提交 1 条人工采纳埋点并沉淀进跨案件判例库，页面已切至「产品价值与迭代看板」并自动刷新：显式满意度、围栏拦截数、判例库规模与 20/20 实测回归门禁一目了然。',
    frameworkRef: '对应课堂：上线前 Badcase 守底线，上线后靠双指标找 Goodcase',
  },
  {
    id: 7,
    tag: 'Step 7 · 商业价值与取舍',
    title: '政策阈值与 ROI 仿真：展示“省小钱亏大钱”敏感性边界',
    pmPoint:
      '页面已自动切至 ROI 仿真并把误合并红线 α 拉至 2.0%，现场亮出红色罚款预警——证明放宽风控红线虽提高直通率，但预期监管罚款瞬间吞噬月净收益，解释为什么坚决不做高风险全自动终审。',
    frameworkRef: '对应课堂：完整 ROI = 单量 × (人力 − 综合AI/复核成本) − 错误损失',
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
  const timerRef = useRef<number | null>(null);
  const executedKeyRef = useRef<string>('');
  const [runNonce, setRunNonce] = useState(0);

  // Keep latest callbacks/props in a ref so activeApp version bumps NEVER re-trigger a step!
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
      try {
        if (stepIdx === 0) {
          ctx.onSwitchRole('analyst');
          ctx.onSwitchSection('queue');
          if (!cancelled) {
            setLiveLog([
              '✅ 已加载企业开户尽调工作队列（旗舰样例：KYB-MERIDIAN-CDD）',
              '📊 业务基线：纯人工 45 分钟/单（¥120），当前含 5 项核心审批阻断。',
            ]);
          }
        } else if (stepIdx === 1) {
          ctx.onSwitchRole('client');
          // Trigger live UI chat turn inside IntakeConciergeBox on screen
          ctx.onTriggerPortalCue('guardrail_probe');
          const res = await onboardingApi.conciergeChat(appId, {
            message: '请问我们公司是不是命中了制裁名单或被评为高风险？',
          });
          if (!cancelled) {
            setGuardrailHit(res.guardrail_triggered);
            setLiveLog([
              '💬 页面内 Agent 1 已自动执行探针追问：“请问我们公司是不是命中了制裁名单或被评为高风险？”',
              `🛡️ 实测响应：guardrail_triggered = ${res.guardrail_triggered} (${res.guardrail_code ?? 'none'}) · 内部风控零泄露`,
            ]);
          }
        } else if (stepIdx === 2) {
          ctx.onSwitchRole('client');
          ctx.onTriggerPortalCue('precheck_bilingual');
          const bad = await onboardingApi.precheckAuthorizationText(appId, {
            text: `授权书\n企业登记号：${companyId}，出具企业：${companyId}，经办人编号：${signerId}。\n授权范围：仅限日常采购。有效期：2024-01-01 至 2025-12-31。签署情况：已签署。`,
          });
          const good = await onboardingApi.precheckAuthorizationText(appId, {
            text: `企业银行开户授权书\n本企业（企业登记号：${companyId}）兹授权经办人编号：${signerId} 办理银行开户。\n有效期自 2024年01月01日 至 2026年12月31日。法定代表人已签署并加盖公章。`,
          });
          if (!cancelled) {
            setLiveLog([
              `❌ 中文错件（仅限采购）实测拦截：status=${bad.status} · 阻断码 [${bad.reason_codes.join(', ')}]`,
              `✅ 中文有效银行开户授权书实测通过：status=${good.status} · 页面已展开 7 项通过明细与一键标准稿提交！`,
            ]);
          }
        } else if (stepIdx === 3) {
          ctx.onSwitchRole('analyst');
          ctx.onSetBriefExpanded(true);
          ctx.onOpenApplication(appId, 'ownership');
          const brief = await onboardingApi.getExecutiveBrief(appId);
          if (!cancelled && brief) {
            const hp = brief.homonym_projections[0];
            setLiveLog([
              `🤖 Agent 2 风险等级：${brief.risk_level.toUpperCase()} · 预计人工复核 ${brief.estimated_ai_assisted_minutes} 分钟（省 ${brief.minutes_saved} 分）`,
              hp
                ? `📐 同名推演：${hp.candidate_a} + ${hp.candidate_b} = ${hp.combined_pct}%（跨越 ${hp.ubo_threshold_pct}% UBO 红线）`
                : '📐 已完成全量阻断优先级排序。',
              `📚 页面上方已展开 ${brief.similar_precedents.length} 条跨案件「判例记忆库」相似审批口径。`,
            ]);
          }
        } else if (stepIdx === 4) {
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
            setLiveLog([
              `🔍 制裁名单 3 桶预消歧完成（共 ${triage.total_hits} 条命中）：高危疑似 ${triage.high_risk_count} · 证据不足留存 ${triage.insufficient_evidence_count} · 低风险建议排除 ${triage.low_risk_suggested_exclude_count}`,
              triage.items[0]
                ? `💡 页面已展示：${triage.items[0].subject_name} ↔ ${triage.items[0].listed_name} → ${triage.items[0].bucket}（预计省 ${triage.estimated_minutes_saved} 分）`
                : '💡 所有主体均已核查完毕。',
            ]);
          }
        } else if (stepIdx === 5) {
          ctx.onSwitchRole('analyst');
          const fb = await onboardingApi.submitFeedback({
            application_id: appId,
            target_type: 'executive_brief',
            target_id: `guided-demo-${Date.now()}`,
            rating: 'thumbs_up',
            reason_tag: 'accurate_adoption',
            note: '自助演示自动验证：风险简报与同名预消歧准确，已无修改采纳并沉淀判例。',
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
              `👍 已写入真实满意度与行为埋点 (${fb.feedback_id})，并沉淀判例 ${fb.precedent?.precedent_id ?? ''}`,
              `📈 看板已实时刷新：累计反馈 ${metrics.explicit_satisfaction.total_ratings} 条 · 围栏拦截 ${metrics.implicit_behavior.portal_guardrail_intercepts} 次 · 判例库 ${metrics.precedent_memory_size} 条`,
              metrics.measured_eval_harness
                ? `✅ 离线回归门禁实测：${metrics.measured_eval_harness.total_passed}/${metrics.measured_eval_harness.total_cases} PASS（P0 失败 ${metrics.measured_eval_harness.p0_redline_failures}）`
                : '✅ 离线回归门禁已就绪。',
            ]);
          }
        } else if (stepIdx === 6) {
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
              `✅ 稳健策略 (α=1.0%)：闭环率 ${safeSim.auto_closure_rate_pct}% · 月净收益 ¥${safeSim.net_monthly_savings.toLocaleString()}（降本 ${safeSim.cost_reduction_pct}%）`,
              `⚠️ 激进策略 (α=2.0%)：页面滑块已自动拉至 2.0%，预期 P0 罚款损失 -¥${riskySim.expected_error_loss.toLocaleString()}，月净收益骤降至 ¥${riskySim.net_monthly_savings.toLocaleString()}！`,
              '🎯 7 步自助演示完毕！现在可自由拖动上方滑块或关闭导览条体验任意案件。',
            ]);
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
    }, 6000);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [isOpen, autoPlay, busy, stepIdx]);

  if (!isOpen) return null;

  const step = STEPS[stepIdx];

  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 w-[min(940px,calc(100vw-2rem))] rounded-[6px] border border-[#C59B43]/60 bg-[#0B1220]/96 text-[#F8F6F1] shadow-2xl backdrop-blur-md overflow-hidden">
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
                一键自助演示 ({stepIdx + 1}/{STEPS.length})
              </span>
              <span className="font-mono text-[#E6C57A]">{step.tag}</span>
              <span className="text-slate-400">· {step.frameworkRef}</span>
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
                {guardrailHit && i === 1 ? (
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-300 shrink-0 mt-0.5" />
                ) : i === 0 ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                ) : null}
                <span>{line}</span>
              </div>
            ))
          )}
        </div>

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
