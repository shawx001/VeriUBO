import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import type { CaseDetail } from '../types/kyc';
import type { IntakePayload, MonthlyVolumeBand } from '../types/onboarding';

interface NewApplicationModalProps {
  isOpen: boolean;
  actor: string;
  cases: CaseDetail[];
  onClose: () => void;
  onSubmit: (payload: IntakePayload) => Promise<void>;
}

const KNOWN_JURISDICTION_MAP: Record<string, string> = {
  'delaware, usa': 'US-DE',
  'united kingdom': 'GB',
  taiwan: 'TW',
  singapore: 'SG',
  'hong kong': 'HK',
  'cayman islands': 'KY',
  'british virgin islands': 'VG',
  'nevada, usa': 'US-NV',
  'new york, usa': 'US-NY',
  'california, usa': 'US-CA',
};

function deriveTargetDefaults(c?: CaseDetail): {
  companyId: string;
  jurisdiction: string;
  lockedJurisdiction: boolean;
  minAsOf: string;
  targetName: string;
} {
  if (!c) {
    return {
      companyId: 'DE-8834120',
      jurisdiction: 'US-DE',
      lockedJurisdiction: false,
      minAsOf: '2024-10-15',
      targetName: '',
    };
  }
  const target = c.entities.find((ent) => ent.entity_id === c.target_entity_id);
  const rawJur = (target?.jurisdiction ?? '').trim();
  let iso = KNOWN_JURISDICTION_MAP[rawJur.toLowerCase()] ?? '';
  if (!iso && /^[A-Za-z]{2}(-[A-Za-z0-9]{1,3})?$/.test(rawJur)) {
    iso = rawJur.toUpperCase();
  }
  const maxEdgeDate = c.edges.reduce(
    (max, e) => (e.effective_date && e.effective_date > max ? e.effective_date : max),
    '2024-01-01'
  );
  return {
    companyId: target?.registry_id ?? '',
    jurisdiction: iso,
    lockedJurisdiction: Boolean(iso),
    minAsOf: maxEdgeDate,
    targetName: c.target_company,
  };
}

