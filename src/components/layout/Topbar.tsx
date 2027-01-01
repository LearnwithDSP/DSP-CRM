import React, { useEffect, useState } from 'react';
import { Bell, Plus, Menu, Search, CheckCheck, UserRound, BookOpen, Sun, Moon, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import type { InAppNotification } from '../../types/dspSmart';
import { SECTION_LABELS } from './Sidebar';

interface TopbarProps {
  onToggleMobileMenu: () => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  themeMode: 'dark' | 'light';
  onToggleTheme: () => void;
  globalSearch: string;
  onGlobalSearchChange: (q: string) => void;
  onOpenQuickAction: () => void;
  onToggleGuide: () => void;
  guideOpen: boolean;
  onOpenCommandPalette: () => void;
}

export const Topbar: React.FC<TopbarProps> = ({
  onToggleMobileMenu,
  sidebarCollapsed,
  onToggleSidebar,
  themeMode,
  onToggleTheme,
  globalSearch,
  onGlobalSearchChange,
  onOpenQuickAction,
  onToggleGuide,
  guideOpen,
  onOpenCommandPalette,
}) => {
  const {
    user,
    isPlatformAdmin,
    currentSection,
    activeOrganization,
    activeOrgId,
    workspace,
    setCurrentSection,
    showToast,
  } = useApp();

  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  useEffect(() => {
    if (!user) {
      setNotifications([]);
      return;
    }
    const headers: Record<string, string> =
      activeOrgId && activeOrgId !== 'all' ? { 'X-Organization-Id': activeOrgId } : {};
    apiRequest<InAppNotification[]>('/api/notifications', { headers })
      .then((rows) => setNotifications(rows || []))
      .catch(() => {});
  }, [user?.id, activeOrgId, currentSection]);

  const unreadNotifs = notifications.filter((n) => !n.isRead);
  const pendingCount = workspace?.tasksAndApprovals.filter((t) => t.status === 'pending').length || 0;
  const totalBadgeCount = unreadNotifs.length + pendingCount;
  const billingSummary = workspace?.billingSummary;
  const canOpenPlatformAdmin = Boolean(user?.isPlatformSuperAdmin || isPlatformAdmin);
  const canSeeWorkspaceShortcuts = Boolean(
    user?.isPlatformSuperAdmin ||
      isPlatformAdmin ||
      workspace?.permissions.includes('*') ||
      workspace?.permissions.some((p) => ['org.manage', 'crm.read', 'crm.write', 'reports.read'].includes(p))
  );
  const canSeeSettings = Boolean(
    user?.isPlatformSuperAdmin ||
      isPlatformAdmin ||
      workspace?.permissions.includes('*') ||
      workspace?.permissions.some((p) => ['org.manage', 'settings.manage'].includes(p))
  );

  const markRead = async (id: string) => {
    try {
      const headers: Record<string, string> =
        activeOrgId && activeOrgId !== 'all' ? { 'X-Organization-Id': activeOrgId } : {};
      await apiRequest(`/api/notifications/${id}/read`, { method: 'PATCH', headers });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    } catch (err: any) {
      showToast(err?.message || 'Unable to mark notification as read.');
    }
  };

  const markAllRead = async () => {
    try {
      const headers: Record<string, string> =
        activeOrgId && activeOrgId !== 'all' ? { 'X-Organization-Id': activeOrgId } : {};
      const result = await apiRequest<{ updated: boolean; count?: number }>('/api/notifications/read-all', {
        method: 'POST',
        headers,
      });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      showToast(
        result?.count ? `Marked ${result.count} notification(s) as read.` : 'All notifications marked read.'
      );
    } catch (err: any) {
      showToast(err?.message || 'Unable to mark notifications as read.');
    }
  };

  return (
    <header className="h-[56px] min-h-[56px] bg-[var(--dsp-surface)] border-b border-[var(--dsp-border)] flex items-center justify-between px-4 md:px-6 sticky top-0 z-20 gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden md:flex w-9 h-9 items-center justify-center rounded-lg border border-[var(--dsp-border)] bg-[var(--dsp-surface)] text-[var(--dsp-ink)] hover:border-[var(--dsp-accent)] cursor-pointer"
        >
          {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
        <button
          onClick={onToggleMobileMenu}
          className="md:hidden w-9 h-9 border border-[var(--dsp-border)] rounded-md bg-[var(--dsp-canvas)] text-[var(--dsp-ink)] flex items-center justify-center cursor-pointer"
          aria-label="Open navigation menu"
        >
          <Menu className="w-4 h-4" />
        </button>

        <div className="text-[12px] text-[var(--dsp-ink)]/55 truncate">
          <button type="button" onClick={() => { window.location.assign('/'); }} title="Go to DSP SMART homepage" className="font-semibold text-[var(--dsp-ink)]/65 hover:text-[var(--dsp-ink)] cursor-pointer">DSP SMART</button>
          <span className="mx-1.5">/</span>
          <span className="hidden sm:inline">
            {activeOrgId === 'all' ? 'All Workspaces' : activeOrganization?.name || 'Workspace'}
          </span>
          <span className="hidden sm:inline mx-1.5">/</span>
          <b className="text-[var(--dsp-ink)] text-[13px] tracking-tight">{SECTION_LABELS[currentSection]}</b>
        </div>
      </div>

      <div className="flex items-center gap-2.5 shrink-0 relative">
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
              className="hidden sm:inline-flex items-center px-3 py-1.5 rounded-[8px] bg-[var(--dsp-accent)] hover:brightness-105 text-[#090B0D] text-[11px] font-bold cursor-pointer"
            >
              {billingSummary.isReadOnly ? 'Restore Access' : 'Upgrade Plan'}
            </button>
          )}

        {canSeeWorkspaceShortcuts && (
          <div className="hidden md:flex items-center relative">
            <Search className="w-3.5 h-3.5 text-[#718078] absolute left-3 pointer-events-none" />
            <input
              value={globalSearch}
              onChange={(e) => onGlobalSearchChange(e.target.value)}
              onFocus={onOpenCommandPalette}
              onClick={onOpenCommandPalette}
              readOnly
              placeholder="Search workspace…"
              className="w-[250px] border border-[var(--dsp-border)] rounded-[6px] py-2 pl-8 pr-3 text-[13px] bg-[var(--dsp-canvas)] text-[var(--dsp-ink)] outline-none focus:border-[var(--dsp-accent)] cursor-pointer"
            />
          </div>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={themeMode === 'dark' ? 'Switch to day mode' : 'Switch to night mode'}
          title={themeMode === 'dark' ? 'Switch to day mode' : 'Switch to night mode'}
          className="h-9 w-9 rounded-lg border border-[var(--dsp-border)] bg-[var(--dsp-surface)] text-[var(--dsp-ink)] flex items-center justify-center hover:border-[var(--dsp-accent)] cursor-pointer"
        >
          {themeMode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
        <button
          type="button"
          onClick={onToggleGuide}
          aria-expanded={guideOpen}
          aria-label={guideOpen ? 'Close section guide' : 'Open section guide'}
          className={`h-9 rounded-lg border px-3 flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer ${guideOpen ? 'border-[#a9d5b7] bg-[#eef8f1] text-[#17683c]' : 'border-[var(--dsp-border)] bg-[var(--dsp-surface)] text-[var(--dsp-ink)] hover:bg-[#f5f8f6]'}`}
        >
          <BookOpen className="w-4 h-4"/>
          <span className="hidden sm:inline">Guide</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const isPlatform = Boolean(user?.isPlatformSuperAdmin || isPlatformAdmin);
            const canDashboard = Boolean(workspace?.permissions.includes('*') || workspace?.permissions.some((permission) => ['reports.read','org.manage','dashboard.read'].includes(permission)));
            const section = isPlatform ? 'platform_admin' : canDashboard ? 'dashboard' : 'staff_portal';
            setCurrentSection(section);
          }}
          title="Return to your dashboard"
          aria-label="Return to your dashboard"
          className="h-9 min-w-9 rounded-full border border-[#dce8df] bg-[#eaf5ee] px-2.5 text-[#17683c] hover:bg-[#dff0e5] flex items-center justify-center gap-1.5 cursor-pointer"
        >
          {user?.avatarInitials ? <span className="text-[11px] font-extrabold">{user.avatarInitials}</span> : <UserRound className="h-4 w-4"/>}
        </button>

        <button
          onClick={() => setNotifOpen((prev) => !prev)}
          className="w-9 h-9 border border-[#e6ece8] rounded-[9px] bg-white hover:bg-[#f5f8f6] text-[#52635a] flex items-center justify-center relative cursor-pointer"
          aria-label="Notifications and approvals"
        >
          <Bell className="w-4 h-4" />
          {totalBadgeCount > 0 && (
            <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#16834b] text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
              {totalBadgeCount > 9 ? '9+' : totalBadgeCount}
            </span>
          )}
        </button>

        {notifOpen && (
          <div className="absolute right-0 top-12 w-80 bg-[var(--dsp-surface)] border border-[var(--dsp-border)] rounded-xl shadow-xl z-40 p-3 text-xs">
            <div className="flex items-center justify-between pb-2 border-b border-[#eef2ef] mb-2">
              <strong className="text-[#15221b]">Notifications ({unreadNotifs.length} unread)</strong>
              {unreadNotifs.length > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="text-[11px] font-semibold text-[#16834b] hover:underline cursor-pointer"
                >
                  <CheckCheck className="inline w-3 h-3 mr-1" />
                  Mark all read
                </button>
              )}
            </div>
            {pendingCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setCurrentSection('team');
                  setNotifOpen(false);
                }}
                className="w-full text-left rounded-lg bg-[#f5faf6] border border-[#dcebe1] p-2 mb-2 text-[11px] font-semibold text-[#16834b] cursor-pointer"
              >
                {pendingCount} pending approvals in Team & approvals →
              </button>
            )}
            {notifications.length === 0 ? (
              <p className="text-[11px] text-[#718078] py-3 text-center">No notifications yet.</p>
            ) : (
              <div className="max-h-64 overflow-y-auto space-y-1.5">
                {notifications.slice(0, 12).map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => markRead(n.id)}
                    className={`w-full text-left rounded-lg p-2 border transition-colors cursor-pointer ${
                      n.isRead
                        ? 'bg-white border-[#eef2ef] text-[#718078]'
                        : 'bg-[#fafcfb] border-[#dcebe1] text-[#15221b]'
                    }`}
                  >
                    <div className="font-semibold text-[11px]">{n.title}</div>
                    {n.body && <div className="text-[10px] mt-0.5">{n.body}</div>}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {canSeeWorkspaceShortcuts && (
          <button
            onClick={onOpenQuickAction}
            className="w-9 h-9 border border-[#e6ece8] rounded-[9px] bg-white hover:bg-[#eaf5ee] text-[#16834b] flex items-center justify-center cursor-pointer"
            aria-label="Quick create"
            title="Quick Create Lead or Workspace"
          >
            <Plus className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          onClick={() => setCurrentSection(canSeeSettings ? 'settings' : 'staff_portal')}
          title={canSeeSettings ? `${user?.fullName} · Workspace settings` : `${user?.fullName} · Execution portal`}
          className="w-8 h-8 rounded-full bg-[#d8f0e1] text-[#17633a] flex items-center justify-center font-extrabold text-xs cursor-pointer shrink-0"
        >
          {user?.avatarInitials || 'PE'}
        </button>
      </div>
    </header>
  );
};

