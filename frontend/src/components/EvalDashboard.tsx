import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2, Cpu, Database, Lock, ShieldCheck, TrendingUp } from 'lucide-react';
import type { EvalSummaryResponse } from '../types/kyc';

interface EvalDashboardProps {
  evalData: EvalSummaryResponse;
  showcase?: boolean;
}

export const EvalDashboard: React.FC<EvalDashboardProps> = ({ evalData }) => {
  const bestRow =
    evalData.ablation_rows.find((r) => r.is_highlight) ?? evalData.ablation_rows[0];
  const baselineSft = evalData.ablation_rows[1] ?? evalData.ablation_rows[0];

  return (
    <div className="max-w-[1240px] mx-auto px-6 py-7 space-y-6">
      <div className="dossier-sheet rounded-[4px] p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-[#9A6B2F]">
            <ShieldCheck className="w-4 h-4" />
            本页用途：量化 OCR 微调、VLM 后训练与风险门控每一步的真实收益
          </div>
          <h2 className="font-editorial text-2xl font-semibold text-[#0B1220]">
            分层后训练消融实验与风险约束直通率（STP）评测
          </h2>
          <p className="text-xs text-[#524E46] max-w-3xl">{evalData.holdout_protocol}</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="px-3.5 py-2 rounded-[3px] bg-[#FAF8F3] border border-[#E3DDD0] text-right">
            <div className="text-[11px] text-[#6B665C]">合成对抗留出集</div>
            <div className="text-base font-mono font-bold text-[#0B1220]">
              {evalData.synthetic_test_cases} 案
            </div>
          </div>
          <div className="px-3.5 py-2 rounded-[3px] bg-[#FAF8F3] border border-[#E3DDD0] text-right">
            <div className="text-[11px] text-[#6B665C]">真实公开 OOD 集</div>
            <div className="text-base font-mono font-bold text-[#0B1220]">
              {evalData.ood_real_cases} 份
            </div>
          </div>
        </div>
      </div>

      {/* 核心指标 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="dossier-sheet rounded-[4px] p-4">
          <div className="flex items-center justify-between text-xs text-[#6B665C] mb-1">
            <span>股权关系抽取 F1</span>
            <TrendingUp className="w-4 h-4 text-[#14532D]" />
          </div>
          <div className="text-2xl font-mono font-bold text-[#0B1220]">
            {bestRow.ownership_f1.toFixed(2)}
          </div>
          <div className="text-[11px] font-mono text-[#14532D] mt-1">
            较基础 OCR + SFT 提升 +{(bestRow.ownership_f1 - baselineSft.ownership_f1).toFixed(2)}
          </div>
        </div>

        <div className="dossier-sheet rounded-[4px] p-4">
          <div className="flex items-center justify-between text-xs text-[#6B665C] mb-1">
            <span>免转人工直通率（误合并 ≤1%）</span>
            <CheckCircle2 className="w-4 h-4 text-[#0B1220]" />
          </div>
          <div className="text-2xl font-mono font-bold text-[#0B1220]">
            {bestRow.stp_rate_at_1pct_cap.toFixed(1)}%
          </div>
          <div className="text-[11px] font-mono text-[#9A6B2F] mt-1">
            同风控红线下提升 +{(bestRow.stp_rate_at_1pct_cap - baselineSft.stp_rate_at_1pct_cap).toFixed(1)} 个百分点
          </div>
        </div>

        <div className="dossier-sheet rounded-[4px] p-4">
          <div className="flex items-center justify-between text-xs text-[#6B665C] mb-1">
            <span>最终受益人 UBO 召回率</span>
            <ShieldCheck className="w-4 h-4 text-[#14532D]" />
          </div>
          <div className="text-2xl font-mono font-bold text-[#0B1220]">
            {(bestRow.ubo_recall * 100).toFixed(1)}%
          </div>
          <div className="text-[11px] font-mono text-[#6B665C] mt-1">
            实测误合并率：{bestRow.mismerge_rate_pct.toFixed(2)}%
          </div>
        </div>

        <div className="dossier-sheet rounded-[4px] p-4">
          <div className="flex items-center justify-between text-xs text-[#6B665C] mb-1">
            <span>本地微调模型推理成本</span>
            <Lock className="w-4 h-4 text-[#0B1220]" />
          </div>
          <div className="text-2xl font-mono font-bold text-[#0B1220]">
            ${bestRow.cost_per_1k_cases_usd.toFixed(2)}
            <span className="text-xs font-normal text-[#6B665C]"> / 千案</span>
          </div>
          <div className="text-[11px] text-[#14532D] mt-1">
            本地 5080 训练微调 · 在线 Agent 也支持接 API
          </div>
        </div>
      </div>

      {/* 风险-覆盖率曲线 + 错误归因 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="dossier-sheet rounded-[4px] p-5">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-[#0B1220]">
              风险–覆盖率曲线（不同误合并红线下的自动放行率）
            </h3>
            <p className="text-xs text-[#6B665C] mt-0.5">
              横轴为允许的最高误合并率 α，纵轴为可安全免人工直通的案件比例（STP）。
            </p>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={evalData.risk_coverage_curve} margin={{ top: 18, right: 16, left: -8, bottom: 18 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ece6da" />
                <XAxis
                  dataKey="mismerge_cap_pct"
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fontSize: 11, fill: '#524e46' }}
                  label={{ value: '允许误合并率上限 α (%)', position: 'insideBottom', offset: -10, fontSize: 11, fill: '#6b665c' }}
                />
                <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#524e46' }} />
                <Tooltip
                  formatter={(value: number) => [`${value}% 直通率`, '']}
                  labelFormatter={(l) => `误合并红线 α ≤ ${l}%`}
                  contentStyle={{ fontSize: '12px', borderRadius: '4px', borderColor: '#ddd6c8' }}
                />
                <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: '11px' }} />
                <ReferenceLine
                  x={1.0}
                  stroke="#9F1239"
                  strokeDasharray="4 4"
                  label={{ value: '1% 红线', position: 'insideTopRight', fill: '#9F1239', fontSize: 10.5 }}
                />
                <Line isAnimationActive={false} type="monotone" dataKey="full_asymmetric_dpo_stp" name="完整版 (非对称 DPO + 门控)" stroke="#0B1220" strokeWidth={2.5} dot={{ r: 3.5 }} />
                <Line isAnimationActive={false} type="monotone" dataKey="zoom_verifier_stp" name="+ 主动放大与图校验" stroke="#14532D" strokeWidth={2} dot={{ r: 3 }} />
                <Line isAnimationActive={false} type="monotone" dataKey="ocr_sft_stp" name="基础 OCR + SFT" stroke="#9A6B2F" strokeWidth={1.8} dot={{ r: 2.5 }} />
                <Line isAnimationActive={false} type="monotone" dataKey="zero_shot_stp" name="零样本基座" stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="4 4" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="dossier-sheet rounded-[4px] p-5">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-[#0B1220]">
              6 类典型坏案例归因（每阶段错误案数对比）
            </h3>
            <p className="text-xs text-[#6B665C] mt-0.5">
              直观定位 OCR 微调、主动放大、符号校验和非对称 DPO 分别消灭了哪一类错误。
            </p>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={evalData.failure_attribution} layout="vertical" margin={{ top: 8, right: 18, left: 16, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ece6da" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#524e46' }} />
                <YAxis type="category" dataKey="failure_mode" width={148} tick={{ fontSize: 10.5, fill: '#3d3a34' }} />
                <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '4px', borderColor: '#ddd6c8' }} />
                <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: '11px' }} />
                <Bar isAnimationActive={false} dataKey="zero_shot" name="零样本" fill="#cbd5e1" radius={[0, 2, 2, 0]} />
                <Bar isAnimationActive={false} dataKey="ocr_sft" name="OCR+SFT" fill="#c59b43" radius={[0, 2, 2, 0]} />
                <Bar isAnimationActive={false} dataKey="zoom_verifier" name="+放大/校验" fill="#14532d" radius={[0, 2, 2, 0]} />
                <Bar isAnimationActive={false} dataKey="full_system" name="完整版" fill="#0b1220" radius={[0, 2, 2, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* 消融矩阵表 */}
      <div className="dossier-sheet rounded-[4px] overflow-hidden">
        <div className="px-6 py-3.5 border-b border-[#E3DDD0] bg-[#FAF8F3] flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-[#0B1220]">控制变量分层消融实验表</h3>
            <p className="text-xs text-[#6B665C]">第 2 行 vs 第 3 行固定下游 VLM、只替换 OCR 模块，单独量化识别微调的贡献。</p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#524E46]">
            <Cpu className="w-3.5 h-3.5" />
            RTX 5080 (16GB) 本地微调基准
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#FCFBF7] border-b border-[#E3DDD0] text-[11px] font-medium text-[#6B665C]">
                <th className="px-5 py-2.5">模型 / 方案版本</th>
                <th className="px-3 py-2.5 text-right">股权 F1</th>
                <th className="px-3 py-2.5 text-right">UBO 召回</th>
                <th className="px-3 py-2.5 text-right">坐标定位率</th>
                <th className="px-3 py-2.5 text-right">误合并率</th>
                <th className="px-3 py-2.5 text-right">≤1% 直通率</th>
                <th className="px-3 py-2.5 text-right">耗时</th>
                <th className="px-5 py-2.5 text-right">部署形态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE4] text-xs">
              {evalData.ablation_rows.map((row) => (
                <tr
                  key={row.variant_id}
                  className={row.is_highlight ? 'bg-[#FAF6EC] font-semibold text-[#0B1220]' : 'hover:bg-[#FAF8F3] text-[#3D3A34]'}
                >
                  <td className="px-5 py-3">{row.name}</td>
                  <td className="px-3 py-3 text-right font-mono">{row.ownership_f1.toFixed(2)}</td>
                  <td className="px-3 py-3 text-right font-mono">{(row.ubo_recall * 100).toFixed(1)}%</td>
                  <td className="px-3 py-3 text-right font-mono">{(row.evidence_iou_acc * 100).toFixed(1)}%</td>
                  <td className="px-3 py-3 text-right font-mono">
                    <span className={row.mismerge_rate_pct <= 1.0 ? 'text-[#14532D] font-bold' : ''}>
                      {row.mismerge_rate_pct.toFixed(2)}%
                    </span>
                  </td>
                  <td className="px-3 py-3 text-right font-mono font-bold text-[#0B1220]">
                    {row.stp_rate_at_1pct_cap.toFixed(1)}%
                  </td>
                  <td className="px-3 py-3 text-right font-mono">{row.avg_latency_sec.toFixed(1)}s</td>
                  <td className="px-5 py-3 text-right font-mono text-[11px]">{row.data_residency}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 公开真实 OOD 集 */}
      <div className="dossier-sheet rounded-[4px] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-[#9A6B2F]" />
          <h3 className="text-sm font-semibold text-[#0B1220]">
            无泄密双源验证：合成对抗集 vs 公开真实监管文件（UK Companies House / SEC EDGAR）
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {evalData.ood_comparison.map((sp) => (
            <div key={sp.split} className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3.5 text-xs space-y-1.5">
              <div className="font-semibold text-[#0B1220]">{sp.split}</div>
              <div className="grid grid-cols-2 gap-y-1 font-mono text-[11px]">
                <span className="text-[#6B665C]">样本量</span>
                <span className="text-right font-semibold">{sp.cases}</span>
                <span className="text-[#6B665C]">股权 F1</span>
                <span className="text-right font-semibold">{sp.ownership_f1.toFixed(2)}</span>
                <span className="text-[#6B665C]">UBO 召回</span>
                <span className="text-right font-semibold text-[#14532D]">{(sp.ubo_recall * 100).toFixed(1)}%</span>
                <span className="text-[#6B665C]">≤1% 直通率</span>
                <span className="text-right font-bold">{sp.stp_rate_pct.toFixed(1)}%</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
