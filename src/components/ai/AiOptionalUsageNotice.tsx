import React from 'react';
import { Info } from 'lucide-react';

interface AiOptionalUsageNoticeProps {
  title?: string;
  description?: string;
  compact?: boolean;
  className?: string;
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
}) => (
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
    </div>
  </aside>
);
