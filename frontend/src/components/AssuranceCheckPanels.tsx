import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  CHECK_SPEC,
  MONITORING_CHANGE_LABEL,
  MONITORING_TIER_LABEL,
  PARTY_ROLE_LABEL,
  formatShortTime,
  translateReason,
} from '../lib/kybLabels';
import {
  ATTEST_TEMPLATE,
  SANCTIONS_TEMPLATE,
  validateAttestRationale,
  validateSanctionsRationale,
} from '../lib/rationaleGuard';
import type {
  AssuranceDetail,
  AttestKind,
  DispositionPayload,
  DocumentKind,
  EddPayload,
  MonitoringChangeKind,
  MonitoringDetail,
  MonitoringDisposition,
  MonitoringEventPayload,
  MonitoringPolicyPayload,
  MonitoringReviewPayload,
  MonitoringRiskTier,
  OnboardingApplication,
  OnboardingDocument,
  PartyDetail,
  PartyIdentityPayload,
  RegistryLookupPayload,
  RegistryReviewPayload,
  RequestableDocumentKind,
  RiskPayload,
} from '../types/onboarding';
import { DocumentPickerOrUpload } from './DocumentPickerOrUpload';

type UploadInlineFn = (
  file: File,
  kind: DocumentKind,
  requestId?: string | null
) => Promise<OnboardingDocument | null>;

