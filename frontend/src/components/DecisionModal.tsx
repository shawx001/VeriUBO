import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, Loader2, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { CHECK_META, LEGACY_CHECK_KEYS } from '../lib/kybLabels';
import { DECISION_TEMPLATE, validateDecisionRationale } from '../lib/rationaleGuard';
import type {
  AssuranceDetail,
  DecisionAction,
  Investigation,
  OnboardingApplication,
  ReviewTier,
} from '../types/onboarding';

interface DecisionModalProps {
  isOpen: boolean;
  app: OnboardingApplication;
  assurance: AssuranceDetail | null;
  investigation: Investigation | null;
  actor: string;
  defaultTier?: ReviewTier;
  onClose: () => void;
  onDecide: (params: {
    action: DecisionAction;
    note: string;
    review_tier: ReviewTier;
    signer: string;
  }) => Promise<void>;
}

const ACTION_LABEL: Record<DecisionAction, string> = {
  approve: '批准开户',
  escalate: '升级复核',
  reject: '拒绝申请',
};

export const DecisionModal: React.FC<DecisionModalProps> = ({
  isOpen,
  app,
  assurance,
  investigation,
  actor,
  defaultTier,
  onClose,
  onDecide,
}) => {
  const isV2 = app.policy === 'corporate_cdd_v2';
  const checkList = isV2
    ? CHECK_META
    : CHECK_META.filter((c) => LEGACY_CHECK_KEYS.includes(c.key));

  const isHighRisk = assurance?.risk?.tier === 'high';
  const riskPreparers = Array.from(
    new Set([assurance?.risk?.actor, assurance?.edd?.actor].filter(Boolean) as string[])
  );
  const canApprove =
    app.blockers.length === 0 && !app.requests.some((r) => r.status === 'open');
  const briefStale =
    isV2 &&
    (!investigation?.brief ||
      investigation.refresh_pending ||
      investigation.brief.ownership_fingerprint !== app.ownership_fingerprint);

  const [action, setAction] = useState<DecisionAction>(canApprove ? 'approve' : 'escalate');
  const [reviewTier, setReviewTier] = useState<ReviewTier>(
    defaultTier ?? (isHighRisk ? 'senior' : 'analyst')
  );
  const [signer, setSigner] = useState<string>(actor);
  const [note, setNote] = useState('');
  const [switchNotice, setSwitchNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setAction(canApprove ? 'approve' : 'escalate');
      setReviewTier(defaultTier ?? (isHighRisk ? 'senior' : 'analyst'));
      setSigner(actor);
      setNote('');
      setSwitchNotice(null);
      setError(null);
    }
  }, [isOpen, canApprove, isHighRisk, actor, defaultTier]);

  if (!isOpen) return null;

  const sameAsPreparer =
    isHighRisk &&
    riskPreparers.some((p) => p.trim().toLowerCase() === signer.trim().toLowerCase());

  const handleChangeAction = (next: DecisionAction) => {
    if (next === action) return;
    setAction(next);
    setNote('');
    setError(null);
    setSwitchNotice(`已切换审批决定为「${ACTION_LABEL[next]}」，请重新填写与当前决定一致的理由。`);
  };

  const rationaleError = note.trim().length > 0 ? validateDecisionRationale(action, note) : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateDecisionRationale(action, note);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onDecide({
        action,
        note: note.trim(),
        review_tier: reviewTier,
        signer: signer.trim() || actor,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '决策提交失败。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/45 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-[4px] border border-[#DDD6C8] shadow-2xl w-full max-w-xl max-h-[92vh] overflow-y-auto">
        <div className="px-6 py-4 border-b border-[#E3DDD0] bg-[#FAF8F3] flex items-center justify-between sticky top-0 z-10">
          <div>
            <h3 className="font-editorial text-lg font-semibold text-[#0B1220]">
              提交人工开户审批决策
            </h3>
            <p className="text-xs text-[#6B665C] mt-0.5">
              本决策将与版本 <span className="font-mono">v{app.version}</span> 及 64 位股权指纹在同一事务内原子写入。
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
          {/* 检查快照 */}
          <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-[#6B665C]">
              <span>{isV2 ? '九项企业尽调状态快照' : '五项历史检查快照'}</span>
              <span className="font-mono text-[#0B1220]">
                指纹: {app.ownership_fingerprint.slice(0, 12)}…
              </span>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 text-center">
              {checkList.map((item) => {
                const st = app.checks[item.key]?.status ?? 'needs_review';
                return (
                  <div
                    key={item.key}
                    className={`rounded-[2px] border px-1.5 py-1.5 text-[11px] font-medium ${
                      st === 'passed'
                        ? 'bg-white border-[#14532D]/30 text-[#14532D]'
                        : 'bg-[#FDF2F4] border-[#9F1239]/30 text-[#9F1239]'
                    }`}
                  >
                    <div className="flex justify-center mb-0.5">
                      {st === 'passed' ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <AlertCircle className="w-3 h-3" />
                      )}
                    </div>
                    {item.shortTitle}
                  </div>
                );
              })}
            </div>
            {!canApprove && (
              <div className="text-[11px] text-[#9F1239] pt-1">
                当前仍有未闭环阻断项或未结案补件单：若此时尝试「批准」，服务端将返回 409 阻断；您也可以直接选择「升级复核」或「拒绝」。
              </div>
            )}
            {canApprove && briefStale && (
              <div className="text-[11px] text-[#7C5320] bg-[#FBF7EF] border border-[#9A6B2F]/30 rounded-[2px] px-2.5 py-1.5">
                提示：后端要求批准前具备最新证据版本的 AI 调查简报。请先在卷宗顶栏点开「AI 调查助手」运行一次刷新简报，否则批准会返回 409。
              </div>
            )}
          </div>

          {/* 决策动作 */}
          <div className="grid grid-cols-3 gap-2">
            {(['approve', 'escalate', 'reject'] as DecisionAction[]).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => handleChangeAction(opt)}
                className={`py-2 px-3 rounded-[3px] border text-xs font-semibold transition-all cursor-pointer ${
                  action === opt
                    ? opt === 'approve'
                      ? 'bg-[#14532D] text-white border-[#14532D]'
                      : opt === 'reject'
                      ? 'bg-[#9F1239] text-white border-[#9F1239]'
                      : 'bg-[#0B1220] text-white border-[#0B1220]'
                    : 'bg-white text-[#3D3A34] border-[#D4CCB8] hover:bg-[#FAF8F3]'
                }`}
              >
                {ACTION_LABEL[opt]}
              </button>
            ))}
          </div>

          {/* 审批层级与独立双人署名 */}
          <div className="rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3.5 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#3D3A34] mb-1">
                  审批人职级 (review_tier)
                </label>
                <select
                  value={reviewTier}
                  onChange={(e) => setReviewTier(e.target.value as ReviewTier)}
                  className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs"
                >
                  <option value="analyst">普通审核员 (analyst)</option>
                  <option value="senior">独立高级审核员 (senior)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#3D3A34] mb-1">
                  本次审批署名 (actor)
                </label>
                <input
                  type="text"
                  required
                  value={signer}
                  onChange={(e) => setSigner(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs font-mono"
                />
              </div>
            </div>

            {isHighRisk && (
              <div className="rounded-[2px] border border-[#9A6B2F]/40 bg-[#FBF7EF] p-2.5 text-[11px] text-[#7C5320] space-y-1.5">
                <div className="flex items-start gap-1.5 font-semibold">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>高风险四眼独立审批校验已生效</span>
                </div>
                <div>
                  风险/EDD 经办人为：
                  <span className="font-mono font-semibold">{riskPreparers.join(', ') || '—'}</span>
                  。批准高风险客户须同时满足：① 职级为 <span className="font-mono">senior</span>；② 审批署名不同于上述经办人。
                </div>
                {sameAsPreparer && (
                  <button
                    type="button"
                    onClick={() => {
                      setReviewTier('senior');
                      setSigner('senior-approver');
                    }}
                    className="px-2.5 py-1 rounded-[2px] bg-[#0B1220] text-white text-[11px] font-medium cursor-pointer"
                  >
                    一键切换为独立高级审核员 (senior-approver)
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 决策理由（切换决定时强制重新确认，防止审计记录自相矛盾） */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-medium text-[#3D3A34]">
                「{ACTION_LABEL[action]}」决策理由（必填）
              </label>
              <button
                type="button"
                onClick={() => {
                  setNote(DECISION_TEMPLATE[action]);
                  setSwitchNotice(null);
                  setError(null);
                }}
                className="text-[11px] text-[#7C5320] hover:text-[#0B1220] underline cursor-pointer"
              >
                填入「{ACTION_LABEL[action]}」参考文案
              </button>
            </div>
            {switchNotice && (
              <div className="rounded-[2px] bg-[#FBF7EF] border border-[#9A6B2F]/40 px-2.5 py-1.5 text-[11px] text-[#7C5320]">
                {switchNotice}
              </div>
            )}
            <textarea
              rows={3}
              required
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                if (error) setError(null);
              }}
              placeholder={DECISION_TEMPLATE[action]}
              className="w-full px-3 py-2 rounded-[3px] border border-[#D4CCB8] text-xs focus:outline-none focus:border-[#0B1220]"
            />
            {rationaleError && <div className="text-[11px] text-[#9F1239]">{rationaleError}</div>}
          </div>

          <div className="text-[11px] text-[#6B665C] flex items-start gap-2 bg-[#FAF8F3] border border-[#E3DDD0] rounded-[3px] p-2.5">
            <ShieldCheck className="w-4 h-4 text-[#9A6B2F] shrink-0 mt-0.5" />
            <span>
              本工作台覆盖九项企业开户尽调与批后复审门禁；切换决策动作会清空旧理由，确保导出审计包中的结论与说明严格一致。
            </span>
          </div>

          {error && (
            <div className="rounded-[3px] bg-[#FDF2F4] border border-[#9F1239]/30 px-3 py-2 text-xs text-[#9F1239] break-words">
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
              disabled={submitting || !note.trim() || Boolean(rationaleError)}
              className="px-4 py-2 rounded-[3px] bg-[#0B1220] hover:bg-[#1C2840] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              确认提交「{ACTION_LABEL[action]}」
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
