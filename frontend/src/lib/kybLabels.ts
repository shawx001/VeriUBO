import type {
  CheckKey,
  CheckStatus,
  DocumentKind,
  InvestigationState,
  MonitoringChangeKind,
  MonitoringRiskTier,
  OnboardingState,
} from '../types/onboarding';

export interface CheckMeta {
  key: CheckKey;
  index: string;
  group: 'entity' | 'people' | 'risk' | 'lifecycle';
  title: string;
  shortTitle: string;
  question: string;
  docKind?: DocumentKind;
}

export const CHECK_META: CheckMeta[] = [
  {
    key: 'registration',
    index: '01',
    group: 'entity',
    title: '企业登记资料',
    shortTitle: '企业登记',
    question: '申请表中的公司名称、注册号与提交的登记证明是否一致？',
    docKind: 'registry_extract',
  },
  {
    key: 'external_registry',
    index: '02',
    group: 'entity',
    title: '独立工商 / LEI 查册',
    shortTitle: '独立查册',
    question: '外部独立工商来源或 GLEIF LEI 是否确认该企业真实存续？',
    docKind: 'registry_confirmation',
  },
  {
    key: 'purpose',
    index: '03',
    group: 'entity',
    title: '业务与开户用途',
    shortTitle: '开户用途',
    question: '企业为何开户，预计资金往来与经营业务是否合理？',
    docKind: 'purpose_statement',
  },
  {
    key: 'authority',
    index: '04',
    group: 'entity',
    title: '签字授权书',
    shortTitle: '签字授权',
    question: '来开户的经办人是否在有效期内获公司明确授权开户？',
    docKind: 'authorization_letter',
  },
  {
    key: 'ownership',
    index: '05',
    group: 'people',
    title: '股权穿透与受益人',
    shortTitle: '股权穿透',
    question: '穿透多层/循环持股并解决同名争议后，谁是最终受益人？',
  },
  {
    key: 'identity',
    index: '06',
    group: 'people',
    title: '必核自然人身份',
    shortTitle: '人员身份',
    question: '开户经办人、全部 UBO 及实际控制人的个人身份是否均已核验且未过期？',
    docKind: 'party_identity',
  },
  {
    key: 'sanctions',
    index: '07',
    group: 'risk',
    title: '制裁名单筛查',
    shortTitle: '制裁筛查',
    question: '企业、股东、受益人及经办人是否命中制裁名单？近似别名是否已有凭证排除？',
    docKind: 'screening_evidence',
  },
  {
    key: 'customer_risk',
    index: '08',
    group: 'risk',
    title: '风险评级与强化尽调',
    shortTitle: '风险与 EDD',
    question: 'PEP、负面舆情与高风险业务敞口结论如何？高风险是否完成资金与财富来源核查？',
    docKind: 'risk_memo',
  },
  {
    key: 'monitoring',
    index: '09',
    group: 'lifecycle',
    title: '批后持续监控',
    shortTitle: '持续监控',
    question: '定期复审频率是否匹配风险等级？批准后是否出现登记/股权变更告警待处理？',
  },
];

export const LEGACY_CHECK_KEYS: CheckKey[] = [
  'registration',
  'identity',
  'purpose',
  'ownership',
  'authority',
];

export const CHECK_GROUPS: { id: CheckMeta['group']; title: string }[] = [
  { id: 'entity', title: '企业主体与授权' },
  { id: 'people', title: '股权与人员核验' },
  { id: 'risk', title: '制裁与风险尽调' },
  { id: 'lifecycle', title: '批后持续尽调' },
];

export const STATE_SPEC: Record<OnboardingState, { label: string; badge: string }> = {
  in_review: { label: '审核中', badge: 'border-[#9A6B2F] text-[#7C5320] bg-[#FBF7EF]' },
  awaiting_evidence: { label: '待补件 / 核查', badge: 'border-[#1E3A8A] text-[#1E3A8A] bg-[#EFF4FF]' },
  ready_for_decision: { label: '可提交审批', badge: 'border-[#14532D] text-[#14532D] bg-[#EEF7F1]' },
  approved: { label: '已批准开户', badge: 'border-[#14532D] bg-[#14532D] text-white' },
  rejected: { label: '已拒绝申请', badge: 'border-[#9F1239] bg-[#9F1239] text-white' },
  escalated: { label: '已升级复核', badge: 'border-[#0B1220] bg-[#0B1220] text-white' },
  needs_reassessment: { label: '变更待重评', badge: 'border-[#9F1239] text-[#9F1239] bg-[#FDF2F4]' },
};

