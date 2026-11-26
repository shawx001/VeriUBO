import type { DecisionAction } from '../types/onboarding';

/**
 * Audit-consistency guards ensuring exported compliance dossiers never contain
 * a rationale written for an opposite decision or disposition.
 */

export const SANCTIONS_TEMPLATE: Record<'false_positive' | 'confirmed_match', string> = {
  false_positive:
    '已比对客户佐证材料的出生年份、国籍等关键身份要素与名单候选记录不一致，确认并非同一自然人，排除误报。',
  confirmed_match:
    '经核对客户佐证材料与名单记录的关键身份要素高度吻合，无法排除同一主体，确认制裁命中并拦截开户。',
};

export function validateSanctionsRationale(
  outcome: 'false_positive' | 'confirmed_match',
  note: string
): string | null {
  const trimmed = note.trim();
  if (trimmed.length < 6) {
    return '请填写至少 6 个字符的处置理由，说明区分或确认身份的依据。';
  }
  const lower = trimmed.toLowerCase();
  if (
    outcome === 'confirmed_match' &&
    /(排除误报|并非同一|不是同一|false[\s_-]?positive|误报)/.test(lower)
  ) {
    return '当前选择的是「确认命中」，但理由中包含“排除误报/并非同一人”等相反表述，请修改后再提交。';
  }
  if (
    outcome === 'false_positive' &&
    /(确认命中|确认制裁命中|confirmed[\s_-]?match|拦截开户)/.test(lower)
  ) {
    return '当前选择的是「排除误报」，但理由中包含“确认命中/拦截开户”等相反表述，请修改后再提交。';
  }
  return null;
}

export const DECISION_TEMPLATE: Record<DecisionAction, string> = {
  approve:
    '已完整复核九项企业尽调材料、股权穿透结论、必核自然人身份、名单处置、风险评级及持续监控配置，同意开户。',
  escalate: '案件仍存在需高层研判的风险或未清零阻断项，现升级交由高级合规审批官复核裁定。',
  reject: '经审核确认企业材料不符合开户尽调政策或存在不可接受的合规风险，决定拒绝本次开户申请。',
};

export function validateDecisionRationale(
  action: DecisionAction,
  note: string
): string | null {
  const trimmed = note.trim();
  if (trimmed.length < 6) {
    return '请填写至少 6 个字符的审批理由，确保审计留痕完整。';
  }
  const lower = trimmed.toLowerCase();
  if (
    action === 'reject' &&
    /(同意开户|批准开户|升级交由|升级复核|高级合规官复核|escalat|approv)/.test(lower)
  ) {
    return '当前选择的是「拒绝申请」，但理由中包含“同意开户”或“升级复核”等不符表述，请重新确认理由后再提交。';
  }
  if (
    action === 'approve' &&
    /(拒绝申请|拒绝本次|不予开户|升级交由|升级复核|reject|escalat)/.test(lower)
  ) {
    return '当前选择的是「批准开户」，但理由中包含“拒绝”或“升级复核”等不符表述，请重新确认理由后再提交。';
  }
  if (
    action === 'escalate' &&
    /(同意开户|批准开户|决定拒绝|拒绝本次开户)/.test(lower)
  ) {
    return '当前选择的是「升级复核」，但理由中包含“同意开户”或“拒绝开户”等不符表述，请重新确认理由后再提交。';
  }
  return null;
}

export const ATTEST_TEMPLATE: Record<'confirmed' | 'inconclusive', string> = {
  confirmed: '已对照最新归档原件核实主体名称、编号及关键要素与申报信息一致，确认通过。',
  inconclusive: '原件关键要素不完整或与申报信息存在差异，暂无法确认，需退回补充材料。',
};

export function validateAttestRationale(
  outcome: 'confirmed' | 'inconclusive',
  note: string
): string | null {
  const trimmed = note.trim();
  if (trimmed.length < 4) {
    return '请填写核对结论说明。';
  }
  if (outcome === 'inconclusive' && /(确认通过|核对一致|无明显冲突)/.test(trimmed)) {
    return '当前选择的是「存疑 / 需重交」，请填写具体存疑原因而非“核对一致”。';
  }
  if (outcome === 'confirmed' && /(暂无法确认|退回补充|信息不符)/.test(trimmed)) {
    return '当前选择的是「核对一致（通过）」，但备注包含存疑/退回表述，请修改后再提交。';
  }
  return null;
}
