import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  ScanSearch,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CaseDetail, CropInspection, DocumentPage, EvidenceBBox } from '../types/kyc';
import { DocumentFacsimile } from './DocumentFacsimile';
import { apiAssetUrl, apiClient } from '../lib/apiClient';

interface EvidenceViewerProps {
  isLive: boolean;
  caseData: CaseDetail;
  activePageId: string;
  activeBBoxId: string | null;
  activeCropId: string | null;
  onSelectPage: (pageId: string) => void;
  onSelectBBox: (bbox: EvidenceBBox) => void;
  onSelectCrop: (cropId: string | null) => void;
}

const STATUS_STYLE: Record<
  EvidenceBBox['status'],
  { border: string; bg: string; badge: string; label: string }
> = {
  verified: {
    border: 'border-[#14532D]/80',
    bg: 'bg-[#14532D]/10 hover:bg-[#14532D]/18',
    badge: 'bg-[#14532D] text-white',
    label: '已核验',
  },
  active_zoom_resolved: {
    border: 'border-[#9A6B2F]',
    bg: 'bg-[#C59B43]/15 hover:bg-[#C59B43]/25',
    badge: 'bg-[#9A6B2F] text-white',
    label: '300 DPI 已修正',
  },
  needs_review: {
    border: 'border-[#9A6B2F]',
    bg: 'bg-[#C59B43]/15 hover:bg-[#C59B43]/25',
    badge: 'bg-[#7C5320] text-white',
    label: '待复核',
  },
  conflict: {
    border: 'border-[#9F1239]',
    bg: 'bg-[#9F1239]/14 hover:bg-[#9F1239]/22',
    badge: 'bg-[#9F1239] text-white',
    label: '冲突待裁定',
  },
  superseded: {
    border: 'border-[#8C867A] border-dashed',
    bg: 'bg-[#8C867A]/12 hover:bg-[#8C867A]/20',
    badge: 'bg-[#6B665C] text-white',
    label: '历史旧版',
  },
};

