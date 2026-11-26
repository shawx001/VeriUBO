import React from 'react';
import { CheckCircle2, Cloud, Cpu, Database, GitBranch, Layers, RefreshCw, Terminal } from 'lucide-react';
import { apiClient } from '../lib/apiClient';
import type { HealthResponse } from '../types/kyc';

interface ArchitectureViewProps {
  health: HealthResponse | null;
  cached: boolean;
  onRefreshHealth: () => void;
  checkingHealth: boolean;
}

const ENDPOINTS = [
  { method: 'GET', path: '/api/v1/onboarding/applications', desc: '获取企业开户 KYB 申请列表与阻断项' },
  { method: 'POST', path: '/api/v1/onboarding/applications', desc: '新建企业开户尽调申请（关联已有股权案件）' },
  { method: 'GET', path: '/api/v1/onboarding/applications/{id}', desc: '获取 5 项检查详情、股权指纹、原件与事件流水' },
  { method: 'POST', path: '/api/v1/onboarding/applications/{id}/requests', desc: '发起本地补件请求（乐观锁版本校验）' },
  { method: 'POST', path: '/api/v1/onboarding/applications/{id}/documents', desc: '上传原件或补件回复（≤4 MiB，自动存档 SHA-256）' },
  { method: 'POST', path: '/api/v1/onboarding/applications/{id}/attestations', desc: '审核员确认企业登记、代表人身份或开户用途' },
  { method: 'POST', path: '/api/v1/onboarding/applications/{id}/authority-transcriptions', desc: '扫描授权书逐字段人工转录，服务端重跑规则' },
  { method: 'POST', path: '/api/v1/onboarding/applications/{id}/decisions', desc: '人工批准/拒绝/升级（同事务锁定版本与股权指纹）' },
  { method: 'GET', path: '/api/v1/cases/{case_id}', desc: '多模态股权穿透图、原页扫描图、BBox 与 HITL 队列' },
  { method: 'POST', path: '/api/v1/cases/{case_id}/review', desc: '提交股权同名消歧/复核决定并重算 Leontief 穿透' },
  { method: 'POST', path: '/api/v1/cases/{case_id}/risk-policy', desc: '调整误合并红线 α、UBO 阈值或历史时间快照' },
  { method: 'GET', path: '/api/v1/eval/summary', desc: '获取分层消融实验、风险-覆盖率曲线与 OOD 指标' },
];

