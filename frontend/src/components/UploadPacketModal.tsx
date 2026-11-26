import React, { useState } from 'react';
import { FileUp, Loader2, Play, ShieldCheck, X } from 'lucide-react';
import { apiClient } from '../lib/apiClient';
import type { HealthResponse } from '../types/kyc';

interface UploadPacketModalProps {
  isOpen: boolean;
  mode?: HealthResponse['mode'];
  onClose: () => void;
  onCaseCreated: (caseId: string) => Promise<void>;
}

export const UploadPacketModal: React.FC<UploadPacketModalProps> = ({
  isOpen,
  mode,
  onClose,
  onCaseCreated,
}) => {
  const [files, setFiles] = useState<File[]>([]);
  const [targetCompany, setTargetCompany] = useState('');
  const [uboThreshold, setUboThreshold] = useState(25);
  const [mismergeCap, setMismergeCap] = useState(0.01);
  const [submitting, setSubmitting] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isLiveBackend = Boolean(mode);

  if (!isOpen) return null;

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isLiveBackend) {
      setStatusText(
        'Backend server (:8000) is offline — start Codex FastAPI backend to analyze custom PDFs live. Switching to flagship Meridian multi-doc case.'
      );
      setTimeout(() => {
        onCaseCreated('MERIDIAN-2024-001');
        setStatusText(null);
        onClose();
      }, 900);
      return;
    }

    if (files.length === 0) {
      setError('Select at least one PDF or scanned image file.');
      return;
    }

    setSubmitting(true);
    setStatusText('Uploading packet to FastAPI backend...');
    try {
      const fd = new FormData();
      files.forEach((f) => fd.append('files', f));
      if (targetCompany.trim()) fd.append('target_company', targetCompany.trim());
      fd.append('ubo_threshold_pct', String(uboThreshold));
      fd.append('max_mismerge_rate', String(mismergeCap));
      fd.append('run_mode', mode === 'gpu_live' ? 'full_agent' : mode === 'replay_demo' ? 'replay_demo' : 'fast_ocr_verifier');

      const job = await apiClient.analyzePacket(fd);
      setStatusText(`Job ${job.job_id} queued.`);

      // Poll up to 90s
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const st = await apiClient.pollJob(job.job_id);
        setStatusText(`[${st.progress_pct}%] ${st.current_step}`);
        if (st.status === 'completed') {
          await onCaseCreated(st.case_id);
          setFiles([]);
          setStatusText(null);
          onClose();
          return;
        }
        if (st.status === 'failed') {
          throw new Error(st.error || 'Verification job failed.');
        }
      }
      throw new Error('Verification job timed out.');
    } catch (err) {
      setStatusText(null);
      setError(err instanceof Error ? err.message : 'Failed to analyze packet.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2">
            <FileUp className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-bold text-slate-900">
              Analyze Corporate Filing Packet
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="p-1 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleAnalyze} className="p-5 space-y-4">
          {!isLiveBackend && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 leading-relaxed">
              Showcase mode loads the Meridian example. Connect the local backend to process your files.
            </div>
          )}
          {mode === 'cpu_verifier' && (
            <p className="rounded-lg bg-blue-50 border border-blue-200 p-3 text-xs text-blue-900">
              CPU mode renders uploaded pages for review. New, unlabelled filings require analyst extraction of ownership evidence.
            </p>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Target Legal Entity (Optional)
            </label>
            <input
              type="text"
              value={targetCompany}
              onChange={(e) => setTargetCompany(e.target.value)}
              placeholder="e.g. Meridian Global Logistics Holdings LLC"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:border-blue-600"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Filing Documents (PDF, PNG, JPG — Multi-Document Supported)
            </label>
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 rounded-lg p-5 bg-slate-50/60 hover:bg-slate-100/70 transition-colors cursor-pointer">
              <FileUp className="w-6 h-6 text-slate-400 mb-1.5" />
              <span className="text-xs font-medium text-slate-700">
                {files.length > 0
                  ? `${files.length} file(s) selected: ${files.map((f) => f.name).join(', ')}`
                  : 'Drop Cap Tables, Articles, Registry Extracts, or SEC 13D PDFs'}
              </span>
              <span className="text-[11px] text-slate-500 mt-0.5">
                Processed locally on-prem · Zero external PII egress
              </span>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg"
                onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
                className="hidden"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                UBO Cutoff
              </label>
              <select
                value={uboThreshold}
                onChange={(e) => setUboThreshold(Number(e.target.value))}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono bg-white"
              >
                <option value={25}>25.0% (FinCEN Standard)</option>
                <option value={10}>10.0% (High-Risk Jurisdiction)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mis-Merge Risk Cap (α)
              </label>
              <select
                value={mismergeCap}
                onChange={(e) => setMismergeCap(Number(e.target.value))}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono bg-white"
              >
                <option value={0.005}>0.5% (Ultra-Strict)</option>
                <option value={0.01}>1.0% (Compliance Standard)</option>
                <option value={0.02}>2.0% (Fast-Track)</option>
              </select>
            </div>
          </div>

          {statusText && (
            <div className="rounded-lg bg-blue-50 border border-blue-200 p-2.5 text-xs font-mono text-blue-900 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>{statusText}</span>
            </div>
          )}

          {error && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-slate-200">
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              {mode ?? 'Showcase replay'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                {isLiveBackend ? 'Run Verification Agent' : 'Load Flagship Demo Case'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
