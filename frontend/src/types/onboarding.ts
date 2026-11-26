/**
 * Exact TypeScript contract mirroring contracts/onboarding.openapi.json (v2.0.0)
 * VeriUBO Corporate Customer Due Diligence (9-check corporate_cdd_v2 + legacy v1).
 */

export type OnboardingState =
  | 'in_review'
  | 'awaiting_evidence'
  | 'ready_for_decision'
  | 'approved'
  | 'rejected'
  | 'escalated'
  | 'needs_reassessment';

export type CheckStatus = 'passed' | 'needs_review' | 'needs_evidence';

export type DocumentKind =
  | 'authorization_letter'
  | 'registry_extract'
  | 'identity_record'
  | 'purpose_statement'
  | 'risk_memo'
  | 'screening_evidence'
  | 'edd_memo'
  | 'registry_confirmation'
  | 'party_identity';

export type RequestableDocumentKind =
  | 'authorization_letter'
  | 'registry_extract'
  | 'identity_record'
  | 'purpose_statement';

export type AttestKind = 'registry_extract' | 'identity_record' | 'purpose_statement';

export type CheckKey =
  | 'registration'
  | 'external_registry'
  | 'purpose'
  | 'authority'
  | 'ownership'
  | 'identity'
  | 'sanctions'
  | 'customer_risk'
  | 'monitoring';

export type DecisionAction = 'approve' | 'reject' | 'escalate';
export type ReviewTier = 'analyst' | 'senior';
export type SourceMode = 'demo' | 'live' | 'legacy';
export type InvestigationMode = 'local_llm' | 'rules';
export type InvestigationState =
  | 'queued'
  | 'running'
  | 'awaiting_input'
  | 'ready_for_decision'
  | 'closed'
  | 'planner_unavailable'
  | 'failed';

export type MonitoringRiskTier = 'low' | 'standard' | 'high';
export type MonitoringChangeKind =
  | 'ownership_change'
  | 'registry_change'
  | 'authority_change'
  | 'screening_change';
export type MonitoringDisposition = 'confirmed_change' | 'no_material_change';

export interface Finding {
  code: string;
  field: string;
  status: CheckStatus;
  message: string;
  evidence: string;
  source: string;
}

export interface OnboardingCheck {
  status: CheckStatus;
  reason_codes: string[];
  evidence_refs?: string[];
  findings?: Finding[];
  fields?: Record<string, string>;
  snapshot?: string | null;
}

export interface OnboardingChecks {
  registration: OnboardingCheck;
  identity: OnboardingCheck;
  purpose: OnboardingCheck;
  ownership: OnboardingCheck;
  authority: OnboardingCheck;
  external_registry?: OnboardingCheck;
  sanctions?: OnboardingCheck;
  customer_risk?: OnboardingCheck;
  monitoring?: OnboardingCheck;
  [key: string]: OnboardingCheck | undefined;
}

export interface OnboardingDocument {
  document_id: string;
  kind: DocumentKind;
  filename: string;
  sha256: string;
  size: number;
  source: 'synthetic_fixture' | 'user_upload';
  received_at: string;
  download_url: string;
}

export interface EvidenceRequest {
  request_id: string;
  kind: RequestableDocumentKind;
  note: string;
  actor: string;
  status: 'open' | 'fulfilled';
  created_at: string;
  replies: string[];
  fulfilled_by?: string | null;
}

export interface OnboardingDecision {
  action: DecisionAction;
  actor: string;
  note: string;
  timestamp: string;
  application_version: number;
  ownership_fingerprint: string;
  basis: OnboardingChecks;
  review_tier?: ReviewTier | string;
  assurance_basis?: Record<string, unknown> | null;
}

export interface OnboardingEvent {
  at: string;
  actor: string;
  action: string;
  note: string;
  reference: string | null;
  assessment?: OnboardingCheck | null;
}

export interface OnboardingOverview {
  application_id: string;
  ownership_case_id: string;
  company_name: string;
  state: OnboardingState;
  version: number;
  blockers: string[];
  policy?: string;
  source_mode?: string;
}

export type MonthlyVolumeBand = 'under_100k' | '100k_1m' | '1m_10m' | 'over_10m';