export const EvidenceViewer: React.FC<EvidenceViewerProps> = ({
  isLive,
  caseData,
  activePageId,
  activeBBoxId,
  activeCropId,
  onSelectPage,
  onSelectBBox,
  onSelectCrop,
}) => {
  const [zoom, setZoom] = useState(1);
  const [showBoxes, setShowBoxes] = useState(true);
  const [requestedCrop, setRequestedCrop] = useState<CropInspection | null>(null);
  const [cropError, setCropError] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const cropRequest = useRef(0);

  useEffect(() => {
    setInspecting(false);
    setCropError('');
    return () => {
      cropRequest.current++;
    };
  }, [caseData.case_id, activePageId, activeBBoxId]);

  const allPages = useMemo(() => {
    const list: { page: DocumentPage; docName: string; isSupersededDoc: boolean }[] = [];
    for (const doc of caseData.documents) {
      for (const page of doc.pages) {
        list.push({
          page,
          docName: doc.filename,
          isSupersededDoc: Boolean(doc.superseded_by),
        });
      }
    }
    return list;
  }, [caseData.documents]);

  const currentEntry = allPages.find((p) => p.page.page_id === activePageId) ?? allPages[0];
  const currentPage = currentEntry?.page;

  const selectedBox = currentPage?.bboxes.find((b) => b.bbox_id === activeBBoxId);
  const activeCrop = [requestedCrop, ...caseData.crops].find(
    (crop) => crop && crop.crop_id === activeCropId && crop.page_id === currentPage?.page_id
  );
  const cropImage = activeCrop?.image_base64
    ? activeCrop.image_base64.startsWith('data:')
      ? activeCrop.image_base64
      : 'data:image/png;base64,' + activeCrop.image_base64
    : activeCrop?.image_url
    ? apiAssetUrl(activeCrop.image_url)
    : undefined;

  const inspect = async () => {
    if (!currentPage || !selectedBox) return;
    const request = ++cropRequest.current;
    setInspecting(true);
    setCropError('');
    try {
      const crop = await apiClient.requestCrop(caseData.case_id, {
        doc_id: currentPage.doc_id,
        page_number: currentPage.page_number,
        bbox: selectedBox.bbox,
        dpi: 300,
      });
      if (request === cropRequest.current) {
        setRequestedCrop(crop);
        onSelectCrop(crop.crop_id);
      }
    } catch (err) {
      if (request === cropRequest.current) {
        setCropError(err instanceof Error ? err.message : '300 DPI 裁切请求失败。');
      }
    } finally {
      if (request === cropRequest.current) setInspecting(false);
    }
  };

  if (!currentPage) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-[#6B665C] bg-[#FAF8F3]">
        暂无可预览的扫描申报页。
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-white border-r border-[#DDD6C8] overflow-hidden">
      {/* 顶栏工具条 */}
      <div className="px-4 py-2.5 border-b border-[#E3DDD0] flex items-center justify-between gap-2 bg-[#FAF8F3]">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-[#9A6B2F] shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#0B1220] truncate">
              扫描原件与坐标取证
            </div>
            <div className="text-[11px] font-mono text-[#6B665C] truncate">
              {currentEntry.docName} · 第 {currentPage.page_number}/{currentPage.total_pages_in_doc} 页
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowBoxes((v) => !v)}
            className={`px-2 py-1 rounded-[3px] text-[11px] font-medium border transition-colors flex items-center gap-1 cursor-pointer ${
              showBoxes
                ? 'bg-[#0B1220] text-white border-[#0B1220]'
                : 'bg-white text-[#524E46] border-[#D4CCB8] hover:bg-[#F2EDE2]'
            }`}
            title="显示或隐藏原件定位框"
          >
            {showBoxes ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            定位框
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.85, Number((z - 0.15).toFixed(2))))}
            className="p-1 rounded-[3px] border border-[#D4CCB8] bg-white text-[#524E46] hover:bg-[#F2EDE2] cursor-pointer"
            title="缩小原件"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-mono text-[#524E46] w-10 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
            className="p-1 rounded-[3px] border border-[#D4CCB8] bg-white text-[#524E46] hover:bg-[#F2EDE2] cursor-pointer"
            title="放大原件"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 页码切换条 */}
      <div className="px-3 py-2 border-b border-[#E3DDD0] flex items-center gap-1.5 overflow-x-auto bg-white">
        {allPages.map(({ page, isSupersededDoc }) => {
          const isSelected = page.page_id === currentPage.page_id;
          const hasConflict = page.bboxes.some(
            (b) => b.status === 'conflict' || b.status === 'needs_review'
          );
          const hasZoom = page.bboxes.some((b) => b.status === 'active_zoom_resolved');
          return (
            <button
              key={page.page_id}
              type="button"
              onClick={() => onSelectPage(page.page_id)}
              className={`px-2.5 py-1.5 rounded-[3px] text-left border transition-all shrink-0 cursor-pointer ${
                isSelected
                  ? 'border-[#0B1220] bg-[#FAF8F3] text-[#0B1220]'
                  : 'border-[#E3DDD0] bg-white text-[#524E46] hover:bg-[#FAF8F3]'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-mono font-semibold">
                  第 {page.page_number} 页
                </span>
                <span className="text-[10px] font-mono text-[#8C867A]">
                  {page.filing_date.slice(0, 7)}
                </span>
                {isSupersededDoc && (
                  <span className="text-[9px] px-1 py-0.2 rounded-[2px] bg-[#EDE7DB] text-[#524E46]">
                    旧版
                  </span>
                )}
                {hasZoom && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-[#9A6B2F]"
                    title="含 300 DPI 高清复核修正"
                  />
                )}
                {hasConflict && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-[#9F1239]"
                    title="含待人工复核冲突"
                  />
                )}
              </div>
              <div className="text-[10px] text-[#6B665C] truncate max-w-[130px] mt-0.5">
                {page.title}
              </div>
            </button>
          );
        })}
      </div>

      {/* 扫描件展示画布（暖象牙档案台面） */}
      <div className="flex-1 overflow-auto bg-[#EFECE3] p-4 flex flex-col items-center">
        <div
          className="relative shrink-0 bg-white shadow-md border border-[#D4CCB8] transition-transform origin-top"
          style={{
            width: `${Math.round(430 * zoom)}px`,
            aspectRatio: currentPage.image_url ? undefined : '800 / 1040',
            transform: currentPage.image_url
              ? undefined
              : `rotate(${currentPage.skew_deg * 0.25}deg)`,
          }}
        >
          {currentPage.image_url ? (
            <img
              src={apiAssetUrl(currentPage.image_url)}
              alt={currentPage.title}
              className="w-full h-auto block"
            />
          ) : (
            <DocumentFacsimile
              templateId={currentPage.facsimile_template_id}
              pageTitle={currentPage.title}
              filingDate={currentPage.filing_date}
            />
          )}

          {/* 原件坐标定位框 */}
          {showBoxes &&
            currentPage.bboxes.map((box) => {
              const [x1, y1, x2, y2] = box.bbox;
              const style = STATUS_STYLE[box.status];
              const isActive = box.bbox_id === activeBBoxId;
              return (
                <button
                  key={box.bbox_id}
                  type="button"
                  onClick={() => onSelectBBox(box)}
                  style={{
                    left: `${x1 * 100}%`,
                    top: `${y1 * 100}%`,
                    width: `${(x2 - x1) * 100}%`,
                    height: `${(y2 - y1) * 100}%`,
                  }}
                  className={`absolute border-2 rounded-[2px] transition-all cursor-pointer group ${style.border} ${
                    style.bg
                  } ${
                    isActive
                      ? 'ring-2 ring-[#9A6B2F] ring-offset-1 bbox-active-pulse z-20'
                      : 'z-10'
                  }`}
                  title={box.ocr_text}
                >
                  <span
                    className={`absolute -top-5 left-0 px-1.5 py-0.5 rounded-t text-[9.5px] font-mono whitespace-nowrap shadow-xs pointer-events-none transition-opacity ${
                      style.badge
                    } ${isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                  >
                    {box.label}
                  </span>
                </button>
              );
            })}
        </div>

        {/* 扫描参数条 */}
        <div className="mt-3 flex items-center gap-3 text-[11px] font-mono text-[#6B665C]">
          <span>清晰度：{currentPage.scan_quality.replace(/_/g, ' ')}</span>
          <span>·</span>
          <span>
            纠偏：{currentPage.skew_deg > 0 ? `+${currentPage.skew_deg}°` : `${currentPage.skew_deg}°`}
          </span>
          <span>·</span>
          <span>{currentPage.bboxes.length} 处原件定位</span>
        </div>
      </div>

      {/* 实时 300 DPI 高清放大裁切触发 */}
      {isLive && (
        <div className="border-t border-[#E3DDD0] bg-[#FAF8F3] px-3.5 py-2 text-xs flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={!selectedBox || inspecting}
            onClick={inspect}
            className="rounded-[3px] border border-[#0B1220] bg-white hover:bg-[#0B1220] hover:text-white px-2.5 py-1 text-[#0B1220] text-[11px] font-medium cursor-pointer transition-colors disabled:opacity-40"
          >
            {inspecting ? '正在生成 300 DPI 高清裁切…' : '对选中区域执行 300 DPI 高清放大复核'}
          </button>
          {cropError && (
            <p role="alert" className="text-[11px] text-[#9F1239]">
              {cropError}
            </p>
          )}
        </div>
      )}

      {/* 300 DPI 放大裁切复核结果（深海蓝 + 青铜金，与主顶栏一脉相承） */}
      {activeCrop && (
        <div className="border-t border-[#1E293B] bg-[#0B1220] text-[#F8F6F1] p-3.5 shrink-0">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <ScanSearch className="w-3.5 h-3.5 text-[#C59B43] shrink-0" />
              <span className="text-[11px] font-semibold tracking-wide text-[#E6C57A]">
                高清局部裁切复核 ({activeCrop.dpi} DPI)
              </span>
              <span className="text-[10px] font-mono text-slate-400 truncate">
                第 {activeCrop.page_number} 页 · [{activeCrop.bbox.map((v) => v.toFixed(2)).join(', ')}]
              </span>
            </div>
            <button
              type="button"
              onClick={() => onSelectCrop(null)}
              className="text-[11px] text-slate-400 hover:text-white cursor-pointer shrink-0"
            >
              收起
            </button>
          </div>

          {cropImage && (
            <img
              src={cropImage}
              alt="选中区域 300 DPI 局部放大图"
              className="max-h-24 max-w-full object-contain mb-2 rounded-[2px] border border-white/15"
            />
          )}

          <div className="grid grid-cols-2 gap-2 mb-2">
            <div className="rounded-[3px] bg-[#162033] border border-white/10 p-2">
              <div className="text-[10px] text-slate-400 mb-0.5">初次整页识别</div>
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-sm font-semibold text-rose-300 line-through">
                  {activeCrop.raw_ocr_text}
                </span>
                <span className="font-mono text-[10px] text-rose-300">
                  置信 {(activeCrop.raw_confidence * 100).toFixed(0)}%
                </span>
              </div>
            </div>
            <div className="rounded-[3px] bg-[#162033] border border-[#C59B43]/50 p-2">
              <div className="text-[10px] text-[#E6C57A] mb-0.5 flex items-center gap-1">
                <Sparkles className="w-3 h-3" />
                300 DPI 精读结果
              </div>
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-sm font-semibold text-emerald-300">
                  {activeCrop.reinspected_text}
                </span>
                <span className="font-mono text-[10px] text-emerald-300">
                  置信 {(activeCrop.reinspected_confidence * 100).toFixed(0)}%
                </span>
              </div>
            </div>
          </div>

          {activeCrop.ctc_tokens.length > 0 && (
            <div className="mb-2">
              <div className="text-[10px] text-slate-400 mb-1">逐字符识别置信度与备选字符</div>
              <div className="flex items-center gap-1.5">
                {activeCrop.ctc_tokens.map((tok, idx) => {
                  const ambiguous = tok.prob < 0.7;
                  return (
                    <div
                      key={`${tok.char}-${idx}`}
                      className={`flex-1 rounded-[2px] px-1.5 py-1 border text-center font-mono ${
                        ambiguous
                          ? 'bg-[#3A2810] border-[#C59B43] text-[#F5D68E]'
                          : 'bg-[#162033] border-white/10 text-slate-100'
                      }`}
                    >
                      <div className="text-xs font-bold">{tok.char}</div>
                      <div className="text-[9.5px] text-emerald-300">
                        {(tok.prob * 100).toFixed(0)}%
                      </div>
                      {tok.alt_char && tok.alt_prob !== null && tok.alt_prob !== undefined && (
                        <div className="text-[9px] text-slate-400">
                          {tok.alt_char}:{(tok.alt_prob * 100).toFixed(0)}%
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="text-[11px] text-slate-300 leading-snug flex items-start gap-1.5">
            {activeCrop.reinspected_confidence >= 0.85 ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-[#E6C57A] shrink-0 mt-0.5" />
            )}
            <span>{activeCrop.resolved_delta_note}</span>
          </div>
        </div>
      )}
    </div>
  );
};
