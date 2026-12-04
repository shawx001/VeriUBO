import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bot, Check, Cpu, Download, FileUp, Loader2, Play, Plus } from 'lucide-react';
import {
  AgentNotificationToast,
  type AgentNotificationItem,
} from './components/AgentNotificationToast';
import { ClientPortalView } from './components/ClientPortalView';
import { DecisionModal } from './components/DecisionModal';
import { EvidenceViewer } from './components/EvidenceViewer';
import { GuidedDemoPlayer } from './components/GuidedDemoPlayer';
import { KYBOnboardingView } from './components/KYBOnboardingView';
import { LLMSettingsModal } from './components/LLMSettingsModal';
import { NewApplicationModal } from './components/NewApplicationModal';
import { OwnershipGraph } from './components/OwnershipGraph';
import { ProductInsightsView } from './components/ProductInsightsView';
import { RightInspector } from './components/RightInspector';
import { UploadPacketModal } from './components/UploadPacketModal';
import { WorkQueueView } from './components/WorkQueueView';
import { SHOWCASE_EVAL_SUMMARY } from './data/evalData';
import { getInitialShowcaseCases } from './data/showcaseCases';
import { ApiError, apiClient } from './lib/apiClient';
import { onboardingApi } from './lib/onboardingApi';
import { PERSONAS, PERSONA_LIST, type PersonaRole } from './lib/personas';
import { recomputeCasePolicy } from './lib/uboSolver';
import type {
  CaseDetail,
  EvidenceBBox,
  HealthResponse,
  OwnershipEdge,
  ReviewActionType,
} from './types/kyc';
import type {
  AssuranceDetail,
  AttestKind,
  CheckKey,
  ClientPortalDetail,
  DecisionAction,
  DispositionPayload,
  DocumentKind,
  EddPayload,
  IntakePayload,
  Investigation,
  InvestigationMode,
  LLMConfigPublic,
  MonitoringDetail,
  MonitoringEventPayload,
  MonitoringPolicyPayload,
  MonitoringReviewPayload,
  OnboardingApplication,
  OnboardingDocument,
  OnboardingOverview,
  PartyDetail,
  PartyIdentityPayload,
  RegistryLookupPayload,
  RegistryReviewPayload,
  RequestableDocumentKind,
  ReviewTier,
  RiskPayload,
  VisualTranscriptionPayload,
  WorkItem,
} from './types/onboarding';

type PrimarySection = 'queue' | 'dossier' | 'ownership' | 'insights';