export const ArchitectureView: React.FC<ArchitectureViewProps> = ({
  health,
  onRefreshHealth,
  checkingHealth,
}) => {
  return (
    <div className="max-w-[1240px] mx-auto px-6 py-7 space-y-6">
      <div className="dossier-sheet rounded-[4px] p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono">
            <span className={`w-2 h-2 rounded-full ${health ? 'bg-[#14532D]' : 'bg-[#9A6B2F]'}`} />
            <span className="font-semibold text-[#0B1220]">
              {health ? `已连接本地 FastAPI 后端（${health.gpu_name ?? health.mode}）` : '后端未连接（离线展示模式）'}
            </span>
            <span className="text-[#6B665C]">· {apiClient.baseUrl}</span>
          </div>
          <h2 className="font-editorial text-2xl font-semibold text-[#0B1220]">
            系统架构与接口契约（本地训练微调 + 在线 Agent 可接 API）
          </h2>
          <p className="text-xs text-[#524E46]">
            本页说明技术栈分层与后端接口：OCR 与 VLM 微调在本地 RTX 5080 (16GB) 完成以证明后训练深度；在线多轮 Agent 推理既可调用本地权重，也可无缝切换外部大模型 API（OpenAI / DeepSeek / Qwen / Gemini 兼容接口）。
          </p>
        </div>

        <button
          type="button"
          onClick={onRefreshHealth}
          disabled={checkingHealth}
          className="px-4 py-2 rounded-[3px] border border-[#0B1220] bg-white hover:bg-[#FAF8F3] text-xs font-semibold text-[#0B1220] inline-flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
          检测后端连通性
        </button>
      </div>

      {/* 4 层混合架构说明 */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            icon: Layers,
            tag: '第 1 层 · 感知与放大',
            title: 'PP-OCRv4 微调 + 300 DPI 裁剪',
            badge: '本地 5080 训练',
            bullets: [
              '冻结检测器，微调识别末段与 CTC/NRTR 头，专攻 0/O、1/I、小数点混淆',
              '遇到低置信度字符或守恒报错时，按坐标裁切 300 DPI 高清局部复查',
            ],
          },
          {
            icon: GitBranch,
            tag: '第 2 层 · 规则与符号校验',
            title: '5 项 KYB 规则 + Leontief 股权求解',
            badge: '100% 确定性 CPU',
            bullets: [
              '企业登记、身份、用途、授权书（期限/权限/签名）与 SQLite 乐观锁事务',
              '股权守恒校验、时间线覆盖与循环持股矩阵闭式求解 E = D(I - M)^(-1)',
            ],
          },
          {
            icon: Cpu,
            tag: '第 3 层 · 模型后训练',
            title: 'Qwen2.5-VL-7B QLoRA + 非对称 DPO',
            badge: '本地 5080 训练',
            bullets: [
              '4-bit NF4 QLoRA SFT 训练带 BBox 坐标的结构化输出与工具调用',
              '基于校验器构造困难负例做非对称风险 DPO，抑制“静默凑数”和同名误合并',
            ],
          },
          {
            icon: Cloud,
            tag: '第 4 层 · 在线 Agent 编排',
            title: '本地模型 / 外部 API 自由切换',
            badge: '混合推理架构',
            bullets: [
              '本地训练的 7B 权重可满足敏感金融数据不出域要求',
              '演示与复杂多轮 Agent 编排亦支持直接配置外部大模型 API，兼顾速度与上限',
            ],
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.tag} className="dossier-sheet rounded-[4px] p-4 space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-[#9A6B2F]">{card.tag}</span>
                <span className="font-mono text-[10px] bg-[#FAF8F3] border border-[#E3DDD0] px-1.5 py-0.5 rounded-[2px] text-[#524E46]">
                  {card.badge}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Icon className="w-4 h-4 text-[#0B1220] shrink-0" />
                <h3 className="text-xs font-bold text-[#0B1220]">{card.title}</h3>
              </div>
              <ul className="space-y-1.5 text-[11.5px] text-[#524E46] leading-snug">
                {card.bullets.map((b) => (
                  <li key={b} className="flex items-start gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#14532D] shrink-0 mt-0.5" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      {/* 接口契约表 */}
      <div className="dossier-sheet rounded-[4px] overflow-hidden">
        <div className="px-5 py-3 border-b border-[#E3DDD0] bg-[#FAF8F3] flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0B1220]">
            <Terminal className="w-4 h-4 text-[#9A6B2F]" />
            后端 REST 接口契约（onboarding.openapi.json + openapi.yaml）
          </div>
          <span className="font-mono text-[11px] text-[#6B665C]">Swagger: http://127.0.0.1:8000/docs</span>
        </div>
        <div className="divide-y divide-[#EFECE4]">
          {ENDPOINTS.map((ep) => (
            <div key={ep.path} className="px-5 py-2.5 flex items-center gap-4 text-xs">
              <span
                className={`w-11 font-mono text-[11px] font-bold shrink-0 ${
                  ep.method === 'GET' ? 'text-[#14532D]' : 'text-[#9A6B2F]'
                }`}
              >
                {ep.method}
              </span>
              <code className="font-mono text-[11.5px] text-[#0B1220] shrink-0">{ep.path}</code>
              <span className="text-[#524E46] ml-auto truncate">{ep.desc}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="dossier-sheet rounded-[4px] p-4 flex items-center justify-between text-xs text-[#524E46]">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-[#0B1220]" />
          <span>当前后端模式：<strong className="font-mono text-[#0B1220]">{health?.mode ?? 'offline'}</strong></span>
        </div>
        <span className="font-mono text-[11px]">
          GPU: {health?.gpu_name ?? 'RTX 5080 (16GB)'} · Verifier: {health?.models_loaded.verifier ?? 'leontief-cpu-m1'}
        </span>
      </div>
    </div>
  );
};
