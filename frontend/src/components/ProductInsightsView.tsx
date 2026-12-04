import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  CheckCircle2,
  Clock,
  Cpu,
  Gauge,
  RefreshCw,
  Search,
  ShieldCheck,
  Sliders,
  ThumbsDown,
  ThumbsUp,
  TrendingUp,
} from 'lucide-react';
import { onboardingApi } from '../lib/onboardingApi';
import type { EvalSummaryResponse } from '../types/kyc';
import type {
  PolicySimulationInput,
  PolicySimulationResult,
  PrecedentItem,
  ProductMetricsResponse,
} from '../types/onboarding';
import { EvalDashboard } from './EvalDashboard';

interface ProductInsightsViewProps {
  evalSummary: EvalSummaryResponse;
  initialSubTab?: 'metrics' | 'simulator' | 'model';
  refreshKey?: number;
  demoAlphaOverride?: number | null;
}

const REASON_TAG_LABEL: Record<string, string> = {
  accurate_adoption: '准确采纳（Goodcase）',
  homonym_false_positive: '同名误报纠偏',
  ocr_or_parse_error: '文档解析偏差',
  group_exemption_policy: '集团内部豁免口径',
  registry_change_grace: '工商变更宽限口径',
  policy_outdated: '监管新规待同步',
  missing_evidence_anchor: '缺少核验锚点',
};

