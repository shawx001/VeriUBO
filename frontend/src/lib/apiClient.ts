import type {
  CaseDetail,
  CaseSummary,
  CropInspection,
  EvalSummaryResponse,
  HealthResponse,
  ReviewActionType,
} from '../types/kyc';

const RAW_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ||
  'http://127.0.0.1:8000/api/v1';

export const API_BASE = RAW_BASE;
export const API_ORIGIN = RAW_BASE.replace(/\/api\/v1$/, '');

export function resolveApiUrl(pathOrUrl?: string | null): string | null {
  if (!pathOrUrl) return null;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${API_ORIGIN}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

export function apiAssetUrl(pathOrUrl: string): string {
  return resolveApiUrl(pathOrUrl) ?? pathOrUrl;
}

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

export async function fetchApiJson<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = 8000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
    });
    if (!res.ok) {
      let detail: unknown = res.statusText;
      let msg = `HTTP ${res.status}`;
      try {
        const parsed = await res.json();
        detail = parsed?.detail ?? parsed;
        if (typeof detail === 'string') {
          msg = detail;
        } else if (detail && typeof detail === 'object') {
          msg = JSON.stringify(detail);
        }
      } catch {
        const txt = await res.text().catch(() => '');
        if (txt) msg = txt;
      }
      throw new ApiError(res.status, msg, detail);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const apiClient = {
  baseUrl: API_BASE,
  origin: API_ORIGIN,

  async checkHealth(): Promise<HealthResponse | null> {
    try {
      return await fetchApiJson<HealthResponse>('/health', undefined, 2000);
    } catch {
      return null;
    }
  },

  async listCases(): Promise<CaseSummary[]> {
    const data = await fetchApiJson<{ cases: CaseSummary[] }>('/cases');
    return data.cases;
  },

  async getCase(caseId: string): Promise<CaseDetail> {
    return fetchApiJson<CaseDetail>(`/cases/${encodeURIComponent(caseId)}`);
  },

  async submitReview(
    caseId: string,
    payload: {
      item_id: string;
      action: ReviewActionType;
      override_pct?: number;
      reviewer_note?: string;
    }
  ): Promise<CaseDetail> {
    return fetchApiJson<CaseDetail>(`/cases/${encodeURIComponent(caseId)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async updateRiskPolicy(
    caseId: string,
    payload: {
      max_mismerge_rate: number;
      ubo_threshold_pct: number;
      as_of_date?: string | null;
    }
  ): Promise<CaseDetail> {
    return fetchApiJson<CaseDetail>(`/cases/${encodeURIComponent(caseId)}/risk-policy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async requestCrop(
    caseId: string,
    payload: {
      doc_id: string;
      page_number: number;
      bbox: [number, number, number, number];
      dpi?: number;
    }
  ): Promise<CropInspection> {
    return fetchApiJson<CropInspection>(`/cases/${encodeURIComponent(caseId)}/crop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async analyzePacket(formData: FormData): Promise<{ job_id: string; case_id: string; status: string }> {
    return fetchApiJson<{ job_id: string; case_id: string; status: string }>(
      '/cases/analyze',
      { method: 'POST', body: formData },
      15000
    );
  },

  async pollJob(jobId: string): Promise<{
    job_id: string;
    case_id: string;
    status: 'queued' | 'running' | 'completed' | 'failed';
    progress_pct: number;
    current_step: string;
    error?: string | null;
  }> {
    return fetchApiJson(`/jobs/${encodeURIComponent(jobId)}`);
  },

  async getEvalSummary(): Promise<EvalSummaryResponse> {
    return fetchApiJson<EvalSummaryResponse>('/eval/summary');
  },

  async getAuditDossier(caseId: string): Promise<Record<string, unknown>> {
    return fetchApiJson<Record<string, unknown>>(
      `/cases/${encodeURIComponent(caseId)}/audit-dossier`
    );
  },
};