// ============================================================================
// 02. 独立工商 / LEI 查册 (Calm Single-Column + Progressive Disclosure)
// ============================================================================
export const ExternalRegistryPanel: React.FC<{
  app: OnboardingApplication;
  assurance: AssuranceDetail | null;
  onUploadInline: UploadInlineFn;
  onLookupLei: (payload: Omit<RegistryLookupPayload, 'expected_version' | 'actor'>) => Promise<void>;
  onSubmitRegisterReview: (
    payload: Omit<RegistryReviewPayload, 'expected_version' | 'actor'>
  ) => Promise<void>;
}> = ({ app, assurance, onUploadInline, onLookupLei, onSubmitRegisterReview }) => {
  const reg = assurance?.registry;
  const isDemo = assurance?.source_mode === 'demo';
  const isPassed = reg?.status === 'passed';

  const [showForm, setShowForm] = useState(!isPassed);
  const [formMode, setFormMode] = useState<'lei' | 'manual'>(isDemo ? 'manual' : 'lei');

  const [lei, setLei] = useState(reg?.lei ?? '');
  const [leiNote, setLeiNote] = useState('通过 GLEIF 公开接口核验企业 LEI 法人名称与登记号。');

  const [docId, setDocId] = useState('');
  const [registerUrl, setRegisterUrl] = useState(
    'https://icis.corp.delaware.gov/ecorp/entitysearch/namesearch.aspx'
  );
  const [authority, setAuthority] = useState('Delaware Division of Corporations');
  const [registeredAs, setRegisteredAs] = useState(app.company_id);
  const [legalName, setLegalName] = useState(app.company_name);
  const [standing, setStanding] = useState<'active' | 'inactive' | 'inconclusive'>('active');
  const [manualNote, setManualNote] = useState('已对照官方企业登记网站查册截图核实存续状态。');

  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setRegisteredAs(app.company_id);
    setLegalName(app.company_name);
    setShowForm(reg?.status !== 'passed');
  }, [app.application_id, app.company_id, app.company_name, reg?.status]);

  const run = async (tag: string, fn: () => Promise<void>) => {
    setErr(null);
    setBusy(tag);
    try {
      await fn();
      setShowForm(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '提交失败');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* 已核验摘要（极简留白） */}
      {reg && (reg.legal_name || reg.source) && (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4 text-xs pb-5 border-b border-[#EDE7DB]">
            <div>
              <dt className="text-[11px] text-[#6B665C]">核验法定名称</dt>
              <dd className="font-semibold text-[#0B1220] mt-1">{reg.legal_name ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#6B665C]">工商登记号</dt>
              <dd className="font-mono text-[#0B1220] mt-1">{reg.registered_as ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#6B665C]">存续状态</dt>
              <dd className="font-mono font-semibold text-[#14532D] mt-1">
                {reg.entity_status ?? reg.standing ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#6B665C]">数据来源</dt>
              <dd className="text-[#3D3A34] mt-1">
                {reg.source === 'synthetic_fixture'
                  ? '历史演示工商夹具'
                  : reg.source === 'analyst_registry_extract'
                  ? '人工官方登记查册'
                  : reg.source ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#6B665C]">法域 / 登记机关</dt>
              <dd className="font-mono text-[#3D3A34] mt-1">
                {reg.jurisdiction ?? reg.authority ?? reg.authority_id ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#6B665C]">查册基准日</dt>
              <dd className="font-mono text-[#3D3A34] mt-1">
                {reg.as_of ?? formatShortTime(reg.retrieved_at)}
              </dd>
            </div>
            {(reg.evidence_url || reg.official_register_url) && (
              <div className="col-span-2 sm:col-span-3">
                <dt className="text-[11px] text-[#6B665C]">查册来源链接</dt>
                <dd className="mt-1">
                  <a
                    href={reg.evidence_url ?? reg.official_register_url ?? '#'}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-xs text-[#1E3A8A] hover:underline inline-flex items-center gap-1"
                  >
                    {reg.evidence_url ?? reg.official_register_url}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </dd>
              </div>
            )}
          </dl>

          {isPassed && (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="text-xs font-medium text-[#524E46] hover:text-[#0B1220] inline-flex items-center gap-1 cursor-pointer"
            >
              {showForm ? '收起重新查册表单' : '需要更新？重新查询或提交人工查册'}
              {showForm ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
      )}

      {/* 折叠式查册表单 */}
      {showForm && (
        <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-[#0B1220]">独立工商查册方式</div>
            <div className="inline-flex rounded-[3px] border border-[#D4CCB8] bg-white overflow-hidden text-[11px]">
              {!isDemo && (
                <button
                  type="button"
                  onClick={() => setFormMode('lei')}
                  className={`px-3 py-1 font-medium cursor-pointer ${
                    formMode === 'lei' ? 'bg-[#0B1220] text-white' : 'text-[#524E46]'
                  }`}
                >
                  GLEIF LEI 实时查询
                </button>
              )}
              <button
                type="button"
                onClick={() => setFormMode('manual')}
                className={`px-3 py-1 font-medium cursor-pointer ${
                  formMode === 'manual' ? 'bg-[#0B1220] text-white' : 'text-[#524E46]'
                }`}
              >
                官方登记人工查册
              </button>
            </div>
          </div>

          {formMode === 'lei' && !isDemo ? (
            <div className="space-y-3 max-w-xl">
              <div>
                <label className="block text-[11px] text-[#6B665C] mb-1">20 位 LEI 编码</label>
                <input
                  type="text"
                  value={lei}
                  onChange={(e) => setLei(e.target.value.toUpperCase())}
                  placeholder="例如 549300...（仅发送 LEI，不外传客户材料）"
                  className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] bg-white text-xs font-mono"
                />
              </div>
              <input
                type="text"
                value={leiNote}
                onChange={(e) => setLeiNote(e.target.value)}
                className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
              />
              <button
                type="button"
                disabled={busy !== null || lei.trim().length < 10}
                onClick={() =>
                  void run('lei', () =>
                    onLookupLei({ lei: lei.trim(), note: leiNote.trim() })
                  )
                }
                className="px-4 py-2 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {busy === 'lei' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Globe className="w-3.5 h-3.5 text-[#C59B43]" />
                )}
                查询 GLEIF 公开接口
              </button>
            </div>
          ) : (
            <div className="space-y-3 max-w-2xl">
              <DocumentPickerOrUpload
                label="查册截图 / 官方登记回执"
                allowedKinds={['registry_confirmation']}
                defaultUploadKind="registry_confirmation"
                documents={app.documents}
                selectedDocId={docId}
                onSelectDocId={setDocId}
                onUploadFile={onUploadInline}
                quickNoteFilename="registry-confirmation.txt"
                quickNotePlaceholder={`企业名称：${app.company_name}\n注册号：${app.company_id}\n状态：Active`}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] text-[#6B665C] mb-1">登记法定全称</label>
                  <input
                    type="text"
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#6B665C] mb-1">工商注册号</label>
                  <input
                    type="text"
                    value={registeredAs}
                    onChange={(e) => setRegisteredAs(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#6B665C] mb-1">登记机关</label>
                  <input
                    type="text"
                    value={authority}
                    onChange={(e) => setAuthority(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#6B665C] mb-1">存续状态</label>
                  <select
                    value={standing}
                    onChange={(e) =>
                      setStanding(e.target.value as 'active' | 'inactive' | 'inconclusive')
                    }
                    className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
                  >
                    <option value="active">Active（正常存续）</option>
                    <option value="inactive">Inactive（注销/异常）</option>
                    <option value="inconclusive">Inconclusive（待确认）</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-[#6B665C] mb-1">官方查册网址</label>
                  <input
                    type="url"
                    value={registerUrl}
                    onChange={(e) => setRegisterUrl(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-[#6B665C] mb-1">核验说明</label>
                  <input
                    type="text"
                    value={manualNote}
                    onChange={(e) => setManualNote(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
                  />
                </div>
              </div>
              {err && <div className="text-xs text-[#9F1239]">{err}</div>}
              <button
                type="button"
                disabled={busy !== null || !docId}
                onClick={() =>
                  void run('manual_reg', () =>
                    onSubmitRegisterReview({
                      document_id: docId,
                      official_register_url: registerUrl.trim(),
                      authority: authority.trim(),
                      registered_as: registeredAs.trim(),
                      legal_name: legalName.trim(),
                      standing,
                      note: manualNote.trim(),
                    })
                  )
                }
                className="px-4 py-2 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {busy === 'manual_reg' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                保存人工查册结论
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// 06. 必核自然人身份 (步骤 1: 经办人基础身份建档 identity_record + 步骤 2: 必核人员逐一核验 party_identity)
// ============================================================================
export const PartyIdentitiesPanel: React.FC<{
  app: OnboardingApplication;
  actor: string;
  partyDetail: PartyDetail | null;
  onUploadInline: UploadInlineFn;
  onCreateRequest: (kind: RequestableDocumentKind, note: string) => Promise<void>;
  onAttest: (
    kind: AttestKind,
    documentId: string,
    outcome: 'confirmed' | 'inconclusive',
    note: string
  ) => Promise<void>;
  onSubmitPartyIdentity: (
    payload: Omit<PartyIdentityPayload, 'expected_version' | 'actor'>
  ) => Promise<void>;
}> = ({
  app,
  actor,
  partyDetail,
  onUploadInline,
  onCreateRequest,
  onAttest,
  onSubmitPartyIdentity,
}) => {
  const subjects = partyDetail?.subjects ?? [];
  const firstPending = subjects.find((s) => s.status !== 'passed')?.subject_id ?? null;

  // Step 1: 经办人基础身份材料 (local_checks.identity -> kind='identity_record' + POST /attestations)
  const idCodes = app.checks.identity?.reason_codes ?? [];
  const basicNeedsEvidence =
    idCodes.includes('missing_document') || idCodes.includes('analyst_inconclusive');
  const basicNeedsReview = idCodes.includes('analyst_verification_required');
  const basicPassed = !basicNeedsEvidence && !basicNeedsReview;

  const basicDocs = app.documents
    .filter((d) => d.kind === 'identity_record')
    .slice()
    .reverse();
  const latestBasicDoc = basicDocs[0] ?? null;
  const openBasicRequest =
    app.requests.find((r) => r.kind === 'identity_record' && r.status === 'open') ?? null;

  const [expandBasic, setExpandBasic] = useState(!basicPassed);
  const [basicDocId, setBasicDocId] = useState(latestBasicDoc?.document_id ?? '');
  const [basicOutcome, setBasicOutcome] = useState<'confirmed' | 'inconclusive'>('confirmed');
  const [basicNote, setBasicNote] = useState('');
  const [basicSwitchHint, setBasicSwitchHint] = useState<string | null>(null);
  const [basicBusy, setBasicBusy] = useState<string | null>(null);
  const [basicErr, setBasicErr] = useState<string | null>(null);

  useEffect(() => {
    setExpandBasic(!basicPassed);
  }, [basicPassed, app.application_id]);

  useEffect(() => {
    if (latestBasicDoc) setBasicDocId(latestBasicDoc.document_id);
  }, [latestBasicDoc]);

  const [editingSubjectId, setEditingSubjectId] = useState<string | null>(firstPending);
  const [docId, setDocId] = useState('');
  const [verifiedOn, setVerifiedOn] = useState(partyDetail?.review_day ?? app.as_of);
  const [expiresOn, setExpiresOn] = useState(() => {
    const base = partyDetail?.review_day ?? app.as_of;
    const year = Number(base.slice(0, 4)) || 2026;
    return `${year + 2}${base.slice(4)}`;
  });
  const [method, setMethod] = useState<'document_review' | 'provider_receipt' | 'in_person'>(
    'document_review'
  );
  const [outcome, setOutcome] = useState<'verified' | 'inconclusive' | 'mismatch'>('verified');
  const [source, setSource] = useState('审核员护照与身份核验回执复核');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (firstPending) setEditingSubjectId(firstPending);
  }, [firstPending]);

  useEffect(() => {
    if (partyDetail?.review_day) {
      setVerifiedOn(partyDetail.review_day);
      const year = Number(partyDetail.review_day.slice(0, 4)) || 2026;
      setExpiresOn(`${year + 2}${partyDetail.review_day.slice(4)}`);
    }
  }, [partyDetail?.review_day]);

  const handleBasicAttest = async () => {
    if (!latestBasicDoc) return;
    const vErr = validateAttestRationale(basicOutcome, basicNote);
    if (vErr) {
      setBasicErr(vErr);
      return;
    }
    setBasicErr(null);
    setBasicBusy('attest');
    try {
      await onAttest('identity_record', latestBasicDoc.document_id, basicOutcome, basicNote.trim());
      setBasicNote('');
      setBasicSwitchHint(null);
    } catch (error) {
      setBasicErr(error instanceof Error ? error.message : '提交经办人基础身份核对失败');
    } finally {
      setBasicBusy(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent, subjectId: string, subjectName: string) => {
    e.preventDefault();
    if (!docId) return;
    setErr(null);
    setBusy(true);
    try {
      await onSubmitPartyIdentity({
        subject_id: subjectId,
        subject_name: subjectName,
        document_id: docId,
        verified_on: verifiedOn,
        expires_on: expiresOn,
        method,
        outcome,
        source: source.trim(),
        note: note.trim(),
      });
      setEditingSubjectId(null);
    } catch (error) {
      setErr(error instanceof Error ? error.message : '提交身份核验失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* === 步骤 1：开户经办人基础身份材料建档与人工核对 (identity_record) === */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`w-5 h-5 rounded-full text-[11px] font-mono font-semibold flex items-center justify-center ${
                basicPassed ? 'bg-[#14532D] text-white' : 'bg-[#9F1239] text-white'
              }`}
            >
              {basicPassed ? '✓' : '1'}
            </span>
            <h4 className="text-sm font-semibold text-[#0B1220]">
              经办人基础身份材料建档（{app.representative_name} · {app.signer_id}）
            </h4>
            <span
              className={`text-xs font-medium ${
                basicPassed
                  ? 'text-[#14532D]'
                  : basicNeedsReview
                  ? 'text-[#9A6B2F]'
                  : 'text-[#9F1239]'
              }`}
            >
              {basicPassed ? '已通过' : basicNeedsReview ? '待人工核对确认' : '缺少材料'}
            </span>
          </div>

          {basicPassed && (
            <button
              type="button"
              onClick={() => setExpandBasic((v) => !v)}
              className="text-xs text-[#524E46] hover:text-[#0B1220] underline cursor-pointer"
            >
              {expandBasic ? '收起' : '替换/重核'}
            </button>
          )}
        </div>

        {basicPassed && !expandBasic ? (
          <div className="ml-7 text-xs text-[#6B665C]">
            已归档基础身份材料（<span className="font-mono text-[#0B1220]">{latestBasicDoc?.filename ?? 'identity_record'}</span>）并完成审核员人工核对确认。
          </div>
        ) : (
          <div className="ml-7 rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-4 space-y-3.5 max-w-2xl">
            <div className="text-xs text-[#524E46] leading-relaxed">
              新创建的企业申请须先归档并核对开户经办人的基础身份材料（<span className="font-mono">identity_record</span>），再在下方步骤 2 为全部必核自然人登记个人身份核验凭证。
            </div>

            {openBasicRequest ? (
              <div className="text-xs text-[#1E3A8A] bg-[#EFF4FF] border border-[#1E3A8A]/25 rounded-[2px] px-3 py-2">
                进行中补件单：{openBasicRequest.note}（上传文件将自动回复该补件单）
              </div>
            ) : (
              basicNeedsEvidence && (
                <div>
                  <button
                    type="button"
                    disabled={basicBusy !== null}
                    onClick={async () => {
                      setBasicErr(null);
                      setBasicBusy('req');
                      try {
                        await onCreateRequest(
                          'identity_record',
                          `请提供开户经办人 ${app.representative_name} (${app.signer_id}) 的有效基础身份证明材料。`
                        );
                      } catch (e) {
                        setBasicErr(e instanceof Error ? e.message : '发起补件单失败');
                      } finally {
                        setBasicBusy(null);
                      }
                    }}
                    className="px-3 py-1 rounded-[2px] border border-[#0B1220]/30 bg-white hover:bg-[#0B1220] hover:text-white text-[11px] font-medium text-[#0B1220] cursor-pointer transition-colors"
                  >
                    {basicBusy === 'req' ? '创建中…' : '（可选）向客户发起基础身份补件单'}
                  </button>
                </div>
              )
            )}

            <DocumentPickerOrUpload
              label="经办人基础身份材料 (identity_record)"
              allowedKinds={['identity_record']}
              defaultUploadKind="identity_record"
              documents={app.documents}
              selectedDocId={basicDocId}
              onSelectDocId={setBasicDocId}
              onUploadFile={(file, kind) =>
                onUploadInline(file, kind, openBasicRequest?.request_id ?? null)
              }
              quickNoteFilename="representative-identity-record.txt"
              quickNotePlaceholder={`经办人基础身份证明摘要\n姓名：${app.representative_name}\n编号：${app.signer_id}\n核对状态：原件清晰有效`}
            />

            {latestBasicDoc && (
              <div className="pt-2 border-t border-[#E3DDD0] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#0B1220]">
                    审核员核对最新原件（{latestBasicDoc.filename} · 署名：{actor}）
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setBasicNote(ATTEST_TEMPLATE[basicOutcome]);
                      setBasicSwitchHint(null);
                      setBasicErr(null);
                    }}
                    className="text-[11px] text-[#7C5320] hover:text-[#0B1220] underline cursor-pointer"
                  >
                    填入参考核对意见
                  </button>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (basicOutcome !== 'confirmed') {
                        setBasicOutcome('confirmed');
                        setBasicNote('');
                        setBasicSwitchHint('已切换为「核对一致」，请重新确认核对意见。');
                        setBasicErr(null);
                      }
                    }}
                    className={`px-3 py-1.5 rounded-[3px] border text-xs font-semibold cursor-pointer ${
                      basicOutcome === 'confirmed'
                        ? 'bg-[#14532D] text-white border-[#14532D]'
                        : 'bg-white text-[#3D3A34] border-[#D4CCB8]'
                    }`}
                  >
                    核对一致（通过）
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (basicOutcome !== 'inconclusive') {
                        setBasicOutcome('inconclusive');
                        setBasicNote('');
                        setBasicSwitchHint('已切换为「存疑 / 需重交」，请填写具体存疑原因。');
                        setBasicErr(null);
                      }
                    }}
                    className={`px-3 py-1.5 rounded-[3px] border text-xs font-semibold cursor-pointer ${
                      basicOutcome === 'inconclusive'
                        ? 'bg-[#9F1239] text-white border-[#9F1239]'
                        : 'bg-white text-[#3D3A34] border-[#D4CCB8]'
                    }`}
                  >
                    存疑 / 需重交
                  </button>
                </div>

                {basicSwitchHint && (
                  <div className="text-[11px] text-[#7C5320]">{basicSwitchHint}</div>
                )}

                <input
                  type="text"
                  value={basicNote}
                  onChange={(e) => {
                    setBasicNote(e.target.value);
                    if (basicErr) setBasicErr(null);
                  }}
                  placeholder={ATTEST_TEMPLATE[basicOutcome]}
                  className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                />

                {basicErr && <div className="text-xs text-[#9F1239]">{basicErr}</div>}

                <button
                  type="button"
                  disabled={basicBusy !== null || !basicNote.trim()}
                  onClick={() => void handleBasicAttest()}
                  className="px-4 py-2 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {basicBusy === 'attest' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  确认并保存经办人基础身份核对
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* === 步骤 2：必核自然人名单逐一核验 (party_identity) === */}
      <div className="space-y-3 pt-4 border-t border-[#EDE7DB]">
        <div className="flex items-center gap-2">
          <span
            className={`w-5 h-5 rounded-full text-[11px] font-mono font-semibold flex items-center justify-center ${
              partyDetail?.check.status === 'passed'
                ? 'bg-[#14532D] text-white'
                : 'bg-[#0B1220] text-white'
            }`}
          >
            {partyDetail?.check.status === 'passed' ? '✓' : '2'}
          </span>
          <h4 className="text-sm font-semibold text-[#0B1220]">
            必核自然人身份凭证逐一核验（经办人 / UBO / 实际控制人）
          </h4>
        </div>

        <p className="ml-7 text-xs text-[#6B665C] leading-relaxed">
          名单自动跟随「股权穿透」实时联动：合并同名股东使新自然人达到 UBO 阈值（≥25%）时，该人员会自动出现在下方待核验。
        </p>

        <div className="ml-7 divide-y divide-[#EDE7DB] border-t border-b border-[#EDE7DB]">
          {subjects.map((sub) => {
            const isPending = sub.status !== 'passed';
            const isEditing = editingSubjectId === sub.subject_id;
            return (
              <div key={sub.subject_id} className="py-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isPending ? 'bg-[#9F1239]' : 'bg-[#14532D]'
                      }`}
                    />
                    <span className="text-sm font-semibold text-[#0B1220]">{sub.name}</span>
                    <span className="px-2 py-0.5 rounded-[2px] bg-[#FAF8F3] border border-[#E3DDD0] text-[11px] text-[#524E46]">
                      {PARTY_ROLE_LABEL[sub.role] ?? sub.role}
                    </span>
                    <span className={`text-xs font-medium ${CHECK_SPEC[sub.status].text}`}>
                      {CHECK_SPEC[sub.status].label}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setErr(null);
                      setDocId('');
                      setNote('');
                      setEditingSubjectId(isEditing ? null : sub.subject_id);
                    }}
                    className={`px-3 py-1 rounded-[3px] text-xs font-medium cursor-pointer transition-colors ${
                      isPending
                        ? 'bg-[#0B1220] text-white hover:bg-[#1B2740]'
                        : 'border border-[#D4CCB8] text-[#524E46] hover:text-[#0B1220] bg-white'
                    }`}
                  >
                    {isEditing ? '收起表单' : isPending ? '补齐身份核验' : '更新核验'}
                  </button>
                </div>

                {sub.attestation ? (
                  <div className="pl-4 text-xs text-[#6B665C] flex flex-wrap gap-x-5 gap-y-1">
                    <span>核验日：{sub.attestation.verified_on}</span>
                    <span>有效期至：{sub.attestation.expires_on}</span>
                    <span>审核人：{sub.attestation.actor}</span>
                    <span>来源：{sub.attestation.source}</span>
                  </div>
                ) : (
                  <div className="pl-4 text-xs text-[#9F1239]">
                    尚未核验该自然人身份凭证，请点击右侧「补齐身份核验」归档独立凭证后提交。
                  </div>
                )}

                {sub.reason_codes.length > 0 && (
                  <div className="pl-4 space-y-0.5">
                    {sub.reason_codes.map((code) => (
                      <div key={code} className="text-[11px] text-[#9F1239]">
                        • {translateReason(code)}
                      </div>
                    ))}
                  </div>
                )}

                {isEditing &&
                  (() => {
                    const otherDocIds = new Set(
                      subjects
                        .filter((other) => other.subject_id !== sub.subject_id)
                        .flatMap((other) => other.document_ids)
                    );
                    const otherSha = new Set(
                      app.documents
                        .filter((d) => otherDocIds.has(d.document_id))
                        .map((d) => d.sha256)
                    );
                    const eligibleDocs = app.documents.filter(
                      (d) => !otherDocIds.has(d.document_id) && !otherSha.has(d.sha256)
                    );
                    return (
                  <form
                    onSubmit={(e) => void handleSubmit(e, sub.subject_id, sub.name)}
                    className="mt-2 rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-4 space-y-3.5 max-w-2xl"
                  >
                    <DocumentPickerOrUpload
                      label={`为「${sub.name}」绑定独立身份凭证 (party_identity)`}
                      allowedKinds={['party_identity']}
                      defaultUploadKind="party_identity"
                      documents={eligibleDocs}
                      selectedDocId={docId}
                      onSelectDocId={setDocId}
                      onUploadFile={onUploadInline}
                      quickNoteFilename={`${sub.subject_id.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-id-receipt.txt`}
                      quickNotePlaceholder={`示例：${sub.name}（${PARTY_ROLE_LABEL[sub.role] ?? sub.role}）独立身份核验回执\n签发国：Canada\n出生年份：1986\n核验通过`}
                      helperText="已自动过滤归属于其他人员的凭证，每位必核自然人须使用各自独立的身份凭证。"
                    />

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                      <div>
                        <label className="block text-[11px] text-[#6B665C] mb-1">核验日期</label>
                        <input
                          type="date"
                          required
                          value={verifiedOn}
                          onChange={(e) => setVerifiedOn(e.target.value)}
                          className="w-full px-2 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B665C] mb-1">到期日期</label>
                        <input
                          type="date"
                          required
                          value={expiresOn}
                          onChange={(e) => setExpiresOn(e.target.value)}
                          className="w-full px-2 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B665C] mb-1">核验方式</label>
                        <select
                          value={method}
                          onChange={(e) =>
                            setMethod(
                              e.target.value as 'document_review' | 'provider_receipt' | 'in_person'
                            )
                          }
                          className="w-full px-2 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
                        >
                          <option value="document_review">证件原件核验</option>
                          <option value="provider_receipt">第三方 eKYC 回执</option>
                          <option value="in_person">现场面签</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B665C] mb-1">结论</label>
                        <select
                          value={outcome}
                          onChange={(e) => {
                            const next = e.target.value as 'verified' | 'inconclusive' | 'mismatch';
                            setOutcome(next);
                            setNote('');
                            setErr(null);
                          }}
                          className="w-full px-2 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
                        >
                          <option value="verified">核验通过</option>
                          <option value="inconclusive">证据不足</option>
                          <option value="mismatch">信息不符</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <input
                        type="text"
                        required
                        value={source}
                        onChange={(e) => setSource(e.target.value)}
                        placeholder="凭证来源"
                        className="px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
                      />
                      <input
                        type="text"
                        required
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder={
                          outcome === 'verified'
                            ? '例如：已核验自然人身份凭证姓名、出生日期与有效期，确认无误。'
                            : outcome === 'mismatch'
                            ? '例如：凭证姓名/出生日期与持股登记不一致，核验不符。'
                            : '例如：扫描件模糊或缺少有效期页，暂无法确认。'
                        }
                        className="px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
                      />
                    </div>

                    {err && <div className="text-xs text-[#9F1239]">{err}</div>}

                    <button
                      type="submit"
                      disabled={busy || !docId}
                      className="px-4 py-2 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      保存「{sub.name}」核验结论
                    </button>
                  </form>
                    );
                  })()}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 07. 制裁名单筛查 (Focus FIRST on the Hit, Collapse Clean Subjects!)
// ============================================================================
export const SanctionsPanel: React.FC<{
  app: OnboardingApplication;
  assurance: AssuranceDetail | null;
  onUploadInline: UploadInlineFn;
  onRefreshOfac: () => Promise<void>;
  onRunScreening: (note: string) => Promise<void>;
  onSubmitDisposition: (
    payload: Omit<DispositionPayload, 'expected_version' | 'actor'>
  ) => Promise<void>;
}> = ({
  app,
  assurance,
  onUploadInline,
  onRefreshOfac,
  onRunScreening,
  onSubmitDisposition,
}) => {
  const screening = assurance?.screening ?? null;
  const dispositions = assurance?.dispositions ?? [];
  const hitRows =
    screening?.subjects.flatMap((s) =>
      s.candidates.map((c) => ({ subject: s, candidate: c }))
    ) ?? [];

  const [docId, setDocId] = useState('');
  const [outcome, setOutcome] = useState<'false_positive' | 'confirmed_match'>('false_positive');
  const [note, setNote] = useState('');
  const [switchHint, setSwitchHint] = useState<string | null>(null);
  const [showAllSubjects, setShowAllSubjects] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleSelectOutcome = (next: 'false_positive' | 'confirmed_match') => {
    if (next === outcome) return;
    setOutcome(next);
    setNote('');
    setErr(null);
    setSwitchHint(
      next === 'confirmed_match'
        ? '已切换为「确认命中（永久拦截批准）」，请重新填写与命中结论一致的核查理由。'
        : '已切换为「排除误报」，请重新填写与排除误报一致的区分身份理由。'
    );
  };

  const sanctionsRationaleErr =
    note.trim().length > 0 ? validateSanctionsRationale(outcome, note) : null;

  const run = async (tag: string, fn: () => Promise<void>) => {
    setErr(null);
    setBusy(tag);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* 极简来源摘要行 + 刷新操作 */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#EDE7DB] text-xs">
        <div className="text-[#524E46] flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            名单：
            <strong className="text-[#0B1220]">
              {screening?.provenance?.source === 'VeriUBO synthetic SDN-style fixture'
                ? '本地模拟制裁名单（历史演示夹具）'
                : screening?.provenance?.source ?? '尚未筛查'}
            </strong>
          </span>
          <span className="font-mono text-[11px]">基准日 {screening?.provenance?.as_of ?? '—'}</span>
          <span className="font-mono text-[11px]">
            已筛 {screening?.subjects?.length ?? 0} 个主体 · {hitRows.length} 条近似命中
          </span>
        </div>

        <div className="flex items-center gap-2">
          {assurance?.source_mode === 'live' && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void run('ofac', onRefreshOfac)}
              className="px-3 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white hover:bg-[#FAF8F3] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy === 'ofac' ? 'animate-spin' : ''}`} />
              刷新 OFAC 名单
            </button>
          )}
          <button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              void run('screen', () =>
                onRunScreening('针对当前全量股权主体与经办人重新执行本地制裁名单筛查。')
              )
            }
            className="px-3 py-1.5 rounded-[3px] border border-[#0B1220] text-[#0B1220] hover:bg-[#0B1220] hover:text-white text-xs font-medium cursor-pointer transition-colors disabled:opacity-50"
          >
            {busy === 'screen' ? '筛查中…' : '重新筛查'}
          </button>
        </div>
      </div>

      {/* OFAC 50% Rule (FAQ 401) 受制裁股东持股归集与 Leontief 经济权益穿透卡片 */}
      {assurance?.sanctions_ownership_aggregation &&
        (() => {
          const agg = assurance.sanctions_ownership_aggregation;
          const isPending =
            agg.status === 'screening_required' || agg.status === 'ownership_unavailable';
          const showDetail =
            agg.triggered ||
            agg.status === 'economic_unavailable' ||
            agg.contributors.length > 0 ||
            agg.blocked_owners.length > 0;

          if (isPending) {
            return (
              <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] px-4 py-2.5 text-xs text-[#6B665C] flex items-center justify-between gap-2">
                <span>
                  OFAC 50% Rule（FAQ 401）持股穿透：
                  {agg.status === 'screening_required'
                    ? '待完成当前名单筛查后自动计算'
                    : '待完成关联股权图谱核验后自动计算'}
                </span>
                <span className="font-mono text-[11px]">待核</span>
              </div>
            );
          }

          if (!showDetail) {
            return (
              <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] px-4 py-2.5 text-xs text-[#524E46] flex flex-wrap items-center justify-between gap-2">
                <span>
                  OFAC 50% Rule（FAQ 401）受制裁股东持股穿透：规则归集{' '}
                  <strong className="font-mono text-[#0B1220]">
                    {(agg.blocked_ownership_pct ?? 0).toFixed(2)}%
                  </strong>
                  {' · '}Leontief 经济权益{' '}
                  <strong className="font-mono text-[#0B1220]">
                    {(agg.combined_effective_pct ?? 0).toFixed(2)}%
                  </strong>
                </span>
                <span className="text-[11px] font-medium text-[#14532D]">
                  未触发 50% 红线
                </span>
              </div>
            );
          }

          const rulePct = agg.blocked_ownership_pct ?? 0;
          return (
            <div
              className={`rounded-[3px] border p-4 space-y-3 text-xs ${
                agg.triggered
                  ? 'border-[#9F1239] bg-[#FDF2F4]'
                  : 'border-[#9A6B2F]/40 bg-[#FBF7EF]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-[#0B1220] flex items-center gap-1.5">
                  <ShieldAlert
                    className={`w-4 h-4 ${agg.triggered ? 'text-[#9F1239]' : 'text-[#9A6B2F]'}`}
                  />
                  <span>OFAC 50% Rule 受制裁股东持股穿透（FAQ 401）</span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-[2px] font-mono text-[11px] font-semibold ${
                    agg.triggered
                      ? 'bg-[#9F1239] text-white'
                      : 'bg-white border border-[#9A6B2F]/40 text-[#7C5320]'
                  }`}
                >
                  规则归集 {agg.blocked_ownership_pct !== null ? `${agg.blocked_ownership_pct.toFixed(2)}%` : '待核'} /
                  红线 {agg.threshold_pct}%
                  {agg.triggered ? ' · 已触发拦截' : ''}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="rounded-[2px] bg-white border border-[#E3DDD0] px-3 py-2">
                  <div className="text-[11px] text-[#6B665C]">
                    OFAC FAQ 401 规则归集持股（决定是否触发）
                  </div>
                  <div className="font-mono text-sm font-bold text-[#0B1220] mt-0.5">
                    {agg.blocked_ownership_pct !== null
                      ? `${agg.blocked_ownership_pct.toFixed(2)}%`
                      : '待核'}
                  </div>
                </div>
                <div className="rounded-[2px] bg-white border border-[#E3DDD0] px-3 py-2">
                  <div className="text-[11px] text-[#6B665C]">
                    Leontief 去重经济权益合计
                  </div>
                  <div className="font-mono text-sm font-bold text-[#0B1220] mt-0.5">
                    {agg.status === 'economic_unavailable' || agg.combined_effective_pct === null
                      ? '待复核（经济权益不可用）'
                      : `${agg.combined_effective_pct.toFixed(2)}%`}
                  </div>
                </div>
              </div>

              <div className="relative h-2 bg-white border border-[#E3DDD0] rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    agg.triggered ? 'bg-[#9F1239]' : 'bg-[#9A6B2F]'
                  }`}
                  style={{ width: `${Math.min(100, rulePct)}%` }}
                />
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-[#0B1220]"
                  style={{ left: '50%' }}
                  title="OFAC 50% Rule 监管红线"
                />
              </div>

              {agg.blocked_owners.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] text-[#6B665C]">归集计入的直接受阻股东：</div>
                  <div className="flex flex-wrap gap-2">
                    {agg.blocked_owners.map((b) => (
                      <span
                        key={b.entity_id}
                        className="px-2 py-0.5 rounded-[2px] bg-white border border-[#DDD6C8] text-[11px] text-[#3D3A34]"
                      >
                        {b.name}：<strong className="font-mono">{b.ownership_pct.toFixed(2)}%</strong>
                        <span className="ml-1 text-[10px] text-[#7C5320]">
                          ({b.basis === 'ownership_rule' ? '50% 规则传导受阻' : '直接确认命中'})
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {agg.contributors.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] text-[#6B665C]">已确认受制裁股东经济权益贡献：</div>
                  <div className="flex flex-wrap gap-2">
                    {agg.contributors.map((c) => (
                      <span
                        key={c.subject_id}
                        className="px-2 py-0.5 rounded-[2px] bg-white border border-[#DDD6C8] text-[11px] text-[#3D3A34]"
                      >
                        {c.name}：<strong className="font-mono">{c.effective_pct.toFixed(2)}%</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {agg.triggered && (
                <div className="text-[11px] text-[#9F1239] font-medium">
                  依据 OFAC FAQ 401（50% Rule）：受制裁或规则传导受阻股东对目标企业归集持股达到或超过 50%，目标企业视同受制裁主体，禁止批准开户。
                </div>
              )}
            </div>
          );
        })()}

      {/* 唯一视觉焦点：候选命中核查卡 */}
      {hitRows.length > 0 ? (
        <div className="space-y-4">
          {hitRows.map(({ subject, candidate }) => {
            const disp = dispositions.find(
              (d) =>
                d.subject_id === subject.subject_id &&
                d.candidate_id === candidate.candidate_id
            );
            return (
              <div
                key={`${subject.subject_id}::${candidate.candidate_id}`}
                className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-[#9F1239]" />
                    <span className="text-sm font-semibold text-[#0B1220]">
                      {subject.name}
                      <span className="mx-2 text-[#9A6B2F] font-normal">近似命中</span>
                      {candidate.listed_name}
                    </span>
                    <span className="font-mono text-[11px] text-[#6B665C]">
                      ({candidate.candidate_id})
                    </span>
                  </div>
                  {disp ? (
                    <span
                      className={`px-2.5 py-0.5 rounded-[2px] text-[11px] font-semibold text-white ${
                        disp.outcome === 'false_positive' ? 'bg-[#14532D]' : 'bg-[#9F1239]'
                      }`}
                    >
                      {disp.outcome === 'false_positive' ? '已排除误报' : '已确认命中'}
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-[2px] bg-[#9F1239] text-white text-[11px] font-semibold">
                      待处置
                    </span>
                  )}
                </div>

                {/* 对照关键事实 */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-white border border-[#EDE7DB] rounded-[3px] px-4 py-3">
                  <div>
                    <div className="text-[11px] text-[#6B665C]">命中别名</div>
                    <div className="font-mono font-medium text-[#0B1220] mt-0.5">
                      {candidate.matched_name}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#6B665C]">名单出生年份</div>
                    <div className="font-mono font-medium text-[#0B1220] mt-0.5">
                      {candidate.birth_dates?.join(', ') || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#6B665C]">名单关联地区</div>
                    <div className="font-mono font-medium text-[#0B1220] mt-0.5">
                      {candidate.countries?.join(', ') || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#6B665C]">匹配类型</div>
                    <div className="text-[#3D3A34] mt-0.5">
                      {candidate.match_type === 'alias' ? '别名命中' : candidate.match_type} ·{' '}
                      {candidate.record_type === 'Individual' ? '自然人' : candidate.record_type}
                    </div>
                  </div>
                </div>

                {disp ? (
                  <div className="text-xs text-[#3D3A34]">
                    处置记录（<span className="font-mono">{disp.actor}</span>）：{disp.note}
                  </div>
                ) : (
                  <div className="space-y-3 pt-1 max-w-2xl">
                    <DocumentPickerOrUpload
                      label="区分身份佐证材料 (已预置 screening_evidence.txt，可点「预览」直接比对)"
                      allowedKinds={['screening_evidence']}
                      defaultUploadKind="screening_evidence"
                      documents={app.documents}
                      selectedDocId={docId}
                      onSelectDocId={setDocId}
                      onUploadFile={onUploadInline}
                      quickNoteFilename="screening-comparison.txt"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSelectOutcome('false_positive')}
                          className={`px-3.5 py-1.5 rounded-[3px] border text-xs font-semibold cursor-pointer ${
                            outcome === 'false_positive'
                              ? 'bg-[#14532D] text-white border-[#14532D]'
                              : 'bg-white text-[#3D3A34] border-[#D4CCB8]'
                          }`}
                        >
                          排除误报 (false_positive)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectOutcome('confirmed_match')}
                          className={`px-3.5 py-1.5 rounded-[3px] border text-xs font-semibold cursor-pointer ${
                            outcome === 'confirmed_match'
                              ? 'bg-[#9F1239] text-white border-[#9F1239]'
                              : 'bg-white text-[#3D3A34] border-[#D4CCB8]'
                          }`}
                        >
                          确认命中 (永久拦截批准)
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setNote(SANCTIONS_TEMPLATE[outcome]);
                          setSwitchHint(null);
                          setErr(null);
                        }}
                        className="text-[11px] text-[#7C5320] hover:text-[#0B1220] underline cursor-pointer"
                      >
                        填入「{outcome === 'false_positive' ? '排除误报' : '确认命中'}」参考理由
                      </button>
                    </div>

                    {switchHint && (
                      <div className="rounded-[2px] bg-[#FBF7EF] border border-[#9A6B2F]/40 px-2.5 py-1.5 text-[11px] text-[#7C5320]">
                        {switchHint}
                      </div>
                    )}

                    <textarea
                      rows={2}
                      value={note}
                      onChange={(e) => {
                        setNote(e.target.value);
                        if (err) setErr(null);
                      }}
                      placeholder={SANCTIONS_TEMPLATE[outcome]}
                      className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                    />

                    {sanctionsRationaleErr && (
                      <div className="text-[11px] text-[#9F1239]">{sanctionsRationaleErr}</div>
                    )}
                    {err && <div className="text-xs text-[#9F1239]">{err}</div>}

                    <button
                      type="button"
                      disabled={
                        busy !== null ||
                        !docId ||
                        !note.trim() ||
                        Boolean(sanctionsRationaleErr)
                      }
                      onClick={() => {
                        const vErr = validateSanctionsRationale(outcome, note);
                        if (vErr) {
                          setErr(vErr);
                          return;
                        }
                        void run('disp', async () => {
                          await onSubmitDisposition({
                            document_id: docId,
                            subject_id: subject.subject_id,
                            candidate_id: candidate.candidate_id,
                            outcome,
                            note: note.trim(),
                          });
                          setNote('');
                          setSwitchHint(null);
                        });
                      }}
                      className="px-5 py-2 rounded-[3px] bg-[#0B1220] hover:bg-[#1B2740] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {busy === 'disp' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      保存「{outcome === 'false_positive' ? '排除误报' : '确认命中'}」结论
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="py-6 flex items-center gap-2 text-xs text-[#14532D] font-medium">
          <ShieldCheck className="w-4 h-4" />
          当前全量受筛主体均无制裁名单候选命中。
        </div>
      )}

      {/* 折叠的其余无命中主体清单（不干扰视线） */}
      {screening && screening.subjects.length > 0 && (
        <div className="pt-2 border-t border-[#EDE7DB]">
          <button
            type="button"
            onClick={() => setShowAllSubjects((v) => !v)}
            className="text-xs font-medium text-[#524E46] hover:text-[#0B1220] inline-flex items-center gap-1.5 cursor-pointer"
          >
            {showAllSubjects ? '收起' : '展开'}全部 {screening.subjects.length} 个受筛主体清单
            {showAllSubjects ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {showAllSubjects && (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-6 divide-y sm:divide-y-0 text-xs">
              {screening.subjects.map((s) => (
                <div
                  key={s.subject_id}
                  className="py-2 border-b border-[#EDE7DB] flex items-center justify-between gap-2"
                >
                  <span className="text-[#0B1220] truncate">
                    {s.name}{' '}
                    <span className="text-[11px] text-[#6B665C]">
                      ({PARTY_ROLE_LABEL[s.role] ?? s.role})
                    </span>
                  </span>
                  {s.candidates.length === 0 ? (
                    <span className="text-[11px] text-[#14532D] inline-flex items-center gap-1 shrink-0">
                      <Check className="w-3 h-3" /> 无命中
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-[#9F1239] shrink-0">
                      {s.candidates.length} 候选
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// 08. 风险评级与强化尽调 (Clean Progressive Steps: Step 1 → Step 2 → Step 3)
// ============================================================================
export const CustomerRiskPanel: React.FC<{
  app: OnboardingApplication;
  assurance: AssuranceDetail | null;
  monitoring: MonitoringDetail | null;
  onUploadInline: UploadInlineFn;
  onSubmitRisk: (payload: Omit<RiskPayload, 'expected_version' | 'actor'>) => Promise<void>;
  onSubmitEdd: (payload: Omit<EddPayload, 'expected_version' | 'actor'>) => Promise<void>;
  onSetHighMonitoring: () => Promise<void>;
}> = ({
  app,
  assurance,
  monitoring,
  onUploadInline,
  onSubmitRisk,
  onSubmitEdd,
  onSetHighMonitoring,
}) => {
  const risk = assurance?.risk ?? null;
  const edd = assurance?.edd ?? null;

  const [editRisk, setEditRisk] = useState(!risk);
  const [riskDocId, setRiskDocId] = useState('');
  const [pep, setPep] = useState<'clear' | 'identified' | 'unknown'>(risk?.pep ?? 'clear');
  const [adverseMedia, setAdverseMedia] = useState<'clear' | 'identified' | 'unknown'>(
    risk?.adverse_media ?? 'clear'
  );
  const [elevatedExposure, setElevatedExposure] = useState<boolean>(
    risk?.elevated_exposure ?? true
  );
  const [riskNote, setRiskNote] = useState(
    '已完成全部受益人与经办人 PEP 及负面舆情研判（无命中）；涉及跨境海运贸易结算，评定存在较高业务风险敞口。'
  );

  const [eddDocId, setEddDocId] = useState('');
  const [sof, setSof] = useState(
    edd?.source_of_funds ?? '商业海运运费结算收入，已核对过去 12 个月货运发票与银行收款流水。'
  );
  const [sow, setSow] = useState(
    edd?.source_of_wealth ?? '长期物流经营累积利润，已附经审计财务报表摘要佐证。'
  );
  const [eddNote, setEddNote] = useState('已完成资金与财富来源强化尽调，与企业经营用途一致。');

  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setEditRisk(!risk);
  }, [risk]);

  const run = async (tag: string, fn: () => Promise<void>) => {
    setErr(null);
    setBusy(tag);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy(null);
    }
  };

  const isHighRisk = risk?.tier === 'high';
  const needHighMonitoring = isHighRisk && monitoring?.risk_tier !== 'high';

  return (
    <div className="space-y-6 max-w-2xl">
      {/* 结构化客户档案自动风险提示信号 */}
      {assurance?.profile_risk_signals && assurance.profile_risk_signals.length > 0 && (
        <div className="rounded-[3px] border border-[#9A6B2F]/40 bg-[#FBF7EF] px-4 py-3 text-xs text-[#7C5320] space-y-1">
          <div className="font-semibold">来自企业经营档案的风险提示（供评估业务敞口参考）：</div>
          {assurance.profile_risk_signals.map((sig, i) => (
            <div key={`${sig.code}-${i}`}>• {sig.message}</div>
          ))}
        </div>
      )}

      {/* 步骤 1：PEP / 负面舆情 / 业务敞口 */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span
              className={`w-5 h-5 rounded-full text-[11px] font-mono font-semibold flex items-center justify-center ${
                risk ? 'bg-[#14532D] text-white' : 'bg-[#0B1220] text-white'
              }`}
            >
              {risk ? '✓' : '1'}
            </span>
            <h4 className="text-sm font-semibold text-[#0B1220]">客户风险评估（PEP / 负面舆情 / 业务敞口）</h4>
          </div>
          {risk && (
            <button
              type="button"
              onClick={() => setEditRisk((v) => !v)}
              className="text-xs text-[#524E46] hover:text-[#0B1220] underline cursor-pointer"
            >
              {editRisk ? '收起' : '重新评定'}
            </button>
          )}
        </div>

        {risk && !editRisk ? (
          <div className="ml-7 rounded-[3px] border border-[#EDE7DB] bg-[#FAF8F3] px-4 py-3 text-xs space-y-1.5">
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`px-2 py-0.5 rounded-[2px] text-[11px] font-semibold text-white ${
                  isHighRisk ? 'bg-[#9F1239]' : 'bg-[#14532D]'
                }`}
              >
                {isHighRisk ? '高风险 (High Risk)' : '标准风险 (Standard)'}
              </span>
              <span>PEP：{risk.pep === 'clear' ? '无命中' : risk.pep === 'identified' ? '已识别' : '未知'}</span>
              <span>
                负面舆情：
                {risk.adverse_media === 'clear'
                  ? '无命中'
                  : risk.adverse_media === 'identified'
                  ? '已发现'
                  : '未知'}
              </span>
              <span>高风险敞口：{risk.elevated_exposure ? '是' : '否'}</span>
              <span className="font-mono text-[#6B665C]">经办人：{risk.actor}</span>
            </div>
            <div className="text-[#524E46]">{risk.note}</div>
          </div>
        ) : (
          <div className="ml-7 rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-4 space-y-3.5">
            <DocumentPickerOrUpload
              label="风险研判底稿 (已预置 risk_memo.txt)"
              allowedKinds={['risk_memo']}
              defaultUploadKind="risk_memo"
              documents={app.documents}
              selectedDocId={riskDocId}
              onSelectDocId={setRiskDocId}
              onUploadFile={onUploadInline}
              quickNoteFilename="risk-memo.txt"
            />

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-[#6B665C] mb-1">PEP 政要核查</label>
                <select
                  value={pep}
                  onChange={(e) => setPep(e.target.value as 'clear' | 'identified' | 'unknown')}
                  className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
                >
                  <option value="clear">无 PEP 命中</option>
                  <option value="identified">识别为 PEP（触发高风险）</option>
                  <option value="unknown">暂未知（继续阻断）</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B665C] mb-1">负面舆情核查</label>
                <select
                  value={adverseMedia}
                  onChange={(e) =>
                    setAdverseMedia(e.target.value as 'clear' | 'identified' | 'unknown')
                  }
                  className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
                >
                  <option value="clear">无负面舆情</option>
                  <option value="identified">发现负面舆情（触发高风险）</option>
                  <option value="unknown">暂未知（继续阻断）</option>
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#0B1220] cursor-pointer">
              <input
                type="checkbox"
                checked={elevatedExposure}
                onChange={(e) => setElevatedExposure(e.target.checked)}
                className="accent-[#0B1220]"
              />
              <span>存在跨境/行业高风险敞口（勾选将升为高风险并解锁步骤 2 强化尽调）</span>
            </label>

            <textarea
              rows={2}
              value={riskNote}
              onChange={(e) => setRiskNote(e.target.value)}
              className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
            />

            <button
              type="button"
              disabled={busy !== null || !riskDocId}
              onClick={() =>
                void run('risk', async () => {
                  await onSubmitRisk({
                    document_id: riskDocId,
                    pep,
                    adverse_media: adverseMedia,
                    elevated_exposure: elevatedExposure,
                    note: riskNote.trim(),
                  });
                  setEditRisk(false);
                })
              }
              className="px-5 py-2 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {busy === 'risk' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              保存风险评级
            </button>
          </div>
        )}
      </div>

      {/* 步骤 2：高风险强化尽调 EDD（仅在高风险时展开，不提前堆砌表单！） */}
      {isHighRisk && (
        <div className="space-y-3 pt-4 border-t border-[#EDE7DB]">
          <div className="flex items-center gap-2">
            <span
              className={`w-5 h-5 rounded-full text-[11px] font-mono font-semibold flex items-center justify-center ${
                edd ? 'bg-[#14532D] text-white' : 'bg-[#9F1239] text-white'
              }`}
            >
              {edd ? '✓' : '2'}
            </span>
            <h4 className="text-sm font-semibold text-[#0B1220]">
              高风险强化尽调（资金来源 & 财富来源）
            </h4>
          </div>

          {edd ? (
            <div className="ml-7 rounded-[3px] border border-[#14532D]/30 bg-[#EEF7F1]/60 px-4 py-3 text-xs space-y-1.5">
              <div>
                <strong>资金来源：</strong>
                {edd.source_of_funds}
              </div>
              <div>
                <strong>财富来源：</strong>
                {edd.source_of_wealth}
              </div>
              <div className="text-[11px] text-[#524E46]">
                经办人：<span className="font-mono">{edd.actor}</span>
              </div>
            </div>
          ) : (
            <div className="ml-7 rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-4 space-y-3">
              <DocumentPickerOrUpload
                label="强化尽调底稿 (已预置 edd_memo.txt)"
                allowedKinds={['edd_memo']}
                defaultUploadKind="edd_memo"
                documents={app.documents}
                selectedDocId={eddDocId}
                onSelectDocId={setEddDocId}
                onUploadFile={onUploadInline}
                quickNoteFilename="edd-memo.txt"
              />
              <div>
                <label className="block text-[11px] text-[#6B665C] mb-1">资金来源 (Source of Funds)</label>
                <textarea
                  rows={2}
                  value={sof}
                  onChange={(e) => setSof(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B665C] mb-1">财富来源 (Source of Wealth)</label>
                <textarea
                  rows={2}
                  value={sow}
                  onChange={(e) => setSow(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                />
              </div>
              <button
                type="button"
                disabled={busy !== null || !eddDocId}
                onClick={() =>
                  void run('edd', () =>
                    onSubmitEdd({
                      document_id: eddDocId,
                      source_of_funds: sof.trim(),
                      source_of_wealth: sow.trim(),
                      note: eddNote.trim(),
                    })
                  )
                }
                className="px-5 py-2 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {busy === 'edd' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                提交强化尽调 (EDD)
              </button>
            </div>
          )}
        </div>
      )}

      {/* 步骤 3：高风险 90 天复审一键设置 */}
      {needHighMonitoring && (
        <div className="ml-7 rounded-[3px] border border-[#9A6B2F]/40 bg-[#FBF7EF] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-[#7C5320]">
            最后一步：高风险客户须将批后复审周期设为 <strong>90 天季度审</strong>，并由另一位独立高级审核员批准。
          </span>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void run('mon_high', onSetHighMonitoring)}
            className="px-3.5 py-1.5 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {busy === 'mon_high' ? '设置中…' : '一键设为 90 天复审'}
          </button>
        </div>
      )}

      {err && <div className="text-xs text-[#9F1239]">{err}</div>}
    </div>
  );
};

// ============================================================================
// 09. 批后持续监控 (Clean Segmented Actions — Never 3 Stacked Forms at Once)
// ============================================================================
const CHANGE_ALLOWED_DOCS: Record<MonitoringChangeKind, DocumentKind[]> = {
  registry_change: ['registry_confirmation', 'registry_extract'],
  ownership_change: ['registry_extract', 'registry_confirmation'],
  authority_change: ['authorization_letter'],
  screening_change: ['screening_evidence'],
};

export const MonitoringPanel: React.FC<{
  app: OnboardingApplication;
  monitoring: MonitoringDetail | null;
  onUploadInline: UploadInlineFn;
  onSetPolicy: (payload: Omit<MonitoringPolicyPayload, 'expected_version' | 'actor'>) => Promise<void>;
  onRecordEvent: (payload: MonitoringEventPayload) => Promise<void>;
  onSubmitReview: (
    payload: Omit<MonitoringReviewPayload, 'expected_version' | 'actor'>
  ) => Promise<void>;
}> = ({ app, monitoring, onUploadInline, onSetPolicy, onRecordEvent, onSubmitReview }) => {
  const openAlerts = (monitoring?.alerts ?? []).filter((a) => a.status === 'open');
  const openTargets: { id: string; label: string; allowedKinds: DocumentKind[] }[] = [
    ...openAlerts.map((a) => ({
      id: a.alert_id,
      label: `[变更告警] ${MONITORING_CHANGE_LABEL[a.kind]} (${a.event_key})`,
      allowedKinds: CHANGE_ALLOWED_DOCS[a.kind],
    })),
    ...(monitoring?.periodic_target_id
      ? [
          {
            id: monitoring.periodic_target_id,
            label: `[定期复审到期] ${monitoring.periodic_target_id}`,
            allowedKinds: [
              'registry_confirmation',
              'registry_extract',
              'risk_memo',
            ] as DocumentKind[],
          },
        ]
      : []),
  ];

  const [subTab, setSubTab] = useState<'event' | 'policy' | 'resolve'>(
    openTargets.length > 0 ? 'resolve' : 'policy'
  );
  const [tier, setTier] = useState<MonitoringRiskTier>(monitoring?.risk_tier ?? 'standard');
  const [policyNote, setPolicyNote] = useState('依据当前客户风险评级配置持续复审周期。');

  const [changeKind, setChangeKind] = useState<MonitoringChangeKind>('registry_change');
  const [eventKey, setEventKey] = useState(() => `evt-${Date.now().toString(36).slice(-5)}`);
  const [eventSource, setEventSource] = useState('Delaware Registry Feed');
  const [eventNote, setEventNote] = useState('监测到企业登记变更通知，触发案件重新评估。');

  const [targetId, setTargetId] = useState(openTargets[0]?.id ?? '');
  const [reviewDocId, setReviewDocId] = useState('');
  const [disposition, setDisposition] = useState<MonitoringDisposition>('no_material_change');
  const [reviewNote, setReviewNote] = useState('已核对最新查册凭证并记录复审结论。');

  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (monitoring?.risk_tier) setTier(monitoring.risk_tier);
  }, [monitoring?.risk_tier]);

  useEffect(() => {
    if (openTargets.length > 0 && !openTargets.some((t) => t.id === targetId)) {
      setTargetId(openTargets[0].id);
      setSubTab('resolve');
    }
  }, [openTargets, targetId]);

  const activeTarget = openTargets.find((t) => t.id === targetId) ?? null;

  const run = async (tag: string, fn: () => Promise<void>) => {
    setErr(null);
    setBusy(tag);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6 max-w-2xl">
      {/* 简洁 3 项状态栏 */}
      <dl className="grid grid-cols-3 gap-4 pb-5 border-b border-[#EDE7DB] text-xs">
        <div>
          <dt className="text-[11px] text-[#6B665C]">当前复审频率</dt>
          <dd className="font-semibold text-[#0B1220] mt-1">
            {monitoring ? MONITORING_TIER_LABEL[monitoring.risk_tier].label : '—'}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-[#6B665C]">下次定期复审</dt>
          <dd className="font-mono text-[#0B1220] mt-1">
            {monitoring?.next_review_on ?? '批准后自动排期'}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-[#6B665C]">未闭环告警</dt>
          <dd
            className={`font-semibold mt-1 ${
              monitoring?.blocked ? 'text-[#9F1239]' : 'text-[#14532D]'
            }`}
          >
            {monitoring?.blocked ? `${monitoring.open_count} 项待核销` : '0 项（正常）'}
          </dd>
        </div>
      </dl>

      {monitoring?.overdue && (
        <div className="rounded-[3px] bg-[#FDF2F4] border border-[#9F1239]/30 px-3.5 py-2.5 text-xs text-[#9F1239] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          定期复审已到期，请先在「核销告警」中附证处理。
        </div>
      )}

      {/* 分段切换操作，一次只展示一件事 */}
      <div className="flex items-center gap-2">
        {(
          [
            { id: 'policy', label: '复审周期设置' },
            { id: 'event', label: '录入批后变更（可重开案件）' },
            ...(openTargets.length > 0
              ? [{ id: 'resolve' as const, label: `核销告警 (${openTargets.length})` }]
              : []),
          ] as { id: 'event' | 'policy' | 'resolve'; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`px-3.5 py-1.5 rounded-[3px] text-xs font-medium border cursor-pointer transition-colors ${
              subTab === t.id
                ? 'bg-[#0B1220] text-white border-[#0B1220]'
                : 'bg-white text-[#524E46] border-[#D4CCB8] hover:text-[#0B1220]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'policy' && (
        <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-4 space-y-3">
          <div className="grid grid-cols-3 gap-2">
            {(['low', 'standard', 'high'] as MonitoringRiskTier[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTier(t)}
                className={`py-2 px-2 rounded-[3px] border text-xs font-medium cursor-pointer ${
                  tier === t
                    ? 'bg-[#0B1220] text-white border-[#0B1220]'
                    : 'bg-white text-[#3D3A34] border-[#D4CCB8]'
                }`}
              >
                {MONITORING_TIER_LABEL[t].label}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={policyNote}
              onChange={(e) => setPolicyNote(e.target.value)}
              className="flex-1 px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
            />
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void run('policy', () =>
                  onSetPolicy({ risk_tier: tier, note: policyNote.trim() })
                )
              }
              className="px-4 py-1.5 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {busy === 'policy' ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      )}

      {subTab === 'event' && (
        <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-4 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#6B665C] mb-1">变更类型</label>
              <select
                value={changeKind}
                onChange={(e) => setChangeKind(e.target.value as MonitoringChangeKind)}
                className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
              >
                <option value="registry_change">工商登记信息变更</option>
                <option value="ownership_change">股权/受益人结构变更</option>
                <option value="authority_change">授权书/签字人变更</option>
                <option value="screening_change">制裁/名单新增变化</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#6B665C] mb-1">事件编号</label>
              <input
                type="text"
                value={eventKey}
                onChange={(e) => setEventKey(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white font-mono"
              />
            </div>
          </div>
          <input
            type="text"
            value={eventSource}
            onChange={(e) => setEventSource(e.target.value)}
            placeholder="通知来源"
            className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
          />
          <textarea
            rows={2}
            value={eventNote}
            onChange={(e) => setEventNote(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
          />
          <button
            type="button"
            disabled={busy !== null || !eventKey.trim()}
            onClick={() =>
              void run('event', async () => {
                await onRecordEvent({
                  event_key: eventKey.trim(),
                  kind: changeKind,
                  source: eventSource.trim(),
                  note: eventNote.trim(),
                });
                setEventKey(`evt-${Date.now().toString(36).slice(-5)}`);
              })
            }
            className="px-4 py-2 rounded-[3px] bg-[#9F1239] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {busy === 'event' ? '写入中…' : '录入变更事件并触发告警'}
          </button>
        </div>
      )}

      {subTab === 'resolve' && activeTarget && (
        <div className="rounded-[3px] border border-[#9F1239]/35 bg-[#FAF8F3] p-4 space-y-3 text-xs">
          <select
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
          >
            {openTargets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>

          <DocumentPickerOrUpload
            label="核销佐证材料"
            allowedKinds={activeTarget.allowedKinds}
            defaultUploadKind={activeTarget.allowedKinds[0]}
            documents={app.documents}
            selectedDocId={reviewDocId}
            onSelectDocId={setReviewDocId}
            onUploadFile={onUploadInline}
            quickNoteFilename="monitoring-review-evidence.txt"
          />

          <select
            value={disposition}
            onChange={(e) => setDisposition(e.target.value as MonitoringDisposition)}
            className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
          >
            <option value="no_material_change">核查无实质变化</option>
            <option value="confirmed_change">确认实质变更并已更新证据</option>
          </select>

          <textarea
            rows={2}
            value={reviewNote}
            onChange={(e) => setReviewNote(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white"
          />

          <button
            type="button"
            disabled={busy !== null || !reviewDocId}
            onClick={() =>
              void run('review', () =>
                onSubmitReview({
                  target_id: activeTarget.id,
                  document_id: reviewDocId,
                  disposition,
                  note: reviewNote.trim(),
                })
              )
            }
            className="px-4 py-2 rounded-[3px] bg-[#0B1220] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {busy === 'review' ? '核销中…' : '提交核销结论'}
          </button>
        </div>
      )}

      {/* 历史告警列表（仅存在时显示） */}
      {monitoring && monitoring.alerts.length > 0 && (
        <div className="pt-4 border-t border-[#EDE7DB] space-y-2">
          <div className="text-xs font-semibold text-[#0B1220]">
            变更告警历史 ({monitoring.alerts.length})
          </div>
          <div className="divide-y divide-[#EDE7DB]">
            {monitoring.alerts
              .slice()
              .reverse()
              .map((a) => (
                <div key={a.alert_id} className="py-2.5 text-xs flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium text-[#0B1220]">
                      {MONITORING_CHANGE_LABEL[a.kind]}{' '}
                      <span className="font-mono text-[11px] text-[#6B665C]">({a.event_key})</span>
                    </div>
                    <div className="text-[#524E46] mt-0.5">{a.note}</div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-[2px] text-[10px] font-semibold shrink-0 ${
                      a.status === 'open'
                        ? 'bg-[#9F1239] text-white'
                        : 'bg-[#EEF7F1] text-[#14532D]'
                    }`}
                  >
                    {a.status === 'open' ? '待核销' : '已核销'}
                  </span>
                </div>
              ))}
          </div>
        </div>
      )}

      {err && <div className="text-xs text-[#9F1239]">{err}</div>}
    </div>
  );
};
