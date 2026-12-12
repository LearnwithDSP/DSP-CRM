import React from 'react';

export const PageHeader: React.FC<{
  eyebrow: string;
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
}> = ({ eyebrow, title, subtitle, actions }) => (
  <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 mb-6">
    <div>
      <div className="text-[11px] uppercase tracking-[0.12em] text-[#16834b] font-bold">
        {eyebrow}
      </div>
      <h1 className="text-2xl font-extrabold tracking-tight text-[#15221b] mt-1 mb-1">
        {title}
      </h1>
      <p className="text-[13px] text-[#718078] m-0">{subtitle}</p>
    </div>
    {actions && <div className="flex items-center gap-2.5 flex-wrap shrink-0">{actions}</div>}
  </div>
);

export function getKpiValueSizeClass(value: string | number): string {
  const len = String(value).trim().length;
  if (len <= 10) return 'dsp-kpi-value--sm';
  if (len <= 14) return 'dsp-kpi-value--md';
  if (len <= 18) return 'dsp-kpi-value--lg';
  if (len <= 24) return 'dsp-kpi-value--xl';
  return 'dsp-kpi-value--xxl';
}

export const StatCard: React.FC<{
  label: string;
  value: string | number;
  detail: string;
  icon?: React.ReactNode;
  tone?: 'default' | 'warning' | 'danger';
}> = ({ label, value, detail, icon, tone = 'default' }) => {
  const detailColor =
    tone === 'danger'
      ? 'text-[#c14b4b]'
      : tone === 'warning'
      ? 'text-[#a96a12]'
      : 'text-[#16834b]';
  const valueSizeClass = getKpiValueSizeClass(value);

  return (
    <div className="dsp-kpi-card bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)] min-w-0 max-w-full w-full box-border h-full flex flex-col justify-between">
      <div className="flex items-start justify-between gap-2 text-[12px] text-[#718078] min-w-0 max-w-full">
        <span className="min-w-0 flex-1 leading-snug break-words">{label}</span>
        {icon && <span className="text-[#718078] shrink-0 mt-0.5">{icon}</span>}
      </div>
      <div
        className={`dsp-kpi-value ${valueSizeClass} font-extrabold tracking-tight text-[#15221b] my-2.5 tabular-nums`}
      >
        {value}
      </div>
      <div className={`text-[11px] font-semibold leading-snug min-w-0 max-w-full break-words ${detailColor}`}>
        {detail}
      </div>
    </div>
  );
};

export const StatusLabel: React.FC<{
  label: string;
  tone?: 'success' | 'warning' | 'danger' | 'neutral';
}> = ({ label, tone = 'neutral' }) => {
  const styles = {
    success: 'text-[#17683c] bg-[#eaf5ee]',
    warning: 'text-[#986019] bg-[#fff5e5]',
    danger: 'text-[#b34848] bg-[#fff0f0]',
    neutral: 'text-[#647168] bg-[#f0f3f1]',
  };
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-bold whitespace-nowrap ${styles[tone]}`}
    >
      {label}
    </span>
  );
};

export const EmptyState: React.FC<{
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <div className="bg-white border border-[#e6ece8] rounded-[13px] p-10 text-center">
    <h3 className="text-sm font-bold text-[#15221b]">{title}</h3>
    <p className="text-xs text-[#718078] mt-1 max-w-md mx-auto">{description}</p>
    {actionLabel && onAction && (
      <button
        onClick={onAction}
        className="mt-4 px-4 py-2 bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold rounded-lg cursor-pointer"
      >
        {actionLabel}
      </button>
    )}
  </div>
);

export const ModalShell: React.FC<{
  isOpen: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ isOpen, title, subtitle, onClose, children }) => {
  if (!isOpen) return null;
  return (
    <div
      className="fixed inset-0 bg-[#07150d]/70 z-50 flex items-center justify-center p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-[min(560px,100%)] bg-white rounded-[15px] p-6 shadow-2xl max-h-[90vh] overflow-y-auto border border-[#e6ece8]">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h3 className="text-[17px] font-bold text-[#15221b] m-0">{title}</h3>
            {subtitle && <p className="text-xs text-[#718078] mt-1 m-0">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-[#f0f4f1] hover:bg-[#e3ebe6] text-[#15221b] font-bold text-xs flex items-center justify-center cursor-pointer"
            aria-label="Close dialog"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};
