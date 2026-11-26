import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CalendarClock,
  CheckCircle2,
  GitBranch,
  Landmark,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  User,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getActiveEdgesForSnapshot } from '../lib/uboSolver';
import type { CaseDetail, OwnershipEdge, OwnershipEntity, UBOResult } from '../types/kyc';

interface OwnershipGraphProps {
  caseData: CaseDetail;
  isLive: boolean;
  saving: boolean;
  selectedEntityId: string | null;
  selectedEdgeId: string | null;
  onSelectEntity: (entityId: string | null) => void;
  onSelectEdge: (edge: OwnershipEdge) => void;
  onChangeSnapshot: (snapshot: string) => void;
  onChangeUboThreshold: (thresholdPct: number) => void;
  onJumpToEvidence: (pageId: string, bboxId: string) => void;
}

interface PositionedNode {
  entity: OwnershipEntity;
  x: number;
  y: number;
  ubo?: UBOResult;
}

const NODE_W = 192;
const NODE_H = 68;

export const OwnershipGraph: React.FC<OwnershipGraphProps> = ({
  caseData,
  isLive,
  saving,
  selectedEntityId,
  selectedEdgeId,
  onSelectEntity,
  onSelectEdge,
  onChangeSnapshot,
  onChangeUboThreshold,
  onJumpToEvidence,
}) => {
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [dragOrigin, setDragOrigin] = useState({ x: 0, y: 0 });

  const visibleEdges = useMemo(
    () =>
      isLive
        ? caseData.edges.filter((edge) => edge.is_active && edge.status !== 'superseded')
        : getActiveEdgesForSnapshot(caseData.edges, caseData.active_snapshot),
    [caseData.edges, caseData.active_snapshot, isLive]
  );

  const visibleEntityIds = useMemo(() => {
    const s = new Set<string>([caseData.target_entity_id]);
    for (const e of visibleEdges) {
      s.add(e.source_id);
      s.add(e.target_id);
    }
    return s;
  }, [visibleEdges, caseData.target_entity_id]);

  const uboMap = useMemo(
    () => new Map(caseData.ubos.map((u) => [u.entity_id, u])),
    [caseData.ubos]
  );

  const { nodes, viewW, viewH } = useMemo(() => {
    const activeEntities = caseData.entities.filter((e) => visibleEntityIds.has(e.entity_id));
    const tiers = new Map<number, OwnershipEntity[]>();
    for (const ent of activeEntities) {
      const t = ent.tier;
      if (!tiers.has(t)) tiers.set(t, []);
      tiers.get(t)!.push(ent);
    }
    const sortedTiers = Array.from(tiers.keys()).sort((a, b) => a - b);
    const maxCount = Math.max(1, ...sortedTiers.map((t) => tiers.get(t)!.length));
    const width = Math.max(760, maxCount * 222 + 80);
    const rowSpacing = 175;
    const height = Math.max(460, sortedTiers.length * rowSpacing + 90);

    const positioned: PositionedNode[] = [];
    sortedTiers.forEach((tierKey, rowIdx) => {
      const group = tiers.get(tierKey)!;
      const y = 78 + rowIdx * rowSpacing;
      const gap = group.length <= 3 ? 256 : 214;
      const totalSpan = (group.length - 1) * gap;
      const startX = width / 2 - totalSpan / 2;
      group.forEach((entity, i) => {
        positioned.push({
          entity,
          x: startX + i * gap,
          y,
          ubo: uboMap.get(entity.entity_id),
        });
      });
    });

    return { nodes: positioned, viewW: width, viewH: height };
  }, [caseData.entities, visibleEntityIds, uboMap]);

  const nodeMap = useMemo(
    () => new Map(nodes.map((n) => [n.entity.entity_id, n])),
    [nodes]
  );

  const highlightedEdgeIds = useMemo(() => {
    const set = new Set<string>();
    if (selectedEdgeId) set.add(selectedEdgeId);
    if (!selectedEntityId) return set;

    const ubo = uboMap.get(selectedEntityId);
    if (ubo && ubo.paths.length > 0) {
      for (const path of ubo.paths) {
        for (let i = 0; i < path.path_entity_ids.length - 1; i++) {
          const u = path.path_entity_ids[i];
          const v = path.path_entity_ids[i + 1];
          for (const e of visibleEdges) {
            if (e.source_id === u && e.target_id === v) set.add(e.edge_id);
          }
        }
      }
      for (const e of visibleEdges) {
        if (e.is_cycle_edge && set.size > 0) set.add(e.edge_id);
      }
    } else {
      for (const e of visibleEdges) {
        if (e.source_id === selectedEntityId || e.target_id === selectedEntityId) {
          set.add(e.edge_id);
        }
      }
    }
    return set;
  }, [selectedEntityId, selectedEdgeId, uboMap, visibleEdges]);

  const targetSum = useMemo(() => {
    return Number(
      visibleEdges
        .filter((e) => e.target_id === caseData.target_entity_id)
        .reduce((acc, e) => acc + e.pct, 0)
        .toFixed(2)
    );
  }, [visibleEdges, caseData.target_entity_id]);

  const selectedUbo = selectedEntityId ? uboMap.get(selectedEntityId) : undefined;
  const selectedEdge = selectedEdgeId
    ? visibleEdges.find((e) => e.edge_id === selectedEdgeId)
    : undefined;

  const uboWinners = caseData.ubos.filter((u) => u.is_ubo);

  return (
    <div className="flex flex-col h-full bg-[#FAF8F3] overflow-hidden">
      {/* 图谱控制顶栏（统一深海蓝 / 暖象牙风格） */}
      <div className="px-4 py-2.5 bg-white border-b border-[#E3DDD0] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <GitBranch className="w-4 h-4 text-[#9A6B2F]" />
            <span className="text-xs font-semibold text-[#0B1220]">
              股权穿透与受益人图谱
            </span>
          </div>

          {/* 股权守恒校验标签 */}
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[2px] text-[11px] font-mono font-medium border ${
              Math.abs(targetSum - 100) <= 0.1
                ? 'bg-[#EEF7F1] text-[#14532D] border-[#14532D]/30'
                : 'bg-[#FBF7EF] text-[#7C5320] border-[#9A6B2F]/40'
            }`}
          >
            {Math.abs(targetSum - 100) <= 0.1 ? (
              <CheckCircle2 className="w-3 h-3 text-[#14532D]" />
            ) : (
              <AlertCircle className="w-3 h-3 text-[#9A6B2F]" />
            )}
            股权合计 {targetSum.toFixed(2)}%
          </span>

          {caseData.cycle_math.has_cycle && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[2px] text-[11px] font-mono font-medium bg-[#FBF7EF] text-[#7C5320] border border-[#9A6B2F]/35">
              循环求解 E = D(I−M)⁻¹
            </span>
          )}
        </div>

        {/* 快照时间 + UBO 阈值切换 + 缩放 */}
        <div className="flex items-center gap-2">
          {caseData.available_snapshots.length > 1 && (
            <div className="flex items-center bg-[#FAF8F3] rounded-[3px] p-0.5 border border-[#DDD6C8]">
              <CalendarClock className="w-3.5 h-3.5 text-[#6B665C] mx-1.5" />
              {caseData.available_snapshots.map((snap) => (
                <button
                  key={snap}
                  disabled={saving}
                  type="button"
                  onClick={() => onChangeSnapshot(snap)}
                  className={`px-2 py-0.5 rounded-[2px] text-[11px] font-mono transition-colors cursor-pointer ${
                    caseData.active_snapshot === snap
                      ? 'bg-[#0B1220] text-white font-semibold'
                      : 'text-[#524E46] hover:text-[#0B1220]'
                  }`}
                >
                  {snap.split(' ')[0]}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center bg-[#FAF8F3] rounded-[3px] p-0.5 border border-[#DDD6C8]">
            <span className="text-[10px] font-mono text-[#6B665C] px-1.5">UBO ≥</span>
            {[25, 10].map((cutoff) => (
              <button
                key={cutoff}
                disabled={saving}
                type="button"
                onClick={() => onChangeUboThreshold(cutoff)}
                className={`px-2 py-0.5 rounded-[2px] text-[11px] font-mono transition-colors cursor-pointer ${
                  caseData.ubo_threshold_pct === cutoff
                    ? 'bg-[#0B1220] text-white font-semibold'
                    : 'text-[#524E46] hover:text-[#0B1220]'
                }`}
                title={cutoff === 25 ? '标准监管阈值 25%' : '高风险法域穿透阈值 10%'}
              >
                {cutoff}%
              </button>
            ))}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setScale((s) => Math.max(0.65, Number((s - 0.1).toFixed(2))))}
              className="p-1 rounded-[3px] border border-[#D4CCB8] bg-white text-[#524E46] hover:bg-[#FAF8F3] cursor-pointer"
              title="缩小图谱"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setScale(1);
                setPan({ x: 0, y: 0 });
              }}
              className="p-1 rounded-[3px] border border-[#D4CCB8] bg-white text-[#524E46] hover:bg-[#FAF8F3] cursor-pointer"
              title="重置视角"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(1.45, Number((s + 0.1).toFixed(2))))}
              className="p-1 rounded-[3px] border border-[#D4CCB8] bg-white text-[#524E46] hover:bg-[#FAF8F3] cursor-pointer"
              title="放大图谱"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 已识别 UBO 与控制人摘要条 */}
      <div className="px-4 py-2 bg-[#FAF8F3] border-b border-[#E3DDD0] flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold text-[#6B665C] shrink-0">
          已识别受益人 (≥{caseData.ubo_threshold_pct}%)：
        </span>
        {uboWinners.length === 0 ? (
          <span className="text-xs text-[#6B665C]">暂无超过阈值的自然人</span>
        ) : (
          uboWinners.map((u) => (
            <button
              key={u.entity_id}
              type="button"
              onClick={() => onSelectEntity(u.entity_id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[3px] text-xs border transition-colors shrink-0 cursor-pointer ${
                selectedEntityId === u.entity_id
                  ? 'bg-[#9F1239] text-white border-[#9F1239]'
                  : 'bg-white text-[#9F1239] border-[#9F1239]/35 hover:bg-[#FDF2F4]'
              }`}
            >
              <ShieldAlert className="w-3 h-3" />
              <span className="font-semibold">{u.name}</span>
              <span className="font-mono font-bold">{u.total_effective_pct.toFixed(2)}%</span>
              {u.indirect_pct > 0 && (
                <span className="text-[10px] opacity-80 font-mono">
                  (间接 {u.indirect_pct.toFixed(1)}%)
                </span>
              )}
            </button>
          ))
        )}
        {caseData.ubos
          .filter((u) => u.is_control_prong && !u.is_ubo)
          .map((ctrl) => (
            <button
              key={ctrl.entity_id}
              type="button"
              onClick={() => onSelectEntity(ctrl.entity_id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[3px] text-xs border transition-colors shrink-0 cursor-pointer ${
                selectedEntityId === ctrl.entity_id
                  ? 'bg-[#0B1220] text-white border-[#0B1220]'
                  : 'bg-white text-[#3D3A34] border-[#D4CCB8] hover:bg-[#F2EDE2]'
              }`}
            >
              <ShieldCheck className="w-3 h-3 text-[#9A6B2F]" />
              <span className="font-medium">{ctrl.name}</span>
              <span className="text-[10px] font-mono opacity-80">
                实际控制人 · {ctrl.total_effective_pct.toFixed(1)}%
              </span>
            </button>
          ))}
      </div>

      {/* 交互式 SVG 股权图谱（暖象牙点阵纸感 + 深海蓝 / 青铜金 / 酒红线条） */}
      <div
        className={`flex-1 relative overflow-hidden ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        style={{
          backgroundImage: 'radial-gradient(#d4ccb8 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest('[data-interactive="true"]')) return;
          setDragging(true);
          setDragOrigin({ x: e.clientX - pan.x, y: e.clientY - pan.y });
        }}
        onMouseMove={(e) => {
          if (!dragging) return;
          setPan({ x: e.clientX - dragOrigin.x, y: e.clientY - dragOrigin.y });
        }}
        onMouseUp={() => setDragging(false)}
        onMouseLeave={() => setDragging(false)}
      >
        <svg
          className="w-full h-full"
          viewBox={`0 0 ${viewW} ${viewH}`}
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            <marker
              id="arrow-verified"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#8C867A" />
            </marker>
            <marker
              id="arrow-active"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#0B1220" />
            </marker>
            <marker
              id="arrow-brass"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#9A6B2F" />
            </marker>
            <marker
              id="arrow-conflict"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#9F1239" />
            </marker>
          </defs>

          <g transform={`translate(${pan.x}, ${pan.y}) scale(${scale})`}>
            {visibleEdges.map((edge) => {
              const src = nodeMap.get(edge.source_id);
              const tgt = nodeMap.get(edge.target_id);
              if (!src || !tgt) return null;

              const isHighlighted = highlightedEdgeIds.has(edge.edge_id);
              const isDimmed =
                (selectedEntityId !== null || selectedEdgeId !== null) && !isHighlighted;
              const isConflict = edge.status === 'conflict' || edge.status === 'needs_review';
              const isZoom = edge.status === 'active_zoom_resolved';

              let d = '';
              let labelX = (src.x + tgt.x) / 2;
              let labelY = (src.y + tgt.y) / 2;

              if (edge.is_cycle_edge && Math.abs(src.y - tgt.y) < 20) {
                const goingRight = src.x < tgt.x;
                const yOffset = goingRight ? -62 : 62;
                const x1 = goingRight ? src.x + NODE_W / 2 - 10 : src.x - NODE_W / 2 + 10;
                const x2 = goingRight ? tgt.x - NODE_W / 2 + 10 : tgt.x + NODE_W / 2 - 10;
                const y1 = src.y + (goingRight ? -16 : 16);
                const y2 = tgt.y + (goingRight ? -16 : 16);
                const cx = (x1 + x2) / 2;
                const cy = src.y + yOffset;
                d = `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`;
                labelX = cx;
                labelY = src.y + yOffset * 0.78;
              } else {
                const x1 = src.x;
                const y1 = src.y + NODE_H / 2;
                const x2 = tgt.x;
                const y2 = tgt.y - NODE_H / 2 - 3;
                const midY = (y1 + y2) / 2;
                d = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
                labelX = (x1 + x2) / 2;
                labelY = midY;
              }

              const strokeColor = isConflict
                ? '#9F1239'
                : isZoom || edge.is_cycle_edge
                ? '#9A6B2F'
                : isHighlighted
                ? '#0B1220'
                : '#A39C8F';

              const marker = isConflict
                ? 'url(#arrow-conflict)'
                : isZoom || edge.is_cycle_edge
                ? 'url(#arrow-brass)'
                : isHighlighted
                ? 'url(#arrow-active)'
                : 'url(#arrow-verified)';

              return (
                <g
                  key={edge.edge_id}
                  data-interactive="true"
                  onClick={() => onSelectEdge(edge)}
                  className="cursor-pointer transition-opacity"
                  opacity={isDimmed ? 0.22 : 1}
                >
                  <path d={d} fill="none" stroke="transparent" strokeWidth={16} />
                  <path
                    d={d}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={
                      isHighlighted ? 2.6 : isConflict || edge.is_cycle_edge ? 2.2 : 1.5
                    }
                    strokeDasharray={
                      isConflict ? '5 4' : edge.is_cycle_edge ? '6 3' : undefined
                    }
                    markerEnd={marker}
                  />
                  <g transform={`translate(${labelX}, ${labelY})`}>
                    <rect
                      x={isZoom ? -44 : -31}
                      y={-11}
                      width={isZoom ? 88 : 62}
                      height={22}
                      rx={3}
                      fill={
                        isConflict
                          ? '#FDF2F4'
                          : isZoom
                          ? '#FBF7EF'
                          : isHighlighted
                          ? '#0B1220'
                          : '#FFFFFF'
                      }
                      stroke={strokeColor}
                      strokeWidth={isHighlighted ? 1.5 : 1}
                    />
                    <text
                      x={0}
                      y={3.5}
                      textAnchor="middle"
                      fontFamily="IBM Plex Mono, monospace"
                      fontSize="11"
                      fontWeight="600"
                      fill={
                        isConflict
                          ? '#9F1239'
                          : isHighlighted && !isZoom
                          ? '#FFFFFF'
                          : isZoom
                          ? '#7C5320'
                          : '#0B1220'
                      }
                    >
                      {edge.pct.toFixed(1)}%{isZoom ? ' 300d' : ''}
                    </text>
                  </g>
                </g>
              );
            })}

            {/* 节点卡片 */}
            {nodes.map(({ entity, x, y, ubo }) => {
              const isSelected = selectedEntityId === entity.entity_id;
              const isUbo = Boolean(ubo?.is_ubo);
              const isTarget = entity.kind === 'target';
              const isConflictNode = visibleEdges.some(
                (e) =>
                  (e.source_id === entity.entity_id || e.target_id === entity.entity_id) &&
                  (e.status === 'conflict' || e.status === 'needs_review')
              );

              const borderClass = isSelected
                ? 'border-[#0B1220] ring-2 ring-[#C59B43]/50'
                : isUbo
                ? 'border-[#9F1239]'
                : isConflictNode && !isTarget
                ? 'border-[#9A6B2F]'
                : isTarget
                ? 'border-[#0B1220]'
                : 'border-[#D4CCB8]';

              return (
                <foreignObject
                  key={entity.entity_id}
                  x={x - NODE_W / 2}
                  y={y - NODE_H / 2}
                  width={NODE_W}
                  height={NODE_H + 14}
                  data-interactive="true"
                >
                  <button
                    type="button"
                    onClick={() => onSelectEntity(isSelected ? null : entity.entity_id)}
                    className={`w-full text-left rounded-[4px] border-2 px-2.5 py-2 shadow-xs transition-all cursor-pointer ${borderClass} ${
                      isTarget
                        ? 'bg-[#0B1220] text-white'
                        : 'bg-white text-[#0B1220] hover:border-[#9A6B2F]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-0.5">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] tracking-wide ${
                          isTarget ? 'text-[#E6C57A]' : 'text-[#6B665C]'
                        }`}
                      >
                        {entity.kind === 'natural_person' ? (
                          <User className="w-3 h-3" />
                        ) : entity.kind === 'trust' ? (
                          <Landmark className="w-3 h-3" />
                        ) : (
                          <Building2 className="w-3 h-3" />
                        )}
                        {entity.kind === 'natural_person'
                          ? '自然人'
                          : entity.kind === 'trust'
                          ? '信托架构'
                          : isTarget
                          ? '申请企业主体'
                          : '持股法人'}
                      </span>

                      {isUbo && (
                        <span className="px-1.5 py-0.2 rounded-[2px] bg-[#9F1239] text-white text-[9.5px] font-mono font-bold">
                          UBO {ubo!.total_effective_pct.toFixed(1)}%
                        </span>
                      )}
                      {!isUbo && ubo && ubo.total_effective_pct > 0 && (
                        <span className="px-1.5 py-0.2 rounded-[2px] bg-[#FAF8F3] border border-[#E3DDD0] text-[#3D3A34] text-[9.5px] font-mono font-semibold">
                          {ubo.total_effective_pct.toFixed(1)}%
                        </span>
                      )}
                    </div>

                    <div className="text-xs font-semibold truncate leading-tight">
                      {entity.name}
                    </div>
                    <div
                      className={`text-[10px] font-mono truncate mt-0.5 ${
                        isTarget ? 'text-slate-300' : 'text-[#6B665C]'
                      }`}
                    >
                      {entity.is_control_prong
                        ? `控制权：${entity.control_role}`
                        : entity.registry_id
                        ? `${entity.jurisdiction ?? ''} · ${entity.registry_id}`
                        : entity.jurisdiction ?? '已核验主体'}
                    </div>
                  </button>
                </foreignObject>
              );
            })}
          </g>
        </svg>

        {/* 左下角极简图例 */}
        <div className="absolute bottom-3 left-3 bg-white/95 backdrop-blur-xs border border-[#DDD6C8] rounded-[3px] px-3 py-1.5 flex items-center gap-3 text-[10.5px] text-[#524E46] shadow-2xs">
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-[2px] border-2 border-[#9F1239] bg-[#FDF2F4]" />
            UBO ≥ {caseData.ubo_threshold_pct}%
          </span>
          <span className="flex items-center gap-1">
            <span className="w-3 h-0.5 bg-[#9A6B2F]" />
            300 DPI 修正 / 循环持股
          </span>
          <span className="flex items-center gap-1">
            <span className="w-3 h-0.5 border-t-2 border-dashed border-[#9F1239]" />
            待裁定冲突
          </span>
          <span className="text-[#8C867A] hidden xl:inline">点击节点查看穿透算式 · 点击连线定位原件</span>
        </div>
      </div>

      {/* 底部选中主体穿透算式区 */}
      <div className="border-t border-[#DDD6C8] bg-white px-4 py-3 shrink-0">
        {selectedUbo ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[#0B1220]">{selectedUbo.name}</span>
                <span className="font-mono text-xs font-semibold text-[#0B1220] bg-[#FAF8F3] px-2 py-0.5 rounded-[2px] border border-[#D4CCB8]">
                  合计有效持股：{selectedUbo.total_effective_pct.toFixed(2)}%
                </span>
                <span className="font-mono text-[11px] text-[#6B665C]">
                  （直接 {selectedUbo.direct_pct.toFixed(2)}% + 间接 {selectedUbo.indirect_pct.toFixed(2)}%）
                </span>
              </div>
              <button
                type="button"
                onClick={() => onSelectEntity(null)}
                className="text-[11px] text-[#6B665C] hover:text-[#0B1220] cursor-pointer shrink-0 whitespace-nowrap"
              >
                取消选中
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {selectedUbo.paths.map((p, idx) => (
                <div
                  key={idx}
                  className="text-[11px] font-mono bg-[#FAF8F3] border border-[#E3DDD0] rounded-[2px] px-2 py-1 text-[#3D3A34]"
                >
                  {p.path_labels.join(' → ')}：
                  <span className="text-[#6B665C]">
                    {p.edge_pcts.map((v) => `${v}%`).join(' × ')}
                  </span>{' '}
                  = <span className="font-semibold text-[#0B1220]">{p.effective_pct.toFixed(2)}%</span>
                  {p.via_cycle && <span className="ml-1 text-[#9A6B2F]">[含循环收敛]</span>}
                </div>
              ))}
            </div>
            {caseData.cycle_math.has_cycle && (
              <div className="text-[11px] font-mono text-[#7C5320] bg-[#FBF7EF] border border-[#9A6B2F]/30 rounded-[2px] px-2.5 py-1.5">
                循环股权封闭求解 E = D(I − M)⁻¹：{caseData.cycle_math.explanation}
              </div>
            )}
          </div>
        ) : selectedEdge ? (
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#0B1220] flex flex-wrap items-center gap-2">
                <span>
                  持股关系依据 · {selectedEdge.pct.toFixed(2)}%（{selectedEdge.share_class}）
                </span>
                <span className="font-mono text-[11px] text-[#6B665C]">
                  置信 {(selectedEdge.confidence * 100).toFixed(0)}% · 风险分{' '}
                  {selectedEdge.risk_score.toFixed(2)} / 阈值 τ {caseData.conformal_tau.toFixed(3)}
                </span>
              </div>
              <div className="text-[11px] font-mono text-[#524E46] truncate mt-0.5">
                {selectedEdge.evidence_refs[0]?.snippet}
              </div>
            </div>
            {selectedEdge.evidence_refs[0] && (
              <button
                type="button"
                onClick={() =>
                  onJumpToEvidence(
                    selectedEdge.evidence_refs[0].page_id,
                    selectedEdge.evidence_refs[0].bbox_id
                  )
                }
                className="px-2.5 py-1 rounded-[3px] bg-[#0B1220] text-white text-[11px] font-medium hover:bg-[#1B2740] shrink-0 cursor-pointer"
              >
                定位第 {selectedEdge.evidence_refs[0].page_number} 页原件
              </button>
            )}
          </div>
        ) : caseData.cycle_math.has_cycle ? (
          <div className="text-[11px] font-mono text-[#7C5320]">
            <span className="font-semibold mr-1.5">循环股权矩阵求解已生效：</span>
            {caseData.cycle_math.explanation}
          </div>
        ) : (
          <div className="text-[11px] text-[#6B665C] flex items-center justify-between">
            <span>点击任意股东节点查看多层穿透算式，或点击任意连线高亮左侧原件出处。</span>
            <span className="font-mono text-[#3D3A34]">
              {caseData.ubos.length} 位自然人 · {visibleEdges.length} 条有效持股边
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
