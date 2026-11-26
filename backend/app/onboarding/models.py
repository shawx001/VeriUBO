from datetime import date
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

from .business_profile import COUNTRY_NAMES, CURRENCY_CODES

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Note = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
Kind = Literal["authorization_letter", "registry_extract", "identity_record", "purpose_statement"]
AttachmentKind = Literal["authorization_letter", "registry_extract", "identity_record", "purpose_statement",
                         "risk_memo", "screening_evidence", "edd_memo", "registry_confirmation", "party_identity"]
ManualKind = Literal["registry_extract", "identity_record", "purpose_statement"]
Status = Literal["passed", "needs_review", "needs_evidence"]
State = Literal["in_review", "awaiting_evidence", "ready_for_decision", "approved", "rejected", "escalated", "needs_reassessment"]
Action = Literal["approve", "reject", "escalate"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _country_code(value: str) -> str:
    if value not in COUNTRY_NAMES:
        raise ValueError("Use an assigned ISO 3166-1 alpha-2 country code.")
    return value


def _currency_code(value: str) -> str:
    if value not in CURRENCY_CODES:
        raise ValueError("Use an assigned ISO 4217 currency code.")
    return value


CountryCode = Annotated[str, StringConstraints(pattern=r"^[A-Z]{2}$"), AfterValidator(_country_code)]
CurrencyCode = Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$"), AfterValidator(_currency_code)]


class BusinessProfile(Input):
    """Optional declarations about an applicant's locations and expected transaction activity."""

    registered_address: Note | None = None
    operating_address: Note | None = None
    expected_countries: list[CountryCode] | None = Field(default=None, description="Assigned ISO 3166-1 alpha-2 codes.")
    expected_monthly_volume_band: Literal["under_100k", "100k_1m", "1m_10m", "over_10m"] | None = None
    primary_currencies: list[CurrencyCode] | None = Field(default=None, description="Assigned ISO 4217 codes.")


class ProfileRiskSignal(BaseModel):
    code: Literal["cross_border_high_volume", "fatf_call_for_action", "fatf_increased_monitoring"]
    severity: Literal["elevated"]
    message: str


class Intake(Input):
    ownership_case_id: Name
    company_id: Name
    representative_name: Name
    signer_id: Name
    business_purpose: Note
    business_profile: BusinessProfile | None = None
    as_of: date
    actor: Name
    registry_jurisdiction: Annotated[str, StringConstraints(pattern=r"^[A-Z]{2}(-[A-Z0-9]{1,3})?$")] | None = None


class Mutation(Input):
    expected_version: int = Field(ge=1)
    actor: Name
    note: Note


class RequestEvidence(Mutation):
    kind: Kind


class Attest(Mutation):
    kind: ManualKind
    document_id: Name
    outcome: Literal["confirmed", "inconclusive"]


class Decide(Mutation):
    action: Action
    review_tier: Literal["analyst","senior"] = "analyst"
    ownership_fingerprint: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]


class VisualTranscription(Mutation):
    document_id: Name
    page_number: int = Field(ge=1)
    company_id: Name
    signer_id: Name
    valid_from: date
    valid_to: date
    scope: Name
    issuer: Name
    signed: bool


class Finding(BaseModel):
    code: str
    field: str
    status: Status
    message: str
    evidence: str
    source: str


class Check(BaseModel):
    status: Status
    reason_codes: list[str]
    evidence_refs: list[str] = Field(default_factory=list)
    findings: list[Finding] = Field(default_factory=list)
    fields: dict[str, str] = Field(default_factory=dict)
    snapshot: str | None = None


class Checks(BaseModel):
    model_config = ConfigDict(extra="allow")
    __pydantic_extra__: dict[str, Check]
    registration: Check
    identity: Check
    purpose: Check
    ownership: Check
    authority: Check


class Document(BaseModel):
    document_id: str
    kind: AttachmentKind
    filename: str
    sha256: str
    size: int
    source: Literal["synthetic_fixture", "user_upload"]
    received_at: str
    download_url: str


class EvidenceRequest(BaseModel):
    request_id: str
    kind: Kind
    note: str
    actor: str
    status: Literal["open", "fulfilled"]
    created_at: str
    replies: list[str]
    fulfilled_by: str | None = None


class Decision(BaseModel):
    action: Action
    actor: str
    note: str
    timestamp: str
    application_version: int
    ownership_fingerprint: str
    basis: Checks
    review_tier: str = "analyst"
    assurance_basis: dict | None = None


class Event(BaseModel):
    at: str
    actor: str
    action: str
    note: str
    reference: str | None
    assessment: Check | None = None


class Overview(BaseModel):
    application_id: str
    ownership_case_id: str
    company_name: str
    state: State
    version: int
    blockers: list[str]
    policy: str = "ownership_onboarding_v1"
    source_mode: str = "legacy"


class Application(Overview):
    company_id: str
    registry_jurisdiction: str | None = None
    representative_name: str
    signer_id: str
    business_purpose: str
    business_profile: BusinessProfile | None = None
    as_of: date
    expected_snapshot: str
    ownership_fingerprint: str
    checks: Checks
    next_actions: list[str]
    documents: list[Document]
    requests: list[EvidenceRequest]
    decisions: list[Decision]
    events: list[Event]
