"""Wire models shared with contracts/openapi.yaml and frontend/src/types/kyc.ts."""

from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field


class WireModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


UnitInterval = Annotated[float, Field(ge=0, le=1)]
Percentage = Annotated[float, Field(ge=0, le=100)]


def _ordered_box(box: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
    x1, y1, x2, y2 = box
    if x1 >= x2 or y1 >= y2:
        raise ValueError("bbox requires x1 < x2 and y1 < y2")
    return box


NormalizedBBox = Annotated[
    tuple[UnitInterval, UnitInterval, UnitInterval, UnitInterval], AfterValidator(_ordered_box)
]
BBox = NormalizedBBox
EntityKind = Literal["natural_person", "corporate", "trust", "target"]
EdgeStatus = Literal["verified", "active_zoom_resolved", "needs_review", "superseded", "conflict"]
CaseDecision = Literal["auto_cleared", "surgical_review", "escalated_blocked"]
ReviewActionType = Literal[
    "confirm_merge", "keep_separate", "accept_reinspection", "override_value", "escalate_senior"
]
RunMode = Literal["full_agent", "fast_ocr_verifier", "replay_demo"]
JobStatus = Literal["queued", "running", "completed", "failed"]


class ModelsLoaded(WireModel):
    ocr: str
    vlm: str
    verifier: str


class HealthResponse(WireModel):
    status: Literal["ok", "degraded"]
    mode: Literal["gpu_live", "cpu_verifier", "replay_demo"]
    gpu_name: str | None = None
    vram_gb: float | None = None
    models_loaded: ModelsLoaded
    version: str


class EvidenceBBox(WireModel):
    bbox_id: str
    doc_id: str
    page_id: str
    page_number: int
    bbox: NormalizedBBox
    label: str
    ocr_text: str
    ocr_confidence: UnitInterval
    status: EdgeStatus
    linked_edge_ids: list[str]
    linked_crop_id: str | None = None
    note: str | None = None


class DocumentPage(WireModel):
    page_id: str
    doc_id: str
    page_number: int
    total_pages_in_doc: int
    title: str
    filing_date: str
    scan_quality: Literal["clean", "medium_scan", "degraded_scan"]
    skew_deg: float
    image_url: str | None = None
    facsimile_template_id: str | None = None
    bboxes: list[EvidenceBBox]


class FilingDocument(WireModel):
    doc_id: str
    filename: str
    doc_type: Literal[
        "articles_of_incorporation", "cap_table_schedule", "transfer_amendment",
        "registry_extract", "sec_13d_filing",
    ]
    filing_date: str
    sha256_short: str
    superseded_by: str | None = None
    pages: list[DocumentPage]


class OwnershipEntity(WireModel):
    entity_id: str
    name: str
    kind: EntityKind
    jurisdiction: str | None = None
    registry_id: str | None = None
    dob: str | None = None
    is_control_prong: bool | None = None
    control_role: str | None = None
    aliases: list[str] | None = None
    tier: int


class EvidenceRef(WireModel):
    doc_id: str
    page_id: str
    page_number: int
    bbox_id: str
    bbox: NormalizedBBox
    snippet: str


class OwnershipEdge(WireModel):
    edge_id: str
    source_id: str
    target_id: str
    pct: Percentage
    share_class: str
    effective_date: str
    is_active: bool
    superseded_by_edge_id: str | None = None
    status: EdgeStatus
    confidence: UnitInterval
    risk_score: UnitInterval
    evidence_refs: list[EvidenceRef]
    footnote_ref: str | None = None
    is_cycle_edge: bool | None = None


class CTCTokenScore(WireModel):
    char: str
    prob: UnitInterval
    alt_char: str | None = None
    alt_prob: UnitInterval | None = None


class CropInspection(WireModel):
    crop_id: str
    doc_id: str
    page_id: str
    page_number: int
    bbox: NormalizedBBox
    dpi: int
    image_url: str | None = None
    image_base64: str | None = None
    raw_ocr_text: str
    reinspected_text: str
    raw_confidence: UnitInterval
    reinspected_confidence: UnitInterval
    trigger_reason: str
    ctc_tokens: list[CTCTokenScore]
    resolved_delta_note: str


class VerifierCheck(WireModel):
    check_id: str
    category: Literal[
        "conservation", "temporal_superseding", "entity_resolution", "cycle_leontief",
        "evidence_grounding", "denominator_class",
    ]
    title: str
    status: Literal["pass", "repaired_via_zoom", "warning", "blocked"]
    detail: str
    formula: str | None = None
    linked_page_id: str | None = None
    linked_bbox_id: str | None = None


class AgentTraceStep(WireModel):
    step_index: int
    tool_name: Literal[
        "ppocr_v4_scan", "layout_table_stitch", "vlm_extract_graph", "verifier_check",
        "crop_and_inspect", "leontief_ubo_solve", "conformal_risk_gate",
    ]
    title: str
    latency_ms: float
    status: Literal["ok", "triggered_repair", "abstained"]
    summary: str
    payload_preview: str
    linked_page_id: str | None = None
    linked_bbox_id: str | None = None
    linked_crop_id: str | None = None


class ReviewResolution(WireModel):
    action: ReviewActionType
    label: str
    timestamp: str
    note: str | None = None


class ReviewCandidate(WireModel):
    entity_id: str
    label: str
    pct: Percentage
    evidence: str
    page_id: str
    bbox_id: str


class RecommendedAction(WireModel):
    action: ReviewActionType
    label: str
    description: str
    variant: Literal["primary", "secondary", "danger"]
    override_pct: Percentage | None = None


class HITLReviewItem(WireModel):
    item_id: str
    kind: Literal["homonym_entity", "low_confidence_numeric", "denominator_ambiguity", "temporal_conflict"]
    severity: Literal["critical", "high", "medium"]
    title: str
    summary: str
    impact_note: str
    status: Literal["open", "resolved"]
    resolution_applied: ReviewResolution | None = None
    candidate_a: ReviewCandidate | None = None
    candidate_b: ReviewCandidate | None = None
    linked_edge_id: str | None = None
    linked_crop_id: str | None = None
    recommended_actions: list[RecommendedAction]


class UBOPathContribution(WireModel):
    path_entity_ids: list[str]
    path_labels: list[str]
    edge_pcts: list[Percentage]
    effective_pct: float
    via_cycle: bool


class UBOResult(WireModel):
    entity_id: str
    name: str
    kind: EntityKind
    direct_pct: float
    indirect_pct: float
    total_effective_pct: float
    is_ubo: bool
    is_control_prong: bool
    control_role: str | None = None
    paths: list[UBOPathContribution]


class InverseEntry(WireModel):
    from_: str = Field(alias="from")
    to: str
    multiplier: float


class CycleMathBreakdown(WireModel):
    has_cycle: bool
    cycle_entities: list[str]
    matrix_m_latex: str
    inverse_entries: list[InverseEntry]
    explanation: str


class CaseSummary(WireModel):
    case_id: str
    target_company: str
    jurisdiction: str
    decision: CaseDecision
    ubo_count: int
    unresolved_hitl_count: int
    document_count: int
    risk_score: UnitInterval
    tags: list[str]


class CaseListResponse(WireModel):
    cases: list[CaseSummary]


class CaseDetail(WireModel):
    case_id: str
    target_company: str
    target_entity_id: str
    jurisdiction: str
    filing_bundle_label: str
    created_at: str
    decision: CaseDecision
    ubo_threshold_pct: float
    max_mismerge_rate: float
    conformal_tau: float
    available_snapshots: list[str]
    active_snapshot: str
    tags: list[str]
    documents: list[FilingDocument]
    entities: list[OwnershipEntity]
    edges: list[OwnershipEdge]
    crops: list[CropInspection]
    verifier_checks: list[VerifierCheck]
    agent_trace: list[AgentTraceStep]
    hitl_queue: list[HITLReviewItem]
    cycle_math: CycleMathBreakdown
    ubos: list[UBOResult]


class AblationRow(WireModel):
    variant_id: str
    name: str
    stage_tag: str
    ownership_f1: float
    ubo_recall: float
    evidence_iou_acc: float
    mismerge_rate_pct: float
    stp_rate_at_1pct_cap: float
    avg_latency_sec: float
    cost_per_1k_cases_usd: float
    data_residency: Literal["On-Prem 16GB", "Cloud API"]
    is_highlight: bool | None = None


class RiskCoveragePoint(WireModel):
    mismerge_cap_pct: float
    zero_shot_stp: float
    ocr_sft_stp: float
    zoom_verifier_stp: float
    full_asymmetric_dpo_stp: float


class FailureAttributionRow(WireModel):
    failure_mode: str
    zero_shot: int
    ocr_sft: int
    zoom_verifier: int
    full_system: int


class OODComparison(WireModel):
    split: str
    cases: int
    ownership_f1: float
    ubo_recall: float
    mismerge_rate_pct: float
    stp_rate_pct: float


class EvalSummaryResponse(WireModel):
    benchmark_name: str
    holdout_protocol: str
    synthetic_test_cases: int
    ood_real_cases: int
    ood_sources: list[str]
    ablation_rows: list[AblationRow]
    risk_coverage_curve: list[RiskCoveragePoint]
    failure_attribution: list[FailureAttributionRow]
    ood_comparison: list[OODComparison]


class ReviewActionRequest(WireModel):
    item_id: str
    action: ReviewActionType
    override_pct: Percentage | None = None
    reviewer_note: str | None = None


class RiskPolicyRequest(WireModel):
    max_mismerge_rate: Annotated[float, Field(ge=0.001, le=0.05)]
    ubo_threshold_pct: Literal[10, 25]
    as_of_date: str | None = None


class CropRequest(WireModel):
    doc_id: str
    page_number: Annotated[int, Field(ge=1)]
    bbox: NormalizedBBox
    dpi: Annotated[int, Field(gt=0, le=600)] = 300
    pad: Annotated[float, Field(ge=0, le=1)] = 0.02


class AnalyzeJobResponse(WireModel):
    job_id: str
    case_id: str
    status: JobStatus


class JobStatusResponse(AnalyzeJobResponse):
    progress_pct: Annotated[int, Field(ge=0, le=100)]
    current_step: str
    error: str | None = None
