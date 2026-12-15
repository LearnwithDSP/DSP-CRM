import React, { useState } from 'react';
import { CircleHelp, X } from 'lucide-react';

export const HelpTip: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => {
  const [open, setOpen] = useState(false);
  const toggle = (event: React.MouseEvent | React.KeyboardEvent) => {
    event.stopPropagation();
    if ('key' in event && event.key !== 'Enter' && event.key !== ' ') return;
    if ('key' in event) event.preventDefault();
    setOpen((value) => !value);
  };
  const close = (event: React.MouseEvent | React.KeyboardEvent) => {
    event.stopPropagation();
    if ('key' in event && event.key !== 'Enter' && event.key !== ' ') return;
    if ('key' in event) event.preventDefault();
    setOpen(false);
  };

  return (
    <span className="relative inline-flex align-middle">
      <span role="button" tabIndex={0} aria-label={`Help: ${title}`} aria-expanded={open}
        onClick={toggle} onKeyDown={toggle}
        className="inline-flex items-center justify-center w-[19px] h-[19px] rounded-full border border-[#d8e2dc] text-[#718078] hover:text-[#16834b] hover:border-[#16834b] bg-white cursor-pointer">
        <CircleHelp className="w-3 h-3" />
      </span>
      {open && <span role="dialog" className="absolute z-40 top-7 left-0 w-64 p-3 rounded-xl border border-[#e2e9e4] bg-white shadow-xl text-left">
        <span className="flex items-center justify-between gap-2 mb-1.5">
          <strong className="text-xs text-[#15221b]">{title}</strong>
          <span role="button" tabIndex={0} aria-label="Close help" onClick={close} onKeyDown={close} className="cursor-pointer">
            <X className="w-3.5 h-3.5 text-[#718078]" />
          </span>
        </span>
        <span className="block text-[11px] leading-relaxed text-[#647168]">{children}</span>
      </span>}
    </span>
  );
};
