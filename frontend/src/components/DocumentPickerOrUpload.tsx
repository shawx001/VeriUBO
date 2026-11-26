import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, FileText, FileUp, Loader2, PenLine } from 'lucide-react';
import { DOC_KIND_LABEL } from '../lib/kybLabels';
import { onboardingApi } from '../lib/onboardingApi';
import type { DocumentKind, OnboardingDocument } from '../types/onboarding';

interface DocumentPickerOrUploadProps {
  label: string;
  allowedKinds: DocumentKind[];
  defaultUploadKind: DocumentKind;
  documents: OnboardingDocument[];
  selectedDocId: string;
  onSelectDocId: (docId: string) => void;
  onUploadFile: (file: File, kind: DocumentKind) => Promise<OnboardingDocument | null>;
  quickNotePlaceholder?: string;
  quickNoteFilename?: string;
  helperText?: string;
}

/**
 * Ultra user-friendly inline evidence picker + 1-click upload / text-receipt archival helper.
 * Eliminates manual UUID copying completely across all 9 CDD checks.
 */
export const DocumentPickerOrUpload: React.FC<DocumentPickerOrUploadProps> = ({
  label,
  allowedKinds,
  defaultUploadKind,
  documents,
  selectedDocId,
  onSelectDocId,
  onUploadFile,
  quickNotePlaceholder,
  quickNoteFilename = 'analyst-evidence.txt',
  helperText,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickText, setQuickText] = useState('');

  const matchingDocs = useMemo(
    () =>
      documents
        .filter((d) => allowedKinds.includes(d.kind))
        .slice()
        .reverse(),
    [documents, allowedKinds]
  );

  // Auto-select latest matching document if nothing valid is currently selected
  useEffect(() => {
    if (
      matchingDocs.length > 0 &&
      (!selectedDocId || !matchingDocs.some((d) => d.document_id === selectedDocId))
    ) {
      onSelectDocId(matchingDocs[0].document_id);
    }
  }, [matchingDocs, selectedDocId, onSelectDocId]);

  const activeDoc = matchingDocs.find((d) => d.document_id === selectedDocId) ?? null;

  useEffect(() => {
    let alive = true;
    setPreviewText(null);
    if (previewOpen && activeDoc && activeDoc.filename.toLowerCase().endsWith('.txt')) {
      void onboardingApi.fetchDocumentText(activeDoc.download_url).then((txt) => {
        if (alive) setPreviewText(txt ?? '（无法预览该文件文本，请点击下载查阅）');
      });
    }
    return () => {
      alive = false;
    };
  }, [previewOpen, activeDoc]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    try {
      const created = await onUploadFile(file, defaultUploadKind);
      if (created) onSelectDocId(created.document_id);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '上传原件失败');
    } finally {
      setUploading(false);
    }
  };

  const handleArchiveQuickNote = async () => {
    if (!quickText.trim()) return;
    setUploadError(null);
    setUploading(true);
    try {
      const file = new File([quickText.trim() + '\n'], quickNoteFilename, {
        type: 'text/plain',
      });
      const created = await onUploadFile(file, defaultUploadKind);
      if (created) {
        onSelectDocId(created.document_id);
        setQuickOpen(false);
        setQuickText('');
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '归档凭证失败');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-2 rounded-[3px] border border-[#E3DDD0] bg-[#FAF8F3] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-[11px] font-semibold text-[#0B1220] flex items-center gap-1.5">
          <FileText className="w-3.5 h-3.5 text-[#9A6B2F]" />
          {label}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => void handleFileChange(e)}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="px-2 py-1 rounded-[2px] border border-[#D4CCB8] bg-white hover:bg-[#F2EDE2] text-[11px] font-medium text-[#0B1220] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            {uploading ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <FileUp className="w-3 h-3 text-[#9A6B2F]" />
            )}
            上传本地文件
          </button>
          <button
            type="button"
            disabled={uploading}
            onClick={() => setQuickOpen((v) => !v)}
            className="px-2 py-1 rounded-[2px] border border-[#D4CCB8] bg-white hover:bg-[#F2EDE2] text-[11px] font-medium text-[#524E46] inline-flex items-center gap-1 cursor-pointer"
          >
            <PenLine className="w-3 h-3" />
            在线录入底稿
          </button>
        </div>
      </div>

      {matchingDocs.length > 0 ? (
        <div className="flex items-center gap-2">
          <select
            value={selectedDocId}
            onChange={(e) => onSelectDocId(e.target.value)}
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white text-xs text-[#0B1220] focus:outline-none focus:border-[#0B1220]"
          >
            {matchingDocs.map((d) => (
              <option key={d.document_id} value={d.document_id}>
                {d.filename} · {DOC_KIND_LABEL[d.kind]} ({d.document_id.slice(0, 8)}…)
              </option>
            ))}
          </select>
          {activeDoc && activeDoc.filename.toLowerCase().endsWith('.txt') && (
            <button
              type="button"
              onClick={() => setPreviewOpen((v) => !v)}
              className="px-2 py-1.5 rounded-[3px] border border-[#D4CCB8] bg-white hover:bg-[#F2EDE2] text-[11px] text-[#3D3A34] inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <Eye className="w-3 h-3" />
              {previewOpen ? '收起' : '预览'}
            </button>
          )}
        </div>
      ) : (
        <div className="text-[11px] text-[#9F1239] bg-white border border-[#9F1239]/25 rounded-[2px] px-2.5 py-2">
          当前尚未归档「{DOC_KIND_LABEL[defaultUploadKind]}」原件。请点击上方「上传本地文件」或「在线录入底稿」归档后再提交结论。
        </div>
      )}

      {helperText && <div className="text-[11px] text-[#6B665C]">{helperText}</div>}

      {previewOpen && activeDoc && (
        <pre className="p-2.5 rounded-[2px] bg-white border border-[#E3DDD0] text-[11px] font-mono text-[#2B2823] whitespace-pre-wrap max-h-40 overflow-y-auto">
          {previewText ?? '正在加载原件内容…'}
        </pre>
      )}

      {quickOpen && (
        <div className="pt-2 border-t border-[#E3DDD0] space-y-2">
          <textarea
            rows={3}
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            placeholder={
              quickNotePlaceholder ??
              `录入 ${DOC_KIND_LABEL[defaultUploadKind]} 摘要或核验凭证内容，系统将以 .txt 原件归档并计算 SHA-256 指纹…`
            }
            className="w-full px-2.5 py-2 rounded-[3px] border border-[#D4CCB8] bg-white text-xs focus:outline-none focus:border-[#0B1220]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setQuickOpen(false)}
              className="px-2.5 py-1 rounded-[2px] border border-[#D4CCB8] bg-white text-[11px] text-[#524E46] cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={uploading || !quickText.trim()}
              onClick={() => void handleArchiveQuickNote()}
              className="px-3 py-1 rounded-[2px] bg-[#0B1220] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
            >
              归档为卷宗原件
            </button>
          </div>
        </div>
      )}

      {uploadError && (
        <div className="text-[11px] text-[#9F1239]">{uploadError}</div>
      )}
    </div>
  );
};
