import React from 'react';
import { Menu, Layers, LogIn, LogOut, Database, Loader2 } from 'lucide-react';

interface TopNavProps {
  onOpenMobileNav: () => void;
  isMobileNavOpen?: boolean;
  menuButtonRef?: React.RefObject<HTMLButtonElement | null>;
  hallName: string;
  user?: any | null;
  userRole?: string;
  onLogin?: () => void;
  onLogout?: () => void;
  isLoggingIn?: boolean;
}

export const TopNav: React.FC<TopNavProps> = ({
  onOpenMobileNav,
  isMobileNavOpen = false,
  menuButtonRef,
  hallName,
  user,
  userRole = 'Admin',
  onLogin,
  onLogout,
  isLoggingIn = false
}) => {
  return (
    <header className="lg:hidden h-14 bg-[#f6f7f9] border-b border-[#dcdee3] px-4 flex items-center justify-between flex-none z-30">
      <div className="flex items-center gap-3">
        <button
          ref={menuButtonRef}
          type="button"
          onClick={onOpenMobileNav}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-md hover:bg-[#eef0f3] text-[#44474e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1f5f8b] cursor-pointer"
          aria-expanded={isMobileNavOpen}
          aria-controls="primary-navigation"
          aria-label={isMobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded bg-[#1f5f8b] flex items-center justify-center text-white text-xs font-bold shadow-xs">
            <Layers className="w-3.5 h-3.5" />
          </div>
          <span className="font-bold text-[14px] text-[#191c20] truncate">
            {hallName || 'CISA Inventory'}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {user ? (
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 rounded-xs text-[#1f5f8b] bg-[#e9f1f7] border border-[#1f5f8b]/20">
              {userRole}
            </span>
            {onLogout && (
              <button
                onClick={onLogout}
                aria-label="Sign out"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center text-[#6c6f77] hover:text-[#b3261e] rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b3261e] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : (
          <button
            onClick={onLogin}
            disabled={isLoggingIn}
            className={`
              text-[11px] font-semibold text-[#1f5f8b] px-2.5 py-1 rounded border border-[#1f5f8b]/20 flex items-center gap-1.5 transition-all
              ${isLoggingIn 
                ? 'bg-[#d8e7f3] opacity-90 cursor-wait' 
                : 'bg-[#e9f1f7] hover:bg-[#d8e7f3] active:scale-95 cursor-pointer'
              }
            `}
          >
            {isLoggingIn ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-[#1f5f8b]" />
                <span>Signing in...</span>
              </>
            ) : (
              <>
                <LogIn className="w-3 h-3" />
                <span>Sign In</span>
              </>
            )}
          </button>
        )}
      </div>
    </header>
  );
};
