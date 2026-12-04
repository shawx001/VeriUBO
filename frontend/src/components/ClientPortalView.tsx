import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileUp,
  Loader2,
  PenLine,
  Shield,
} from 'lucide-react';
import { DOC_KIND_LABEL, formatShortTime, translateReason } from '../lib/kybLabels';
import { IntakeConciergeBox } from './IntakeConciergeBox';
import type {
  ClientPortalDetail,
  ClientPortalOutstandingItem,
  ClientPortalSubmittedDoc,
  DocumentKind,
  OnboardingApplication,
  OnboardingOverview,
  RequestableDocumentKind,
} from '../types/onboarding';

interface ClientPortalViewProps {
  overviews: OnboardingOverview[];
  activeApp: OnboardingApplication | null;
  portalDetail: ClientPortalDetail | null;
  demoCue?: { id: number; action: 'guardrail_probe' | 'precheck_bilingual' } | null;
  onSelectApplication: (applicationId: string) => void;
  onSubmitClientFile: (
    file: File,
    kind: RequestableDocumentKind,
    requestId?: string | null
  ) => Promise<void>;
  onSubmitClientSample: (
    sample: 'procurement-only.txt' | 'valid.txt',
    requestId?: string | null
  ) => Promise<void>;
  onSwitchBackToReviewer: () => void;
}

const CLIENT_KINDS: {
  kind: RequestableDocumentKind;
  checkKey: 'registration' | 'identity' | 'purpose' | 'authority';
  defaultInstruction: string;
}[] = [
  {
    kind: 'authorization_letter',
    checkKey: 'authority',
    defaultInstruction: '请上传截至审核日有效、且明确包含企业银行开户权限的签字授权书。',
  },
  {
    kind: 'registry_extract',
    checkKey: 'registration',
    defaultInstruction: '请上传企业最新工商登记证明或注册证书原件。',
  },
  {
    kind: 'identity_record',
    checkKey: 'identity',
    defaultInstruction: '请上传开户经办人的有效身份证明文件。',
  },
  {
    kind: 'purpose_statement',
    checkKey: 'purpose',
    defaultInstruction: '请上传企业开户用途与主营业务说明文件。',
  },
];

/**
 * Fallback sanitizer when running against v2.0 backend (before /client-portal is live).
 * Strictly strips ALL internal sanctions, PEP, risk, EDD, and audit notes.
 */
