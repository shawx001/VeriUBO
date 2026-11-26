import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  FolderOpen,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  BLOCKER_LABEL,
  MONITORING_TIER_LABEL,
  OWNER_ROLE_LABEL,
  QUEUE_REASON_LABEL,
  STATE_SPEC,
  translateNextAction,
} from '../lib/kybLabels';
import type { PersonaProfile } from '../lib/personas';
import type {
  CheckKey,
  MonitoringDetail,
  OnboardingOverview,
  WorkItem,
} from '../types/onboarding';

interface WorkQueueViewProps {
  persona: PersonaProfile;
  workQueue: WorkItem[];
  overviews: OnboardingOverview[];
  monitoringItems: MonitoringDetail[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpenApplication: (applicationId: string, initialCheck?: CheckKey) => void;
  onOpenClientPortal: (applicationId: string) => void;
  onOpenNewApplication: () => void;
}

type QueueTab = 'active' | 'all' | 'monitoring';

const PRIORITY_SPEC: Record<number, { label: string; style: string }> = {
  1: { label: 'P1 紧急', style: 'bg-[#9F1239] text-white border-[#9F1239]' },
  2: { label: 'P2 重点', style: 'bg-[#FDF2F4] text-[#9F1239] border-[#9F1239]/40' },
  3: { label: 'P3 待审批', style: 'bg-[#EEF7F1] text-[#14532D] border-[#14532D]/40' },
  4: { label: 'P4 常规', style: 'bg-[#FBF7EF] text-[#7C5320] border-[#9A6B2F]/40' },
};

export const WorkQueueView: React.FC<WorkQueueViewProps> = ({
  persona,
  workQueue,
  overviews,
  monitoringItems,
  loading,
  onRefresh,
  onOpenApplication,
  onOpenClientPortal,
  onOpenNewApplication,
}) => {
  const [tab, setTab] = useState<QueueTab>('active');
  const [refreshing, setRefreshing] = useState(false);

  const stats = useMemo(() => {
    const highPriority = workQueue.filter((w) => w.priority <= 2).length;
    const readyCount = workQueue.filter((w) => w.state === 'ready_for_decision').length;
    const monitoringDue = monitoringItems.filter((m) => m.blocked).length;
    return {
      openCount: workQueue.length,
      highPriority,
      readyCount,
      monitoringDue,
    };
  }, [workQueue, monitoringItems]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="max-w-[1260px] mx-auto px-6 py-7 space-y-6">
      {/* === 顶部工作队列抬头 === */}
      <section className="dossier-sheet rounded-[4px] px-7 py-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 double-rule-bottom pb-5">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tracking-[0.1em] uppercase text-[#7C5320]">
              <span>CORPORATE DUE DILIGENCE WORKBENCH</span>
              <span>·</span>
              <span className="px-2 py-0.5 rounded-[2px] bg-[#0B1220] text-[#E6C57A] font-sans normal-case tracking-normal">
                当前登录视角：{persona.label} ({persona.actor})
              </span>
            </div>
            <h1 className="font-editorial text-[28px] font-semibold tracking-tight text-[#0B1220] leading-tight">
              {persona.role === 'senior'
                ? '高风险与升级案件审批队列'
                : '今日待办尽调与批后复审队列'}
            </h1>
            <p className="text-xs text-[#524E46] max-w-2xl leading-relaxed">
              {persona.description}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing || loading}
              className="px-3.5 py-2 rounded-[3px] border border-[#D4CCB8] bg-white hover:bg-[#FAF8F3] text-xs font-medium text-[#0B1220] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
              刷新队列
            </button>
            <button
              type="button"
              onClick={onOpenNewApplication}
              className="px-4 py-2 rounded-[3px] bg-[#0B1220] hover:bg-[#1B2740] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#C59B43]" />
              新建企业开户申请
            </button>
          </div>
        </div>

        {/* 4 项精炼机构指标 */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] px-4 py-3">
            <div className="text-[11px] text-[#6B665C]">待处理尽调案件</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="font-mono text-2xl font-semibold text-[#0B1220] tabular-nums">
                {stats.openCount}
              </span>
              <span className="text-[11px] text-[#6B665C]">九项 CDD 队列</span>
            </div>
          </div>

          <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] px-4 py-3">
            <div className="text-[11px] text-[#6B665C]">P1 / P2 重点核查</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span
                className={`font-mono text-2xl font-semibold tabular-nums ${
                  stats.highPriority > 0 ? 'text-[#9F1239]' : 'text-[#0B1220]'
                }`}
              >
                {stats.highPriority}
              </span>
              <span className="text-[11px] text-[#6B665C]">名单 / 变更 / 升级</span>
            </div>
          </div>

          <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] px-4 py-3">
            <div className="text-[11px] text-[#6B665C]">待人工审批放行</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="font-mono text-2xl font-semibold text-[#14532D] tabular-nums">
                {stats.readyCount}
              </span>
              <span className="text-[11px] text-[#6B665C]">阻断已清空</span>
            </div>
          </div>

