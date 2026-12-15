import React, { useState } from 'react';
import { CircleHelp, X } from 'lucide-react';

export const HelpTip: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex align-middle">
      <button type="button" aria-label={`Help: ${title}`} aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center justify-center w-[19px] h-[19px] rounded-full border border-[#d8e2dc] text-[#718078] hover:text-[#16834b] hover:border-[#16834b] bg-white">
        <CircleHelp className="w-3 h-3" />
      </button>
      {open && <span role="dialog" className="absolute z-40 top-7 left-0 w-64 p-3 rounded-xl border border-[#e2e9e4] bg-white shadow-xl text-left">
        <span className="flex items-center justify-between gap-2 mb-1.5">
          <strong className="text-xs text-[#15221b]">{title}</strong>
          <button type="button" aria-label="Close help" onClick={() => setOpen(false)}><X className="w-3.5 h-3.5 text-[#718078]" /></button>
        </span>
        <span className="block text-[11px] leading-relaxed text-[#647168]">{children}</span>
      </span>}
    </span>
  );
};