const VALID_CHECK_KEYS = new Set<string>([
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

export function App() {
  const [role, setRole] = useState<PersonaRole>('analyst');
  const [section, setSection] = useState<PrimarySection>('queue');
  const persona = PERSONAS[role];

  // === Corporate CDD v2.1 State ===
  const [workQueue, setWorkQueue] = useState<WorkItem[]>([]);
  const [overviews, setOverviews] = useState<OnboardingOverview[]>([]);
  const [monitoringQueue, setMonitoringQueue] = useState<MonitoringDetail[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);

  const [activeAppId, setActiveAppId] = useState<string>('KYB-MERIDIAN-CDD');
  const [activeApp, setActiveApp] = useState<OnboardingApplication | null>(null);
  const [portalDetail, setPortalDetail] = useState<ClientPortalDetail | null>(null);
  const [assurance, setAssurance] = useState<AssuranceDetail | null>(null);
  const [partyDetail, setPartyDetail] = useState<PartyDetail | null>(null);
  const [monitoring, setMonitoring] = useState<MonitoringDetail | null>(null);
  const [investigation, setInvestigation] = useState<Investigation | null>(null);
  const [initialCheck, setInitialCheck] = useState<CheckKey | null>(null);
  const [investigationPolling, setInvestigationPolling] = useState(false);
  const [agentNotice, setAgentNotice] = useState<AgentNotificationItem | null>(null);

  const [conflictNotice, setConflictNotice] = useState<string | null>(null);
  const [newAppOpen, setNewAppOpen] = useState(false);
  const [decisionOpen, setDecisionOpen] = useState(false);
  const [guidedDemoOpen, setGuidedDemoOpen] = useState(false);
  const [llmModalOpen, setLlmModalOpen] = useState(false);
  const [llmConfig, setLlmConfig] = useState<LLMConfigPublic | null>(null);
  const [insightsSubTab, setInsightsSubTab] = useState<'metrics' | 'simulator' | 'model'>('metrics');
  const [portalDemoCue, setPortalDemoCue] = useState<{
    id: number;
    action: 'guardrail_probe' | 'precheck_bilingual';
  } | null>(null);
  const [demoExpandBrief, setDemoExpandBrief] = useState(false);
  const [insightsRefreshKey, setInsightsRefreshKey] = useState(0);
  const [demoAlphaOverride, setDemoAlphaOverride] = useState<number | null>(null);

  // === Ownership Forensics State ===
  const [cases, setCases] = useState<CaseDetail[]>(() => getInitialShowcaseCases());
  const [activeCaseId, setActiveCaseId] = useState<string>('MERIDIAN-2024-001');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [savingCase, setSavingCase] = useState(false);

  const [activePageId, setActivePageId] = useState<string>('meridian_p4');
  const [activeBBoxId, setActiveBBoxId] = useState<string | null>('bb_m_okafor_zoom');
  const [activeCropId, setActiveCropId] = useState<string | null>('crop_okafor_350');
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>('ent_elena');
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const roleRef = useRef<PersonaRole>(role);
  useEffect(() => {
    roleRef.current = role;
  }, [role]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }, []);

  const currentCase = useMemo(
    () => cases.find((c) => c.case_id === activeCaseId) ?? cases[0],
    [cases, activeCaseId]
  );

  const linkedOwnershipCase = useMemo(() => {
    if (!activeApp) return null;
    return cases.find((c) => c.case_id === activeApp.ownership_case_id) ?? null;
  }, [cases, activeApp]);

  const selectCase = useCallback(
    (caseId: string, list?: CaseDetail[]) => {
      const target = (list ?? cases).find((c) => c.case_id === caseId);
      if (!target) return;
      setActiveCaseId(caseId);
      const firstPage = target.documents[0]?.pages[0];
      setActivePageId(firstPage?.page_id ?? '');
      setActiveBBoxId(firstPage?.bboxes[0]?.bbox_id ?? null);
      setActiveCropId(target.crops[0]?.crop_id ?? null);
      setSelectedEntityId(target.ubos.find((u) => u.is_ubo)?.entity_id ?? null);
      setSelectedEdgeId(null);
    },
    [cases]
  );

  const refreshQueues = useCallback(async () => {
    setQueueLoading(true);
    try {
      const [wq, ovs, mq] = await Promise.all([
        onboardingApi.getWorkQueue().catch(() => []),
        onboardingApi.listApplications().catch(() => []),
        onboardingApi.getMonitoringQueue().catch(() => ({ items: [] })),
      ]);
      setWorkQueue(wq);
      setOverviews(ovs);
      setMonitoringQueue(mq.items ?? []);
      return { wq, ovs };
    } finally {
      setQueueLoading(false);
    }
  }, []);

  const loadFullDossier = useCallback(async (applicationId: string) => {
    const app = await onboardingApi.getApplication(applicationId);
    setActiveAppId(app.application_id);
    setActiveApp(app);

    if (app.policy === 'corporate_cdd_v2') {
      const [assur, parties, mon, inv, portal] = await Promise.all([
        onboardingApi.getAssurance(applicationId).catch(() => null),
        onboardingApi.getPartyIdentities(applicationId).catch(() => null),
        onboardingApi.getMonitoring(applicationId).catch(() => null),
        onboardingApi.getInvestigation(applicationId).catch(() => null),
        onboardingApi.getClientPortal(applicationId).catch(() => null),
      ]);
      setAssurance(assur);
      setPartyDetail(parties);
      setMonitoring(mon);
      setInvestigation(inv);
      setPortalDetail(portal);
      return { app, inv, assur };
    } else {
      setAssurance(null);
      setPartyDetail(null);
      setPortalDetail(null);
      const mon = await onboardingApi.getMonitoring(applicationId).catch(() => null);
      setMonitoring(mon);
      setInvestigation(null);
      return { app, inv: null, assur: null };
    }
  }, []);

  const refreshAllForActive = useCallback(
    async (targetId?: string) => {
      const id = targetId ?? activeAppId;
      const [queues, loaded] = await Promise.all([
        refreshQueues(),
        id ? loadFullDossier(id).catch(() => null) : Promise.resolve(null),
      ]);
      return { queues, loaded };
    },
    [activeAppId, loadFullDossier, refreshQueues]
  );

  // Build a proactive role-tailored Agent popup when AI finishes or role switches
  const surfaceRoleNotification = useCallback(
    (
      targetRole: PersonaRole,
      app: OnboardingApplication | null,
      inv: Investigation | null,
      wq: WorkItem[]
    ) => {
      if (targetRole === 'client') {
        setAgentNotice(null);
        return;
      }

      if (targetRole === 'senior') {
        const seniorItem = wq.find(
          (w) => w.owner === 'senior_reviewer' || w.priority === 1 || w.state === 'escalated'
        );
        if (seniorItem) {
          setAgentNotice({
            id: `senior-${seniorItem.application_id}-${seniorItem.state}`,
            applicationId: seniorItem.application_id,
            companyName: seniorItem.company_name,
            title: '待独立高级审批 / 紧急升级',
            summary:
              seniorItem.state === 'ready_for_decision'
                ? '高风险案件已完成强化尽调与 90 天复审配置，等待您以独立高级审批官身份做出终审决定。'
                : '检测到已确认制裁命中或升级复核案件，须由高级合规审批官介入裁定。',
            actionLabel: '立即审阅并审批',
            urgent: seniorItem.priority === 1,
          });
        } else {
          setAgentNotice(null);
        }
        return;
      }

      // Analyst role: surface AI handoff items from investigation
      if (app && inv && inv.handoffs.length > 0 && app.state !== 'approved' && app.state !== 'rejected') {
        const firstCheck = inv.handoffs.find((h) => VALID_CHECK_KEYS.has(h.check))?.check as
          | CheckKey
          | undefined;
        setAgentNotice({
          id: `inv-${app.application_id}-${inv.epoch}-${inv.trace.length}`,
          applicationId: app.application_id,
          companyName: app.company_name,
          title: `AI 后台核查完成 · ${inv.handoffs.length} 项待你复核`,
          summary:
            inv.state === 'ready_for_decision'
              ? '全部核验与证据已齐备，可提交人工审批。'
              : '后台 AI 助手已完成材料初审与自动补件跟进，以下事项须你人工介入裁定：',
          targetCheck: firstCheck,
          actionLabel: '立即前往处理',
          items: inv.handoffs.map((h) => ({ check: h.check, question: h.question })),
        });
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
    };
  }, []);

  const pollInvestigationUntilSettled = useCallback(
    (applicationId: string, notifyOnFinish = true) => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
      setInvestigationPolling(true);
      const tick = async () => {
        const inv = await onboardingApi.getInvestigation(applicationId);
        if (inv) setInvestigation(inv);
        if (inv && (inv.state === 'queued' || inv.state === 'running')) {
          pollTimerRef.current = window.setTimeout(() => void tick(), 1100);
        } else {
          setInvestigationPolling(false);
          const { queues, loaded } = await refreshAllForActive(applicationId);
          if (notifyOnFinish && roleRef.current !== 'client') {
            surfaceRoleNotification(
              roleRef.current,
              loaded?.app ?? null,
              loaded?.inv ?? inv,
              queues.wq
            );
          }
        }
      };
      pollTimerRef.current = window.setTimeout(() => void tick(), 900);
    },
    [refreshAllForActive, surfaceRoleNotification]
  );

  const handleWriteError = useCallback(
    async (err: unknown) => {
      if (err instanceof ApiError && err.status === 409) {
        setConflictNotice(
          `服务端拦截 / 版本冲突 (HTTP 409)：${err.message}。已自动刷新最新案件状态，请核对后再试。`
        );
        await refreshAllForActive().catch(() => undefined);
        throw err;
      }
      throw err;
    },
    [refreshAllForActive]
  );

  const refreshBackend = useCallback(async () => {
    const h = await apiClient.checkHealth();
    setHealth(h);
    if (h) {
      const [remoteCases, queues, llmCfg] = await Promise.all([
        apiClient.listCases().catch(() => []),
        refreshQueues(),
        onboardingApi.getLlmConfig().catch(() => null),
      ]);
      if (llmCfg) setLlmConfig(llmCfg);
      const defaultAppId =
        queues.ovs.find((o) => o.application_id === 'KYB-MERIDIAN-CDD')?.application_id ??
        queues.ovs[0]?.application_id;
      if (defaultAppId) {
        const loaded = await loadFullDossier(defaultAppId).catch(() => null);
        if (loaded) {
          surfaceRoleNotification(roleRef.current, loaded.app, loaded.inv, queues.wq);
        }
      }
      if (remoteCases.length > 0) {
        const details = await Promise.all(
          remoteCases.map((item) => apiClient.getCase(item.case_id))
        );
        if (details.length > 0) {
          setCases(details);
          selectCase(details[0].case_id, details);
        }
      }
    }
  }, [loadFullDossier, refreshQueues, selectCase, surfaceRoleNotification]);

  useEffect(() => {
    void refreshBackend();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSwitchRole = useCallback(
    (nextRole: PersonaRole) => {
      setRole(nextRole);
      setConflictNotice(null);
      if (nextRole === 'client') {
        setAgentNotice(null);
        if (activeAppId) {
          void loadFullDossier(activeAppId).catch(() => undefined);
        }
        return;
      }
      // Returning to reviewer workspace: refresh and surface role-relevant Agent tasks
      void refreshAllForActive(activeAppId).then(({ queues, loaded }) => {
        surfaceRoleNotification(
          nextRole,
          loaded?.app ?? activeApp,
          loaded?.inv ?? investigation,
          queues.wq
        );
      });
    },
    [activeApp, activeAppId, investigation, loadFullDossier, refreshAllForActive, surfaceRoleNotification]
  );

  const handleOpenApplication = useCallback(
    (applicationId: string, checkKey?: CheckKey) => {
      setInitialCheck(checkKey ?? null);
      setConflictNotice(null);
      setSection('dossier');
      void loadFullDossier(applicationId).catch(() => undefined);
    },
    [loadFullDossier]
  );

  const handleOpenClientPortalFor = useCallback(
    (applicationId: string) => {
      setActiveAppId(applicationId);
      setRole('client');
      setAgentNotice(null);
      void loadFullDossier(applicationId).catch(() => undefined);
    },
    [loadFullDossier]
  );

  const handleSwitchSection = useCallback(
    (next: PrimarySection) => {
      setSection(next);
      if (next === 'queue' && health) {
        void refreshQueues().catch(() => undefined);
      } else if (next === 'dossier' && health && activeAppId) {
        void loadFullDossier(activeAppId).catch(() => undefined);
      }
    },
    [activeAppId, health, loadFullDossier, refreshQueues]
  );

  const effectiveActor = persona.actor;

  // Gentle background work-queue polling when any case has a running/queued auto-investigation
  useEffect(() => {
    const anyRunning = workQueue.some(
      (w) => w.investigation_state === 'queued' || w.investigation_state === 'running'
    );
    if (!anyRunning || !health) return;
    const t = window.setTimeout(() => {
      void refreshQueues();
    }, 3000);
    return () => window.clearTimeout(t);
  }, [workQueue, health, refreshQueues]);

  // === Corporate CDD Write Handlers ===
  const handleCreateApplication = useCallback(
    async (payload: IntakePayload) => {
      const created = await onboardingApi.createApplication(payload);
      setConflictNotice(null);
      await refreshQueues();
      await loadFullDossier(created.application_id);
      setSection('dossier');
      showToast(`已创建九项尽调申请 ${created.application_id}，后台 AI 已自动开始初审…`);
      // v2.1 backend automatically queues a persistent investigation on create; poll until settled!
      pollInvestigationUntilSettled(created.application_id, true);
    },
    [loadFullDossier, pollInvestigationUntilSettled, refreshQueues, showToast]
  );

  const handleStartInvestigation = useCallback(
    async (mode: InvestigationMode) => {
      if (!activeApp) return;
      const started = await onboardingApi.startInvestigation(activeApp.application_id, {
        mode,
        actor: effectiveActor,
      });
      setInvestigation(started);
      showToast(`已启动 AI 尽调助手 (${mode})…`);
      pollInvestigationUntilSettled(activeApp.application_id, true);
    },
    [activeApp, effectiveActor, pollInvestigationUntilSettled, showToast]
  );

  const handleCreateRequest = useCallback(
    async (kind: RequestableDocumentKind, note: string) => {
      if (!activeApp) return;
      try {
        await onboardingApi.createRequest(activeApp.application_id, {
          expected_version: activeApp.version,
          actor: effectiveActor,
          kind,
          note,
        });
        await refreshAllForActive(activeApp.application_id);
        showToast('已生成站内补件单，已同步至「客户补件端」门户。');
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  const handleUploadDocument = useCallback(
    async (
      file: File,
      kind: DocumentKind,
      requestId?: string | null,
      overrideActor?: string
    ): Promise<OnboardingDocument | null> => {
      if (!activeApp) return null;
      try {
        const updated = await onboardingApi.uploadDocument(activeApp.application_id, {
          file,
          kind,
          actor: overrideActor ?? effectiveActor,
          expected_version: activeApp.version,
          request_id: requestId ?? null,
        });
        const newlyAdded = updated.documents[updated.documents.length - 1] ?? null;
        await refreshAllForActive(updated.application_id);
        showToast(`已归档原件 ${file.name} (v${updated.version})`);
        return newlyAdded;
      } catch (err) {
        await handleWriteError(err);
        return null;
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  // Client self-service submission: uses dedicated v2.1 sanitized /client-portal/submissions endpoint
  // (gracefully falls back to /documents if older server is running). Backend auto-wakes investigation!
  const handleClientPortalSubmit = useCallback(
    async (file: File, kind: RequestableDocumentKind, requestId?: string | null) => {
      const targetId = portalDetail?.application_id ?? activeApp?.application_id;
      const expectedVersion = portalDetail?.version ?? activeApp?.version;
      if (!targetId || !expectedVersion) return;

      try {
        const updatedPortal = await onboardingApi.submitClientPortalDocument(targetId, {
          file,
          kind,
          expected_version: expectedVersion,
          request_id: requestId ?? null,
          auto_investigate: true,
        });
        setPortalDetail(updatedPortal);
        await refreshAllForActive(targetId);
        pollInvestigationUntilSettled(targetId, false);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          const fresh = await onboardingApi.getClientPortal(targetId);
          if (fresh) setPortalDetail(fresh);
          throw new Error('案件版本已更新，已自动刷新最新状态，请重新提交。');
        }
        if (err instanceof ApiError && err.status === 404 && activeApp) {
          await handleUploadDocument(file, kind, requestId, `client:${activeApp.company_id}`);
          return;
        }
        throw err;
      }
    },
    [activeApp, handleUploadDocument, pollInvestigationUntilSettled, portalDetail, refreshAllForActive]
  );

  const handleClientPortalSample = useCallback(
    async (sample: 'procurement-only.txt' | 'valid.txt', requestId?: string | null) => {
      const file = await onboardingApi.fetchExampleAsFile(sample);
      await handleClientPortalSubmit(file, 'authorization_letter', requestId);
    },
    [handleClientPortalSubmit]
  );

  const handleUploadSample = useCallback(
    async (sample: 'procurement-only.txt' | 'valid.txt', requestId?: string | null) => {
      const file = await onboardingApi.fetchExampleAsFile(sample);
      await handleUploadDocument(file, 'authorization_letter', requestId);
    },
    [handleUploadDocument]
  );

  const handleAttest = useCallback(
    async (
      kind: AttestKind,
      documentId: string,
      outcome: 'confirmed' | 'inconclusive',
      note: string
    ) => {
      if (!activeApp) return;
      try {
        await onboardingApi.attestCheck(activeApp.application_id, {
          expected_version: activeApp.version,
          actor: effectiveActor,
          kind,
          document_id: documentId,
          outcome,
          note,
        });
        await refreshAllForActive(activeApp.application_id);
        showToast('已保存人工核对结论。');
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  const handleSubmitTranscription = useCallback(
    async (payload: Omit<VisualTranscriptionPayload, 'expected_version' | 'actor'>) => {
      if (!activeApp) return;
      try {
        await onboardingApi.submitTranscription(activeApp.application_id, {
          ...payload,
          expected_version: activeApp.version,
          actor: effectiveActor,
        });
        await refreshAllForActive(activeApp.application_id);
        showToast(`已提交第 ${payload.page_number} 页人工转录并重跑规则。`);
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  const handleDecide = useCallback(
    async (params: {
      action: DecisionAction;
      note: string;
      review_tier: ReviewTier;
      signer: string;
    }) => {
      if (!activeApp) return;
      try {
        const updated = await onboardingApi.submitDecision(activeApp.application_id, {
          expected_version: activeApp.version,
          actor: params.signer,
          action: params.action,
          review_tier: params.review_tier,
          note: params.note,
          ownership_fingerprint: activeApp.ownership_fingerprint,
        });
        await refreshAllForActive(updated.application_id);
        setAgentNotice(null);
        showToast(`已记录人工审批决定：${params.action.toUpperCase()} (v${updated.version})`);
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, handleWriteError, refreshAllForActive, showToast]
  );

  const handleLookupLei = useCallback(
    async (payload: Omit<RegistryLookupPayload, 'expected_version' | 'actor'>) => {
      if (!activeApp) return;
      try {
        await onboardingApi.lookupRegistry(activeApp.application_id, {
          ...payload,
          expected_version: activeApp.version,
          actor: effectiveActor,
        });
        await refreshAllForActive(activeApp.application_id);
        showToast('已完成 GLEIF LEI 公开查册。');
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  const handleSubmitRegisterReview = useCallback(
    async (payload: Omit<RegistryReviewPayload, 'expected_version' | 'actor'>) => {
      if (!activeApp) return;
      try {
        await onboardingApi.submitRegistryReview(activeApp.application_id, {
          ...payload,
          expected_version: activeApp.version,
          actor: effectiveActor,
        });
        await refreshAllForActive(activeApp.application_id);
        showToast('已保存人工官方工商查册记录。');
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  const handleRefreshOfac = useCallback(async () => {
    const prov = await onboardingApi.refreshOfacSdn();
    await refreshAllForActive();
    showToast(`已刷新本地 OFAC SDN 名单 (${prov.record_count ?? '最新'} 条)`);
  }, [refreshAllForActive, showToast]);

  const handleRunScreening = useCallback(
    async (note: string) => {
      if (!activeApp) return;
      try {
        await onboardingApi.runScreening(activeApp.application_id, {
          expected_version: activeApp.version,
          actor: effectiveActor,
          note,
        });
        await refreshAllForActive(activeApp.application_id);
        showToast('已完成全量主体本地制裁名单筛查。');
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  const handleSubmitDisposition = useCallback(
    async (payload: Omit<DispositionPayload, 'expected_version' | 'actor'>) => {
      if (!activeApp) return;
      try {
        await onboardingApi.submitDisposition(activeApp.application_id, {
          ...payload,
          expected_version: activeApp.version,
          actor: effectiveActor,
        });
        await refreshAllForActive(activeApp.application_id);
        showToast('已保存制裁名单候选处置结论。');
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  const handleSubmitRisk = useCallback(
    async (payload: Omit<RiskPayload, 'expected_version' | 'actor'>) => {
      if (!activeApp) return;
      try {
        await onboardingApi.submitRisk(activeApp.application_id, {
          ...payload,
          expected_version: activeApp.version,
          actor: effectiveActor,
        });
        await refreshAllForActive(activeApp.application_id);
        showToast('已保存客户 PEP/舆情风险评估。');
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  const handleSubmitEdd = useCallback(
    async (payload: Omit<EddPayload, 'expected_version' | 'actor'>) => {
      if (!activeApp) return;
      try {
        await onboardingApi.submitEdd(activeApp.application_id, {
          ...payload,
          expected_version: activeApp.version,
          actor: effectiveActor,
        });
        await refreshAllForActive(activeApp.application_id);
        showToast('已保存高风险强化尽调 (EDD) 结论。');
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  const handleSubmitPartyIdentity = useCallback(
    async (payload: Omit<PartyIdentityPayload, 'expected_version' | 'actor'>) => {
      if (!activeApp) return;
      try {
        await onboardingApi.submitPartyIdentity(activeApp.application_id, {
          ...payload,
          expected_version: activeApp.version,
          actor: effectiveActor,
        });
        await refreshAllForActive(activeApp.application_id);
        showToast(`已保存自然人「${payload.subject_name}」身份核验记录。`);
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  const handleSetMonitoringPolicy = useCallback(
    async (payload: Omit<MonitoringPolicyPayload, 'expected_version' | 'actor'>) => {
      if (!activeApp) return;
      try {
        await onboardingApi.setMonitoringPolicy(activeApp.application_id, {
          ...payload,
          expected_version: activeApp.version,
          actor: effectiveActor,
        });
        await refreshAllForActive(activeApp.application_id);
        showToast(`持续复审周期已更新为 ${payload.risk_tier.toUpperCase()} 档。`);
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  const handleRecordMonitoringEvent = useCallback(
    async (payload: MonitoringEventPayload) => {
      if (!activeApp) return;
      await onboardingApi.recordMonitoringEvent(activeApp.application_id, payload);
      await refreshAllForActive(activeApp.application_id);
      showToast('已录入批后变更事件并刷新案件监控状态。');
    },
    [activeApp, refreshAllForActive, showToast]
  );

  const handleSubmitMonitoringReview = useCallback(
    async (payload: Omit<MonitoringReviewPayload, 'expected_version' | 'actor'>) => {
      if (!activeApp) return;
      try {
        await onboardingApi.submitMonitoringReview(activeApp.application_id, {
          ...payload,
          expected_version: activeApp.version,
          actor: effectiveActor,
        });
        await refreshAllForActive(activeApp.application_id);
        showToast('已核销监控告警 / 定期复审事项。');
      } catch (err) {
        await handleWriteError(err);
      }
    },
    [activeApp, effectiveActor, handleWriteError, refreshAllForActive, showToast]
  );

  const handleExportFullDossier = useCallback(async () => {
    if (!activeApp) return;
    const payload = await onboardingApi.getAssuranceDossier(activeApp.application_id);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeApp.application_id}_CDD_Dossier.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`已导出完整尽调证据包 ${activeApp.application_id}_CDD_Dossier.json`);
  }, [activeApp, showToast]);

  // === Ownership Forensics Handlers ===
  const updateCurrentCase = useCallback(
    (updater: (c: CaseDetail) => CaseDetail) => {
      setCases((prev) =>
        prev.map((c) => (c.case_id === activeCaseId ? updater(c) : c))
      );
    },
    [activeCaseId]
  );

  const handleResolveHitl = useCallback(
    async (itemId: string, action: ReviewActionType, overridePct?: number) => {
      if (health) {
        setSavingCase(true);
        try {
          const updated = await apiClient.submitReview(currentCase.case_id, {
            item_id: itemId,
            action,
            override_pct: overridePct,
          });
          updateCurrentCase(() => updated);
          await refreshAllForActive().catch(() => undefined);
          showToast('股权复核结论已写入 — 必核 UBO 与受筛主体名单已同步更新。');
        } catch (err) {
          showToast(err instanceof Error ? err.message : '复核提交失败');
        } finally {
          setSavingCase(false);
        }
        return;
      }
      updateCurrentCase((c) => recomputeCasePolicy(c, c.max_mismerge_rate, c.ubo_threshold_pct));
    },
    [currentCase.case_id, health, refreshAllForActive, showToast, updateCurrentCase]
  );

  const handleResetCaseDemo = useCallback(() => {
    const fresh = getInitialShowcaseCases().find((c) => c.case_id === currentCase.case_id);
    if (fresh) {
      updateCurrentCase(() => fresh);
      showToast('已重置离线演示数据。');
    }
  }, [currentCase.case_id, showToast, updateCurrentCase]);

  const handleChangeRiskCap = useCallback(
    async (maxMismergeRate: number) => {
      updateCurrentCase((c) =>
        recomputeCasePolicy(c, maxMismergeRate, c.ubo_threshold_pct, c.active_snapshot)
      );
      if (health) {
        setSavingCase(true);
        try {
          const updated = await apiClient.updateRiskPolicy(currentCase.case_id, {
            max_mismerge_rate: maxMismergeRate,
            ubo_threshold_pct: currentCase.ubo_threshold_pct,
            as_of_date: currentCase.active_snapshot,
          });
          updateCurrentCase(() => updated);
          await refreshAllForActive().catch(() => undefined);
        } finally {
          setSavingCase(false);
        }
      }
    },
    [
      currentCase.active_snapshot,
      currentCase.case_id,
      currentCase.ubo_threshold_pct,
      health,
      refreshAllForActive,
      updateCurrentCase,
    ]
  );

  const handleChangeUboThreshold = useCallback(
    (thresholdPct: number) => {
      updateCurrentCase((c) =>
        recomputeCasePolicy(c, c.max_mismerge_rate, thresholdPct, c.active_snapshot)
      );
      if (health) {
        void apiClient
          .updateRiskPolicy(currentCase.case_id, {
            max_mismerge_rate: currentCase.max_mismerge_rate,
            ubo_threshold_pct: thresholdPct,
            as_of_date: currentCase.active_snapshot,
          })
          .then((updated) => {
            updateCurrentCase(() => updated);
            return refreshAllForActive();
          })
          .catch(() => undefined);
      }
      showToast(`UBO 识别阈值已调整为 ≥ ${thresholdPct}%`);
    },
    [
      currentCase.active_snapshot,
      currentCase.case_id,
      currentCase.max_mismerge_rate,
      health,
      refreshAllForActive,
      showToast,
      updateCurrentCase,
    ]
  );

  const handleChangeSnapshot = useCallback(
    (snapshot: string) => {
      updateCurrentCase((c) =>
        recomputeCasePolicy(c, c.max_mismerge_rate, c.ubo_threshold_pct, snapshot)
      );
      if (health) {
        void apiClient
          .updateRiskPolicy(currentCase.case_id, {
            max_mismerge_rate: currentCase.max_mismerge_rate,
            ubo_threshold_pct: currentCase.ubo_threshold_pct,
            as_of_date: snapshot,
          })
          .then((updated) => {
            updateCurrentCase(() => updated);
            return refreshAllForActive();
          })
          .catch(() => undefined);
      }
      showToast(`股权快照已切换至 ${snapshot}`);
    },
    [
      currentCase.case_id,
      currentCase.max_mismerge_rate,
      currentCase.ubo_threshold_pct,
      health,
      refreshAllForActive,
      showToast,
      updateCurrentCase,
    ]
  );

  const handleSelectBBox = useCallback(
    (bbox: EvidenceBBox) => {
      setActiveBBoxId(bbox.bbox_id);
      if (bbox.linked_edge_ids.length > 0) {
        const edgeId = bbox.linked_edge_ids[0];
        setSelectedEdgeId(edgeId);
        const edge = currentCase.edges.find((e) => e.edge_id === edgeId);
        if (edge) setSelectedEntityId(edge.source_id);
      }
    },
    [currentCase.edges]
  );

  const handleSelectEdge = useCallback((edge: OwnershipEdge) => {
    setSelectedEdgeId(edge.edge_id);
    setSelectedEntityId(null);
    const ref = edge.evidence_refs[0];
    if (ref) {
      setActivePageId(ref.page_id);
      setActiveBBoxId(ref.bbox_id);
    }
  }, []);

  const handleJumpToEvidence = useCallback(
    (pageId: string, bboxId?: string, cropId?: string) => {
      setActivePageId(pageId);
      if (bboxId) setActiveBBoxId(bboxId);
      if (cropId) setActiveCropId(cropId);
    },
    []
  );

  const handleExportAuditDossier = useCallback(async () => {
    const payload = health
      ? await apiClient.getAuditDossier(currentCase.case_id).catch(() => currentCase)
      : currentCase;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentCase.case_id}_Ownership_Audit.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`已导出股权审计包 ${currentCase.case_id}_Ownership_Audit.json`);
  }, [currentCase, health, showToast]);

  return (
    <div className="h-screen flex flex-col dossier-canvas text-[#0B1220] overflow-hidden">
      {/* === 华尔街深海蓝顶栏（2 级纯业务主视角 + 3 角色切换器 + 后台 AI 状态） === */}
      <header className="h-[54px] bg-[#0B1220] text-[#F8F6F1] px-6 flex items-center justify-between gap-4 shrink-0 border-b border-[#1E293B]">
        <div className="flex items-center gap-6 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (role === 'client') setRole('analyst');
              handleSwitchSection('queue');
            }}
            className="flex items-baseline gap-2.5 shrink-0 cursor-pointer"
          >
            <span className="font-editorial text-[21px] font-semibold tracking-tight text-white">
              VeriUBO
            </span>
            <span className="font-mono text-[10px] tracking-[0.14em] text-[#C59B43]">
              {role === 'client' ? '企业客户门户' : '企业尽调 KYB'}
            </span>
          </button>

          <div className="h-4 w-px bg-white/15 hidden sm:block" />

          {role !== 'client' ? (
            <nav className="flex items-center gap-6 h-[54px]">
              {(
                [
                  {
                    id: 'queue',
                    label: workQueue.length > 0 ? `工作队列 (${workQueue.length})` : '工作队列',
                  },
                  { id: 'dossier', label: '案件尽调卷宗' },
                  { id: 'insights', label: '产品价值与迭代看板' },
                ] as { id: 'queue' | 'dossier' | 'insights'; label: string }[]
              ).map((item) => {
                const active =
                  section === item.id || (item.id === 'dossier' && section === 'ownership');
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSwitchSection(item.id)}
                    className={`h-full text-xs font-medium tracking-wide border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'border-[#C59B43] text-white'
                        : 'border-transparent text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          ) : (
            <span className="text-xs text-slate-300 hidden md:inline">
              企业开户材料自助提交（内部合规审核视角已隔离）
            </span>
          )}
        </div>

        {/* 右侧：一键自助演示 + 后台 AI 实时运行指示 + 3 角色切换器 + 后端状态 */}
        <div className="flex items-center gap-3 shrink-0">
          {health && (
            <button
              type="button"
              onClick={() => setLlmModalOpen(true)}
              className={`px-2.5 py-1 rounded-[3px] border text-[11px] font-mono inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                llmConfig?.configured
                  ? 'border-emerald-400/50 bg-emerald-950/50 text-emerald-200 hover:bg-emerald-900/60'
                  : 'border-white/20 bg-[#162033] text-slate-200 hover:border-[#C59B43]/60'
              }`}
              title="配置 Agent 1 & Agent 2 的真实 LLM 接口（支持 OpenAI / DeepSeek / 通义千问 / Gemini / Ollama）"
            >
              <Cpu className="w-3 h-3 text-[#C59B43]" />
              <span className="hidden lg:inline">
                {llmConfig?.configured ? `LLM · ${llmConfig.model}` : '配置 LLM'}
              </span>
            </button>
          )}

          {health && (
            <button
              type="button"
              onClick={() => setGuidedDemoOpen(true)}
              className="px-3 py-1 rounded-[3px] bg-[#C59B43] hover:bg-[#D7AE57] text-[#0B1220] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
              title="一键演练 5 步全链路业务闭环与 Before & After 价值对照"
            >
              <Play className="w-3 h-3 fill-current" />
              全链路演示
            </button>
          )}

          {investigationPolling && role !== 'client' && (
            <span className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] bg-[#162033] border border-[#C59B43]/40 text-[11px] text-[#E6C57A]">
              <Loader2 className="w-3 h-3 animate-spin" />
              AI 后台核查中…
            </span>
          )}

          {role !== 'client' && section === 'dossier' && health && (
            <button
              type="button"
              onClick={() => setNewAppOpen(true)}
              className="hidden md:inline-flex px-2.5 py-1 rounded-[3px] border border-[#C59B43]/60 text-[#E6C57A] hover:bg-[#C59B43]/15 text-xs font-medium items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              新建
            </button>
          )}

          {/* 3 角色机构切换器（演示身份切换：经办分析员 / 独立高级审批官 / 客户补件端） */}
          <div
            className="inline-flex items-center rounded-[3px] bg-[#162033] border border-white/15 p-0.5 text-[11px]"
            title="本地演示角色切换（正式生产由企业 SSO/RBAC 自动识别）"
          >
            {PERSONA_LIST.map((p) => {
              const active = role === p.role;
              return (
                <button
                  key={p.role}
                  type="button"
                  onClick={() => handleSwitchRole(p.role)}
                  className={`px-2.5 py-1 rounded-[2px] cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#C59B43] text-[#0B1220] font-semibold'
                      : 'bg-transparent text-slate-300 hover:text-white font-medium'
                  }`}
                >
                  {p.shortLabel}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => void refreshBackend()}
            className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-300 hover:text-white cursor-pointer"
            title={health?.gpu_name ? `后端已就绪 · ${health.gpu_name}` : '点击重试连接本机服务'}
          >
            <span
              className={`w-2 h-2 rounded-full ${health ? 'bg-emerald-400' : 'bg-amber-400'}`}
            />
            <span className="hidden sm:inline">{health ? '在线' : '离线'}</span>
          </button>
        </div>
      </header>

      {/* === 角色 3：企业客户自助补件门户（严格隔离内部风控信息） === */}
      {role === 'client' ? (
        <main className="flex-1 overflow-y-auto">
          <ClientPortalView
            overviews={overviews}
            activeApp={activeApp}
            portalDetail={portalDetail}
            demoCue={portalDemoCue}
            onSelectApplication={(id) => {
              setActiveAppId(id);
              void loadFullDossier(id).catch(() => undefined);
            }}
            onSubmitClientFile={handleClientPortalSubmit}
            onSubmitClientSample={handleClientPortalSample}
            onSwitchBackToReviewer={() => handleSwitchRole('analyst')}
          />
        </main>
      ) : (
        <>
          {/* === 视图 1：工作队列首页 === */}
          {section === 'queue' && (
            <main className="flex-1 overflow-y-auto">
              {health ? (
                <WorkQueueView
                  persona={persona}
                  workQueue={workQueue}
                  overviews={overviews}
                  monitoringItems={monitoringQueue}
                  loading={queueLoading}
                  onRefresh={async () => {
                    await refreshQueues();
                  }}
                  onOpenApplication={handleOpenApplication}
                  onOpenClientPortal={handleOpenClientPortalFor}
                  onOpenNewApplication={() => setNewAppOpen(true)}
                />
              ) : (
                <div className="max-w-lg mx-auto my-20 dossier-sheet rounded-[4px] p-8 text-center space-y-3">
                  <h2 className="font-editorial text-xl font-semibold text-[#0B1220]">
                    等待连接本机企业尽调服务
                  </h2>
                  <p className="text-xs text-[#524E46] leading-relaxed">
                    请确认 FastAPI 服务已运行在 <code className="font-mono">http://127.0.0.1:8000</code>，以加载实时工作队列与九项企业尽调卷宗。
                  </p>
                  <div className="flex justify-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => void refreshBackend()}
                      className="px-4 py-2 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold cursor-pointer"
                    >
                      重新连接
                    </button>
                    <button
                      type="button"
                      onClick={() => setSection('ownership')}
                      className="px-4 py-2 rounded-[3px] border border-[#D4CCB8] bg-white text-[#0B1220] text-xs font-semibold cursor-pointer"
                    >
                      离线预览股权取证视图
                    </button>
                  </div>
                </div>
              )}
            </main>
          )}

          {/* === 视图 2：完整九项企业尽调卷宗 === */}
          {section === 'dossier' && (
            <main className="flex-1 overflow-hidden">
              {activeApp ? (
                <KYBOnboardingView
                  app={activeApp}
                  linkedCase={linkedOwnershipCase}
                  assurance={assurance}
                  partyDetail={partyDetail}
                  monitoring={monitoring}
                  investigation={investigation}
                  investigationPolling={investigationPolling}
                  initialCheck={initialCheck}
                  demoExpandBrief={demoExpandBrief}
                  actor={effectiveActor}
                  conflictNotice={conflictNotice}
                  onBackToQueue={() => handleSwitchSection('queue')}
                  onDismissConflict={() => setConflictNotice(null)}
                  onRefresh={async () => {
                    await refreshAllForActive(activeApp.application_id);
                  }}
                  onExportDossier={handleExportFullDossier}
                  onOpenDecisionModal={() => setDecisionOpen(true)}
                  onOpenOwnershipWorkbench={(caseId) => {
                    selectCase(caseId);
                    setSection('ownership');
                  }}
                  onStartInvestigation={handleStartInvestigation}
                  onCreateRequest={handleCreateRequest}
                  onUploadDocument={handleUploadDocument}
                  onUploadSample={handleUploadSample}
                  onAttest={handleAttest}
                  onSubmitTranscription={handleSubmitTranscription}
                  onLookupLei={handleLookupLei}
                  onSubmitRegisterReview={handleSubmitRegisterReview}
                  onRefreshOfac={handleRefreshOfac}
                  onRunScreening={handleRunScreening}
                  onSubmitDisposition={handleSubmitDisposition}
                  onSubmitRisk={handleSubmitRisk}
                  onSubmitEdd={handleSubmitEdd}
                  onSubmitPartyIdentity={handleSubmitPartyIdentity}
                  onSetMonitoringPolicy={handleSetMonitoringPolicy}
                  onRecordMonitoringEvent={handleRecordMonitoringEvent}
                  onSubmitMonitoringReview={handleSubmitMonitoringReview}
                />
              ) : (
                <div className="max-w-lg mx-auto my-20 dossier-sheet rounded-[4px] p-8 text-center space-y-3">
                  <div className="text-sm font-semibold text-[#0B1220]">正在加载尽调卷宗…</div>
                  <button
                    type="button"
                    onClick={() => handleSwitchSection('queue')}
                    className="px-4 py-2 rounded-[3px] border border-[#D4CCB8] text-xs font-medium cursor-pointer"
                  >
                    返回工作队列
                  </button>
                </div>
              )}
            </main>
          )}

          {/* === 视图 3：案中全屏多模态股权取证下钻视图 === */}
          {section === 'ownership' && (
            <div className="flex-1 flex flex-col overflow-hidden bg-white">
              <div className="h-[46px] px-5 bg-[#FAF8F3] border-b border-[#DDD6C8] flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  {activeApp && (
                    <button
                      type="button"
                      onClick={() => {
                        setInitialCheck('ownership');
                        handleSwitchSection('dossier');
                      }}
                      className="px-3 py-1 rounded-[3px] border border-[#0B1220] bg-white hover:bg-[#0B1220] hover:text-white text-xs font-semibold text-[#0B1220] inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      完成并返回卷宗 05 · 股权穿透
                    </button>
                  )}
                  <span className="hidden xl:inline text-[11px] text-[#6B665C] shrink-0">
                    全屏多模态股权取证视图
                  </span>
                  <div className="flex items-center gap-1.5 overflow-x-auto">
                    {cases.map((c) => {
                      const selected = c.case_id === currentCase.case_id;
                      return (
                        <button
                          key={c.case_id}
                          type="button"
                          onClick={() => selectCase(c.case_id)}
                          className={`px-2.5 py-1 rounded-[3px] font-mono text-[11px] transition-colors shrink-0 cursor-pointer ${
                            selected
                              ? 'bg-[#0B1220] text-white font-semibold'
                              : 'text-[#524E46] hover:bg-[#EAE4D7]'
                          }`}
                        >
                          {c.case_id}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setUploadOpen(true)}
                    className="px-3 py-1 rounded-[3px] border border-[#D4CCB8] bg-white hover:bg-[#F2EDE2] text-xs font-medium text-[#0B1220] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileUp className="w-3.5 h-3.5" />
                    上传股权扫描包
                  </button>
                  <button
                    type="button"
                    onClick={handleExportAuditDossier}
                    className="px-3 py-1 rounded-[3px] bg-[#0B1220] hover:bg-[#1C2840] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    导出股权审计包
                  </button>
                </div>
              </div>

              <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
                <div className="lg:col-span-4 h-full overflow-hidden">
                  <EvidenceViewer
                    isLive={Boolean(health)}
                    caseData={currentCase}
                    activePageId={activePageId}
                    activeBBoxId={activeBBoxId}
                    activeCropId={activeCropId}
                    onSelectPage={setActivePageId}
                    onSelectBBox={handleSelectBBox}
                    onSelectCrop={setActiveCropId}
                  />
                </div>
                <div className="lg:col-span-5 h-full overflow-hidden">
                  <OwnershipGraph
                    isLive={Boolean(health)}
                    saving={savingCase}
                    caseData={currentCase}
                    selectedEntityId={selectedEntityId}
                    selectedEdgeId={selectedEdgeId}
                    onSelectEntity={setSelectedEntityId}
                    onSelectEdge={handleSelectEdge}
                    onChangeSnapshot={handleChangeSnapshot}
                    onChangeUboThreshold={handleChangeUboThreshold}
                    onJumpToEvidence={(pid, bid) => handleJumpToEvidence(pid, bid)}
                  />
                </div>
                <div className="lg:col-span-3 h-full overflow-hidden">
                  <RightInspector
                    caseData={currentCase}
                    saving={savingCase}
                    onResolveHitl={handleResolveHitl}
                    onResetCaseDemo={health ? undefined : handleResetCaseDemo}
                    onJumpToEvidence={handleJumpToEvidence}
                    onChangeRiskCap={handleChangeRiskCap}
                  />
                </div>
              </div>
            </div>
          )}

          {/* === 视图 4：AIPM 产品价值、双指标飞轮与政策 ROI 仿真看板 === */}
          {section === 'insights' && (
            <main className="flex-1 overflow-y-auto">
              <ProductInsightsView
                evalSummary={SHOWCASE_EVAL_SUMMARY}
                initialSubTab={insightsSubTab}
                refreshKey={insightsRefreshKey}
                demoAlphaOverride={demoAlphaOverride}
              />
            </main>
          )}
        </>
      )}

      {/* === 7 步一键自助演示导览条（真实调用后端 API + 联动主画面） === */}
      <GuidedDemoPlayer
        isOpen={guidedDemoOpen}
        activeApp={activeApp}
        actor={effectiveActor}
        onClose={() => {
          setGuidedDemoOpen(false);
          setDemoAlphaOverride(null);
          setDemoExpandBrief(false);
        }}
        onSwitchRole={handleSwitchRole}
        onSwitchSection={handleSwitchSection}
        onOpenApplication={handleOpenApplication}
        onSelectInsightsTab={setInsightsSubTab}
        onTriggerPortalCue={(action) => setPortalDemoCue({ id: Date.now(), action })}
        onSetBriefExpanded={setDemoExpandBrief}
        onBumpInsightsRefresh={() => setInsightsRefreshKey((k) => k + 1)}
        onSetDemoAlpha={setDemoAlphaOverride}
        onRefreshActive={async () => {
          await refreshAllForActive(activeApp?.application_id ?? 'KYB-MERIDIAN-CDD');
        }}
      />

      {/* === 后台 AI Agent 主动待办推送弹窗 === */}
      {role !== 'client' && (
        <AgentNotificationToast
          notification={agentNotice}
          persona={persona}
          onDismiss={() => setAgentNotice(null)}
          onAction={(item) => {
            setAgentNotice(null);
            handleOpenApplication(item.applicationId, item.targetCheck);
          }}
        />
      )}

      {/* === 全局弹窗 === */}
      <LLMSettingsModal
        isOpen={llmModalOpen}
        onClose={() => setLlmModalOpen(false)}
        onUpdated={(cfg) => {
          setLlmConfig(cfg);
          showToast(
            cfg.configured
              ? `已启用实时 LLM 引擎 (${cfg.model})，Agent 1 & Agent 2 将走真实模型推理 + 硬护栏校验。`
              : '已切换为确定性护栏兜底模式。'
          );
        }}
      />

      <NewApplicationModal
        isOpen={newAppOpen}
        actor={effectiveActor}
        cases={cases}
        onClose={() => setNewAppOpen(false)}
        onSubmit={handleCreateApplication}
      />

      {activeApp && (
        <DecisionModal
          isOpen={decisionOpen}
          app={activeApp}
          assurance={assurance}
          investigation={investigation}
          actor={effectiveActor}
          defaultTier={persona.reviewTier}
          onClose={() => setDecisionOpen(false)}
          onDecide={handleDecide}
        />
      )}

      <UploadPacketModal
        isOpen={uploadOpen}
        mode={health?.mode}
        onClose={() => setUploadOpen(false)}
        onCaseCreated={async (caseId) => {
          if (health) {
            const detail = await apiClient.getCase(caseId).catch(() => null);
            if (detail) {
              setCases((prev) => [detail, ...prev.filter((c) => c.case_id !== caseId)]);
              selectCase(caseId, [detail, ...cases]);
              return;
            }
          }
          selectCase(caseId);
        }}
      />

      {toast && !agentNotice && (
        <div className="fixed bottom-5 right-6 z-50 bg-[#0B1220] text-[#F8F6F1] border border-[#C59B43]/50 px-4 py-2.5 rounded-[3px] shadow-xl text-xs font-medium flex items-center gap-2">
          <Check className="w-3.5 h-3.5 text-[#C59B43]" />
          <span>{toast}</span>
        </div>
      )}

      {toast && agentNotice && (
        <div className="fixed top-[66px] right-6 z-50 bg-[#0B1220] text-[#F8F6F1] border border-[#C59B43]/50 px-4 py-2 rounded-[3px] shadow-xl text-xs font-medium flex items-center gap-2">
          <Bot className="w-3.5 h-3.5 text-[#C59B43]" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}

export default App;
