import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ROUTES } from '../../constants/routes';
import { UserProfileMenu } from './UserProfileMenu';
import { NotificationBell } from '../notification';
import { Logo } from '../ui';
import { TRANSITION_EASE } from '../animations';
import {
  Briefcase,
  UserCheck,
  Building2,
  ShieldCheck,
  LogIn,
  UserPlus,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';

export interface NavbarProps {
  currentUser?: {
    uid?: string;
    email?: string | null;
    fullName?: string | null;
    avatarUrl?: string | null;
    role?: string;
  } | null;
  onLogout?: () => Promise<void> | void;
  isWorkspaceRoute?: boolean;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentUser,
  onLogout,
  isWorkspaceRoute = false,
  sidebarOpen = true,
  onToggleSidebar,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const location = useLocation();

  const isActive = (path: string) => {
    if (path === ROUTES.HOME) {
      return location.pathname === ROUTES.HOME;
    }
    if (path === ROUTES.HR_PIPELINE) {
      return location.pathname.startsWith('/hr');
    }
    return location.pathname.startsWith(path);
  };

  const role = (currentUser?.role || '').toUpperCase();
  const isHR = ['HR', 'HR_MANAGER', 'RECRUITER', 'ADMIN', 'SUPER_ADMIN'].includes(role);
  const isAdmin = ['ADMIN', 'SUPER_ADMIN'].includes(role);

  const navLinks = [
    { name: 'Home', path: ROUTES.HOME },
    { name: 'Browse Jobs', path: ROUTES.JOBS, icon: Briefcase },
    ...(currentUser && role === 'CANDIDATE' ? [{ name: 'Candidate Portal', path: ROUTES.CANDIDATE, icon: UserCheck }] : []),
    ...(isHR ? [{ name: 'HR Workspace', path: ROUTES.HR_PIPELINE, icon: Building2 }] : []),
    ...(isAdmin ? [{ name: 'Admin', path: ROUTES.ADMIN, icon: ShieldCheck }] : []),
  ];

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo & Brand */}
          <div className="flex items-center gap-3">
            {isWorkspaceRoute && (
              <button
                type="button"
                onClick={onToggleSidebar}
                className="hidden md:inline-flex p-2 rounded-lg text-slate-600 hover:text-brand-600 hover:bg-slate-100 transition"
                aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
                aria-expanded={sidebarOpen}
                aria-controls="workspace-sidebar"
                title={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
              >
                {sidebarOpen ? (
                  <PanelLeftClose className="w-5 h-5" />
                ) : (
                  <PanelLeftOpen className="w-5 h-5" />
                )}
              </button>
            )}
            <Link to={ROUTES.HOME} className="flex items-center gap-2.5 group" aria-label="Smart Employee Home">
              <Logo variant="horizontal" size="md" showBadge={true} badgeText="Smart ATS" />
            </Link>
          </div>

          {/* Desktop Navigation Links */}
          <nav className="hidden md:flex items-center space-x-1">
            {navLinks.map((link) => {
              const active = isActive(link.path);
              return (
                <Link
                  key={link.path}
                  to={link.path}
                  className={`relative px-3.5 py-2 rounded-lg text-sm font-medium transition ${
                    active
                      ? 'text-brand-700 font-semibold'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
                  }`}
                >
                  {active && (
                    <motion.div
                      layoutId="navbar-active-pill"
                      className="absolute inset-0 bg-brand-50 border border-brand-100/60 rounded-lg -z-10 shadow-sm"
                      transition={{ type: 'spring', damping: 26, stiffness: 350 }}
                    />
                  )}
                  {link.name}
                </Link>
              );
            })}
          </nav>

          {/* Auth Actions & Role Preview Indicator */}
          <div className="hidden md:flex items-center gap-3">
            {currentUser ? (
              <div className="flex items-center gap-2">
                <NotificationBell />
                <UserProfileMenu user={currentUser} onLogout={onLogout} />
              </div>
            ) : (
              <>
                <Link
                  to={ROUTES.LOGIN}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 hover:text-brand-600 hover:bg-slate-100 rounded-lg transition"
                >
                  <LogIn className="w-4 h-4" />
                  Sign In
                </Link>
                <Link
                  to={ROUTES.REGISTER}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 rounded-lg shadow-sm transition"
                >
                  <UserPlus className="w-4 h-4" />
                  Register
                </Link>
              </>
            )}
          </div>

          {/* Mobile menu button & notification */}
          <div className="flex items-center gap-1.5 md:hidden">
            {currentUser && <NotificationBell />}
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 focus:outline-none"
              aria-label="Toggle menu"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Animated Menu Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22, ease: TRANSITION_EASE }}
            className="md:hidden border-b border-slate-200 bg-white/98 backdrop-blur px-4 pt-2 pb-4 space-y-1 overflow-hidden"
          >
            {navLinks.map((link) => (
              <Link
                key={link.path}
                to={link.path}
                onClick={() => setMobileMenuOpen(false)}
                className={`block px-3 py-2 rounded-lg text-base font-medium transition ${
                  isActive(link.path)
                    ? 'bg-brand-50 text-brand-700 font-semibold'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {link.name}
              </Link>
            ))}
            <div className="pt-3 border-t border-slate-200 flex flex-col gap-2">
              {currentUser ? (
                <div className="space-y-2">
                  <div className="px-3 py-2 bg-slate-50 rounded-lg flex items-center justify-between">
                    <div className="flex flex-col">
                      <span className="text-xs font-semibold text-slate-800">
                        {currentUser.fullName || currentUser.email}
                      </span>
                      <span className="text-[10px] text-slate-500 uppercase">{currentUser.role || 'CANDIDATE'}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      if (onLogout) onLogout();
                    }}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-rose-600 bg-rose-50 hover:bg-rose-100 rounded-lg transition"
                  >
                    <LogIn className="w-4 h-4 rotate-180" />
                    Sign Out
                  </button>
                </div>
              ) : (
                <>
                  <Link
                    to={ROUTES.LOGIN}
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center justify-center gap-2 w-full px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 transition"
                  >
                    <LogIn className="w-4 h-4" />
                    Sign In
                  </Link>
                  <Link
                    to={ROUTES.REGISTER}
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center justify-center gap-2 w-full px-4 py-2 text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 rounded-lg shadow-sm transition"
                  >
                    <UserPlus className="w-4 h-4" />
                    Register
                  </Link>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
};
