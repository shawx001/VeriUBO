/**
 * Canonical VeriUBO shared schema.
 * Mirrors contracts/openapi.yaml and Codex's Python Pydantic models 1:1.
 * All bounding boxes use normalized [x1, y1, x2, y2] in [0.0, 1.0].
 */

export type NormalizedBBox = [number, number, number, number];

export type EntityKind = 'natural_person' | 'corporate' | 'trust' | 'target';

export type EdgeStatus =
  | 'verified'
  | 'active_zoom_resolved'
  | 'needs_review'
  | 'superseded'
  | 'conflict';

export type CaseDecision = 'auto_cleared' | 'surgical_review' | 'escalated_blocked';

export type ReviewActionType =
  | 'confirm_merge'
  | 'keep_separate'
  | 'accept_reinspection'
  | 'override_value'
  | 'escalate_senior';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  mode: 'gpu_live' | 'cpu_verifier' | 'replay_demo';
  gpu_name: string | null;
  vram_gb: number | null;
  models_loaded: {
    ocr: string;
    vlm: string;
    verifier: string;
  };
  version: string;
}

export interface EvidenceBBox {
  bbox_id: string;
  doc_id: string;
  page_id: string;
  page_number: number;
  bbox: NormalizedBBox;
  label: string;
  ocr_text: string;
  ocr_confidence: number;
  status: EdgeStatus;
  linked_edge_ids: string[];
  linked_crop_id?: string;
  note?: string;
}

export interface DocumentPage {
  page_id: string;
  doc_id: string;
  page_number: number;
  total_pages_in_doc: number;
  title: string;
  filing_date: string;
  scan_quality: 'clean' | 'medium_scan' | 'degraded_scan';
  skew_deg: number;
  /** Live backend serves PNG URL; Showcase mode uses procedural SVG facsimile key */
  image_url?: string | null;
  facsimile_template_id?: string;
  bboxes: EvidenceBBox[];
}

export interface FilingDocument {
  doc_id: string;
  filename: string;
  doc_type:
    | 'articles_of_incorporation'
    | 'cap_table_schedule'
    | 'transfer_amendment'
    | 'registry_extract'
    | 'sec_13d_filing';
  filing_date: string;
  sha256_short: string;
  superseded_by?: string | null;
  pages: DocumentPage[];
}

export interface OwnershipEntity {
  entity_id: string;
  name: string;
  kind: EntityKind;
  jurisdiction?: string;
  registry_id?: string;
  is_control_prong?: boolean;
  control_role?: string;
  aliases?: string[];
  /** Optional explicit layout tier (0 = top natural person, 1 = holding/trust, 2 = intermediate, 3 = target) */
  tier: number;
}

export interface OwnershipEdge {
  edge_id: string;
  source_id: string;
  target_id: string;
  pct: number;
  share_class: string;
  effective_date: string;
  is_active: boolean;
  superseded_by_edge_id?: string | null;
  status: EdgeStatus;
  confidence: number;
  /** Conformal non-conformity / risk score in [0, 1]; lower = safer */
  risk_score: number;
  evidence_refs: {
    doc_id: string;
    page_id: string;
    page_number: number;
    bbox_id: string;
    bbox: NormalizedBBox;
    snippet: string;
  }[];
  footnote_ref?: string | null;
  is_cycle_edge?: boolean;
}

export interface CTCTokenScore {
  char: string;
  prob: number;
  alt_char?: string | null;
  alt_prob?: number | null;
}

export interface CropInspection {
  crop_id: string;
  doc_id: string;
  page_id: string;
  page_number: number;
  bbox: NormalizedBBox;
  dpi: number;
  image_url?: string | null;
  image_base64?: string | null;
  raw_ocr_text: string;
  reinspected_text: string;
  raw_confidence: number;
  reinspected_confidence: number;
  trigger_reason: string;
  ctc_tokens: CTCTokenScore[];
  resolved_delta_note: string;
}

export interface VerifierCheck {
  check_id: string;
  category:
    | 'conservation'
    | 'temporal_superseding'
    | 'entity_resolution'
    | 'cycle_leontief'
    | 'evidence_grounding'
    | 'denominator_class';
  title: string;
  status: 'pass' | 'repaired_via_zoom' | 'warning' | 'blocked';
  detail: string;
  formula?: string;
  linked_page_id?: string;
  linked_bbox_id?: string;
}

