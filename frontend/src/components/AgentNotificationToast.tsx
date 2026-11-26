import React from 'react';
import { ArrowRight, Bot, ShieldAlert, X } from 'lucide-react';
import { BLOCKER_LABEL } from '../lib/kybLabels';
import type { PersonaProfile } from '../lib/personas';
import type { CheckKey } from '../types/onboarding';

export interface AgentNotificationItem {
  id: string;
  applicationId: string;
  companyName: string;
  title: string;
  summary: string;
  targetCheck?: CheckKey;
  actionLabel: string;
  urgent?: boolean;
  items?: { check: string; question: string }[];
}

interface AgentNotificationToastProps {
  notification: AgentNotificationItem | null;
  persona: PersonaProfile;
  onDismiss: () => void;
  onAction: (item: AgentNotificationItem) => void;
}

/**
 * Proactive non-intrusive bottom-right institutional action card pushed when the
 * background AI Agent finishes triaging a case and surfaces human tasks for the current role.
 */
export const AgentNotificationToast: React.FC<AgentNotificationToastProps> = ({
  notification,
  persona,
  onDismiss,
  onAction,
}) => {
  if (!notification) return null;

  return (
    <div className="fixed bottom-5 right-6 z-40 w-[390px] max-w-[calc(100vw-2rem)] bg-white rounded-[4px] border border-[#DDD6C8] shadow-2xl overflow-hidden">
      <div className="px-4 py-2.5 bg-[#0B1220] text-white flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {notification.urgent ? (
            <ShieldAlert className="w-4 h-4 text-[#F87171] shrink-0" />
          ) : (
            <Bot className="w-4 h-4 text-[#C59B43] shrink-0" />
          )}
          <span className="text-xs font-semibold truncate">{notification.title}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="px-1.5 py-0.5 rounded-[2px] bg-white/10 text-[#E6C57A] text-[10px] font-mono">
            {persona.shortLabel}
          </span>
          <button
            type="button"
            onClick={onDismiss}
            className="text-slate-400 hover:text-white cursor-pointer"
            aria-label="关闭通知"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3">
        <div className="text-xs text-[#2B2823] leading-relaxed">
          <strong className="text-[#0B1220]">{notification.companyName}</strong>：{notification.summary}
        </div>

        {notification.items && notification.items.length > 0 && (
          <div className="space-y-1.5 bg-[#FAF8F3] border border-[#EDE7DB] rounded-[3px] p-2.5">
            {notification.items.slice(0, 3).map((it, idx) => (
              <div key={`${it.check}-${idx}`} className="text-[11px] text-[#3D3A34] flex gap-1.5">
                <span className="font-semibold text-[#9F1239] shrink-0">
                  [{BLOCKER_LABEL[it.check] ?? it.check}]
                </span>
                <span className="truncate">{it.question}</span>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onDismiss}
            className="px-3 py-1.5 rounded-[3px] border border-[#D4CCB8] text-xs text-[#524E46] hover:bg-[#FAF8F3] cursor-pointer"
          >
            稍后处理
          </button>
          <button
            type="button"
            onClick={() => onAction(notification)}
            className="px-3.5 py-1.5 rounded-[3px] bg-[#0B1220] hover:bg-[#1B2740] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {notification.actionLabel}
            <ArrowRight className="w-3.5 h-3.5 text-[#C59B43]" />
          </button>
        </div>
      </div>
    </div>
  );
};
