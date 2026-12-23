import React from 'react';
import { Info, Coins } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';

interface AiOptionalUsageNoticeProps {
  title?: string;
  description?: string;
  compact?: boolean;
  className?: string;
  showTopUp?: boolean;
}

/**
 * DSP SMART is a manual-first business platform. AI is optional, metered
 * assistance—not a requirement for routine operations.
 */
export const AiOptionalUsageNotice: React.FC<AiOptionalUsageNoticeProps> = ({
  title = 'AI is an optional helper',
  description = "You can enter, upload, edit, organise and manage your work manually. Use AI only when it adds meaningful value—such as important research, planning, analysis or drafting. AI actions use your plan's AI allowance, so save it for tasks where assistance matters.",
  compact = false,
  className = '',
  showTopUp = true,
}) => {
  const { activeOrgId, hasPermission, setCurrentSection } = useApp();
  const canTopUp = showTopUp && Boolean(activeOrgId && activeOrgId !== 'all' && (hasPermission('ai.use') || hasPermission('content.write')));
  return (
  <aside
    aria-label="Guidance about optional AI usage"
    className={
      'flex items-start gap-2.5 rounded-xl border border-[#dcebe1] bg-[#f5faf6] text-[#33453a] ' +
      (compact ? 'px-3 py-2.5 ' : 'px-4 py-3.5 ') +
      className
    }
  >
    <Info className={'shrink-0 text-[#16834b] ' + (compact ? 'mt-0.5 h-4 w-4' : 'mt-0.5 h-[18px] w-[18px]')} />
    <div className="min-w-0">
      <p className={'m-0 font-bold text-[#17683c] ' + (compact ? 'text-[11px]' : 'text-xs')}>{title}</p>
      <p className={'m-0 mt-1 leading-relaxed text-[#52635a] ' + (compact ? 'text-[10px]' : 'text-[11px]')}>{description}</p>
      {canTopUp && <button type="button" onClick={() => setCurrentSection('billing')} className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-bold text-[#17683c] hover:underline"><Coins className="h-3.5 w-3.5" /> Get additional AI credits</button>}
    </div>
  </aside>
  );
};