export const NewApplicationModal: React.FC<NewApplicationModalProps> = ({
  isOpen,
  actor,
  cases,
  onClose,
  onSubmit,
}) => {
  const defaultCase = useMemo(
    () =>
      cases.find((c) => c.case_id === 'HELIOS-2024-009') ??
      cases[0],
    [cases]
  );

  const [ownershipCaseId, setOwnershipCaseId] = useState(
    defaultCase?.case_id ?? 'HELIOS-2024-009'
  );
  const [companyId, setCompanyId] = useState(() => deriveTargetDefaults(defaultCase).companyId);
  const [jurisdiction, setJurisdiction] = useState(
    () => deriveTargetDefaults(defaultCase).jurisdiction
  );
  const [repName, setRepName] = useState('Dr. Wei-Chun Lin');
  const [signerId, setSignerId] = useState('PERSON-092');
  const [purpose, setPurpose] = useState('跨境半导体晶圆代工结算与企业司库资金管理。');
  const [registeredAddress, setRegisteredAddress] = useState(
    '1209 Orange Street, Wilmington, DE 19801, USA'
  );
  const [operatingAddress, setOperatingAddress] = useState(
    '88 Science Park Drive, Singapore 118261'
  );
  const [expectedCountries, setExpectedCountries] = useState('US, SG, TW, DE');
  const [volumeBand, setVolumeBand] = useState<MonthlyVolumeBand>('1m_10m');
  const [asOf, setAsOf] = useState(() => new Date().toISOString().slice(0, 10));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedCase = useMemo(
    () => cases.find((c) => c.case_id === ownershipCaseId) ?? defaultCase,
    [cases, ownershipCaseId, defaultCase]
  );

  const derived = useMemo(() => deriveTargetDefaults(selectedCase), [selectedCase]);

  // Synchronize company_id and jurisdiction cleanly whenever modal opens or linked case changes
  useEffect(() => {
    if (!isOpen || !selectedCase) return;
    setOwnershipCaseId(selectedCase.case_id);
    if (derived.companyId) setCompanyId(derived.companyId);
    setJurisdiction(derived.jurisdiction);
    setAsOf((prev) => (prev < derived.minAsOf ? derived.minAsOf : prev));
    setError(null);
  }, [isOpen, selectedCase, derived.companyId, derived.jurisdiction, derived.minAsOf]);

  if (!isOpen) return null;

  const handleSelectCase = (nextId: string) => {
    setOwnershipCaseId(nextId);
    const found = cases.find((c) => c.case_id === nextId);
    const d = deriveTargetDefaults(found);
    setCompanyId(d.companyId);
    setJurisdiction(d.jurisdiction);
    if (asOf < d.minAsOf) setAsOf(d.minAsOf);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const countries = expectedCountries
        .split(/[,，\s]+/)
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^[A-Z]{2}$/.test(c));
      await onSubmit({
        ownership_case_id: ownershipCaseId,
        company_id: companyId.trim(),
        registry_jurisdiction: jurisdiction.trim() ? jurisdiction.trim().toUpperCase() : null,
        representative_name: repName.trim(),
        signer_id: signerId.trim(),
        business_purpose: purpose.trim(),
        business_profile: {
          registered_address: registeredAddress.trim() || null,
          operating_address: operatingAddress.trim() || null,
          expected_countries: countries,
          expected_monthly_volume_band: volumeBand,
          primary_currencies: ['USD'],
        },
        as_of: asOf,
        actor,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '新建申请失败。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/45 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-[4px] border border-[#DDD6C8] shadow-2xl w-full max-w-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E3DDD0] bg-[#FAF8F3] flex items-center justify-between">
          <div>
            <h3 className="font-editorial text-lg font-semibold text-[#0B1220]">
              新建企业开户尽调申请（九项完整政策）
            </h3>
            <p className="text-xs text-[#6B665C] mt-0.5">
              自动同步关联股权案的注册号与注册法域，新建后启用实时公开数据源与九项尽调门禁。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-[#6B665C] hover:text-[#0B1220] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#3D3A34] mb-1">
                关联已有股权案件
              </label>
              <select
                value={ownershipCaseId}
                onChange={(e) => handleSelectCase(e.target.value)}
                className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] text-xs font-mono bg-white"
              >
                {cases.map((c) => (
                  <option key={c.case_id} value={c.case_id}>
                    {c.case_id}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D3A34] mb-1">
                企业注册号 (Company ID)
              </label>
              <input
                type="text"
                required
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] text-xs font-mono"
              />
            </div>
          </div>

          {derived.targetName && (
            <div className="rounded-[3px] bg-[#FAF8F3] border border-[#EDE7DB] px-3 py-2 text-[11px] text-[#524E46]">
              目标企业：<strong className="text-[#0B1220]">{derived.targetName}</strong>
              {derived.companyId && (
                <span className="ml-2 font-mono text-[#6B665C]">
                  （已匹配注册号 {derived.companyId}
                  {derived.jurisdiction ? ` · ${derived.jurisdiction}` : ''}）
                </span>
              )}
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#3D3A34] mb-1">
                注册法域 (ISO 代码)
              </label>
              <input
                type="text"
                placeholder="如 US-DE / GB / TW"
                value={jurisdiction}
                onChange={(e) => setJurisdiction(e.target.value.toUpperCase())}
                className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D3A34] mb-1">
                开户经办人姓名
              </label>
              <input
                type="text"
                required
                value={repName}
                onChange={(e) => setRepName(e.target.value)}
                className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D3A34] mb-1">
                经办人编号
              </label>
              <input
                type="text"
                required
                value={signerId}
                onChange={(e) => setSignerId(e.target.value)}
                className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#3D3A34] mb-1">
              申报开户用途
            </label>
            <textarea
              rows={2}
              required
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] text-xs"
            />
          </div>

          {/* 结构化经营与交易档案（FATF 客户档案） */}
          <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3.5 space-y-2.5">
            <div className="text-[11px] font-semibold text-[#0B1220]">
              结构化经营与交易档案（用于跨区与大额风险联动）
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[#6B665C] mb-1">法定注册地址</label>
                <input
                  type="text"
                  value={registeredAddress}
                  onChange={(e) => setRegisteredAddress(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B665C] mb-1">实际经营地址</label>
                <input
                  type="text"
                  value={operatingAddress}
                  onChange={(e) => setOperatingAddress(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B665C] mb-1">
                  预计交易国家 (ISO 代码，逗号分隔)
                </label>
                <input
                  type="text"
                  value={expectedCountries}
                  onChange={(e) => setExpectedCountries(e.target.value)}
                  placeholder="US, SG, DE"
                  className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B665C] mb-1">预计月交易规模</label>
                <select
                  value={volumeBand}
                  onChange={(e) => setVolumeBand(e.target.value as MonthlyVolumeBand)}
                  className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                >
                  <option value="under_100k">月均 &lt; 10 万美元</option>
                  <option value="100k_1m">月均 10 万 – 100 万美元</option>
                  <option value="1m_10m">月均 100 万 – 1,000 万美元</option>
                  <option value="over_10m">月均 &gt; 1,000 万美元</option>
                </select>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#3D3A34] mb-1">
                审核基准日 (as_of)
              </label>
              <input
                type="date"
                required
                min={derived.minAsOf}
                value={asOf}
                onChange={(e) => setAsOf(e.target.value)}
                className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D3A34] mb-1">
                建单人署名
              </label>
              <input
                type="text"
                disabled
                value={actor}
                className="w-full px-3 py-2 rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] text-xs font-mono text-[#6B665C]"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-[3px] bg-[#FDF2F4] border border-[#9F1239]/30 px-3 py-2 text-xs text-[#9F1239]">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E3DDD0]">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-[3px] border border-[#D4CCB8] text-xs font-medium text-[#3D3A34] hover:bg-[#FAF8F3] cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-[3px] bg-[#0B1220] hover:bg-[#1C2840] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              创建九项尽调申请
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
