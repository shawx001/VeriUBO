import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileText,
  FileUp,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { resolveApiUrl } from '../lib/apiClient';
import {
  BLOCKER_LABEL,
  CHECK_META,
  CHECK_SPEC,
  DOC_KIND_LABEL,
  LEGACY_CHECK_KEYS,
  STATE_SPEC,
  VOLUME_BAND_LABEL,
  formatShortTime,
  translateReason,
} from '../lib/kybLabels';
import { onboardingApi } from '../lib/onboardingApi';
import { ATTEST_TEMPLATE, validateAttestRationale } from '../lib/rationaleGuard';
import type { CaseDetail } from '../types/kyc';
import type {
  AssuranceDetail,
  AttestKind,
  CheckKey,
  DispositionPayload,
  DocumentKind,
  EddPayload,
  Investigation,
  InvestigationMode,
  MonitoringDetail,
  MonitoringEventPayload,
  MonitoringPolicyPayload,
  MonitoringReviewPayload,
  OnboardingApplication,
  OnboardingDocument,
  PartyDetail,
  PartyIdentityPayload,
  RegistryLookupPayload,
  RegistryReviewPayload,
  RequestableDocumentKind,
  RiskPayload,
  VisualTranscriptionPayload,
} from '../types/onboarding';
import {
  CustomerRiskPanel,
  ExternalRegistryPanel,
  MonitoringPanel,
  PartyIdentitiesPanel,
  SanctionsPanel,
} from './AssuranceCheckPanels';
import {
  ExecutiveBriefCard,
  MonitoringDiffSection,
  SanctionsDisambiguationCard,
} from './AgentWorkbenchAddons';
import { InvestigationPanel } from './InvestigationPanel';

export interface KYBOnboardingViewProps {
  app: OnboardingApplication;
  linkedCase: CaseDetail | null;
  assurance: AssuranceDetail | null;
  partyDetail: PartyDetail | null;
  monitoring: MonitoringDetail | null;
  investigation: Investigation | null;
  investigationPolling: boolean;
  initialCheck?: CheckKey | null;
  demoExpandBrief?: boolean;
  actor: string;
  conflictNotice: string | null;
  onBackToQueue: () => void;
  onDismissConflict: () => void;
  onRefresh: () => Promise<void>;
  onExportDossier: () => Promise<void>;
  onOpenDecisionModal: () => void;
  onOpenOwnershipWorkbench: (caseId: string) => void;
  onStartInvestigation: (mode: InvestigationMode) => Promise<void>;
  onCreateRequest: (kind: RequestableDocumentKind, note: string) => Promise<void>;
  onUploadDocument: (
    file: File,
    kind: DocumentKind,
    requestId?: string | null
  ) => Promise<OnboardingDocument | null>;
  onUploadSample: (
    sample: 'procurement-only.txt' | 'valid.txt',
    requestId?: string | null
  ) => Promise<void>;
  onAttest: (
    kind: AttestKind,
    documentId: string,
    outcome: 'confirmed' | 'inconclusive',
    note: string
  ) => Promise<void>;
  onSubmitTranscription: (
    payload: Omit<VisualTranscriptionPayload, 'expected_version' | 'actor'>
  ) => Promise<void>;
  onLookupLei: (payload: Omit<RegistryLookupPayload, 'expected_version' | 'actor'>) => Promise<void>;
  onSubmitRegisterReview: (
    payload: Omit<RegistryReviewPayload, 'expected_version' | 'actor'>
  ) => Promise<void>;
  onRefreshOfac: () => Promise<void>;
  onRunScreening: (note: string) => Promise<void>;
  onSubmitDisposition: (
    payload: Omit<DispositionPayload, 'expected_version' | 'actor'>
  ) => Promise<void>;
  onSubmitRisk: (payload: Omit<RiskPayload, 'expected_version' | 'actor'>) => Promise<void>;
  onSubmitEdd: (payload: Omit<EddPayload, 'expected_version' | 'actor'>) => Promise<void>;
  onSubmitPartyIdentity: (
    payload: Omit<PartyIdentityPayload, 'expected_version' | 'actor'>
  ) => Promise<void>;
  onSetMonitoringPolicy: (
    payload: Omit<MonitoringPolicyPayload, 'expected_version' | 'actor'>
  ) => Promise<void>;
  onRecordMonitoringEvent: (payload: MonitoringEventPayload) => Promise<void>;
  onSubmitMonitoringReview: (
    payload: Omit<MonitoringReviewPayload, 'expected_version' | 'actor'>
  ) => Promise<void>;
}

type ActiveChapter = CheckKey | 'archive';
type ArchiveSubTab = 'documents' | 'requests' | 'decisions' | 'events';