function buildSanitizedPortalFallback(app: OnboardingApplication): ClientPortalDetail {
  const outstanding: ClientPortalOutstandingItem[] = [];
  const seenKinds = new Set<string>();

  for (const req of app.requests) {
    if (req.status !== 'open') continue;
    seenKinds.add(req.kind);
    const meta = CLIENT_KINDS.find((k) => k.kind === req.kind);
    const chk = meta ? app.checks[meta.checkKey] : undefined;
    const latestDoc = app.documents
      .filter((d) => d.kind === req.kind)
      .slice()
      .reverse()[0];
    outstanding.push({
      kind: req.kind,
      request_id: req.request_id,
      status: 'open',
      instruction: req.note,
      last_submission_feedback:
        chk && chk.status !== 'passed' && latestDoc
          ? {
              filename: latestDoc.filename,
              status: chk.status,
              reason_codes: chk.reason_codes,
              findings: (chk.findings ?? []).map((f) => ({
                code: f.code,
                field: f.field,
                status: f.status,
                message: f.message,
              })),
            }
          : null,
    });
  }

  for (const item of CLIENT_KINDS) {
    if (seenKinds.has(item.kind)) continue;
    const chk = app.checks[item.checkKey];
    if (!chk) continue;
    const needsClient =
      chk.status === 'needs_evidence' ||
      chk.reason_codes.includes('missing_document') ||
      chk.reason_codes.includes('letter_expired') ||
      chk.reason_codes.includes('scope_mismatch') ||
      chk.reason_codes.includes('analyst_inconclusive');
    if (needsClient) {
      const latestDoc = app.documents
        .filter((d) => d.kind === item.kind)
        .slice()
        .reverse()[0];
      outstanding.push({
        kind: item.kind,
        request_id: null,
        status: latestDoc ? 'needs_replacement' : 'missing',
        instruction: item.defaultInstruction,
        last_submission_feedback:
          latestDoc && chk.status !== 'passed'
            ? {
                filename: latestDoc.filename,
                status: chk.status,
                reason_codes: chk.reason_codes,
                findings: (chk.findings ?? []).map((f) => ({
                  code: f.code,
                  field: f.field,
                  status: f.status,
                  message: f.message,
                })),
              }
            : null,
      });
    }
  }

  const clientDocKinds = new Set<DocumentKind>([
    'authorization_letter',
    'registry_extract',
    'identity_record',
    'purpose_statement',
  ]);

  const submitted: ClientPortalSubmittedDoc[] = app.documents
    .filter((d) => clientDocKinds.has(d.kind))
    .slice()
    .reverse()
    .map((d) => {
      const meta = CLIENT_KINDS.find((k) => k.kind === d.kind);
      const chk = meta ? app.checks[meta.checkKey] : undefined;
      const isLatest =
        app.documents
          .filter((x) => x.kind === d.kind)
          .slice()
          .reverse()[0]?.document_id === d.document_id;
      let status: 'received' | 'accepted' | 'needs_replacement' = 'received';
      if (isLatest && chk?.status === 'passed') status = 'accepted';
      else if (isLatest && chk?.status === 'needs_evidence') status = 'needs_replacement';
      return {
        document_id: d.document_id,
        kind: d.kind,
        filename: d.filename,
        received_at: d.received_at,
        status,
      };
    });

  const portalStatus =
    app.state === 'approved'
      ? 'completed'
      : outstanding.length > 0
      ? 'action_required'
      : 'under_review';

  return {
    application_id: app.application_id,
    version: app.version,
    company_name: app.company_name,
    company_id: app.company_id,
    representative_name: app.representative_name,
    as_of: app.as_of,
    portal_status: portalStatus,
    outstanding_items: outstanding,
    submitted_documents: submitted,
  };
}