export const CHECK_SPEC: Record<CheckStatus, { label: string; text: string; bar: string; dot: string }> = {
  passed: {
    label: '已通过',
    text: 'text-[#14532D]',
    bar: 'bg-[#14532D]',
    dot: 'bg-[#14532D]',
  },
  needs_review: {
    label: '待复核',
    text: 'text-[#9A6B2F]',
    bar: 'bg-[#9A6B2F]',
    dot: 'bg-[#9A6B2F]',
  },
  needs_evidence: {
    label: '缺材料',
    text: 'text-[#9F1239]',
    bar: 'bg-[#9F1239]',
    dot: 'bg-[#9F1239]',
  },
};

export const DOC_KIND_LABEL: Record<DocumentKind, string> = {
  registry_extract: '企业登记证明',
  identity_record: '经办人基础身份材料',
  purpose_statement: '开户用途说明',
  authorization_letter: '开户授权书',
  registry_confirmation: '独立工商查册凭证',
  party_identity: '自然人身份核验凭证',
  screening_evidence: '名单命中区分佐证',
  risk_memo: 'PEP / 舆情风险研判底稿',
  edd_memo: '强化尽调 (EDD) 资金/财富说明',
};

export const BLOCKER_LABEL: Record<string, string> = {
  registration: '企业登记',
  external_registry: '独立查册',
  purpose: '开户用途',
  authority: '签字授权',
  ownership: '股权穿透',
  identity: '必核自然人身份',
  sanctions: '制裁名单',
  customer_risk: '风险评级与 EDD',
  monitoring: '持续监控',
};

export const OWNER_ROLE_LABEL: Record<string, string> = {
  senior_reviewer: '高级合规审批官',
  compliance_analyst: '反洗钱合规分析员',
  reviewer: '开户复核官',
  case_analyst: '开户尽调经办人',
};

export const QUEUE_REASON_LABEL: Record<string, string> = {
  confirmed_sanctions_match: '已确认制裁名单命中（最高优先）',
  escalated: '案件已升级待高级合规官裁定',
  reassessment: '批准后出现登记/股权或复审变更，需重新评估',
  name_match: '存在待排除的制裁名单近似命中',
  decision_due: '全部尽调项已齐备，待人工审批决定',
  follow_up_open_request: '存在待回复的站内补件单',
  investigate: '待启动或继续尽调核验',
};

export const NEXT_ACTION_LABEL: Record<string, string> = {
  review_sanctions: '核查并处置制裁名单近似命中',
  review_customer_risk: '完成 PEP/负面舆情风险评级与 EDD',
  review_linked_ownership_case: '前往股权工作台解决同名股东争议',
  obtain_authorization_letter: '补交截至审核日有效的开户授权书',
  verify_party_identities: '补齐必核自然人（经办人/UBO/控制人）身份凭证',
  verify_external_registry: '查询 GLEIF LEI 或提交官方工商人工查册记录',
  resolve_monitoring_items: '处理持续监控变更告警或到期定期复审',
  record_decision: '提交人工开户审批决策',
};

export const PARTY_ROLE_LABEL: Record<string, string> = {
  representative: '开户经办人',
  ubo: '最终受益人 (UBO)',
  controller: '实际控制人',
  natural_person: '关联自然人股东',
  corporate: '法人持股主体',
  trust: '信托架构主体',
  company: '申请企业主体',
};

export const MONITORING_TIER_LABEL: Record<MonitoringRiskTier, { label: string; days: number }> = {
  low: { label: '低风险（年审）', days: 365 },
  standard: { label: '标准风险（半年审）', days: 180 },
  high: { label: '高风险（季度审）', days: 90 },
};

export const MONITORING_CHANGE_LABEL: Record<MonitoringChangeKind, string> = {
  registry_change: '工商登记信息变更',
  ownership_change: '股权或受益人结构变更',
  authority_change: '授权书或签字人权限变更',
  screening_change: '制裁/风险名单新增变化',
};

export const INVESTIGATION_STATE_LABEL: Record<
  InvestigationState,
  { label: string; tone: string }
> = {
  queued: { label: '排队启动中', tone: 'text-[#1E3A8A] bg-[#EFF4FF] border-[#1E3A8A]/30' },
  running: { label: 'AI 正在调用工具核查…', tone: 'text-[#9A6B2F] bg-[#FBF7EF] border-[#9A6B2F]/40' },
  awaiting_input: { label: '已查明阻断项，等待人工处理/补件', tone: 'text-[#9A6B2F] bg-[#FBF7EF] border-[#9A6B2F]/40' },
  ready_for_decision: { label: '尽调摘要已齐备，可提交审批', tone: 'text-[#14532D] bg-[#EEF7F1] border-[#14532D]/30' },
  closed: { label: '案件已结案', tone: 'text-[#3D3A34] bg-[#FAF8F3] border-[#D4CCB8]' },
  planner_unavailable: { label: '本机推理模型暂不可用（可改用规则编排或重试）', tone: 'text-[#9F1239] bg-[#FDF2F4] border-[#9F1239]/30' },
  failed: { label: '调查运行异常', tone: 'text-[#9F1239] bg-[#FDF2F4] border-[#9F1239]/30' },
};

