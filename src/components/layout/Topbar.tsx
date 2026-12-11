import React from 'react';
import { Bell, Plus, Menu, Search } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { SECTION_LABELS } from './Sidebar';

interface TopbarProps {
  onToggleMobileMenu: () => void;
  globalSearch: string;
  onGlobalSearchChange: (q: string) => void;
  onOpenQuickAction: () => void;
}

export const Topbar: React.FC<TopbarProps> = ({
  onToggleMobileMenu,
  globalSearch,
  onGlobalSearchChange,
  onOpenQuickAction,
}) => {
  const {
    user,
    platformRole,
    isPlatformAdmin,
    currentSection,
    activeOrganization,
    activeOrgId,
    workspace,
    setCurrentSection,
    showToast,
  } = useApp();

  const pendingCount = workspace?.tasksAndApprovals.filter((t) => t.status === 'pending').length || 0;
  const billingSummary = workspace?.billingSummary;
  const canOpenPlatformAdmin = Boolean(user?.isPlatformSuperAdmin || isPlatformAdmin || platformRole);

  return (
    <header className="h-[70px] bg-white border-b border-[#e6ece8] flex items-center justify-between px-4 md:px-[30px] sticky top-0 z-20 gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={onToggleMobileMenu}
          className="md:hidden w-9 h-9 border border-[#e6ece8] rounded-[9px] bg-white text-[#52635a] flex items-center justify-center cursor-pointer"
          aria-label="Open navigation menu"
        >
          <Menu className="w-4 h-4" />
        </button>

        <div className="text-[12px] text-[#718078] truncate">
          <span>DSP SMART</span>
          <span className="mx-1.5">/</span>
          <span className="hidden sm:inline">
            {activeOrgId === 'all' ? 'All Workspaces' : activeOrganization?.name || 'Workspace'}
          </span>
          <span className="hidden sm:inline mx-1.5">/</span>
          <b className="text-[#15221b] text-[14px]">{SECTION_LABELS[currentSection]}</b>
        </div>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        {canOpenPlatformAdmin && currentSection !== 'platform_admin' && (
          <button
            onClick={() => setCurrentSection('platform_admin')}
            className="hidden lg:inline-flex items-center px-3 py-1.5 rounded-[8px] bg-[#10251a] hover:bg-[#193827] text-white text-[11px] font-bold cursor-pointer"
          >
            Platform Admin
          </button>
        )}

        {billingSummary &&
          (billingSummary.isReadOnly ||
            billingSummary.lifecycleState === 'trial_ending_soon' ||
            billingSummary.lifecycleState === 'grace_period') &&
          currentSection !== 'upgrade' && (
            <button
              onClick={() => setCurrentSection('upgrade')}
              className="hidden sm:inline-flex items-center px-3 py-1.5 rounded-[8px] bg-[#16834b] hover:bg-[#116d3e] text-white text-[11px] font-bold cursor-pointer"
            >
              {billingSummary.isReadOnly ? 'Restore Access' : 'Upgrade Plan'}
            </button>
          )}

        <div className="hidden md:flex items-center relative">
          <Search className="w-3.5 h-3.5 text-[#718078] absolute left-3 pointer-events-none" />
          <input
            value={globalSearch}
            onChange={(e) => onGlobalSearchChange(e.target.value)}
            placeholder="Search clients, leads, campaigns…"
            className="w-[220px] border border-[#e6ece8] rounded-[9px] py-[8px] pl-8 pr-3 text-[12px] bg-[#fafcfb] outline-none focus:border-[#16834b]"
          />
        </div>

        <button
          onClick={() => {
            if (pendingCount > 0) {
              setCurrentSection('team');
              showToast(`${pendingCount} pending tasks or approvals need review.`);
            } else {
              showToast('No pending alerts in this workspace.');
            }
          }}
          className="w-9 h-9 border border-[#e6ece8] rounded-[9px] bg-white hover:bg-[#f5f8f6] text-[#52635a] flex items-center justify-center relative cursor-pointer"
          aria-label="Notifications and approvals"
        >
          <Bell className="w-4 h-4" />
          {pendingCount > 0 && (
            <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#16834b] text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
              {pendingCount}
            </span>
          )}
        </button>

        <button
          onClick={onOpenQuickAction}
          className="w-9 h-9 border border-[#e6ece8] rounded-[9px] bg-white hover:bg-[#eaf5ee] text-[#16834b] flex items-center justify-center cursor-pointer"
          aria-label="Quick create"
          title="Quick Create Lead or Workspace"
        >
          <Plus className="w-4 h-4" />
        </button>

        <div
          onClick={() => setCurrentSection('settings')}
          title={`${user?.fullName} · Workspace settings`}
          className="w-8 h-8 rounded-full bg-[#d8f0e1] text-[#17633a] flex items-center justify-center font-extrabold text-xs cursor-pointer shrink-0"
        >
          {user?.avatarInitials || 'PE'}
        </div>
      </div>
    </header>
  );
};