export interface AgentTraceStep {
  step_index: number;
  tool_name:
    | 'ppocr_v4_scan'
    | 'layout_table_stitch'
    | 'vlm_extract_graph'
    | 'verifier_check'
    | 'crop_and_inspect'
    | 'leontief_ubo_solve'
    | 'conformal_risk_gate';
  title: string;
  latency_ms: number;
  status: 'ok' | 'triggered_repair' | 'abstained';
  summary: string;
  payload_preview: string;
  linked_page_id?: string;
  linked_bbox_id?: string;
  linked_crop_id?: string;
}

export interface HITLReviewItem {
  item_id: string;
  kind: 'homonym_entity' | 'low_confidence_numeric' | 'denominator_ambiguity' | 'temporal_conflict';
  severity: 'critical' | 'high' | 'medium';
  title: string;
  summary: string;
  impact_note: string;
  status: 'open' | 'resolved';
  resolution_applied?: {
    action: ReviewActionType;
    label: string;
    timestamp: string;
    note?: string;
  };
  /** Entities or edges involved in this surgical triage card */
  candidate_a?: {
    entity_id: string;
    label: string;
    pct: number;
    evidence: string;
    page_id: string;
    bbox_id: string;
  };
  candidate_b?: {
    entity_id: string;
    label: string;
    pct: number;
    evidence: string;
    page_id: string;
    bbox_id: string;
  };
  linked_edge_id?: string;
  linked_crop_id?: string;
  recommended_actions: {
    action: ReviewActionType;
    label: string;
    description: string;
    variant: 'primary' | 'secondary' | 'danger';
    override_pct?: number;
  }[];
}

export interface UBOPathContribution {
  path_entity_ids: string[];
  path_labels: string[];
  edge_pcts: number[];
  effective_pct: number;
  via_cycle: boolean;
}

export interface UBOResult {
  entity_id: string;
  name: string;
  kind: EntityKind;
  direct_pct: number;
  indirect_pct: number;
  total_effective_pct: number;
  is_ubo: boolean;
  is_control_prong: boolean;
  control_role?: string;
  paths: UBOPathContribution[];
}

export interface CycleMathBreakdown {
  has_cycle: boolean;
  cycle_entities: string[];
  matrix_m_latex: string;
  inverse_entries: { from: string; to: string; multiplier: number }[];
  explanation: string;
}

export interface CaseSummary {
  case_id: string;
  target_company: string;
  jurisdiction: string;
  decision: CaseDecision;
  ubo_count: number;
  unresolved_hitl_count: number;
  document_count: number;
  risk_score: number;
  tags: string[];
}

export interface CaseDetail {
  case_id: string;
  target_company: string;
  target_entity_id: string;
  jurisdiction: string;
  filing_bundle_label: string;
  created_at: string;
  decision: CaseDecision;
  ubo_threshold_pct: number;
  max_mismerge_rate: number;
  conformal_tau: number;
  available_snapshots: string[];
  active_snapshot: string;
  tags: string[];
  documents: FilingDocument[];
  entities: OwnershipEntity[];
  edges: OwnershipEdge[];
  crops: CropInspection[];
  verifier_checks: VerifierCheck[];
  agent_trace: AgentTraceStep[];
  hitl_queue: HITLReviewItem[];
  cycle_math: CycleMathBreakdown;
  ubos: UBOResult[];
}

export interface AblationRow {
  variant_id: string;
  name: string;
  stage_tag: string;
  ownership_f1: number;
  ubo_recall: number;
  evidence_iou_acc: number;
  mismerge_rate_pct: number;
  stp_rate_at_1pct_cap: number;
  avg_latency_sec: number;
  cost_per_1k_cases_usd: number;
  data_residency: 'On-Prem 16GB' | 'Cloud API';
  is_highlight?: boolean;
}

export interface RiskCoveragePoint {
  mismerge_cap_pct: number;
  zero_shot_stp: number;
  ocr_sft_stp: number;
  zoom_verifier_stp: number;
  full_asymmetric_dpo_stp: number;
}

export interface FailureAttributionRow {
  failure_mode: string;
  zero_shot: number;
  ocr_sft: number;
  zoom_verifier: number;
  full_system: number;
}

export interface EvalSummaryResponse {
  benchmark_name: string;
  holdout_protocol: string;
  synthetic_test_cases: number;
  ood_real_cases: number;
  ood_sources: string[];
  ablation_rows: AblationRow[];
  risk_coverage_curve: RiskCoveragePoint[];
  failure_attribution: FailureAttributionRow[];
  ood_comparison: {
    split: string;
    cases: number;
    ownership_f1: number;
    ubo_recall: number;
    mismerge_rate_pct: number;
    stp_rate_pct: number;
  }[];
}
