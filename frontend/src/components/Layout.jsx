import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useRealtime } from '../lib/realtime';
import ConfirmDialog from './ConfirmDialog';
import NotificationBell from './NotificationBell';
import InstallAppButton from './InstallAppButton';
import ThemeToggle from './ThemeToggle';

const agencyNav = [
  { to: '/agency', label: 'Dashboard' },
  { to: '/agency/drivers', label: 'Drivers' },
  { to: '/agency/payments', label: 'Payments' },
  { to: '/messages', label: 'Messages' },
];

const driverNav = [
  { to: '/driver', label: 'Dashboard' },
  { to: '/driver/verification', label: 'Verification' },
  { to: '/driver/preferences', label: 'Preferences' },
  { to: '/driver/payments', label: 'Payments' },
  { to: '/messages', label: 'Messages' },
];

export default function Layout({ children }) {
  const { session, logout } = useAuth();
  const { connected } = useRealtime();
  const navigate = useNavigate();
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const isDriver = session?.user?.role === 'driver';
  const nav = isDriver ? driverNav : agencyNav;
  const displayName = isDriver
    ? session?.user?.profile?.full_name || 'Driver'
    : session?.user?.profile?.company_name || 'Agency';
  const subtitle = isDriver ? 'Independent driver' : 'Travel agency';
  const consoleName = isDriver ? 'Driver console' : 'Agency console';
  const home = isDriver ? '/driver' : '/agency';
  const initials = displayName.trim().slice(0, 1).toUpperCase();

  const confirmLogout = () => {
    setConfirmingLogout(false);
    logout();
    navigate('/', { replace: true });
  };

  return (
    <div className="min-h-screen">
      <a
        href="#main-content"
        className="sr-only rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50"
      >
        Skip to content
      </a>
      <header className="app-header">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
          <Link to={home} className="flex items-center gap-3" aria-label={`TripLink ${consoleName}`}>
            <span className="brand-mark">T</span>
            <span className="hidden leading-tight sm:block">
              <span className="block text-[15px] font-bold tracking-tight text-slate-900">TripLink</span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
                {consoleName}
              </span>
            </span>
          </Link>

          <nav className="ml-4 hidden items-center gap-1 lg:flex" aria-label="Main navigation">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/agency' || item.to === '/driver'}
                className={({ isActive }) => `nav-pill ${isActive ? 'nav-pill-active' : ''}`}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <span
              className="hidden items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600 md:flex"
              title={connected ? 'Live connection active' : 'Using periodic refresh'}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              {connected ? 'Live' : 'Polling'}
            </span>
            <InstallAppButton />
            <NotificationBell />
            <ThemeToggle />
            <div className="hidden items-center gap-2 border-l border-slate-200 pl-3 xl:flex">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-teal-50 text-sm font-semibold text-teal-700">
                {initials}
              </span>
              <span className="text-right leading-tight">
                <span className="block max-w-40 truncate text-sm font-semibold text-slate-800">{displayName}</span>
                <span className="block text-[11px] text-slate-500">{subtitle}</span>
              </span>
            </div>
            <button onClick={() => setConfirmingLogout(true)} className="btn-secondary">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4" aria-hidden="true">
                <path d="M15 17l5-5-5-5M20 12H9M12 3H5v18h7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>

        <div className="mx-auto flex w-full max-w-6xl gap-1 overflow-x-auto border-t border-slate-100 px-3 py-2 lg:hidden">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/agency' || item.to === '/driver'}
              className={({ isActive }) => `nav-pill ${isActive ? 'nav-pill-active' : ''}`}
            >
              {item.label}
            </NavLink>
          ))}
        </div>
      </header>

      <main id="main-content" className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">{children}</main>

      <ConfirmDialog
        open={confirmingLogout}
        title="Do you want to exit?"
        description="You will be signed out of TripLink and returned to the login page."
        confirmLabel="Yes, sign out"
        cancelLabel="Stay signed in"
        onConfirm={confirmLogout}
        onCancel={() => setConfirmingLogout(false)}
      />
    </div>
  );
}
