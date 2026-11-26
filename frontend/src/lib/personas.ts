export type PersonaRole = 'analyst' | 'senior' | 'client';

export interface PersonaProfile {
  role: PersonaRole;
  actor: string;
  label: string;
  shortLabel: string;
  badge: string;
  reviewTier: 'analyst' | 'senior';
  description: string;
}

export const PERSONAS: Record<PersonaRole, PersonaProfile> = {
  analyst: {
    role: 'analyst',
    actor: 'analyst-lin',
    label: '开户经办分析员',
    shortLabel: '经办分析员',
    badge: '经办复核',
    reviewTier: 'analyst',
    description: '负责名单误报排除、同名股东合并、自然人身份核验与风险底稿研判；系统自动推送 AI 核查待办。',
  },
  senior: {
    role: 'senior',
    actor: 'senior-wu',
    label: '独立高级审批官',
    shortLabel: '高级审批官',
    badge: '独立高审',
    reviewTier: 'senior',
    description: '独立于经办人执行高风险客户四眼终审、已确认制裁命中裁定与升级案件批复。',
  },
  client: {
    role: 'client',
    actor: 'client-applicant',
    label: '企业客户自助门户',
    shortLabel: '客户补件端',
    badge: '客户视角',
    reviewTier: 'analyst',
    description: '申请企业统一自助提交缺件与补件材料，实时获取格式与期限预检结果（严格隔离内部风控）。',
  },
};

export const PERSONA_LIST: PersonaProfile[] = [
  PERSONAS.analyst,
  PERSONAS.senior,
  PERSONAS.client,
];