export interface BusinessProfile {
  registered_address?: string | null;
  operating_address?: string | null;
  expected_countries?: string[];
  expected_monthly_volume_band?: MonthlyVolumeBand | string | null;
  primary_currencies?: string[];
}

export interface ProfileRiskSignal {
  code: 'cross_border_high_volume' | 'fatf_call_for_action' | 'fatf_increased_monitoring' | string;
  severity: 'elevated' | string;
  message: string;
}

export interface SanctionedContributor {
  subject_id: string;
  entity_id: string;
  name: string;
  effective_pct: number;
}

export interface OfacBlockedOwner {
  entity_id: string;
  name: string;
  ownership_pct: number;
  basis: 'confirmed_match' | 'ownership_rule';
}

export type OfacAggregationStatus =
  | 'evaluated'
  | 'screening_required'
  | 'ownership_unavailable'
  | 'economic_unavailable';

export interface SanctionsOwnershipAggregation {
  target_entity_id: string;
  ownership_snapshot: string;
  status: OfacAggregationStatus;
  threshold_pct: number;
  triggered: boolean;
  combined_effective_pct: number | null;
  blocked_ownership_pct: number | null;
  contributors: SanctionedContributor[];
  blocked_owners: OfacBlockedOwner[];
}

export interface PortalFinding {
  code: string;
  field: string;
  status: CheckStatus;
  message: string;
}

export interface ClientPortalSubmissionFeedback {
  filename: string;
  status: CheckStatus;
  reason_codes: string[];
  findings: PortalFinding[];
}

export interface ClientPortalOutstandingItem {
  kind: RequestableDocumentKind;
  request_id?: string | null;
  status: 'open' | 'missing' | 'needs_replacement' | string;
  instruction: string;
  last_submission_feedback?: ClientPortalSubmissionFeedback | null;
}

export interface ClientPortalSubmittedDoc {
  document_id: string;
  kind: DocumentKind;
  filename: string;
  received_at: string;
  status: 'received' | 'accepted' | 'needs_replacement' | string;
}

export interface ClientPortalDetail {
  application_id: string;
  version: number;
  company_name: string;
  company_id: string;
  representative_name: string;
  as_of: string;
  portal_status: 'action_required' | 'under_review' | 'completed' | string;
  outstanding_items: ClientPortalOutstandingItem[];
  submitted_documents: ClientPortalSubmittedDoc[];
}

export interface OnboardingApplication extends OnboardingOverview {
  company_id: string;
  registry_jurisdiction?: string | null;
  representative_name: string;
  signer_id: string;
  business_purpose: string;
  business_profile?: BusinessProfile | null;
  as_of: string;
  expected_snapshot: string;
  ownership_fingerprint: string;
  checks: OnboardingChecks;
  next_actions: string[];
  documents: OnboardingDocument[];
  requests: EvidenceRequest[];
  decisions: OnboardingDecision[];
  events: OnboardingEvent[];
}

export interface WorkItem {
  application_id: string;
  company_name: string;
  state: OnboardingState;
  priority: number;
  owner: string;
  reason: string;
  blockers: string[];
  next_actions: string[];
  source_mode: string;
  handoff_count?: number;
  investigation_state?: InvestigationState | null;
  awaiting_client?: boolean;
}

// === Investigation Agent ===
export interface ReviewItem {
  check: string;
  question: string;
  evidence_refs: string[];
}

export interface Observation {
  check: string;
  status: CheckStatus;
  reason_codes: string[];
  evidence_refs: string[];
  facts: string[];
  owner: string;
  request_note: string;
}

export interface InvestigationBrief {
  application_state: string;
  application_version: number;
  ownership_fingerprint: string;
  summary: string;
  blockers: string[];
  citations: Record<string, string[]>;
  open_request_ids: string[];
  review_items: ReviewItem[];
  human_decision?: string | null;
}

export interface InvestigationTrace {
  step: number;
  epoch: number;
  at: string;
  tool: string;
  candidates: string[];
  engine: string;
  model: string;
  explanation: string;
  latency_ms: number;
  result: Record<string, unknown>;
}

