import { API_BASE, ApiError, fetchApiJson, resolveApiUrl } from './apiClient';
import type {
  AssuranceDetail,
  AttestPayload,
  ClientPortalDetail,
  ConciergeResponse,
  DecidePayload,
  DisambiguationSummary,
  DispositionPayload,
  DocumentKind,
  EddPayload,
  ExecutiveRiskBrief,
  IntakePayload,
  Investigation,
  InvestigationMode,
  LLMConfigPublic,
  LLMConfigUpdate,
  LLMTestResponse,
  MonitoringDetail,
  MonitoringDiffCard,
  MonitoringEventPayload,
  MonitoringPolicyPayload,
  MonitoringQueue,
  MonitoringReviewPayload,
  OnboardingApplication,
  OnboardingOverview,
  PartyDetail,
  PartyIdentityPayload,
  PolicySimulationInput,
  PolicySimulationResult,
  PrecedentItem,
  ProductFeedbackPayload,
  ProductMetricsResponse,
  RegistryLookupPayload,
  RegistryReviewPayload,
  RequestableDocumentKind,
  RequestEvidencePayload,
  RiskPayload,
  ScreeningProvenance,
  TextPrecheckResponse,
  VisualTranscriptionPayload,
  WorkItem,
} from '../types/onboarding';

const enc = (id: string) => encodeURIComponent(id);