          <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] px-4 py-3">
            <div className="text-[11px] text-[#6B665C]">批后监控待处置</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span
                className={`font-mono text-2xl font-semibold tabular-nums ${
                  stats.monitoringDue > 0 ? 'text-[#9F1239]' : 'text-[#0B1220]'
                }`}
              >
                {stats.monitoringDue}
              </span>
              <span className="text-[11px] text-[#6B665C]">变更告警 / 复审到期</span>
            </div>
          </div>
        </div>
      </section>

      {/* === 队列与档案切换表 === */}
      <section className="dossier-sheet rounded-[4px] overflow-hidden">
        <div className="px-6 border-b border-[#E3DDD0] bg-[#FAF8F3] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-6">
            {(
              [
                { id: 'active', label: `待办工作队列 (${workQueue.length})` },
                { id: 'all', label: `全部企业档案 (${overviews.length})` },
                { id: 'monitoring', label: `批后监控台账 (${monitoringItems.length})` },
              ] as { id: QueueTab; label: string }[]
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`py-3.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                  tab === t.id
                    ? 'border-[#0B1220] text-[#0B1220]'
                    : 'border-transparent text-[#6B665C] hover:text-[#0B1220]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="text-[11px] text-[#6B665C]">
            推荐演示入口：点击 <span className="font-mono text-[#0B1220] font-semibold">KYB-MERIDIAN-CDD</span> 体验完整九项企业尽调闭环
          </div>
        </div>

        {/* Tab 1: Active Work Queue */}
        {tab === 'active' && (
          <div className="divide-y divide-[#EDE7DB]">
            {workQueue.length === 0 ? (
              <div className="px-7 py-14 text-center space-y-2">
                <ShieldCheck className="w-8 h-8 text-[#14532D] mx-auto" />
                <div className="text-sm font-semibold text-[#0B1220]">当前无待办开户尽调案件</div>
                <p className="text-xs text-[#6B665C]">
                  您可以切换至「全部企业档案」查阅已结案卷宗（或录入批后登记变更事件触发重评），也可以新建一宗企业开户申请。
                </p>
              </div>
            ) : (
              workQueue.map((item) => {
                const prio = PRIORITY_SPEC[item.priority] ?? PRIORITY_SPEC[4];
                const stateSpec = STATE_SPEC[item.state];
                const isFlagship = item.application_id === 'KYB-MERIDIAN-CDD';
                return (
                  <div
                    key={item.application_id}
                    className={`px-6 py-5 hover:bg-[#FCFBF8] transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                      isFlagship ? 'border-l-[3px] border-l-[#C59B43]' : ''
                    }`}
                  >
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-[2px] border text-[11px] font-mono font-semibold ${prio.style}`}
                        >
                          {prio.label}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-[2px] border text-[11px] font-medium ${stateSpec.badge}`}
                        >
                          {stateSpec.label}
                        </span>
                        <span className="font-mono text-xs font-semibold text-[#0B1220]">
                          {item.application_id}
                        </span>
                        <span className="text-[11px] text-[#6B665C] px-1.5 py-0.5 rounded-[2px] bg-[#F4F1EA] font-mono">
                          {item.source_mode === 'demo' ? '历史演示夹具' : '公开数据源'}
                        </span>
                        {item.awaiting_client && (
                          <span className="px-2 py-0.5 rounded-[2px] bg-[#EFF4FF] border border-[#1E3A8A]/25 text-[#1E3A8A] text-[10px] font-medium">
                            等客户补件
                          </span>
                        )}
                        {typeof item.handoff_count === 'number' && item.handoff_count > 0 && (
                          <span className="px-2 py-0.5 rounded-[2px] bg-[#FBF7EF] border border-[#9A6B2F]/35 text-[#7C5320] text-[10px] font-medium">
                            {item.handoff_count} 项待审核员复核
                          </span>
                        )}
                        {(item.investigation_state === 'queued' ||
                          item.investigation_state === 'running') && (
                          <span className="px-2 py-0.5 rounded-[2px] bg-[#0B1220] text-[#E6C57A] text-[10px] font-mono">
                            AI 后台核查中…
                          </span>
                        )}
                        {isFlagship && (
                          <span className="text-[11px] text-[#7C5320] font-medium">
                            · 旗舰演示案件
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <h3 className="font-editorial text-lg font-semibold text-[#0B1220]">
                          {item.company_name}
                        </h3>
                        <span className="text-xs text-[#524E46]">
                          入队原因：{QUEUE_REASON_LABEL[item.reason] ?? item.reason}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[#524E46]">
                        <span>
                          责任角色：
                          <strong className="text-[#0B1220] font-medium">
                            {OWNER_ROLE_LABEL[item.owner] ?? item.owner}
                          </strong>
                        </span>
                        {item.blockers.length > 0 && (
                          <span className="inline-flex items-center gap-1.5 flex-wrap">
                            <span className="text-[#6B665C]">当前阻断：</span>
                            {item.blockers.map((b) => (
                              <span
                                key={b}
                                className="px-1.5 py-0.5 rounded-[2px] bg-[#FDF2F4] border border-[#9F1239]/25 text-[#9F1239] text-[11px]"
                              >
                                {BLOCKER_LABEL[b] ?? b}
                              </span>
                            ))}
                          </span>
                        )}
                      </div>

                      {item.next_actions.length > 0 && (
                        <div className="text-[11px] text-[#6B665C] flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-[#9A6B2F] shrink-0" />
                          <span>
                            建议下一步：{item.next_actions.slice(0, 2).map(translateNextAction).join('；')}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="shrink-0 flex flex-wrap items-center gap-2">
                      {(item.state === 'awaiting_evidence' || item.awaiting_client) && (
                        <button
                          type="button"
                          onClick={() => onOpenClientPortal(item.application_id)}
                          className="px-3 py-2 rounded-[3px] border border-[#D4CCB8] bg-white hover:bg-[#FAF8F3] text-[#3D3A34] text-xs font-medium cursor-pointer"
                          title="切换至客户自助补件门户查看客户所见缺件清单"
                        >
                          客户补件门户
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenApplication(item.application_id)}
                        className="px-4 py-2 rounded-[3px] bg-[#0B1220] hover:bg-[#1B2740] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {persona.role === 'senior' && item.owner === 'senior_reviewer'
                          ? '进入高级审批'
                          : '进入尽调卷宗'}
                        <ArrowRight className="w-3.5 h-3.5 text-[#C59B43]" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Tab 2: All Applications Archive */}
        {tab === 'all' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E3DDD0] bg-[#FAF8F3] text-[11px] font-medium text-[#6B665C]">
                  <th className="py-3 px-6">卷宗编号 / 政策</th>
                  <th className="py-3 px-4">申请企业</th>
                  <th className="py-3 px-4">关联股权案</th>
                  <th className="py-3 px-4">状态 / 版本</th>
                  <th className="py-3 px-4">阻断项</th>
                  <th className="py-3 px-6 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE7DB] text-xs">
                {overviews.map((ov) => {
                  const st = STATE_SPEC[ov.state];
                  const isV2 = ov.policy === 'corporate_cdd_v2';
                  return (
                    <tr key={ov.application_id} className="hover:bg-[#FCFBF8]">
                      <td className="py-3.5 px-6">
                        <div className="font-mono font-semibold text-[#0B1220]">
                          {ov.application_id}
                        </div>
                        <div className="text-[11px] text-[#6B665C] mt-0.5">
                          {isV2 ? '九项企业尽调 (v2)' : '五项历史归档 (v1)'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-medium text-[#0B1220]">{ov.company_name}</td>
                      <td className="py-3.5 px-4 font-mono text-[11px] text-[#524E46]">
                        {ov.ownership_case_id}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-[2px] border text-[11px] font-medium ${st.badge}`}
                          >
                            {st.label}
                          </span>
                          <span className="font-mono text-[11px] text-[#6B665C]">v{ov.version}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        {ov.blockers.length === 0 ? (
                          <span className="text-[#14532D] text-[11px]">无阻断</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {ov.blockers.map((b) => (
                              <span
                                key={b}
                                className="px-1.5 py-0.5 rounded-[2px] bg-[#FDF2F4] text-[#9F1239] text-[11px]"
                              >
                                {BLOCKER_LABEL[b] ?? b}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-6 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenApplication(ov.application_id)}
                          className="px-3 py-1.5 rounded-[3px] border border-[#0B1220] text-[#0B1220] hover:bg-[#0B1220] hover:text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          查阅卷宗
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 3: Ongoing Monitoring Queue */}
        {tab === 'monitoring' && (
          <div className="divide-y divide-[#EDE7DB]">
            {monitoringItems.length === 0 ? (
              <div className="px-7 py-12 text-center text-xs text-[#6B665C]">
                暂无持续监控记录。批准案件后将按风险档位自动排期（高风险 90 天 / 标准 180 天 / 低风险 365 天）。
              </div>
            ) : (
              monitoringItems.map((m) => {
                const tierInfo = MONITORING_TIER_LABEL[m.risk_tier];
                return (
                  <div
                    key={m.application_id}
                    className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-[#FCFBF8]"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2.5">
                        {m.blocked ? (
                          <ShieldAlert className="w-4 h-4 text-[#9F1239]" />
                        ) : (
                          <ShieldCheck className="w-4 h-4 text-[#14532D]" />
                        )}
                        <span className="font-mono text-xs font-semibold text-[#0B1220]">
                          {m.application_id}
                        </span>
                        <span className="text-sm font-semibold text-[#0B1220]">
                          {m.company_name}
                        </span>
                        <span className="px-2 py-0.5 rounded-[2px] bg-[#FAF8F3] border border-[#DDD6C8] text-[11px] text-[#3D3A34]">
                          {tierInfo.label} · {m.interval_days}天
                        </span>
                      </div>
                      <div className="text-xs text-[#524E46] flex flex-wrap gap-4">
                        <span>下次定期复审：{m.next_review_on ?? '尚未批准排期'}</span>
                        <span>
                          未闭环事项：
                          <strong className={m.open_count > 0 ? 'text-[#9F1239]' : 'text-[#14532D]'}>
                            {m.open_count} 项
                          </strong>
                        </span>
                        {m.overdue && (
                          <span className="text-[#9F1239] font-medium inline-flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            定期复审已到期
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenApplication(m.application_id, 'monitoring')}
                      className="px-3.5 py-1.5 rounded-[3px] border border-[#0B1220] text-[#0B1220] hover:bg-[#0B1220] hover:text-white text-xs font-medium cursor-pointer transition-colors"
                    >
                      处理监控与变更 →
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>

      {/* 底部合规范围说明 */}
      <div className="text-[11px] text-[#6B665C] leading-relaxed px-1 flex flex-wrap justify-between gap-2">
        <span>
          范围提示：历史演示案 <span className="font-mono">KYB-MERIDIAN-CDD</span> 固定审核日为 2024-10-15 并使用具名虚构夹具；新建案件自动启用实时公开来源（GLEIF LEI 与本地刷新 OFAC SDN 名单）。
        </span>
        <span>
          所有审批身份通过本地署名区分，正式生产需接入企业 IAM 与持续交易监测。
        </span>
      </div>
    </div>
  );
};