export interface Investigation {
  run_id: string;
  application_id: string;
  mode: InvestigationMode;
  state: InvestigationState;
  refresh_pending: boolean;
  pending_checks: string[];
  started_by: string;
  started_at: string;
  epoch: number;
  observations: Record<string, Observation>;
  trace: InvestigationTrace[];
  handoffs: ReviewItem[];
  brief: InvestigationBrief | null;
  error: string | null;
  metrics: Record<string, unknown>;
  automatic?: boolean;
  planner_events?: Record<string, unknown>[];
}

// === Assurance (Registry, Sanctions, Risk, EDD) ===
export interface RegistryRecord {
  lei?: string | null;
  legal_name?: string | null;
  registered_as?: string | null;
  authority_id?: string | null;
  authority?: string | null;
  jurisdiction?: string | null;
  entity_status?: string | null;
  standing?: string | null;
  registration_status?: string | null;
  corroboration_level?: string | null;
  last_update?: string | null;
  next_renewal?: string | null;
  retrieved_at?: string | null;
  evidence_url?: string | null;
  official_register_url?: string | null;
  document_id?: string | null;
  response_sha256?: string | null;
  source?: string | null;
  as_of?: string | null;
  status: CheckStatus;
  reason_codes: string[];
  actor?: string;
  note?: string;
}

export interface ScreeningSubjectRef {
  subject_id: string;
  name: string;
  role: string;
}

export interface SanctionsCandidate {
  candidate_id: string;
  listed_name: string;
  matched_name: string;
  match_type: string;
  record_type: string;
  score: number;
  birth_dates?: string[];
  countries?: string[];
  programs?: string[];
}

export interface ScreenedSubject {
  subject_id: string;
  name: string;
  role: string;
  status: 'clear' | 'needs_review' | string;
  candidates: SanctionsCandidate[];
}

export interface ScreeningProvenance {
  as_of?: string | null;
  freshness?: string | null;
  record_count?: number | null;
  retrieved_at?: string | null;
  sha256?: string | null;
  source?: string | null;
  url?: string | null;
}

export interface ScreeningResult {
  mode: string;
  status: string;
  reason?: string | null;
  provenance: ScreeningProvenance;
  subjects: ScreenedSubject[];
}

export interface SanctionsDispositionRecord {
  subject_id: string;
  candidate_id: string;
  document_id: string;
  outcome: 'false_positive' | 'confirmed_match';
  actor: string;
  note: string;
  at: string;
}

export interface RiskAssessmentRecord {
  assessment_id: string;
  tier: 'standard' | 'high';
  pep: 'clear' | 'identified' | 'unknown';
  adverse_media: 'clear' | 'identified' | 'unknown';
  elevated_exposure: boolean;
  document_id: string;
  actor: string;
  note: string;
  at: string;
  key?: string;
}

export interface EddRecord {
  document_id: string;
  source_of_funds: string;
  source_of_wealth: string;
  risk_ref: string;
  actor: string;
  note: string;
  at: string;
}

export interface AssuranceDetail {
  application_id: string;
  version: number;
  source_mode: 'demo' | 'live';
  registry: RegistryRecord;
  subjects: ScreeningSubjectRef[];
  screening: ScreeningResult | null;
  dispositions: SanctionsDispositionRecord[];
  risk: RiskAssessmentRecord | null;
  edd: EddRecord | null;
  checks: Record<string, OnboardingCheck>;
  profile_risk_signals?: ProfileRiskSignal[];
  sanctions_ownership_aggregation?: SanctionsOwnershipAggregation | null;
}

// === Party Identities ===
export interface PartyIdentityAttestation {
  actor: string;
  at: string;
  document_id: string;
  expires_on: string;
  verified_on: string;
  method: 'document_review' | 'provider_receipt' | 'in_person';
  outcome: 'verified' | 'inconclusive' | 'mismatch';
  source: string;
  note: string;
  sha256: string;
  subject_id: string;
  subject_name: string;
  superseded: boolean;
}

export interface PartySubject {
  subject_id: string;
  name: string;
  role: string;
  status: CheckStatus;
  reason_codes: string[];
  document_ids: string[];
  attestation: PartyIdentityAttestation | null;
}