export const REASON_LABELS: Record<string, string> = {
  // Authorization & core v1
  letter_expired: '授权书已于审核日前过期，需补充截至审核日有效的授权书',
  scope_mismatch: '授权书权限范围未涵盖“企业银行开户”（例如仅限采购）',
  pdf_requires_visual_review: '上传的是扫描/含图 PDF，请由审核员逐字段人工转录并指定页码',
  unsupported_format: '上传的是图片扫描件，请由审核员逐字段人工转录',
  analyst_confirmed: '已由审核员对照原件人工核对确认',
  analyst_inconclusive: '审核员判定现有原件不足以确认，需重新补交材料',
  analyst_verification_required: '已收到新原件，待审核员人工核对确认',
  missing_document: '尚未上传对应证明材料',
  // Ownership
  ownership_review_outstanding: '关联股权案件仍有未解决的同名股东争议（请前往股权穿透工作台复核）',
  ownership_not_cleared: '关联股权案件尚未放行通过',
  ownership_edge_unverified: '关联股权图中存在未核验的持股边',
  ownership_integrity_checks: '股权规则校验存在未闭环告警',
  ownership_snapshot_mismatch: '关联股权工作台当前不是本案预期快照版本',
  // External registry
  independent_registry_required: '尚未查询 GLEIF LEI 或提交官方工商人工查册记录',
  registry_jurisdiction_unconfirmed: 'LEI 注册法域与申请企业申报法域未核对一致',
  registry_change_requires_lookup: '收到工商登记变更告警后，需重新查册或人工核对官方登记',
  registry_attestation_outdated: '人工工商查册日期与当前审核日不一致，需重新核对',
  registry_details_inconclusive: '独立查册返回的注册号、法人名称或存续状态与申报信息不匹配',
  // Party identities
  party_verification_required: '该必核自然人尚未提交身份核验记录（合并新 UBO 后会自动加入必核名单）',
  unassigned_party_evidence: '存在已上传但尚未归属到具体自然人的身份核验凭证',
  party_name_changed: '该自然人姓名已发生变化，需使用新凭证重新核验',
  party_evidence_replaced: '已上传新版身份凭证，待重新签署核验结论',
  party_verification_future: '核验日期晚于本案审核日',
  party_evidence_expired: '该自然人身份凭证于本案审核日已过期',
  party_identity_inconclusive: '身份核验结论为“证据不足”',
  party_identity_mismatch: '身份核验结论为“信息不符”',
  // Sanctions
  unresolved_name_match: '存在未处置的制裁名单近似命中，请附佐证记录排除或确认结论',
  confirmed_sanctions_match: '已确认制裁名单命中，系统永久拦截批准（仅可升级复核或拒绝）',
  ofac_50_percent_rule_triggered:
    '已触发 OFAC 50% Rule（FAQ 401）：受制裁及被规则传导封锁的直接股东合计持股 ≥ 50%，目标企业视同受制裁主体，禁止批准开户',
  ofac_ownership_review_required:
    'OFAC 50% Rule 股权归集尚未完成（股权图谱或经济权益求解存在待复核项），请先核清股权后再评估',
  screening_required_or_unavailable: '尚未执行名单筛查，或受筛名单/OFAC 快照已变化需重新筛查',
  screening_source_expired: '本地 OFAC SDN 名单快照已超过 24 小时，请先刷新公开名单再重筛',
  // Customer risk & EDD
  current_risk_assessment_required: '尚未针对当前股权名单与开户用途完成 PEP / 负面舆情风险评估',
  risk_research_inconclusive: 'PEP 或负面舆情研判为“未知”，无法放行，请补充研判结果',
  enhanced_due_diligence_required: '本案已评定为高风险，须提交强化尽调（资金来源与财富来源说明）',
  high_frequency_review_required: '高风险客户须将持续复审周期设置为 90 天（高风险档）',
  monitoring_below_assessed_risk: '持续监控复审档位低于当前风险评级，请至少调至标准档（180天）',
  // Monitoring
  monitoring_items_due: '存在未结案的批后变更告警或已到期的定期复审任务',
};

export const VOLUME_BAND_LABEL: Record<string, string> = {
  under_100k: '月均 < 10 万美元',
  '100k_1m': '月均 10 万 – 100 万美元',
  '1m_10m': '月均 100 万 – 1,000 万美元',
  over_10m: '月均 > 1,000 万美元',
};

export function translateReason(code: string): string {
  return REASON_LABELS[code] ?? code;
}

export function translateNextAction(action: string): string {
  return NEXT_ACTION_LABEL[action] ?? action;
}

export function formatShortTime(iso?: string | null): string {
  if (!iso) return '—';
  return iso.replace('T', ' ').slice(0, 19);
}
