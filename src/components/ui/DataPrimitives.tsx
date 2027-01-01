import React from 'react';

export const PageHeader: React.FC<{
  eyebrow: string;
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
}> = ({ eyebrow, title, subtitle, actions }) => (
  <header className="flex flex-col justify-between gap-4 border-b border-[var(--dsp-border)] pb-5 mb-6 md:flex-row md:items-end">
    <div className="min-w-0">
      <div className="text-[11px] uppercase tracking-[0.14em] text-[var(--dsp-ink)]/55 font-bold">{eyebrow}</div>
      <h1 className="mt-1 mb-1 text-[26px] md:text-[30px] leading-tight font-bold tracking-[-0.035em] text-[var(--dsp-ink)]">{title}</h1>
      <p className="m-0 max-w-3xl text-[13px] leading-relaxed text-[var(--dsp-ink)]/65">{subtitle}</p>
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
  </header>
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
  const detailColor = tone === 'danger' ? 'text-rose-700' : tone === 'warning' ? 'text-amber-700' : 'text-[var(--dsp-ink)]/60';
  const valueSizeClass = getKpiValueSizeClass(value);
  return (
    <section className="dsp-kpi-card box-border flex h-full min-w-0 max-w-full w-full flex-col justify-between border border-[var(--dsp-border)] bg-[var(--dsp-surface)] p-4 md:p-5">
      <div className="flex min-w-0 max-w-full items-start justify-between gap-2 text-[12px] font-semibold text-[var(--dsp-ink)]/60">
        <span className="min-w-0 flex-1 break-words leading-snug">{label}</span>
        {icon && <span className="mt-0.5 shrink-0 text-[var(--dsp-ink)]/55">{icon}</span>}
      </div>
      <div className={`dsp-kpi-value ${valueSizeClass} my-2.5 font-bold tracking-[-0.035em] text-[var(--dsp-ink)] tabular-nums`}>{value}</div>
      <div className={`min-w-0 max-w-full break-words text-[11px] font-medium leading-snug ${detailColor}`}>{detail}</div>
    </section>
  );
};

export const StatusLabel: React.FC<{
  label: string;
  tone?: 'success' | 'warning' | 'danger' | 'neutral';
}> = ({ label, tone = 'neutral' }) => {
  const styles = {
    success: 'text-[var(--dsp-ink)] border-[var(--dsp-border)] bg-[var(--dsp-canvas)]',
    warning: 'text-amber-800 border-amber-200 bg-amber-50',
    danger: 'text-rose-800 border-rose-200 bg-rose-50',
    neutral: 'text-[var(--dsp-ink)]/65 border-[var(--dsp-border)] bg-[var(--dsp-canvas)]',
  };
  return <span className={`inline-flex items-center whitespace-nowrap border px-2 py-1 text-[10px] font-bold uppercase tracking-[0.06em] ${styles[tone]}`}>{label}</span>;
};

export const EmptyState: React.FC<{
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <section className="border border-dashed border-[var(--dsp-border)] bg-[var(--dsp-surface)] p-8 md:p-12 text-center">
    <h3 className="text-sm font-bold text-[var(--dsp-ink)]">{title}</h3>
    <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[var(--dsp-ink)]/60">{description}</p>
    {actionLabel && onAction && <button onClick={onAction} className="mt-4 min-h-10 border border-[var(--dsp-ink)] bg-[var(--dsp-ink)] px-4 py-2 text-xs font-bold text-white transition-opacity hover:opacity-85">{actionLabel}</button>}
  </section>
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090b0d]/65 p-3 sm:p-4" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" aria-label={title} className="max-h-[92vh] w-[min(560px,100%)] overflow-y-auto border border-[var(--dsp-border)] bg-[var(--dsp-surface)] p-5 text-[var(--dsp-ink)] sm:p-7">
        <div className="mb-5 flex items-start justify-between gap-3 border-b border-[var(--dsp-border)] pb-4">
          <div>
            <h2 className="m-0 text-lg font-bold tracking-tight text-[var(--dsp-ink)]">{title}</h2>
            {subtitle && <p className="m-0 mt-1 text-xs text-[var(--dsp-ink)]/60">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="flex size-9 shrink-0 items-center justify-center border border-[var(--dsp-border)] bg-[var(--dsp-canvas)] text-sm text-[var(--dsp-ink)] hover:bg-[var(--dsp-border)]" aria-label="Close dialog">✕</button>
        </div>
        {children}
      </section>
    </div>
  );
};