export const KYBOnboardingView: React.FC<KYBOnboardingViewProps> = ({
  app,
  linkedCase,
  assurance,
  partyDetail,
  monitoring,
  investigation,
  investigationPolling,
  initialCheck,
  demoExpandBrief,
  actor,
  conflictNotice,
  onBackToQueue,
  onDismissConflict,
  onRefresh,
  onExportDossier,
  onOpenDecisionModal,
  onOpenOwnershipWorkbench,
  onStartInvestigation,
  onCreateRequest,
  onUploadDocument,
  onUploadSample,
  onAttest,
  onSubmitTranscription,
  onLookupLei,
  onSubmitRegisterReview,
  onRefreshOfac,
  onRunScreening,
  onSubmitDisposition,
  onSubmitRisk,
  onSubmitEdd,
  onSubmitPartyIdentity,
  onSetMonitoringPolicy,
  onRecordMonitoringEvent,
  onSubmitMonitoringReview,
}) => {
  const isV2 = app.policy === 'corporate_cdd_v2';
  const visibleChecks = useMemo(
    () =>
      isV2
        ? CHECK_META
        : CHECK_META.filter((c) => LEGACY_CHECK_KEYS.includes(c.key)),
    [isV2]
  );

  const pendingChecks = useMemo(
    () => visibleChecks.filter((c) => app.checks[c.key]?.status !== 'passed'),
    [visibleChecks, app.checks]
  );

  const pickDefaultChapter = (): ActiveChapter => {
    if (initialCheck && visibleChecks.some((c) => c.key === initialCheck)) return initialCheck;
    if (pendingChecks.length > 0) return pendingChecks[0].key;
    return visibleChecks[0]?.key ?? 'authority';
  };

  const [chapter, setChapter] = useState<ActiveChapter>(pickDefaultChapter);
  const [indexFilter, setIndexFilter] = useState<'pending' | 'all'>(
    pendingChecks.length > 0 ? 'pending' : 'all'
  );
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [archiveTab, setArchiveTab] = useState<ArchiveSubTab>('documents');

  const [busy, setBusy] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  // Collapsible secondary details (keeps main reading pane super calm!)
  const [showAllFindings, setShowAllFindings] = useState(false);
  const [showRawDoc, setShowRawDoc] = useState(false);
  const [showClassicEdit, setShowClassicEdit] = useState(false);
  const [showOwnershipRefs, setShowOwnershipRefs] = useState(false);

  const [requestNote, setRequestNote] = useState(
    `请提供截至审核日（${app.as_of}）有效、且明确包含企业银行开户权限的新授权书。`
  );
  const [attestOutcome, setAttestOutcome] = useState<'confirmed' | 'inconclusive'>('confirmed');
  const [attestNote, setAttestNote] = useState('');
  const [attestSwitchHint, setAttestSwitchHint] = useState<string | null>(null);
  const [inlineDraftOpen, setInlineDraftOpen] = useState(false);
  const [inlineDraftText, setInlineDraftText] = useState('');
  const [previewText, setPreviewText] = useState<string | null>(null);

  // 扫描授权书人工转录字段
  const [trPage, setTrPage] = useState(1);
  const [trCompanyId, setTrCompanyId] = useState(app.company_id);
  const [trSignerId, setTrSignerId] = useState(app.signer_id);
  const [trValidFrom, setTrValidFrom] = useState('2024-01-01');
  const [trValidTo, setTrValidTo] = useState('2025-12-31');
  const [trScope, setTrScope] = useState('Bank account opening');
  const [trIssuer, setTrIssuer] = useState(app.company_id);
  const [trSigned, setTrSigned] = useState(true);
  const [trNote, setTrNote] = useState('已对照原扫描件逐字段转录，交由服务端重跑权限与期限规则。');

  useEffect(() => {
    if (initialCheck && visibleChecks.some((c) => c.key === initialCheck)) {
      setChapter(initialCheck);
    }
  }, [initialCheck, visibleChecks]);

  useEffect(() => {
    setTrCompanyId(app.company_id);
    setTrSignerId(app.signer_id);
    setTrIssuer(app.company_id);
    setRequestNote(`请提供截至审核日（${app.as_of}）有效、且明确包含企业银行开户权限的新授权书。`);
    setShowAllFindings(false);
    setShowRawDoc(false);
    setShowClassicEdit(false);
    setInlineDraftOpen(false);
    setInlineDraftText('');
    setAttestNote('');
    setAttestSwitchHint(null);
    setLocalError(null);
  }, [app.application_id, app.as_of, app.company_id, app.signer_id, chapter]);

  // If all pending items get cleared while on 'pending' filter, switch gracefully to 'all'
  useEffect(() => {
    if (indexFilter === 'pending' && pendingChecks.length === 0) {
      setIndexFilter('all');
    }
  }, [indexFilter, pendingChecks.length]);

  const activeMeta =
    chapter !== 'archive'
      ? visibleChecks.find((c) => c.key === chapter) ?? visibleChecks[0]
      : null;

  const currentCheck = activeMeta
    ? app.checks[activeMeta.key] ?? { status: 'needs_review' as const, reason_codes: [] }
    : null;

  const docsForClassicCheck: OnboardingDocument[] = useMemo(() => {
    if (!activeMeta?.docKind) return [];
    return app.documents
      .filter((d) => d.kind === activeMeta.docKind)
      .slice()
      .reverse();
  }, [app.documents, activeMeta?.docKind]);

  const latestDoc = docsForClassicCheck[0] ?? null;

  const requestableKind: RequestableDocumentKind | null =
    activeMeta?.docKind === 'registry_extract' ||
    activeMeta?.docKind === 'identity_record' ||
    activeMeta?.docKind === 'purpose_statement' ||
    activeMeta?.docKind === 'authorization_letter'
      ? activeMeta.docKind
      : null;

  const openRequestForCheck = useMemo(() => {
    if (!requestableKind) return null;
    return (
      app.requests.find((r) => r.kind === requestableKind && r.status === 'open') ?? null
    );
  }, [app.requests, requestableKind]);

  useEffect(() => {
    let active = true;
    setPreviewText(null);
    if (latestDoc && latestDoc.filename.toLowerCase().endsWith('.txt')) {
      void onboardingApi.fetchDocumentText(latestDoc.download_url).then((txt) => {
        if (active && txt) setPreviewText(txt);
      });
    }
    return () => {
      active = false;
    };
  }, [latestDoc]);

  const passedCount = visibleChecks.length - pendingChecks.length;
  const progressPct = Math.round((passedCount / Math.max(visibleChecks.length, 1)) * 100);
  const stateSpec = STATE_SPEC[app.state];

  const displayedChecks = indexFilter === 'pending' ? pendingChecks : visibleChecks;

  // Compute the "next pending check" for effortless guided step-by-step review
  const nextPendingCheck = useMemo(() => {
    if (pendingChecks.length === 0) return null;
    const idx = pendingChecks.findIndex((c) => c.key === chapter);
    if (idx === -1) return pendingChecks[0];
    return pendingChecks[(idx + 1) % pendingChecks.length] ?? null;
  }, [pendingChecks, chapter]);

  const needsVisualTranscription =
    activeMeta?.key === 'authority' &&
    latestDoc !== null &&
    currentCheck !== null &&
    (currentCheck.reason_codes.includes('pdf_requires_visual_review') ||
      currentCheck.reason_codes.includes('unsupported_format') ||
      currentCheck.fields?.transcription_method === 'human_visual_review');

  const runAction = async (tag: string, fn: () => Promise<void>) => {
    setLocalError(null);
    setBusy(tag);
    try {
      await fn();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '操作失败，请重试。');
    } finally {
      setBusy(null);
    }
  };

  const aiBusy =
    investigationPolling ||
    investigation?.state === 'queued' ||
    investigation?.state === 'running';

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* === 极简粘性卷宗顶栏（仅一行，零视觉压迫） === */}
      <div className="bg-white border-b border-[#DDD6C8] px-6 py-3 shrink-0">
        <div className="max-w-[1240px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToQueue}
              className="text-xs font-medium text-[#524E46] hover:text-[#0B1220] inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              队列
            </button>
            <span className="text-[#DDD6C8]">/</span>
            <h1 className="font-editorial text-[19px] font-semibold text-[#0B1220] truncate">
              {app.company_name}
            </h1>
            <span
              className="hidden md:inline font-mono text-[11px] text-[#6B665C] shrink-0"
              title={app.application_id}
            >
              {app.application_id.length > 22
                ? `${app.application_id.slice(0, 14)}…${app.application_id.slice(-4)}`
                : app.application_id}{' '}
              · v{app.version} · {app.as_of}
            </span>
            <span
              className={`px-2 py-0.5 rounded-[2px] border text-[11px] font-semibold shrink-0 ${stateSpec.badge}`}
            >
              {stateSpec.label}
            </span>
            {assurance?.risk?.tier === 'high' && (
              <span className="px-2 py-0.5 rounded-[2px] bg-[#9F1239] text-white text-[10px] font-semibold shrink-0">
                高风险
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isV2 && (
              <button
                type="button"
                onClick={() => setAiDrawerOpen(true)}
                className="px-3 py-1.5 rounded-[3px] border border-[#C59B43]/70 bg-[#FBF7EF] hover:bg-[#F5ECD9] text-[#0B1220] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {aiBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9A6B2F]" />
                ) : (
                  <Bot className="w-3.5 h-3.5 text-[#9A6B2F]" />
                )}
                <span>AI 调查助手</span>
                {investigation && investigation.handoffs.length > 0 && (
                  <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-[#0B1220] text-[#E6C57A]">
                    {investigation.handoffs.length}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => void runAction('refresh', onRefresh)}
              disabled={busy !== null}
              title="刷新案件最新状态"
              className="p-1.5 rounded-[3px] border border-[#D4CCB8] bg-white hover:bg-[#FAF8F3] text-[#524E46] hover:text-[#0B1220] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy === 'refresh' ? 'animate-spin' : ''}`} />
            </button>

            {isV2 && (
              <button
                type="button"
                onClick={() => void runAction('export', onExportDossier)}
                disabled={busy !== null}
                title="导出完整尽调证据包 JSON"
                className="p-1.5 rounded-[3px] border border-[#D4CCB8] bg-white hover:bg-[#FAF8F3] text-[#524E46] hover:text-[#0B1220] cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onOpenDecisionModal}
              className="px-3.5 py-1.5 rounded-[3px] bg-[#0B1220] hover:bg-[#1B2740] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#C59B43]" />
              提交审批
            </button>
          </div>
        </div>
      </div>

      {/* 并发冲突提醒条（仅触发时出现） */}
      {conflictNotice && (
        <div className="bg-[#FDF2F4] border-b border-[#9F1239]/30 px-6 py-2.5 shrink-0">
          <div className="max-w-[1240px] mx-auto flex items-center justify-between gap-3 text-xs text-[#9F1239]">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{conflictNotice}</span>
            </div>
            <button
              type="button"
              onClick={onDismissConflict}
              className="text-[11px] font-semibold underline cursor-pointer shrink-0"
            >
              关闭
            </button>
          </div>
        </div>
      )}

      {/* === 居中双栏“实体法律卷宗夹”主体（左目录 + 右专注单页） === */}
      <div className="flex-1 overflow-hidden px-6 py-5">
        <div className="max-w-[1240px] mx-auto h-full dossier-sheet rounded-[4px] overflow-hidden flex">
          {/* 左栏：卷宗章节目录（256px，素净无框线堆砌） */}
          <aside className="w-[256px] shrink-0 bg-[#FAF8F3] border-r border-[#E3DDD0] flex flex-col overflow-hidden">
            {/* 进度与聚焦过滤 */}
            <div className="px-5 py-4 border-b border-[#E3DDD0] space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between text-xs">
                  <span className="font-semibold text-[#0B1220]">尽调完成度</span>
                  <span className="font-mono text-[#524E46]">
                    {passedCount} / {visibleChecks.length}
                  </span>
                </div>
                <div className="h-1.5 w-full bg-[#E6DFD1] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#14532D] transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              {/* 核心减负设计：默认只看「待处理」，一键切「全部」 */}
              <div className="grid grid-cols-2 rounded-[3px] border border-[#D4CCB8] bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setIndexFilter('pending')}
                  disabled={pendingChecks.length === 0}
                  className={`py-1 rounded-[2px] font-medium cursor-pointer transition-colors disabled:opacity-40 ${
                    indexFilter === 'pending'
                      ? 'bg-[#0B1220] text-white'
                      : 'text-[#524E46] hover:text-[#0B1220]'
                  }`}
                >
                  待处理 ({pendingChecks.length})
                </button>
                <button
                  type="button"
                  onClick={() => setIndexFilter('all')}
                  className={`py-1 rounded-[2px] font-medium cursor-pointer transition-colors ${
                    indexFilter === 'all'
                      ? 'bg-[#0B1220] text-white'
                      : 'text-[#524E46] hover:text-[#0B1220]'
                  }`}
                >
                  全部 ({visibleChecks.length})
                </button>
              </div>
            </div>

            {/* 章节列表 */}
            <nav className="flex-1 overflow-y-auto py-2 px-3 space-y-0.5">
              {displayedChecks.map((item) => {
                const st = app.checks[item.key]?.status ?? 'needs_review';
                const spec = CHECK_SPEC[st];
                const active = chapter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setChapter(item.key)}
                    className={`w-full px-3 py-2.5 rounded-[3px] text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      active
                        ? 'bg-white text-[#0B1220] font-semibold shadow-xs border border-[#DDD6C8]'
                        : 'text-[#3D3A34] hover:bg-[#F2EDE2] border border-transparent'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0 text-xs">
                      <span
                        className={`font-mono text-[10px] shrink-0 ${
                          active ? 'text-[#9A6B2F] font-semibold' : 'text-[#8C867A]'
                        }`}
                      >
                        {item.index}
                      </span>
                      <span className="truncate">{item.shortTitle}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 shrink-0">
                      <span className={`w-1.5 h-1.5 rounded-full ${spec.dot}`} />
                      {st !== 'passed' && (
                        <span className={`text-[10px] font-medium ${spec.text}`}>
                          {spec.label}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}

              {/* 卷宗原件与历史决策独立章节（不压在每页底部！） */}
              <div className="pt-3 mt-3 border-t border-[#E3DDD0]">
                <button
                  type="button"
                  onClick={() => setChapter('archive')}
                  className={`w-full px-3 py-2.5 rounded-[3px] text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    chapter === 'archive'
                      ? 'bg-white text-[#0B1220] font-semibold shadow-xs border border-[#DDD6C8]'
                      : 'text-[#524E46] hover:bg-[#F2EDE2] border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2 text-xs">
                    <Archive className="w-3.5 h-3.5 text-[#9A6B2F]" />
                    <span>原件与审批档案</span>
                  </span>
                  <span className="font-mono text-[10px] text-[#6B665C]">
                    {app.documents.length}
                  </span>
                </button>
              </div>
            </nav>

            {/* 底部极简案件摘要 */}
            <div className="px-5 py-3 border-t border-[#E3DDD0] text-[11px] text-[#6B665C] space-y-0.5 shrink-0">
              <div className="truncate">经办人：{app.representative_name}</div>
              <div className="font-mono truncate">注册号：{app.company_id}</div>
            </div>
          </aside>

          {/* 右栏：单页专注阅览与操作区（高留白，一次只干一件事） */}
          <div className="flex-1 overflow-y-auto bg-white">
            <div className="max-w-[860px] mx-auto px-9 py-8 space-y-7">
              {localError && (
                <div className="rounded-[3px] border border-[#9F1239]/30 bg-[#FDF2F4] px-4 py-3 text-xs text-[#9F1239]">
                  {localError}
                </div>
              )}

              {/* Agent 2 · 案件顶部结构化风险推理简报 + 历史判例召回 + 赞/踩双指标埋点 */}
              <ExecutiveBriefCard
                app={app}
                actor={actor}
                defaultExpanded={Boolean(demoExpandBrief)}
                onJumpToCheck={(ck) => setChapter(ck)}
              />

              {/* === 分支 A：原件库 / 补件单 / 历史决策快照 / 审计轨迹 === */}
              {chapter === 'archive' ? (
                <div className="space-y-6">
                  <div className="pb-4 border-b border-[#EDE7DB]">
                    <div className="font-mono text-[11px] text-[#9A6B2F] uppercase tracking-wider">
                      CASE ARCHIVE & AUDIT LEDGER
                    </div>
                    <h2 className="font-editorial text-2xl font-semibold text-[#0B1220] mt-1">
                      卷宗原件、补件与审批快照
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-6 border-b border-[#EDE7DB]">
                    {(
                      [
                        { id: 'documents', label: `归档原件 (${app.documents.length})` },
                        { id: 'requests', label: `补件单 (${app.requests.length})` },
                        { id: 'decisions', label: `审批快照 (${app.decisions.length})` },
                        { id: 'events', label: `审计日志 (${app.events.length})` },
                      ] as { id: ArchiveSubTab; label: string }[]
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setArchiveTab(t.id)}
                        className={`pb-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                          archiveTab === t.id
                            ? 'border-[#0B1220] text-[#0B1220]'
                            : 'border-transparent text-[#6B665C] hover:text-[#0B1220]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {archiveTab === 'documents' && (
                    <div className="divide-y divide-[#EDE7DB]">
                      {app.documents
                        .slice()
                        .reverse()
                        .map((doc) => (
                          <div
                            key={doc.document_id}
                            className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                          >
                            <div>
                              <div className="font-medium text-[#0B1220]">
                                {DOC_KIND_LABEL[doc.kind] ?? doc.kind}{' '}
                                <span className="font-mono text-[11px] text-[#6B665C] ml-1">
                                  {doc.filename}
                                </span>
                              </div>
                              <div className="text-[11px] font-mono text-[#6B665C] mt-0.5">
                                SHA-256: {doc.sha256.slice(0, 16)}… · {formatShortTime(doc.received_at)}
                              </div>
                            </div>
                            <a
                              href={resolveApiUrl(doc.download_url) ?? '#'}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#1E3A8A] hover:underline inline-flex items-center gap-1"
                            >
                              <Download className="w-3.5 h-3.5" /> 下载原件
                            </a>
                          </div>
                        ))}
                    </div>
                  )}

                  {archiveTab === 'requests' &&
                    (app.requests.length === 0 ? (
                      <div className="text-xs text-[#6B665C] py-6">暂无补件请求记录。</div>
                    ) : (
                      <div className="divide-y divide-[#EDE7DB]">
                        {app.requests
                          .slice()
                          .reverse()
                          .map((req) => (
                            <div key={req.request_id} className="py-3.5 text-xs space-y-1">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-[#0B1220]">
                                  {DOC_KIND_LABEL[req.kind] ?? req.kind}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-[2px] text-[10px] font-semibold text-white ${
                                    req.status === 'fulfilled' ? 'bg-[#14532D]' : 'bg-[#1E3A8A]'
                                  }`}
                                >
                                  {req.status === 'fulfilled' ? '已结案' : '待补件'}
                                </span>
                              </div>
                              <div className="text-[#3D3A34]">{req.note}</div>
                              <div className="text-[11px] text-[#6B665C]">
                                发起人：{req.actor} · 已收回复 {req.replies.length} 份 ·{' '}
                                {formatShortTime(req.created_at)}
                              </div>
                            </div>
                          ))}
                      </div>
                    ))}

                  {archiveTab === 'decisions' &&
                    (app.decisions.length === 0 ? (
                      <div className="text-xs text-[#6B665C] py-6">
                        尚未提交人工审批。待阻断项全部清零后，点击右上角「提交审批」。
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {app.decisions
                          .slice()
                          .reverse()
                          .map((dec, idx) => (
                            <div
                              key={`${dec.timestamp}-${idx}`}
                              className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-4 text-xs space-y-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`px-2 py-0.5 rounded-[2px] text-[11px] font-semibold text-white ${
                                      dec.action === 'approve'
                                        ? 'bg-[#14532D]'
                                        : dec.action === 'reject'
                                        ? 'bg-[#9F1239]'
                                        : 'bg-[#0B1220]'
                                    }`}
                                  >
                                    {dec.action === 'approve'
                                      ? '批准开户'
                                      : dec.action === 'reject'
                                      ? '拒绝'
                                      : '升级复核'}
                                  </span>
                                  <span className="font-mono font-semibold text-[#0B1220]">
                                    {dec.actor}
                                  </span>
                                  {dec.review_tier && (
                                    <span className="font-mono text-[11px] text-[#6B665C]">
                                      ({dec.review_tier})
                                    </span>
                                  )}
                                  <span className="font-mono text-[11px] text-[#6B665C]">
                                    v{dec.application_version}
                                  </span>
                                </div>
                                <span className="font-mono text-[11px] text-[#6B665C]">
                                  {formatShortTime(dec.timestamp)}
                                </span>
                              </div>
                              <div className="text-[#2B2823]">{dec.note}</div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#E3DDD0]">
                                <div>
                                  <div className="text-[11px] font-semibold text-[#0B1220] mb-1">
                                    原审批时证据快照
                                  </div>
                                  <div className="flex flex-wrap gap-1">
                                    {Object.entries(dec.basis).map(([k, v]) =>
                                      v ? (
                                        <span
                                          key={k}
                                          className="px-1.5 py-0.5 rounded-[2px] bg-white border border-[#E3DDD0] text-[10px]"
                                        >
                                          {BLOCKER_LABEL[k] ?? k}: {CHECK_SPEC[v.status].label}
                                        </span>
                                      ) : null
                                    )}
                                  </div>
                                </div>
                                <div>
                                  <div className="text-[11px] font-semibold text-[#0B1220] mb-1">
                                    当前实时状态对比 (v{app.version})
                                  </div>
                                  {app.blockers.length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {app.blockers.map((b) => (
                                        <span
                                          key={b}
                                          className="px-1.5 py-0.5 rounded-[2px] bg-[#FDF2F4] text-[#9F1239] text-[10px]"
                                        >
                                          新阻断：{BLOCKER_LABEL[b] ?? b}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <div className="text-[11px] text-[#14532D]">无新增阻断项</div>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                      </div>
                    ))}

                  {archiveTab === 'events' && (
                    <div className="divide-y divide-[#EDE7DB]">
                      {app.events
                        .slice()
                        .reverse()
                        .map((ev, i) => (
                          <div
                            key={`${ev.at}-${i}`}
                            className="py-2.5 flex flex-wrap justify-between gap-2 text-xs"
                          >
                            <div>
                              <span className="font-mono font-semibold text-[#0B1220]">
                                {ev.action}
                              </span>
                              <span className="mx-1.5 text-[#6B665C]">·</span>
                              <span className="font-mono text-[#7C5320]">{ev.actor}</span>
                              <span className="ml-2 text-[#524E46]">{ev.note}</span>
                            </div>
                            <span className="font-mono text-[11px] text-[#6B665C]">
                              <Clock className="w-3 h-3 inline mr-1" />
                              {formatShortTime(ev.at)}
                            </span>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              ) : (
                /* === 分支 B：单页专注核验项 === */
                activeMeta &&
                currentCheck && (
                  <>
                    {/* 章节页眉 */}
                    <div className="pb-5 border-b border-[#EDE7DB] space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono text-xs font-semibold text-[#9A6B2F]">
                            {activeMeta.index}
                          </span>
                          <h2 className="font-editorial text-2xl font-semibold text-[#0B1220]">
                            {activeMeta.title}
                          </h2>
                        </div>
                        <span
                          className={`px-2.5 py-0.5 rounded-[2px] border text-xs font-semibold ${
                            currentCheck.status === 'passed'
                              ? 'bg-[#EEF7F1] text-[#14532D] border-[#14532D]/30'
                              : currentCheck.status === 'needs_review'
                              ? 'bg-[#FBF7EF] text-[#7C5320] border-[#9A6B2F]/40'
                              : 'bg-[#FDF2F4] text-[#9F1239] border-[#9F1239]/35'
                          }`}
                        >
                          {CHECK_SPEC[currentCheck.status].label}
                        </span>
                      </div>
                      <p className="text-xs text-[#6B665C]">{activeMeta.question}</p>

                      {/* 只有未通过时，用一句干净的红字直接说清楚卡在哪里 */}
                      {currentCheck.status !== 'passed' && currentCheck.reason_codes.length > 0 && (
                        <div className="pt-2 space-y-1">
                          {currentCheck.reason_codes.map((code) => (
                            <div
                              key={code}
                              className="text-xs font-medium text-[#9F1239] flex items-start gap-1.5"
                            >
                              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              <span>{translateReason(code)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* === 5 个 v2 专项检查 === */}
                    {activeMeta.key === 'external_registry' && isV2 && (
                      <ExternalRegistryPanel
                        app={app}
                        assurance={assurance}
                        onUploadInline={(file, kind) => onUploadDocument(file, kind)}
                        onLookupLei={onLookupLei}
                        onSubmitRegisterReview={onSubmitRegisterReview}
                      />
                    )}

                    {activeMeta.key === 'identity' && isV2 && (
                      <PartyIdentitiesPanel
                        app={app}
                        actor={actor}
                        partyDetail={partyDetail}
                        onUploadInline={(file, kind, reqId) =>
                          onUploadDocument(file, kind, reqId ?? null)
                        }
                        onCreateRequest={onCreateRequest}
                        onAttest={onAttest}
                        onSubmitPartyIdentity={onSubmitPartyIdentity}
                      />
                    )}

                    {activeMeta.key === 'sanctions' && isV2 && (
                      <div className="space-y-5">
                        <SanctionsDisambiguationCard
                          app={app}
                          actor={actor}
                          onUploadInline={(file, kind) => onUploadDocument(file, kind)}
                          onRefresh={onRefresh}
                        />
                        <SanctionsPanel
                          app={app}
                          assurance={assurance}
                          onUploadInline={(file, kind) => onUploadDocument(file, kind)}
                          onRefreshOfac={onRefreshOfac}
                          onRunScreening={onRunScreening}
                          onSubmitDisposition={onSubmitDisposition}
                        />
                      </div>
                    )}

                    {activeMeta.key === 'customer_risk' && isV2 && (
                      <CustomerRiskPanel
                        app={app}
                        assurance={assurance}
                        monitoring={monitoring}
                        onUploadInline={(file, kind) => onUploadDocument(file, kind)}
                        onSubmitRisk={onSubmitRisk}
                        onSubmitEdd={onSubmitEdd}
                        onSetHighMonitoring={() =>
                          onSetMonitoringPolicy({
                            risk_tier: 'high',
                            note: '依据高风险客户评级，将持续复审周期调整为 90 天季度审。',
                          })
                        }
                      />
                    )}

                    {activeMeta.key === 'monitoring' && isV2 && (
                      <div className="space-y-5">
                        <MonitoringDiffSection app={app} actor={actor} onRefresh={onRefresh} />
                        <MonitoringPanel
                          app={app}
                          monitoring={monitoring}
                          onUploadInline={(file, kind) => onUploadDocument(file, kind)}
                          onSetPolicy={onSetMonitoringPolicy}
                          onRecordEvent={onRecordMonitoringEvent}
                          onSubmitReview={onSubmitMonitoringReview}
                        />
                      </div>
                    )}

                    {/* === 05. 股权穿透（内嵌实时 UBO 与争议摘要 + 一键全屏多模态取证） === */}
                    {activeMeta.key === 'ownership' && (
                      <div className="space-y-6 max-w-2xl">
                        {/* 实时受益人与控制权摘要 */}
                        {linkedCase && (
                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-[#0B1220]">
                                当前识别的受益人与控制人（阈值 ≥ {linkedCase.ubo_threshold_pct}%）
                              </span>
                              <span className="font-mono text-[11px] text-[#6B665C]">
                                关联案号 {app.ownership_case_id} · 快照{' '}
                                {currentCheck.snapshot ?? app.expected_snapshot}
                              </span>
                            </div>

                            <div className="divide-y divide-[#EDE7DB] border-t border-b border-[#EDE7DB]">
                              {linkedCase.ubos
                                .filter((u) => u.is_ubo || u.is_control_prong)
                                .map((u) => (
                                  <div
                                    key={u.entity_id}
                                    className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="flex items-center gap-2">
                                      <span className="font-semibold text-[#0B1220]">{u.name}</span>
                                      <span
                                        className={`px-2 py-0.5 rounded-[2px] text-[10px] font-semibold ${
                                          u.is_ubo
                                            ? 'bg-[#FDF2F4] text-[#9F1239] border border-[#9F1239]/30'
                                            : 'bg-[#FAF8F3] text-[#524E46] border border-[#DDD6C8]'
                                        }`}
                                      >
                                        {u.is_ubo ? '最终受益人 (UBO)' : '实际控制人'}
                                      </span>
                                    </div>
                                    <div className="font-mono text-xs text-[#0B1220]">
                                      有效持股 <strong>{u.total_effective_pct.toFixed(2)}%</strong>
                                      {u.indirect_pct > 0 && (
                                        <span className="text-[#6B665C] ml-1.5">
                                          （含间接 {u.indirect_pct.toFixed(1)}%）
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                ))}
                            </div>

                            {/* 待裁定争议摘要卡 */}
                            {linkedCase.hitl_queue
                              .filter((q) => q.status === 'open')
                              .map((q) => (
                                <div
                                  key={q.item_id}
                                  className="rounded-[3px] border border-[#9F1239]/35 bg-[#FDF2F4]/60 p-4 space-y-2 text-xs"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-[#9F1239]">
                                      待裁定同名股东争议
                                    </span>
                                    <span className="px-2 py-0.5 rounded-[2px] bg-[#9F1239] text-white text-[10px] font-semibold">
                                      阻断审批
                                    </span>
                                  </div>
                                  {q.candidate_a && q.candidate_b ? (
                                    <div className="text-[#2B2823] leading-relaxed">
                                      两份登记原件分别记载{' '}
                                      <strong className="font-mono">{q.candidate_a.label}</strong>（
                                      {q.candidate_a.pct.toFixed(1)}%）与{' '}
                                      <strong className="font-mono">{q.candidate_b.label}</strong>（
                                      {q.candidate_b.pct.toFixed(1)}%）。若核实为同一自然人，合并持股将达到{' '}
                                      <strong className="font-mono text-[#9F1239]">
                                        {(q.candidate_a.pct + q.candidate_b.pct).toFixed(1)}%
                                      </strong>{' '}
                                      并自动加入「06 人员身份」必核名单。
                                    </div>
                                  ) : (
                                    <div className="text-[#2B2823]">{q.title}</div>
                                  )}
                                </div>
                              ))}
                          </div>
                        )}

                        {/* 全屏多模态取证入口 */}
                        <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-5 flex flex-wrap items-center justify-between gap-4">
                          <div className="space-y-1 max-w-md">
                            <div className="text-xs font-semibold text-[#0B1220]">
                              多模态原件取证与穿透图谱
                            </div>
                            <p className="text-[11px] text-[#6B665C] leading-relaxed">
                              展开全屏三栏视图，逐页对照扫描原件高亮定位、300 DPI 局部放大复核，并完成同名股东合并/拆分裁定。
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenOwnershipWorkbench(app.ownership_case_id)}
                            className="px-4 py-2.5 rounded-[3px] bg-[#0B1220] hover:bg-[#1B2740] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                          >
                            展开全屏多模态取证视图
                            <ArrowUpRight className="w-4 h-4 text-[#C59B43]" />
                          </button>
                        </div>

                        {currentCheck.evidence_refs && currentCheck.evidence_refs.length > 0 && (
                          <div>
                            <button
                              type="button"
                              onClick={() => setShowOwnershipRefs((v) => !v)}
                              className="text-xs text-[#524E46] hover:text-[#0B1220] inline-flex items-center gap-1 cursor-pointer"
                            >
                              {showOwnershipRefs ? '收起' : '查看'}已绑定多模态坐标引用 (
                              {currentCheck.evidence_refs.length} 处)
                              {showOwnershipRefs ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                            {showOwnershipRefs && (
                              <div className="mt-2.5 flex flex-wrap gap-1.5">
                                {currentCheck.evidence_refs.map((ref) => (
                                  <span
                                    key={ref}
                                    className="px-2 py-0.5 rounded-[2px] bg-[#FAF8F3] border border-[#E3DDD0] font-mono text-[10px] text-[#524E46]"
                                  >
                                    {ref}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* === 01 企业登记 / 03 开户用途 / 04 签字授权 === */}
                    {(activeMeta.key === 'registration' ||
                      activeMeta.key === 'purpose' ||
                      activeMeta.key === 'authority' ||
                      (activeMeta.key === 'identity' && !isV2)) && (
                      <div className="space-y-6 max-w-2xl">
                        {/* 结构化经营与交易档案（03 开户用途专属展示） */}
                        {activeMeta.key === 'purpose' && app.business_profile && (
                          <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-4 space-y-3">
                            <div className="text-xs font-semibold text-[#0B1220]">
                              结构化客户经营与交易档案
                            </div>
                            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                              <div>
                                <dt className="text-[11px] text-[#6B665C]">法定注册地址</dt>
                                <dd className="text-[#0B1220] mt-0.5">
                                  {app.business_profile.registered_address || '—'}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] text-[#6B665C]">实际经营地址</dt>
                                <dd className="text-[#0B1220] mt-0.5">
                                  {app.business_profile.operating_address || '—'}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] text-[#6B665C]">预计交易国家 / 地区</dt>
                                <dd className="font-mono text-[#0B1220] mt-0.5">
                                  {app.business_profile.expected_countries?.length
                                    ? app.business_profile.expected_countries.join(', ')
                                    : '—'}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] text-[#6B665C]">预计月交易规模</dt>
                                <dd className="text-[#0B1220] mt-0.5">
                                  {app.business_profile.expected_monthly_volume_band
                                    ? VOLUME_BAND_LABEL[
                                        app.business_profile.expected_monthly_volume_band
                                      ] ?? app.business_profile.expected_monthly_volume_band
                                    : '—'}
                                </dd>
                              </div>
                            </dl>
                            {assurance?.profile_risk_signals &&
                              assurance.profile_risk_signals.length > 0 && (
                                <div className="pt-2 border-t border-[#E3DDD0] space-y-1">
                                  {assurance.profile_risk_signals.map((sig, i) => (
                                    <div
                                      key={`${sig.code}-${i}`}
                                      className="text-[11px] text-[#7C5320] font-medium"
                                    >
                                      • 风险联动提示：{sig.message}
                                    </div>
                                  ))}
                                </div>
                              )}
                          </div>
                        )}
                        {/* 核心问题摘要（授权书只高亮出错那一行，其余 6 行折叠！） */}
                        {activeMeta.key === 'authority' &&
                          currentCheck.findings &&
                          currentCheck.findings.length > 0 && (
                            <div className="space-y-3">
                              {currentCheck.findings
                                .filter((f) => f.status !== 'passed')
                                .map((f, idx) => (
                                  <div
                                    key={`${f.code}-${idx}`}
                                    className="rounded-[3px] border border-[#9F1239]/30 bg-[#FDF2F4] px-4 py-3 text-xs space-y-1"
                                  >
                                    <div className="font-semibold text-[#9F1239]">
                                      校验未通过：{translateReason(f.code) !== f.code ? translateReason(f.code) : f.message}
                                    </div>
                                    <div className="font-mono text-[11px] text-[#6B665C]">
                                      原文定位：{f.evidence}（{f.source}）
                                    </div>
                                  </div>
                                ))}

                              <button
                                type="button"
                                onClick={() => setShowAllFindings((v) => !v)}
                                className="text-xs text-[#524E46] hover:text-[#0B1220] inline-flex items-center gap-1 cursor-pointer"
                              >
                                {showAllFindings ? '收起' : '展开'}全部{' '}
                                {currentCheck.findings.length} 项逐字段校验明细
                                {showAllFindings ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>

                              {showAllFindings && (
                                <div className="divide-y divide-[#EDE7DB] border-t border-b border-[#EDE7DB] text-xs">
                                  {currentCheck.findings.map((f, idx) => (
                                    <div
                                      key={`${f.code}-all-${idx}`}
                                      className="py-2 flex items-center justify-between gap-3"
                                    >
                                      <div>
                                        <span className="font-mono font-semibold text-[#0B1220]">
                                          {f.field}
                                        </span>
                                        <span className="ml-2 text-[#524E46]">{f.evidence}</span>
                                        <span className="ml-2 font-mono text-[10px] text-[#8C867A]">
                                          ({f.source})
                                        </span>
                                      </div>
                                      <span
                                        className={`text-[11px] font-semibold shrink-0 ${
                                          CHECK_SPEC[f.status].text
                                        }`}
                                      >
                                        {CHECK_SPEC[f.status].label}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                        {/* 当前主操作卡片（未通过时直接显示；已通过时隐藏在「替换/重核」后保持页面干净） */}
                        {(currentCheck.status !== 'passed' || showClassicEdit) &&
                          requestableKind && (
                            <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-5 space-y-4">
                              {openRequestForCheck ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs pb-3 border-b border-[#E3DDD0]">
                                  <div>
                                    <span className="font-semibold text-[#1E3A8A]">
                                      进行中补件单：
                                    </span>
                                    <span className="text-[#3D3A34]">
                                      {openRequestForCheck.note}
                                    </span>
                                  </div>
                                  <span className="font-mono text-[11px] text-[#6B665C]">
                                    已收 {openRequestForCheck.replies.length} 份回复
                                  </span>
                                </div>
                              ) : (
                                currentCheck.status !== 'passed' && (
                                  <div className="space-y-2 pb-3 border-b border-[#E3DDD0]">
                                    <label className="block text-[11px] font-semibold text-[#0B1220]">
                                      步骤 1（可选）：向客户发出站内补件要求
                                    </label>
                                    <div className="flex gap-2">
                                      <input
                                        type="text"
                                        value={requestNote}
                                        onChange={(e) => setRequestNote(e.target.value)}
                                        className="flex-1 px-3 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                                      />
                                      <button
                                        type="button"
                                        disabled={busy !== null}
                                        onClick={() =>
                                          void runAction('req', () =>
                                            onCreateRequest(requestableKind, requestNote.trim())
                                          )
                                        }
                                        className="px-3.5 py-1.5 rounded-[3px] border border-[#0B1220] bg-white hover:bg-[#0B1220] hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 disabled:opacity-50"
                                      >
                                        <Send className="w-3.5 h-3.5" />
                                        生成补件单
                                      </button>
                                    </div>
                                  </div>
                                )
                              )}

                              {/* 动作行：上传文件 + 授权书一键样本 */}
                              <div className="space-y-2.5">
                                <div className="text-[11px] font-semibold text-[#0B1220]">
                                  {openRequestForCheck ? '提交新文件并回复补件单' : '上传新证明原件'}
                                </div>
                                <div className="flex flex-wrap items-center gap-2.5">
                                  <label className="px-4 py-2 rounded-[3px] bg-[#0B1220] hover:bg-[#1B2740] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                                    {busy === 'upload' ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <FileUp className="w-3.5 h-3.5 text-[#C59B43]" />
                                    )}
                                    上传本地原件
                                    <input
                                      type="file"
                                      className="hidden"
                                      disabled={busy !== null}
                                      onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        e.target.value = '';
                                        if (!file) return;
                                        void runAction('upload', async () => {
                                          await onUploadDocument(
                                            file,
                                            requestableKind,
                                            openRequestForCheck?.request_id ?? null
                                          );
                                        });
                                      }}
                                    />
                                  </label>

                                  {activeMeta.key === 'authority' &&
                                    app.company_id === 'DE-7721904' && (
                                      <>
                                        <button
                                          type="button"
                                          disabled={busy !== null}
                                          onClick={() =>
                                            void runAction('sample_proc', () =>
                                              onUploadSample(
                                                'procurement-only.txt',
                                                openRequestForCheck?.request_id ?? null
                                              )
                                            )
                                          }
                                          className="px-3.5 py-2 rounded-[3px] border border-[#9A6B2F]/50 bg-white hover:bg-[#FBF7EF] text-[#7C5320] text-xs font-medium cursor-pointer disabled:opacity-50"
                                        >
                                          {busy === 'sample_proc'
                                            ? '上传中…'
                                            : '演示：仅限采购样本 (拒收)'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={busy !== null}
                                          onClick={() =>
                                            void runAction('sample_valid', () =>
                                              onUploadSample(
                                                'valid.txt',
                                                openRequestForCheck?.request_id ?? null
                                              )
                                            )
                                          }
                                          className="px-3.5 py-2 rounded-[3px] border border-[#14532D] bg-[#14532D] hover:bg-[#0F3F22] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                        >
                                          {busy === 'sample_valid'
                                            ? '上传中…'
                                            : '演示：有效开户授权书 (通过)'}
                                        </button>
                                      </>
                                    )}

                                  <button
                                    type="button"
                                    disabled={busy !== null}
                                    onClick={() => {
                                      setInlineDraftOpen((v) => !v);
                                      if (!inlineDraftText) {
                                        if (activeMeta.key === 'authority') {
                                          const startYear = Number(app.as_of.slice(0, 4)) || 2024;
                                          setInlineDraftText(
                                            `Authorization Letter\nCompany ID: ${app.company_id}\nSigner ID: ${app.signer_id}\nValid From: ${startYear}-01-01\nValid To: ${startYear + 2}-12-31\nScope: Bank account opening\nIssuer: ${app.company_id}\nSigned: Yes`
                                          );
                                        } else if (activeMeta.key === 'registration') {
                                          setInlineDraftText(
                                            `Registry Extract\nCompany: ${app.company_name}\nCompany ID: ${app.company_id}\nJurisdiction: ${app.registry_jurisdiction ?? 'N/A'}\nStatus: Active`
                                          );
                                        } else if (activeMeta.key === 'purpose') {
                                          setInlineDraftText(
                                            `Business Purpose Statement\nCompany: ${app.company_name}\nPurpose: ${app.business_purpose}`
                                          );
                                        }
                                      }
                                    }}
                                    className="px-3.5 py-2 rounded-[3px] border border-[#D4CCB8] bg-white hover:bg-[#F2EDE2] text-[#0B1220] text-xs font-medium cursor-pointer"
                                  >
                                    {inlineDraftOpen ? '收起在线录入' : '在线录入原件文本'}
                                  </button>
                                </div>

                                {inlineDraftOpen && (
                                  <div className="pt-2 space-y-2">
                                    <textarea
                                      rows={5}
                                      value={inlineDraftText}
                                      onChange={(e) => setInlineDraftText(e.target.value)}
                                      className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] bg-white text-xs font-mono"
                                    />
                                    <div className="flex justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setInlineDraftOpen(false)}
                                        className="px-3 py-1 rounded-[2px] border border-[#D4CCB8] bg-white text-xs text-[#524E46] cursor-pointer"
                                      >
                                        取消
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy !== null || !inlineDraftText.trim()}
                                        onClick={() =>
                                          void runAction('inline_upload', async () => {
                                            const file = new File(
                                              [inlineDraftText.trim() + '\n'],
                                              `${requestableKind}.txt`,
                                              { type: 'text/plain' }
                                            );
                                            await onUploadDocument(
                                              file,
                                              requestableKind,
                                              openRequestForCheck?.request_id ?? null
                                            );
                                            setInlineDraftOpen(false);
                                          })
                                        }
                                        className="px-3.5 py-1 rounded-[2px] bg-[#0B1220] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                      >
                                        {busy === 'inline_upload' ? '归档中…' : '归档为卷宗原件'}
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>

                              {/* 人工签字核对（仅登记/用途/v1身份，切换结论清空理由防矛盾） */}
                              {(activeMeta.key === 'registration' ||
                                activeMeta.key === 'purpose' ||
                                (activeMeta.key === 'identity' && !isV2)) &&
                                latestDoc && (
                                  <div className="pt-3 border-t border-[#E3DDD0] space-y-2.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-[11px] font-semibold text-[#0B1220]">
                                        审核员人工核对确认（署名：{actor}）
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setAttestNote(ATTEST_TEMPLATE[attestOutcome]);
                                          setAttestSwitchHint(null);
                                          setLocalError(null);
                                        }}
                                        className="text-[11px] text-[#7C5320] hover:text-[#0B1220] underline cursor-pointer"
                                      >
                                        填入参考核对意见
                                      </button>
                                    </div>
                                    {attestSwitchHint && (
                                      <div className="text-[11px] text-[#7C5320]">
                                        {attestSwitchHint}
                                      </div>
                                    )}
                                    <div className="flex flex-wrap gap-2">
                                      <select
                                        value={attestOutcome}
                                        onChange={(e) => {
                                          const next = e.target.value as 'confirmed' | 'inconclusive';
                                          setAttestOutcome(next);
                                          setAttestNote('');
                                          setAttestSwitchHint(
                                            `已切换为「${
                                              next === 'confirmed' ? '核对一致' : '存疑需重交'
                                            }」，请重新确认核对意见。`
                                          );
                                          setLocalError(null);
                                        }}
                                        className="px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                                      >
                                        <option value="confirmed">核对一致（通过）</option>
                                        <option value="inconclusive">存疑（需重交）</option>
                                      </select>
                                      <input
                                        type="text"
                                        value={attestNote}
                                        onChange={(e) => {
                                          setAttestNote(e.target.value);
                                          if (localError) setLocalError(null);
                                        }}
                                        placeholder={ATTEST_TEMPLATE[attestOutcome]}
                                        className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                                      />
                                      <button
                                        type="button"
                                        disabled={busy !== null || !attestNote.trim()}
                                        onClick={() => {
                                          const vErr = validateAttestRationale(
                                            attestOutcome,
                                            attestNote
                                          );
                                          if (vErr) {
                                            setLocalError(vErr);
                                            return;
                                          }
                                          void runAction('attest', async () => {
                                            await onAttest(
                                              activeMeta.docKind as AttestKind,
                                              latestDoc.document_id,
                                              attestOutcome,
                                              attestNote.trim()
                                            );
                                            setAttestNote('');
                                            setAttestSwitchHint(null);
                                          });
                                        }}
                                        className="px-4 py-1.5 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                                      >
                                        保存结论
                                      </button>
                                    </div>
                                  </div>
                                )}

                              {/* 扫描件转录（仅上传扫描 PDF/图片时自动出现） */}
                              {needsVisualTranscription && latestDoc && (
                                <div className="pt-3 border-t border-[#E3DDD0] space-y-2.5">
                                  <div className="text-xs font-semibold text-[#7C5320]">
                                    扫描件逐字段人工转录
                                  </div>
                                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                                    <input
                                      type="number"
                                      min={1}
                                      value={trPage}
                                      onChange={(e) => setTrPage(Number(e.target.value) || 1)}
                                      placeholder="页码"
                                      className="px-2 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono"
                                    />
                                    <input
                                      type="text"
                                      value={trCompanyId}
                                      onChange={(e) => setTrCompanyId(e.target.value)}
                                      placeholder="Company ID"
                                      className="px-2 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono"
                                    />
                                    <input
                                      type="text"
                                      value={trSignerId}
                                      onChange={(e) => setTrSignerId(e.target.value)}
                                      placeholder="Signer ID"
                                      className="px-2 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono"
                                    />
                                    <input
                                      type="date"
                                      value={trValidFrom}
                                      onChange={(e) => setTrValidFrom(e.target.value)}
                                      className="px-2 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono"
                                    />
                                    <input
                                      type="date"
                                      value={trValidTo}
                                      onChange={(e) => setTrValidTo(e.target.value)}
                                      className="px-2 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono"
                                    />
                                    <input
                                      type="text"
                                      value={trIssuer}
                                      onChange={(e) => setTrIssuer(e.target.value)}
                                      placeholder="Issuer"
                                      className="px-2 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono"
                                    />
                                  </div>
                                  <input
                                    type="text"
                                    value={trScope}
                                    onChange={(e) => setTrScope(e.target.value)}
                                    className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                                  />
                                  <div className="flex items-center justify-between gap-2">
                                    <label className="flex items-center gap-2 text-xs">
                                      <input
                                        type="checkbox"
                                        checked={trSigned}
                                        onChange={(e) => setTrSigned(e.target.checked)}
                                      />
                                      原件已签字 (Signed: Yes)
                                    </label>
                                    <button
                                      type="button"
                                      disabled={busy !== null}
                                      onClick={() =>
                                        void runAction('transcribe', () =>
                                          onSubmitTranscription({
                                            document_id: latestDoc.document_id,
                                            page_number: trPage,
                                            company_id: trCompanyId.trim(),
                                            signer_id: trSignerId.trim(),
                                            valid_from: trValidFrom,
                                            valid_to: trValidTo,
                                            scope: trScope.trim(),
                                            issuer: trIssuer.trim(),
                                            signed: trSigned,
                                            note: trNote.trim(),
                                          })
                                        )
                                      }
                                      className="px-4 py-1.5 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      提交转录并重跑规则
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                        {/* 归档原件极简条（点击可展开原文） */}
                        {latestDoc && (
                          <div className="pt-2 border-t border-[#EDE7DB] space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2 text-[#524E46]">
                                <FileText className="w-3.5 h-3.5 text-[#9A6B2F]" />
                                <span>
                                  当前原件：<strong className="font-mono text-[#0B1220]">{latestDoc.filename}</strong>
                                </span>
                                <span className="font-mono text-[11px] text-[#8C867A]">
                                  ({latestDoc.sha256.slice(0, 10)}…)
                                </span>
                              </div>
                              <div className="flex items-center gap-3">
                                {previewText && (
                                  <button
                                    type="button"
                                    onClick={() => setShowRawDoc((v) => !v)}
                                    className="text-xs text-[#0B1220] hover:text-[#7C5320] underline cursor-pointer"
                                  >
                                    {showRawDoc ? '收起原文' : '预览原文'}
                                  </button>
                                )}
                                <a
                                  href={resolveApiUrl(latestDoc.download_url) ?? '#'}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-xs text-[#1E3A8A] hover:underline"
                                >
                                  下载
                                </a>
                                {currentCheck.status === 'passed' && (
                                  <button
                                    type="button"
                                    onClick={() => setShowClassicEdit((v) => !v)}
                                    className="text-xs text-[#6B665C] hover:text-[#0B1220] cursor-pointer"
                                  >
                                    {showClassicEdit ? '收起更新' : '替换/重核'}
                                  </button>
                                )}
                              </div>
                            </div>

                            {showRawDoc && previewText && (
                              <pre className="p-3.5 rounded-[3px] bg-[#FAF8F3] border border-[#EDE7DB] text-xs font-mono text-[#2B2823] whitespace-pre-wrap max-h-56 overflow-y-auto">
                                {previewText}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* === 底部引导条：轻松进入下一项待处理，无需反复扫左侧 === */}
                    <div className="pt-6 border-t border-[#EDE7DB] flex flex-wrap items-center justify-between gap-3">
                      {pendingChecks.length === 0 ? (
                        <div className="flex items-center gap-2 text-xs text-[#14532D] font-medium">
                          <Check className="w-4 h-4" />
                          全部尽调核验已通过，现在可以提交人工审批。
                        </div>
                      ) : (
                        <div className="text-xs text-[#6B665C]">
                          本案剩余 <strong className="text-[#0B1220]">{pendingChecks.length}</strong>{' '}
                          项待处理
                        </div>
                      )}

                      {nextPendingCheck && nextPendingCheck.key !== chapter ? (
                        <button
                          type="button"
                          onClick={() => setChapter(nextPendingCheck.key)}
                          className="px-4 py-2 rounded-[3px] border border-[#0B1220] text-[#0B1220] hover:bg-[#0B1220] hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          下一项待处理：{nextPendingCheck.index} {nextPendingCheck.shortTitle}
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      ) : pendingChecks.length === 0 ? (
                        <button
                          type="button"
                          onClick={onOpenDecisionModal}
                          className="px-4 py-2 rounded-[3px] bg-[#14532D] hover:bg-[#0F3F22] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          立即提交人工审批
                        </button>
                      ) : null}
                    </div>
                  </>
                )
              )}
            </div>
          </div>
        </div>
      </div>

      {/* === 右侧滑出式 AI 尽调助手抽屉（不占主页面一像素！） === */}
      {isV2 && (
        <InvestigationPanel
          isOpen={aiDrawerOpen}
          investigation={investigation}
          running={investigationPolling}
          onClose={() => setAiDrawerOpen(false)}
          onStart={onStartInvestigation}
          onJumpToCheck={(ck) => setChapter(ck)}
        />
      )}
    </div>
  );
};