export const ClientPortalView: React.FC<ClientPortalViewProps> = ({
  overviews,
  activeApp,
  portalDetail,
  demoCue,
  onSelectApplication,
  onSubmitClientFile,
  onSubmitClientSample,
  onSwitchBackToReviewer,
}) => {
  const portal = useMemo(() => {
    if (portalDetail) return portalDetail;
    if (activeApp) return buildSanitizedPortalFallback(activeApp);
    return null;
  }, [portalDetail, activeApp]);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [draftKind, setDraftKind] = useState<RequestableDocumentKind | null>(null);
  const [draftText, setDraftText] = useState('');
  const [receiptBanner, setReceiptBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!portal) {
    return (
      <div className="max-w-xl mx-auto my-20 dossier-sheet rounded-[4px] p-8 text-center space-y-3">
        <div className="text-sm font-semibold text-[#0B1220]">正在加载企业客户补件门户…</div>
      </div>
    );
  }

  const openDraft = (kind: RequestableDocumentKind) => {
    if (draftKind === kind) {
      setDraftKind(null);
      return;
    }
    setDraftKind(kind);
    const startYear = Number(portal.as_of.slice(0, 4)) || 2024;
    if (kind === 'authorization_letter') {
      setDraftText(
        `Authorization Letter\nCompany ID: ${portal.company_id}\nSigner ID: ${
          activeApp?.signer_id ?? 'PERSON-014'
        }\nValid From: ${startYear}-01-01\nValid To: ${startYear + 2}-12-31\nScope: Bank account opening\nIssuer: ${
          portal.company_id
        }\nSigned: Yes`
      );
    } else if (kind === 'registry_extract') {
      setDraftText(
        `Registry Extract\nCompany: ${portal.company_name}\nCompany ID: ${portal.company_id}\nStatus: Active`
      );
    } else if (kind === 'identity_record') {
      setDraftText(
        `Representative Identity Record\nName: ${portal.representative_name}\nSigner ID: ${
          activeApp?.signer_id ?? 'PERSON-014'
        }\nDocument: Valid Government Passport`
      );
    } else {
      setDraftText(
        `Business Purpose Statement\nCompany: ${portal.company_name}\nPurpose: ${
          activeApp?.business_purpose ?? 'Commercial trade settlement and corporate treasury.'
        }`
      );
    }
  };

  const runClientAction = async (tag: string, fn: () => Promise<void>, okMsg: string) => {
    setError(null);
    setReceiptBanner(null);
    setBusyKey(tag);
    try {
      await fn();
      setReceiptBanner(okMsg);
    } catch (e) {
      setError(e instanceof Error ? e.message : '提交材料失败，请稍后重试。');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="max-w-[860px] mx-auto px-6 py-7 space-y-6">
      {/* 客户视角身份条（便于演示切换） */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="inline-flex items-center gap-2 text-[#524E46]">
          <Shield className="w-4 h-4 text-[#9A6B2F]" />
          <span>企业客户自助提交门户 · 仅展示待补交材料与预检反馈（已严格隔离内部风控审核信息）</span>
        </div>
        <div className="flex items-center gap-2">
          {overviews.length > 1 && (
            <select
              value={portal.application_id}
              onChange={(e) => onSelectApplication(e.target.value)}
              aria-label="切换客户申请单"
              className="px-2.5 py-1 rounded-[3px] border border-[#D4CCB8] bg-white text-xs font-mono text-[#0B1220]"
            >
              {overviews.map((ov) => (
                <option key={ov.application_id} value={ov.application_id}>
                  {ov.company_name} ({ov.application_id.slice(0, 16)})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={onSwitchBackToReviewer}
            className="px-3 py-1 rounded-[3px] border border-[#0B1220] bg-white hover:bg-[#0B1220] hover:text-white text-xs font-medium text-[#0B1220] inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回审核员工作台
          </button>
        </div>
      </div>

      {/* 主企业开户材料函 */}
      <section className="dossier-sheet rounded-[4px] overflow-hidden">
        <div className="px-8 py-6 bg-[#FAF8F3] border-b border-[#E3DDD0] flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="text-[11px] font-mono tracking-wider uppercase text-[#7C5320]">
              CORPORATE ONBOARDING CLIENT PORTAL
            </div>
            <h1 className="font-editorial text-2xl font-semibold text-[#0B1220]">
              {portal.company_name}
            </h1>
            <div className="text-xs text-[#6B665C] flex flex-wrap gap-x-4 gap-y-1">
              <span>申请编号：<span className="font-mono text-[#0B1220]">{portal.application_id}</span></span>
              <span>注册号：<span className="font-mono">{portal.company_id}</span></span>
              <span>开户经办人：{portal.representative_name}</span>
            </div>
          </div>

          <span
            className={`px-3 py-1 rounded-[2px] border text-xs font-semibold shrink-0 ${
              portal.portal_status === 'completed'
                ? 'bg-[#14532D] text-white border-[#14532D]'
                : portal.portal_status === 'action_required'
                ? 'bg-[#FDF2F4] text-[#9F1239] border-[#9F1239]/35'
                : 'bg-[#EEF7F1] text-[#14532D] border-[#14532D]/30'
            }`}
          >
            {portal.portal_status === 'completed'
              ? '开户已获批'
              : portal.portal_status === 'action_required'
              ? `待补充 ${portal.outstanding_items.length} 项材料`
              : '材料已齐备 · 后台复核中'}
          </span>
        </div>

        <div className="p-8 space-y-6 bg-white">
          {receiptBanner && (
            <div className="rounded-[3px] border border-[#14532D]/30 bg-[#EEF7F1] px-4 py-3 text-xs text-[#14532D] flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {receiptBanner}
              </span>
              <button
                type="button"
                onClick={onSwitchBackToReviewer}
                className="text-xs font-semibold underline cursor-pointer shrink-0"
              >
                切回经办分析员查看 AI 自动复核 →
              </button>
            </div>
          )}

          {error && (
            <div className="rounded-[3px] border border-[#9F1239]/30 bg-[#FDF2F4] px-4 py-3 text-xs text-[#9F1239]">
              {error}
            </div>
          )}

          {/* Agent 1：客户进件多轮引导与中英文自然语言预检助手 */}
          {activeApp && (
            <IntakeConciergeBox
              applicationId={portal.application_id}
              companyId={portal.company_id}
              signerId={activeApp.signer_id}
              asOf={portal.as_of}
              demoCue={demoCue}
              onSubmitGeneratedAuthorization={async (file) => {
                const authItem = portal.outstanding_items.find(
                  (i) => i.kind === 'authorization_letter'
                );
                await onSubmitClientFile(
                  file,
                  'authorization_letter',
                  authItem?.request_id ?? null
                );
              }}
            />
          )}

          {/* 待客户提交的清单 */}
          <div className="space-y-4">
            <h2 className="text-sm font-semibold text-[#0B1220]">
              待提交开户材料清单（{portal.outstanding_items.length} 项）
            </h2>

            {portal.outstanding_items.length === 0 ? (
              <div className="rounded-[3px] border border-[#14532D]/25 bg-[#EEF7F1]/50 p-6 text-center space-y-2">
                <FileCheck2 className="w-8 h-8 text-[#14532D] mx-auto" />
                <div className="text-sm font-semibold text-[#0B1220]">
                  所需企业基础材料已全部提交并通过预检
                </div>
                <p className="text-xs text-[#524E46]">
                  后台 AI 尽调助手已自动更新本案状态并推送至银行合规审核员复核，目前无需您再补充文件。
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {portal.outstanding_items.map((item) => {
                  const fb = item.last_submission_feedback;
                  const isMeridianAuth =
                    item.kind === 'authorization_letter' && portal.company_id === 'DE-7721904';
                  return (
                    <div
                      key={`${item.kind}-${item.request_id ?? 'base'}`}
                      className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-5 space-y-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[#0B1220]">
                            {DOC_KIND_LABEL[item.kind] ?? item.kind}
                          </span>
                          {item.request_id && (
                            <span className="px-2 py-0.5 rounded-[2px] bg-[#EFF4FF] border border-[#1E3A8A]/30 text-[#1E3A8A] text-[10px] font-semibold">
                              补件单要求
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-semibold text-[#9F1239]">待您提交</span>
                      </div>

                      <p className="text-xs text-[#3D3A34] leading-relaxed">{item.instruction}</p>

                      {/* 区分：已收件待人工审核 vs 需客户重新提交 */}
                      {fb && fb.status === 'needs_review' ? (
                        <div className="rounded-[3px] border border-[#9A6B2F]/35 bg-[#FBF7EF] px-3.5 py-2.5 text-xs text-[#7C5320] space-y-1">
                          <div className="font-semibold flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              已收到您的文件（{fb.filename}），正在等待银行合规审核员人工核对；如文件有误也可在下方重新上传替换。
                            </span>
                          </div>
                        </div>
                      ) : (
                        fb &&
                        fb.reason_codes.length > 0 && (
                          <div className="rounded-[3px] border border-[#9F1239]/30 bg-[#FDF2F4] px-3.5 py-2.5 text-xs text-[#9F1239] space-y-1">
                            <div className="font-semibold flex items-center gap-1.5">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                需要重新提交（上次提交：{fb.filename} 未通过预检）：
                              </span>
                            </div>
                            {fb.reason_codes.map((code) => (
                              <div key={code} className="pl-5">
                                • {translateReason(code)}
                              </div>
                            ))}
                          </div>
                        )
                      )}

                      {/* 提交动作区 */}
                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        <label className="px-4 py-2 rounded-[3px] bg-[#0B1220] hover:bg-[#1B2740] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                          {busyKey === `upload-${item.kind}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <FileUp className="w-3.5 h-3.5 text-[#C59B43]" />
                          )}
                          上传文件并预检
                          <input
                            type="file"
                            className="hidden"
                            disabled={busyKey !== null}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              void runClientAction(
                                `upload-${item.kind}`,
                                () => onSubmitClientFile(file, item.kind, item.request_id),
                                `已收到「${file.name}」，系统已完成即时预检并同步后台 AI 助手。`
                              );
                            }}
                          />
                        </label>

                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => openDraft(item.kind)}
                          className="px-3.5 py-2 rounded-[3px] border border-[#D4CCB8] bg-white hover:bg-[#F2EDE2] text-[#0B1220] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <PenLine className="w-3.5 h-3.5 text-[#9A6B2F]" />
                          {draftKind === item.kind ? '收起在线填写' : '在线填写提交'}
                        </button>

                        {isMeridianAuth && (
                          <>
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() =>
                                void runClientAction(
                                  'sample-proc',
                                  () =>
                                    onSubmitClientSample('procurement-only.txt', item.request_id),
                                  '已模拟客户提交 procurement-only.txt：系统预检已自动识别权限范围不符并当场提示重交，未打扰审核员。'
                                )
                              }
                              className="px-3 py-2 rounded-[3px] border border-[#9A6B2F]/50 bg-white hover:bg-[#FBF7EF] text-[#7C5320] text-xs font-medium cursor-pointer disabled:opacity-50"
                            >
                              模拟交错文件（仅限采购）
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() =>
                                void runClientAction(
                                  'sample-valid',
                                  () => onSubmitClientSample('valid.txt', item.request_id),
                                  '已提交有效开户授权书（valid.txt），系统预检全部通过并自动流转至后台 AI 与审核员！'
                                )
                              }
                              className="px-3 py-2 rounded-[3px] bg-[#14532D] hover:bg-[#0F3F22] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              模拟提交有效开户授权书
                            </button>
                          </>
                        )}
                      </div>

                      {draftKind === item.kind && (
                        <div className="pt-2 space-y-2">
                          <textarea
                            rows={5}
                            value={draftText}
                            onChange={(e) => setDraftText(e.target.value)}
                            className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] bg-white text-xs font-mono"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setDraftKind(null)}
                              className="px-3 py-1 rounded-[2px] border border-[#D4CCB8] bg-white text-xs text-[#524E46] cursor-pointer"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null || !draftText.trim()}
                              onClick={() =>
                                void runClientAction(
                                  `draft-${item.kind}`,
                                  async () => {
                                    const f = new File(
                                      [draftText.trim() + '\n'],
                                      `client-${item.kind}.txt`,
                                      { type: 'text/plain' }
                                    );
                                    await onSubmitClientFile(f, item.kind, item.request_id);
                                    setDraftKind(null);
                                  },
                                  `已提交「${DOC_KIND_LABEL[item.kind]}」，系统已完成即时预检并通知后台 AI 复核。`
                                )
                              }
                              className="px-4 py-1 rounded-[2px] bg-[#0B1220] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              确认提交材料
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 已提交记录回执 */}
          {portal.submitted_documents.length > 0 && (
            <div className="pt-5 border-t border-[#EDE7DB] space-y-3">
              <h3 className="text-xs font-semibold text-[#6B665C]">
                已提交材料回执（{portal.submitted_documents.length} 份）
              </h3>
              <div className="divide-y divide-[#EDE7DB]">
                {portal.submitted_documents.map((doc) => (
                  <div
                    key={doc.document_id}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-medium text-[#0B1220]">
                        {DOC_KIND_LABEL[doc.kind] ?? doc.kind}
                      </span>
                      <span className="ml-2 font-mono text-[11px] text-[#6B665C]">
                        {doc.filename}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-[11px] text-[#8C867A]">
                        <Clock className="w-3 h-3 inline mr-1" />
                        {formatShortTime(doc.received_at)}
                      </span>
                      {doc.status === 'accepted' ? (
                        <span className="text-[#14532D] font-semibold inline-flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" /> 已通过
                        </span>
                      ) : doc.status === 'needs_replacement' ? (
                        <span className="text-[#9F1239] font-semibold">需重新提交</span>
                      ) : (
                        <span className="text-[#7C5320] font-medium">已收件 · 待核对</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