export interface PartyDetail {
  application_id: string;
  version: number;
  review_day: string;
  check: OnboardingCheck;
  subjects: PartySubject[];
  unassigned_document_ids: string[];
}

// === Ongoing Monitoring ===
export interface MonitoringAlert {
  alert_id: string;
  event_key: string;
  kind: MonitoringChangeKind;
  source: string;
  note: string;
  received_at: string;
  status: 'open' | 'resolved';
}

export interface MonitoringReviewRecord {
  target_id: string;
  document_id: string;
  disposition: MonitoringDisposition;
  actor: string;
  note: string;
  reviewed_at: string;
  application_version: number;
}

export interface MonitoringDetail {
  application_id: string;
  company_name: string;
  version: number;
  risk_tier: MonitoringRiskTier;
  interval_days: number;
  next_review_on: string | null;
  periodic_target_id: string | null;
  overdue: boolean;
  blocked: boolean;
  open_count: number;
  alerts: MonitoringAlert[];
  reviews: MonitoringReviewRecord[];
}

export interface MonitoringQueue {
  items: MonitoringDetail[];
}

// === Write Payloads ===
export interface IntakePayload {
  ownership_case_id: string;
  company_id: string;
  representative_name: string;
  signer_id: string;
  business_purpose: string;
  as_of: string;
  actor: string;
  registry_jurisdiction?: string | null;
  business_profile?: BusinessProfile | null;
}

export interface RequestEvidencePayload {
  expected_version: number;
  actor: string;
  note: string;
  kind: RequestableDocumentKind;
}

export interface AttestPayload {
  expected_version: number;
  actor: string;
  note: string;
  kind: AttestKind;
  document_id: string;
  outcome: 'confirmed' | 'inconclusive';
}

export interface VisualTranscriptionPayload {
  expected_version: number;
  actor: string;
  note: string;
  document_id: string;
  page_number: number;
  company_id: string;
  signer_id: string;
  valid_from: string;
  valid_to: string;
  scope: string;
  issuer: string;
  signed: boolean;
}

export interface DecidePayload {
  expected_version: number;
  actor: string;
  note: string;
  action: DecisionAction;
  review_tier: ReviewTier;
  ownership_fingerprint: string;
}

export interface RegistryLookupPayload {
  expected_version: number;
  actor: string;
  note: string;
  lei: string;
}

export interface RegistryReviewPayload {
  expected_version: number;
  actor: string;
  note: string;
  document_id: string;
  official_register_url: string;
  authority: string;
  registered_as: string;
  legal_name: string;
  standing: 'active' | 'inactive' | 'inconclusive';
}

export interface DispositionPayload {
  expected_version: number;
  actor: string;
  note: string;
  document_id: string;
  subject_id: string;
  candidate_id: string;
  outcome: 'false_positive' | 'confirmed_match';
}

export interface RiskPayload {
  expected_version: number;
  actor: string;
  note: string;
  document_id: string;
  pep: 'clear' | 'identified' | 'unknown';
  adverse_media: 'clear' | 'identified' | 'unknown';
  elevated_exposure: boolean;
}

export interface EddPayload {
  expected_version: number;
  actor: string;
  note: string;
  document_id: string;
  source_of_funds: string;
  source_of_wealth: string;
}

export interface PartyIdentityPayload {
  expected_version: number;
  actor: string;
  note: string;
  subject_id: string;
  subject_name: string;
  document_id: string;
  verified_on: string;
  expires_on: string;
  method: 'document_review' | 'provider_receipt' | 'in_person';
  outcome: 'verified' | 'inconclusive' | 'mismatch';
  source: string;
}

export interface MonitoringPolicyPayload {
  expected_version: number;
  actor: string;
  note: string;
  risk_tier: MonitoringRiskTier;
}

export interface MonitoringEventPayload {
  event_key: string;
  kind: MonitoringChangeKind;
  source: string;
  note: string;
}

export interface MonitoringReviewPayload {
  expected_version: number;
  actor: string;
  note: string;
  target_id: string;
  document_id: string;
  disposition: MonitoringDisposition;
}