export const ProductInsightsView: React.FC<ProductInsightsViewProps> = ({
  evalSummary,
  initialSubTab = 'metrics',
  refreshKey = 0,
  demoAlphaOverride = null,
}) => {
  const [subTab, setSubTab] = useState<'metrics' | 'simulator' | 'model'>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [metrics, setMetrics] = useState<ProductMetricsResponse | null>(null);
  const [precedents, setPrecedents] = useState<PrecedentItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);

  const [simInput, setSimInput] = useState<PolicySimulationInput>({
    monthly_volume: 2000,
    human_cost_per_case: 120,
    ai_cost_per_case: 4,
    ubo_threshold_pct: 25,
    max_mismerge_rate: 0.01,
    enable_intake_concierge: true,
    enable_sanctions_disambiguation: true,
    expected_fine_per_p0_miss: 200000,
  });
  const [simResult, setSimResult] = useState<PolicySimulationResult | null>(null);

  const loadInsights = async (q = searchQuery) => {
    setLoading(true);
    try {
      const [m, p] = await Promise.all([
        onboardingApi.getProductMetrics(),
        onboardingApi.listPrecedents(q ? { query: q } : undefined),
      ]);
      setMetrics(m);
      setPrecedents(p.items);
    } catch {
      // keep existing state on transient offline
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadInsights('');
  }, [refreshKey]);

  useEffect(() => {
    if (demoAlphaOverride !== null) {
      setSimInput((s) => ({ ...s, max_mismerge_rate: demoAlphaOverride }));
    }
  }, [demoAlphaOverride]);

  useEffect(() => {
    let alive = true;
    void onboardingApi
      .simulatePolicy(simInput)
      .then((res) => {
        if (alive) setSimResult(res);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [simInput]);

  const sat = metrics?.explicit_satisfaction;
  const beh = metrics?.implicit_behavior;
  const harness = metrics?.measured_eval_harness;

  return (
    <div className="max-w-[1240px] mx-auto px-6 py-7 space-y-6">
      {/* 顶部标题与三视图切换 */}
      <div className="dossier-sheet rounded-[4px] p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-[#9A6B2F]">
            <Gauge className="w-4 h-4" />
            AIPM 产品价值、上线后双指标迭代与离线回归门禁
          </div>
          <h2 className="font-editorial text-2xl font-semibold text-[#0B1220]">
            产品价值与数据飞轮看板
          </h2>
          <p className="text-xs text-[#524E46] max-w-3xl">
            上线前靠离线 Badcase 门禁守底线，上线后靠「显式满意度（赞/踩与纠偏归因）+ 隐式用户行为（采纳率/复核耗时/闭环率）」发现 Goodcase 并沉淀跨案件判例资产。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-[3px] border border-[#D4CCB8] bg-[#FAF8F3] p-0.5 text-xs">
            {(
              [
                { id: 'metrics', label: '上线双指标与判例飞轮' },
                { id: 'simulator', label: '政策阈值与 ROI 仿真' },
                { id: 'model', label: '模型消融底座' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`px-3 py-1.5 rounded-[2px] cursor-pointer transition-colors ${
                  subTab === tab.id
                    ? 'bg-[#0B1220] text-white font-semibold'
                    : 'text-[#524E46] hover:text-[#0B1220]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void loadInsights()}
            disabled={loading}
            className="p-2 rounded-[3px] border border-[#D4CCB8] bg-white hover:bg-[#FAF8F3] text-[#0B1220] cursor-pointer"
            title="刷新实时指标"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* === 子视图 1：上线后双指标 + 实测回归门禁 + 判例记忆库 === */}
      {subTab === 'metrics' && (
        <div className="space-y-6">
          {/* 4 张北极星与双指标卡 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="dossier-sheet rounded-[4px] p-4">
              <div className="flex items-center justify-between text-xs text-[#6B665C] mb-1">
                <span>显式满意度（赞 / 踩率）</span>
                <ThumbsUp className="w-4 h-4 text-[#14532D]" />
              </div>
              <div className="text-2xl font-mono font-bold text-[#0B1220]">
                {sat ? `${sat.satisfaction_rate_pct.toFixed(1)}%` : '—'}
              </div>
              <div className="text-[11px] text-[#6B665C] mt-1">
                {sat?.is_seeded_baseline
                  ? '示例目标基线（待对照评测）· 点 👍/👎 即实时切换实测值'
                  : `实时采集：${sat?.thumbs_up} 赞 / ${sat?.thumbs_down} 踩`}
              </div>
            </div>

            <div className="dossier-sheet rounded-[4px] p-4">
              <div className="flex items-center justify-between text-xs text-[#6B665C] mb-1">
                <span>隐式行为 · 无修改采纳率</span>
                <CheckCircle2 className="w-4 h-4 text-[#14532D]" />
              </div>
              <div className="text-2xl font-mono font-bold text-[#0B1220]">
                {beh ? `${beh.no_edit_adoption_rate_pct.toFixed(1)}%` : '—'}
              </div>
              <div className="text-[11px] text-[#14532D] mt-1">
                {beh?.is_seeded_baseline ? '示例目标基线 · ' : ''}
                批量排除误报：{beh?.batch_excluded_candidates ?? 0} 条 · 门户自检：{beh?.client_precheck_runs ?? 0} 次
              </div>
            </div>

            <div className="dossier-sheet rounded-[4px] p-4">
              <div className="flex items-center justify-between text-xs text-[#6B665C] mb-1">
                <span>隐式行为 · 单案平均复核耗时</span>
                <Clock className="w-4 h-4 text-[#9A6B2F]" />
              </div>
              <div className="text-2xl font-mono font-bold text-[#0B1220]">
                {beh ? `${beh.avg_review_minutes.toFixed(1)} 分钟` : '—'}
              </div>
              <div className="text-[11px] text-[#9A6B2F] mt-1">
                {beh?.is_seeded_baseline ? '示例目标（待灰测验证）· ' : ''}
                较纯人工假设 45 分钟压缩约{' '}
                {beh ? `${Math.round(((45 - beh.avg_review_minutes) / 45) * 100)}%` : '—'}
              </div>
            </div>

            <div className="dossier-sheet rounded-[4px] p-4">
              <div className="flex items-center justify-between text-xs text-[#6B665C] mb-1">
                <span>护栏与组织记忆资产</span>
                <ShieldCheck className="w-4 h-4 text-[#0B1220]" />
              </div>
              <div className="text-2xl font-mono font-bold text-[#0B1220]">
                {metrics?.precedent_memory_size ?? 0} 条判例
              </div>
              <div className="text-[11px] text-[#524E46] mt-1">
                客户门户隔离围栏拦截：{beh?.portal_guardrail_intercepts ?? 0} 次（0 泄露）
              </div>
            </div>
          </div>

          {/* 实测离线回归评测门禁（eval_harness） */}
          <div className="dossier-sheet rounded-[4px] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[#0B1220] flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-[#9A6B2F]" />
                  真实离线回归门禁（eval_harness/run_eval.py 实测输出）
                </div>
                <p className="text-[11px] text-[#6B665C] mt-0.5">
                  每次人工纠偏或 Prompt/规则迭代上线前，必须跑过 P0 零容忍回归套件（高危假阴性 0%、客户门户零泄露、Leontief 循环求解精确）。
                </p>
              </div>
              {harness ? (
                <span
                  className={`px-3 py-1 rounded-[3px] text-xs font-mono font-semibold ${
                    harness.overall_status === 'PASS'
                      ? 'bg-emerald-50 text-[#14532D] border border-[#14532D]/30'
                      : 'bg-rose-50 text-[#9F1239] border border-[#9F1239]/30'
                  }`}
                >
                  {harness.overall_status} · {harness.total_passed}/{harness.total_cases} ({harness.overall_pass_rate_pct}%) · P0 失败 {harness.p0_redline_failures}
                </span>
              ) : (
                <span className="text-xs text-[#9A6B2F] font-mono">
                  运行 python eval_harness/run_eval.py 生成实测报告
                </span>
              )}
            </div>

            {harness && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                  {harness.suites.map((suite) => (
                    <div
                      key={suite.suite_id}
                      className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3.5 space-y-1.5"
                    >
                      <div className="text-xs font-semibold text-[#0B1220] leading-snug">
                        {suite.title}
                      </div>
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="text-[#14532D] font-bold">
                          {suite.passed}/{suite.total} ({suite.pass_rate_pct}%)
                        </span>
                        <span
                          className={
                            suite.p0_failures === 0 ? 'text-[#6B665C]' : 'text-[#9F1239] font-bold'
                          }
                        >
                          P0失败: {suite.p0_failures}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
                {harness.known_limitations && harness.known_limitations.length > 0 && (
                  <div className="rounded-[3px] border border-[#D4CCB8] bg-[#FAF8F3] px-3.5 py-2.5 text-[11px] text-[#524E46] space-y-1">
                    <div className="font-semibold text-[#0B1220]">
                      评测边界声明与下一阶段迭代项（PM 透明披露）
                    </div>
                    {harness.known_limitations.map((lim, i) => (
                      <div key={i}>• {lim}</div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {/* 跨案件判例记忆库 + 近期反馈流水 */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 dossier-sheet rounded-[4px] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#0B1220]">
                  <BookMarked className="w-4 h-4 text-[#9A6B2F]" />
                  跨案件合规判例记忆库（Case Memory · 沉淀 Goodcase 与审核尺度）
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6B665C] absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      void loadInsights(e.target.value);
                    }}
                    placeholder="按主体/口径检索判例…"
                    className="pl-8 pr-3 py-1 text-xs rounded-[3px] border border-[#D4CCB8] bg-[#FAF8F3] w-52"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                {precedents.map((item) => (
                  <div
                    key={item.precedent_id}
                    className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3.5 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#0B1220]">{item.title}</span>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded-[2px] border ${
                          item.status === 'approved'
                            ? 'bg-emerald-50 text-[#14532D] border-[#14532D]/25'
                            : 'bg-amber-50 text-[#9A6B2F] border-[#9A6B2F]/30'
                        }`}
                      >
                        {item.status === 'approved' ? '已过门禁生效' : '待离线回归验证'}
                      </span>
                    </div>
                    <p className="text-xs text-[#3D3A34] leading-relaxed">{item.rationale}</p>
                    <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-[#6B665C]">
                      <span>{item.precedent_id}</span>
                      <span>· 主体: {item.subject_name}</span>
                      <span>· 来源: {item.source_application_id}</span>
                      <span>· 审批: {item.approved_by}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="dossier-sheet rounded-[4px] p-5 space-y-3">
              <div className="text-sm font-semibold text-[#0B1220]">近期人工反馈与纠偏归因</div>
              {metrics?.recent_feedback.length ? (
                <div className="space-y-2.5">
                  {metrics.recent_feedback.map((fb) => (
                    <div
                      key={fb.id}
                      className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 font-semibold text-[#0B1220]">
                          {fb.rating === 'thumbs_up' ? (
                            <ThumbsUp className="w-3.5 h-3.5 text-[#14532D]" />
                          ) : (
                            <ThumbsDown className="w-3.5 h-3.5 text-[#9F1239]" />
                          )}
                          {REASON_TAG_LABEL[fb.reason_tag] ?? fb.reason_tag}
                        </span>
                        <span className="font-mono text-[10px] text-[#6B665C]">
                          {fb.application_id}
                        </span>
                      </div>
                      {fb.note && <p className="text-[11px] text-[#3D3A34]">{fb.note}</p>}
                      <div className="text-[10px] font-mono text-[#6B665C]">
                        {fb.actor} · {fb.adopted_without_edit ? '无修改采纳' : '人工改判'}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-[#6B665C] bg-[#FAF8F3] border border-[#EDE7DB] rounded-[3px] p-4 leading-relaxed">
                  暂无实时反馈记录。前往「案件尽调卷宗」顶部对 Agent 2 风险简报或制裁预消歧点击 👍/👎 纠偏，即可在此实时观察满意度与判例飞轮增长。
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* === 子视图 2：政策阈值与 ROI 商业仿真 === */}
      {subTab === 'simulator' && (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
          <div className="lg:col-span-2 dossier-sheet rounded-[4px] p-5 space-y-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0B1220]">
              <Sliders className="w-4 h-4 text-[#9A6B2F]" />
              业务参数与风控策略调节
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-[#524E46]">月均企业准入单量 (N)</span>
                  <span className="font-mono font-semibold text-[#0B1220]">
                    {simInput.monthly_volume.toLocaleString()} 单/月
                  </span>
                </div>
                <input
                  type="range"
                  min={500}
                  max={10000}
                  step={500}
                  value={simInput.monthly_volume}
                  onChange={(e) =>
                    setSimInput((s) => ({ ...s, monthly_volume: Number(e.target.value) }))
                  }
                  className="w-full accent-[#0B1220]"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-[#524E46]">UBO 受益所有人披露阈值</span>
                  <span className="font-mono font-semibold text-[#0B1220]">
                    ≥ {simInput.ubo_threshold_pct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={35}
                  step={5}
                  value={simInput.ubo_threshold_pct}
                  onChange={(e) =>
                    setSimInput((s) => ({ ...s, ubo_threshold_pct: Number(e.target.value) }))
                  }
                  className="w-full accent-[#0B1220]"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-[#524E46]">Conformal 允许误合并红线 α</span>
                  <span className="font-mono font-semibold text-[#9F1239]">
                    ≤ {(simInput.max_mismerge_rate * 100).toFixed(2)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.0025}
                  max={0.03}
                  step={0.0025}
                  value={simInput.max_mismerge_rate}
                  onChange={(e) =>
                    setSimInput((s) => ({ ...s, max_mismerge_rate: Number(e.target.value) }))
                  }
                  className="w-full accent-[#9F1239]"
                />
                <div className="text-[10px] text-[#6B665C] mt-0.5">
                  拉高 α 超过 1.5% 将触发 P0 漏判预期罚款，直观演示风控敏感性边界
                </div>
              </div>

              <div className="pt-2 border-t border-[#EDE7DB] space-y-2.5">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-[#0B1220] font-medium">
                    开启 Agent 1：客户进件侧实时预检与补件引导
                  </span>
                  <input
                    type="checkbox"
                    checked={simInput.enable_intake_concierge}
                    onChange={(e) =>
                      setSimInput((s) => ({ ...s, enable_intake_concierge: e.target.checked }))
                    }
                    className="accent-[#0B1220] w-4 h-4"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-[#0B1220] font-medium">
                    开启 Agent 2：制裁同名预消歧分桶与批量确认
                  </span>
                  <input
                    type="checkbox"
                    checked={simInput.enable_sanctions_disambiguation}
                    onChange={(e) =>
                      setSimInput((s) => ({
                        ...s,
                        enable_sanctions_disambiguation: e.target.checked,
                      }))
                    }
                    className="accent-[#0B1220] w-4 h-4"
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="lg:col-span-3 dossier-sheet rounded-[4px] p-5 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0B1220]">
                <TrendingUp className="w-4 h-4 text-[#14532D]" />
                风险调整后商业价值仿真（示例经济学模型）
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#FAF8F3] border border-[#E3DDD0] text-[#6B665C]">
                单案纯人工 ¥{simInput.human_cost_per_case} · AI ¥{simInput.ai_cost_per_case}
              </span>
            </div>

            {simResult?.risk_warning && (
              <div className="rounded-[3px] border border-[#9F1239]/40 bg-[#FDF2F4] px-4 py-3 text-xs text-[#9F1239] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{simResult.risk_warning}</span>
              </div>
            )}

            {simResult && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3">
                    <div className="text-[11px] text-[#6B665C]">端到端自动闭环率</div>
                    <div className="text-xl font-mono font-bold text-[#0B1220] mt-1">
                      {simResult.auto_closure_rate_pct}%
                    </div>
                  </div>
                  <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3">
                    <div className="text-[11px] text-[#6B665C]">单案平均复核耗时</div>
                    <div className="text-xl font-mono font-bold text-[#0B1220] mt-1">
                      {simResult.avg_review_minutes} 分
                    </div>
                  </div>
                  <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3">
                    <div className="text-[11px] text-[#6B665C]">综合单案成本</div>
                    <div className="text-xl font-mono font-bold text-[#14532D] mt-1">
                      ¥{simResult.blended_cost_per_case}
                    </div>
                  </div>
                  <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3">
                    <div className="text-[11px] text-[#6B665C]">月省人工工时</div>
                    <div className="text-xl font-mono font-bold text-[#9A6B2F] mt-1">
                      {simResult.manual_queue_hours_saved.toLocaleString()} h
                    </div>
                  </div>
                </div>

                <div className="rounded-[3px] border border-[#E3DDD0] bg-white p-4 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[#524E46]">纯人工月总成本（N × ¥120）</span>
                    <span className="font-mono">¥{simResult.baseline_monthly_cost.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#524E46]">AI + 分层复核 + 转人工月成本</span>
                    <span className="font-mono">¥{simResult.ai_monthly_cost.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#9F1239]">预期 P0 漏判监管罚款损失</span>
                    <span className="font-mono text-[#9F1239]">
                      -¥{simResult.expected_error_loss.toLocaleString()}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-[#EDE7DB] flex justify-between items-baseline">
                    <span className="font-semibold text-[#0B1220]">
                      月净商业收益（综合降本 {simResult.cost_reduction_pct}%）
                    </span>
                    <span
                      className={`text-lg font-mono font-bold ${
                        simResult.net_monthly_savings >= 0 ? 'text-[#14532D]' : 'text-[#9F1239]'
                      }`}
                    >
                      ¥{simResult.net_monthly_savings.toLocaleString()} / 月
                    </span>
                  </div>
                  <div className="text-[11px] text-[#6B665C] pt-1">
                    对照参考：仅按基础直通率公式 N × (人力 − AI) × 闭环率估算为 ¥
                    {simResult.simple_stp_formula_reference.toLocaleString()} / 月（未计分层快审提效与 P0 监管罚款扣减；参数为示例模型假设，供策略敏感性分析）。
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* === 子视图 3：保留原模型底座消融实验作为技术佐证 === */}
      {subTab === 'model' && <EvalDashboard evalData={evalSummary} />}
    </div>
  );
};
