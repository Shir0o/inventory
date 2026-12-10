import React, { useEffect, useRef } from 'react';
import { 
  LayoutDashboard, 
  Package, 
  Calendar, 
  ShoppingCart, 
  History, 
  Settings, 
  Play,
  Layers,
  LogIn,
  LogOut,
  UserCheck,
  Loader2,
  AlertCircle,
  SprayCan,
  X
} from 'lucide-react';
import { ActiveTab } from '../types';
import { getDrawerA11yState } from '../lib/navigationShell';

interface SidebarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  hallName: string;
  flaggedOrderCount: number;
  lowConsumablesCount?: number;
  onStartCount: () => void;
  isOpen: boolean;
  onClose: () => void;
  isDesktop?: boolean;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  user?: any | null;
  onLogin?: () => void;
  onLogout?: () => void;
  isAdmin?: boolean;
  hasActiveCountDraft?: boolean;
  isLoggingIn?: boolean;
  loginStatusMessage?: string;
  loginError?: string | null;
  onDismissLoginError?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  hallName,
  flaggedOrderCount,
  lowConsumablesCount = 0,
  onStartCount,
  isOpen,
  onClose,
  isDesktop = true,
  returnFocusRef,
  user,
  onLogin,
  onLogout,
  isAdmin,
  hasActiveCountDraft = false,
  isLoggingIn = false,
  loginStatusMessage,
  loginError,
  onDismissLoginError
}) => {
  const mainNavItems = [
    { id: 'overview' as ActiveTab, label: 'Overview', icon: LayoutDashboard },
    { id: 'inventory' as ActiveTab, label: 'Literature', icon: Package },
    { 
      id: 'consumables' as ActiveTab, 
      label: 'Consumables / Supplies', 
      icon: SprayCan,
      badge: lowConsumablesCount > 0 ? String(lowConsumablesCount) : undefined
    },
    { id: 'events' as ActiveTab, label: 'Events', icon: Calendar },
    { 
      id: 'order' as ActiveTab, 
      label: 'Order list', 
      icon: ShoppingCart, 
      badge: flaggedOrderCount > 0 ? String(flaggedOrderCount) : undefined 
    },
    { id: 'history' as ActiveTab, label: 'History', icon: History },
  ];

  const { isHiddenFromA11y, isModalDrawer } = getDrawerA11yState({ isOpen, isDesktop });
  const asideRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  // Keep the off-screen mobile rail out of the accessibility tree and tab order.
  useEffect(() => {
    if (asideRef.current) {
      asideRef.current.inert = isHiddenFromA11y;
    }
  }, [isHiddenFromA11y]);

  // Move focus into the drawer when it opens as a modal.
  useEffect(() => {
    if (isModalDrawer) closeButtonRef.current?.focus();
  }, [isModalDrawer]);

  // Escape dismisses the mobile drawer and returns focus to its trigger.
  useEffect(() => {
    if (!isModalDrawer) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
      window.requestAnimationFrame(() => returnFocusRef?.current?.focus());
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isModalDrawer, onClose, returnFocusRef]);

  const handleDismiss = () => {
    onClose();
    window.requestAnimationFrame(() => returnFocusRef?.current?.focus());
  };

  const handleNavigate = (tab: ActiveTab) => {
    setActiveTab(tab);
    onClose();
    if (!isDesktop) {
      window.requestAnimationFrame(() => {
        document.getElementById('main-content')?.focus();
      });
    }
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div 
          onClick={handleDismiss}
          className="fixed inset-0 bg-slate-900/40 z-40 lg:hidden backdrop-blur-xs transition-opacity"
        />
      )}

      {/* Navigation Rail */}
      <aside 
        ref={asideRef}
        id="primary-navigation"
        aria-label="Primary navigation"
        aria-hidden={isHiddenFromA11y || undefined}
        role={isModalDrawer ? 'dialog' : undefined}
        aria-modal={isModalDrawer || undefined}
        className={`
        fixed top-0 bottom-0 left-0 w-64 bg-[#f6f7f9] border-r border-[#dcdee3] flex flex-col z-50 transition-transform duration-200 ease-in-out
        ${isOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}
      `}>
        {/* Hall Header */}
        <div className="p-5 border-b border-[#dcdee3]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded bg-[#1f5f8b] flex items-center justify-center text-white font-bold text-xs shadow-xs">
                <Layers className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[14px] font-bold tracking-tight text-[#191c20] truncate">CISA Inventory</div>
                <div className="text-[12px] text-[#6c6f77] mt-0.5 truncate">{hallName || 'CISA Inventory'}</div>
              </div>
            </div>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={handleDismiss}
              aria-label="Close navigation menu"
              className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center flex-none rounded-md text-[#44474e] hover:bg-[#eef0f3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1f5f8b] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Main Navigation */}
        <nav aria-label="Primary" className="py-2 flex flex-col flex-1 overflow-y-auto custom-scrollbar">
          <div className="space-y-0.5">
            {mainNavItems.map((item) => {
              const active = activeTab === item.id;
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => handleNavigate(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`
                    w-full flex items-center justify-between px-5 py-2.5 text-[13px] transition-colors text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#1f5f8b]
                    ${active 
                      ? 'bg-white font-bold text-[#1f5f8b] border-l-[3px] border-[#1f5f8b]' 
                      : 'font-normal text-[#44474e] hover:bg-[#eef0f3] hover:text-[#191c20] border-l-[3px] border-transparent'
                    }
                  `}
                >
                  <div className="flex items-center gap-3">
                    <Icon className={`w-4 h-4 ${active ? 'text-[#1f5f8b]' : 'text-[#6c6f77]'}`} />
                    <span>{item.label}</span>
                  </div>
                  {item.badge && (
                    <span className="font-mono text-[11px] font-bold text-[#8a5a00] bg-[#fdf0d8] border border-[#f2d9a8] px-1.5 py-0.5 rounded-full">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-4 pt-3 border-t border-[#eef0f3] px-0">
            <button
              onClick={() => handleNavigate('settings')}
              aria-current={activeTab === 'settings' ? 'page' : undefined}
              className={`
                w-full flex items-center justify-between px-5 py-2.5 text-[13px] transition-colors text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#1f5f8b]
                ${activeTab === 'settings' 
                  ? 'bg-white font-bold text-[#1f5f8b] border-l-[3px] border-[#1f5f8b]' 
                  : 'font-normal text-[#44474e] hover:bg-[#eef0f3] hover:text-[#191c20] border-l-[3px] border-transparent'
                }
              `}
            >
              <div className="flex items-center gap-3">
                <Settings className={`w-4 h-4 ${activeTab === 'settings' ? 'text-[#1f5f8b]' : 'text-[#6c6f77]'}`} />
                <span>Settings</span>
              </div>
            </button>
          </div>
        </nav>

        {/* User Account / Sign In Status */}
        <div className="p-3 border-t border-[#dcdee3] bg-white">
          {user ? (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {user.photoURL ? (
                  <img 
                    src={user.photoURL} 
                    alt={user.displayName || 'User'} 
                    className="w-7 h-7 rounded-full border border-[#dcdee3] flex-none"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-full bg-[#1f5f8b]/10 text-[#1f5f8b] flex items-center justify-center font-bold text-xs flex-none">
                    <UserCheck className="w-3.5 h-3.5" />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-[12px] font-semibold text-[#191c20] truncate">
                    {user.displayName || user.email?.split('@')[0]}
                  </div>
                  <div className="text-[10px] text-[#6c6f77] flex items-center gap-1">
                    <span className="px-1 py-0.2 bg-[#e9f1f7] text-[#1f5f8b] font-bold rounded text-[9px] uppercase">
                      {isAdmin ? 'Admin' : 'Member'}
                    </span>
                  </div>
                </div>
              </div>
              {onLogout && (
                <button
                  onClick={onLogout}
                  title="Sign out"
                  className="p-1.5 hover:bg-[#f6f7f9] text-[#6c6f77] hover:text-[#b3261e] rounded transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <button
                onClick={onLogin}
                disabled={isLoggingIn}
                className={`
                  w-full py-2 px-3 text-[#1f5f8b] font-semibold text-[12px] rounded border border-[#1f5f8b]/20 flex items-center justify-center gap-2 transition-all cursor-pointer
                  ${isLoggingIn 
                    ? 'bg-[#d8e7f3] cursor-wait opacity-90 ring-2 ring-[#1f5f8b]/30' 
                    : 'bg-[#e9f1f7] hover:bg-[#d8e7f3] active:scale-[0.98]'
                  }
                `}
              >
                {isLoggingIn ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1f5f8b]" />
                    <span className="truncate">Connecting to Google...</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Sign In with Google</span>
                  </>
                )}
              </button>

              {isLoggingIn && loginStatusMessage && (
                <div className="text-[10.5px] text-[#1f5f8b] bg-[#e9f1f7]/60 px-2 py-1 rounded text-center leading-tight animate-pulse">
                  {loginStatusMessage}
                </div>
              )}

              {loginError && (
                <div className="p-2 bg-[#fdf2f2] border border-[#f8b4b4] rounded text-[11px] text-[#b3261e] flex items-start justify-between gap-1.5 leading-tight">
                  <div className="flex items-start gap-1">
                    <AlertCircle className="w-3 h-3 flex-none mt-0.5 text-[#b3261e]" />
                    <span>{loginError}</span>
                  </div>
                  {onDismissLoginError && (
                    <button
                      onClick={onDismissLoginError}
                      className="text-[#b3261e] hover:font-bold text-[11px] cursor-pointer ml-1"
                    >
                      ×
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Action Pinned Footer */}
        <div className="p-4 border-t border-[#dcdee3] space-y-2 bg-[#f6f7f9]">
          <button
            onClick={() => {
              onStartCount();
              onClose();
            }}
            className="w-full py-2.5 px-3.5 bg-[#1f5f8b] hover:bg-[#17496c] text-white font-semibold text-[13px] rounded-md flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs active:scale-[0.99]"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{hasActiveCountDraft ? 'Resume count' : 'Start a count'}</span>
          </button>
          <p className="text-[11px] text-[#8b8e96] leading-relaxed text-center">
            {hasActiveCountDraft 
              ? 'You have a saved in-progress count. Click to resume.' 
              : 'Taking literature out reserves it. Stock only moves when the count is posted.'}
          </p>
        </div>
      </aside>
    </>
  );
};