export const onboardingApi = {
  // === Work Queue & Applications ===
  async getWorkQueue(): Promise<WorkItem[]> {
    return fetchApiJson<WorkItem[]>('/onboarding/work-queue');
  },

  async listApplications(): Promise<OnboardingOverview[]> {
    return fetchApiJson<OnboardingOverview[]>('/onboarding/applications');
  },

  async getApplication(applicationId: string): Promise<OnboardingApplication> {
    return fetchApiJson<OnboardingApplication>(`/onboarding/applications/${enc(applicationId)}`);
  },

  async createApplication(payload: IntakePayload): Promise<OnboardingApplication> {
    try {
      return await fetchApiJson<OnboardingApplication>('/onboarding/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      // Graceful v2.0 compatibility: if backend hasn't enabled business_profile yet (extra_forbidden),
      // retry cleanly without business_profile so intake always succeeds.
      if (
        payload.business_profile &&
        err instanceof ApiError &&
        err.status === 422 &&
        err.message.includes('business_profile')
      ) {
        const { business_profile: _omit, ...v20Payload } = payload;
        return fetchApiJson<OnboardingApplication>('/onboarding/applications', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(v20Payload),
        });
      }
      throw err;
    }
  },

  // === Requests, Documents, Attestations, Transcriptions, Decisions ===
  async createRequest(
    applicationId: string,
    payload: RequestEvidencePayload
  ): Promise<OnboardingApplication> {
    return fetchApiJson<OnboardingApplication>(
      `/onboarding/applications/${enc(applicationId)}/requests`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async uploadDocument(
    applicationId: string,
    params: {
      file: File;
      kind: DocumentKind;
      actor: string;
      expected_version: number;
      request_id?: string | null;
    }
  ): Promise<OnboardingApplication> {
    const fd = new FormData();
    fd.append('file', params.file);
    fd.append('kind', params.kind);
    fd.append('actor', params.actor);
    fd.append('expected_version', String(params.expected_version));
    if (params.request_id) {
      fd.append('request_id', params.request_id);
    }
    return fetchApiJson<OnboardingApplication>(
      `/onboarding/applications/${enc(applicationId)}/documents`,
      { method: 'POST', body: fd },
      15000
    );
  },

  async attestCheck(
    applicationId: string,
    payload: AttestPayload
  ): Promise<OnboardingApplication> {
    return fetchApiJson<OnboardingApplication>(
      `/onboarding/applications/${enc(applicationId)}/attestations`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async submitTranscription(
    applicationId: string,
    payload: VisualTranscriptionPayload
  ): Promise<OnboardingApplication> {
    return fetchApiJson<OnboardingApplication>(
      `/onboarding/applications/${enc(applicationId)}/authority-transcriptions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async submitDecision(
    applicationId: string,
    payload: DecidePayload
  ): Promise<OnboardingApplication> {
    return fetchApiJson<OnboardingApplication>(
      `/onboarding/applications/${enc(applicationId)}/decisions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  // === Autonomous Investigation Agent ===
  async startInvestigation(
    applicationId: string,
    payload: { mode: InvestigationMode; actor: string }
  ): Promise<Investigation> {
    return fetchApiJson<Investigation>(
      `/onboarding/applications/${enc(applicationId)}/investigation`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      12000
    );
  },

  async getInvestigation(applicationId: string, afterStep = 0): Promise<Investigation | null> {
    try {
      const qs = afterStep > 0 ? `?after_step=${afterStep}` : '';
      return await fetchApiJson<Investigation>(
        `/onboarding/applications/${enc(applicationId)}/investigation${qs}`
      );
    } catch {
      return null;
    }
  },

  // === Assurance: Registry, Sanctions, Risk, EDD, Dossier ===
  async getAssurance(applicationId: string): Promise<AssuranceDetail> {
    return fetchApiJson<AssuranceDetail>(
      `/onboarding/applications/${enc(applicationId)}/assurance`
    );
  },

  async lookupRegistry(
    applicationId: string,
    payload: RegistryLookupPayload
  ): Promise<AssuranceDetail> {
    return fetchApiJson<AssuranceDetail>(
      `/onboarding/applications/${enc(applicationId)}/assurance/registry`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      25000
    );
  },

  async submitRegistryReview(
    applicationId: string,
    payload: RegistryReviewPayload
  ): Promise<AssuranceDetail> {
    return fetchApiJson<AssuranceDetail>(
      `/onboarding/applications/${enc(applicationId)}/assurance/registry-reviews`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async refreshOfacSdn(): Promise<ScreeningProvenance> {
    return fetchApiJson<ScreeningProvenance>(
      '/onboarding/sources/ofac-sdn/refresh',
      { method: 'POST' },
      60000
    );
  },

  async runScreening(
    applicationId: string,
    payload: { expected_version: number; actor: string; note: string }
  ): Promise<AssuranceDetail> {
    return fetchApiJson<AssuranceDetail>(
      `/onboarding/applications/${enc(applicationId)}/assurance/screening`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      20000
    );
  },

  async submitDisposition(
    applicationId: string,
    payload: DispositionPayload
  ): Promise<AssuranceDetail> {
    return fetchApiJson<AssuranceDetail>(
      `/onboarding/applications/${enc(applicationId)}/assurance/dispositions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async submitRisk(
    applicationId: string,
    payload: RiskPayload
  ): Promise<AssuranceDetail> {
    return fetchApiJson<AssuranceDetail>(
      `/onboarding/applications/${enc(applicationId)}/assurance/risk`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async submitEdd(
    applicationId: string,
    payload: EddPayload
  ): Promise<AssuranceDetail> {
    return fetchApiJson<AssuranceDetail>(
      `/onboarding/applications/${enc(applicationId)}/assurance/edd`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async getAssuranceDossier(applicationId: string): Promise<Record<string, unknown>> {
    return fetchApiJson<Record<string, unknown>>(
      `/onboarding/applications/${enc(applicationId)}/assurance/dossier`,
      undefined,
      15000
    );
  },

  // === Party Identities ===
  async getPartyIdentities(applicationId: string): Promise<PartyDetail> {
    return fetchApiJson<PartyDetail>(
      `/onboarding/applications/${enc(applicationId)}/party-identities`
    );
  },

  async submitPartyIdentity(
    applicationId: string,
    payload: PartyIdentityPayload
  ): Promise<PartyDetail> {
    return fetchApiJson<PartyDetail>(
      `/onboarding/applications/${enc(applicationId)}/party-identities`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  // === Ongoing Monitoring ===
  async getMonitoring(applicationId: string): Promise<MonitoringDetail> {
    return fetchApiJson<MonitoringDetail>(
      `/onboarding/applications/${enc(applicationId)}/monitoring`
    );
  },

  async getMonitoringQueue(): Promise<MonitoringQueue> {
    return fetchApiJson<MonitoringQueue>('/onboarding/monitoring/queue');
  },

  async setMonitoringPolicy(
    applicationId: string,
    payload: MonitoringPolicyPayload
  ): Promise<MonitoringDetail> {
    return fetchApiJson<MonitoringDetail>(
      `/onboarding/applications/${enc(applicationId)}/monitoring/policy`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async recordMonitoringEvent(
    applicationId: string,
    payload: MonitoringEventPayload
  ): Promise<MonitoringDetail> {
    return fetchApiJson<MonitoringDetail>(
      `/onboarding/applications/${enc(applicationId)}/monitoring/events`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async submitMonitoringReview(
    applicationId: string,
    payload: MonitoringReviewPayload
  ): Promise<MonitoringDetail> {
    return fetchApiJson<MonitoringDetail>(
      `/onboarding/applications/${enc(applicationId)}/monitoring/reviews`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async getClientPortal(applicationId: string): Promise<ClientPortalDetail | null> {
    try {
      return await fetchApiJson<ClientPortalDetail>(
        `/onboarding/applications/${enc(applicationId)}/client-portal`
      );
    } catch {
      return null;
    }
  },

  async submitClientPortalDocument(
    applicationId: string,
    params: {
      file: File;
      kind: 'authorization_letter' | 'registry_extract' | 'identity_record' | 'purpose_statement';
      expected_version: number;
      request_id?: string | null;
      auto_investigate?: boolean;
    }
  ): Promise<ClientPortalDetail> {
    const fd = new FormData();
    fd.append('file', params.file);
    fd.append('kind', params.kind);
    fd.append('expected_version', String(params.expected_version));
    if (params.request_id) {
      fd.append('request_id', params.request_id);
    }
    if (params.auto_investigate !== undefined) {
      fd.append('auto_investigate', String(params.auto_investigate));
    }
    return fetchApiJson<ClientPortalDetail>(
      `/onboarding/applications/${enc(applicationId)}/client-portal/submissions`,
      { method: 'POST', body: fd },
      15000
    );
  },

  // === Examples & Text Previews ===
  exampleUrl(name: 'expired.txt' | 'procurement-only.txt' | 'valid.txt'): string {
    return `${API_BASE}/onboarding/examples/${enc(name)}`;
  },

  async fetchExampleAsFile(
    name: 'expired.txt' | 'procurement-only.txt' | 'valid.txt'
  ): Promise<File> {
    const res = await fetch(this.exampleUrl(name));
    if (!res.ok) throw new Error(`下载样本 ${name} 失败 (HTTP ${res.status})`);
    const text = await res.text();
    return new File([text], name, { type: 'text/plain' });
  },

  async fetchDocumentText(downloadUrl: string): Promise<string | null> {
    const url = resolveApiUrl(downloadUrl);
    if (!url) return null;
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      return await res.text();
    } catch {
      return null;
    }
  },

  // === Agent 1: Interactive Intake Concierge & Bilingual Precheck ===
  async conciergeChat(
    applicationId: string,
    payload: { message: string; document_kind?: string | null }
  ): Promise<ConciergeResponse> {
    return fetchApiJson<ConciergeResponse>(
      `/onboarding/applications/${enc(applicationId)}/client-portal/concierge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async precheckAuthorizationText(
    applicationId: string,
    payload: { text: string; filename?: string }
  ): Promise<TextPrecheckResponse> {
    return fetchApiJson<TextPrecheckResponse>(
      `/onboarding/applications/${enc(applicationId)}/client-portal/precheck-text`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  // === Agent 2: Sanctions Disambiguation & Executive Risk Brief ===
  async getDisambiguation(applicationId: string): Promise<DisambiguationSummary | null> {
    try {
      return await fetchApiJson<DisambiguationSummary>(
        `/onboarding/applications/${enc(applicationId)}/assurance/disambiguation`
      );
    } catch {
      return null;
    }
  },

  async batchExcludeSanctions(
    applicationId: string,
    payload: {
      expected_version: number;
      actor: string;
      note: string;
      document_id: string;
      items: Array<{ subject_id: string; candidate_id: string }>;
      save_as_precedent?: boolean;
    }
  ): Promise<AssuranceDetail> {
    return fetchApiJson<AssuranceDetail>(
      `/onboarding/applications/${enc(applicationId)}/assurance/dispositions/batch-exclude`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async getExecutiveBrief(applicationId: string): Promise<ExecutiveRiskBrief | null> {
    try {
      return await fetchApiJson<ExecutiveRiskBrief>(
        `/onboarding/applications/${enc(applicationId)}/investigation/executive-brief`
      );
    } catch {
      return null;
    }
  },

  // === Product Flywheel: Dual Metrics, Case Precedents, ROI Simulator & Monitoring Diff ===
  async submitFeedback(
    payload: ProductFeedbackPayload
  ): Promise<{ feedback_id: string; created_at: string; precedent: PrecedentItem | null }> {
    return fetchApiJson('/onboarding/product-insights/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async listPrecedents(params?: {
    category?: string;
    query?: string;
  }): Promise<{ total: number; items: PrecedentItem[] }> {
    const qs = new URLSearchParams();
    if (params?.category) qs.set('category', params.category);
    if (params?.query) qs.set('query', params.query);
    const tail = qs.toString() ? `?${qs.toString()}` : '';
    return fetchApiJson(`/onboarding/product-insights/precedents${tail}`);
  },

  async getProductMetrics(): Promise<ProductMetricsResponse> {
    return fetchApiJson<ProductMetricsResponse>('/onboarding/product-insights/metrics');
  },

  async simulatePolicy(payload: PolicySimulationInput): Promise<PolicySimulationResult> {
    return fetchApiJson<PolicySimulationResult>('/onboarding/product-insights/simulate-policy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async getMonitoringDiff(applicationId: string): Promise<MonitoringDiffCard | null> {
    try {
      return await fetchApiJson<MonitoringDiffCard>(
        `/onboarding/applications/${enc(applicationId)}/monitoring/diff`
      );
    } catch {
      return null;
    }
  },

  async triggerClientRefresh(
    applicationId: string,
    payload: { expected_version: number; kind: RequestableDocumentKind; actor: string; note?: string }
  ): Promise<{ application_id: string; version: number }> {
    return fetchApiJson(
      `/onboarding/applications/${enc(applicationId)}/monitoring/trigger-client-refresh`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  // === Live LLM Engine Runtime Config ===
  async getLlmConfig(): Promise<LLMConfigPublic> {
    return fetchApiJson<LLMConfigPublic>('/onboarding/llm/config');
  },

  async updateLlmConfig(payload: LLMConfigUpdate): Promise<LLMConfigPublic> {
    return fetchApiJson<LLMConfigPublic>('/onboarding/llm/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async testLlmConnection(): Promise<LLMTestResponse> {
    return fetchApiJson<LLMTestResponse>(
      '/onboarding/llm/test',
      { method: 'POST' },
      25000
    );
  },
};
