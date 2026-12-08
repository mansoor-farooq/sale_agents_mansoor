'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Bell, ChevronDown, Search, ShieldCheck, UserRound } from 'lucide-react';
import { api } from '@/lib/api';
import { APP_NAME, WORKSPACE_LABEL } from '@/lib/branding';
import { useAuthStore } from '@/stores/auth-store';
import type { AuthUser } from '@/lib/types';
import { Sidebar } from '@/components/layout/Sidebar';

const ROLE_PAGES: Record<string, string[]> = {
  PLATFORM_ADMIN: ['/organizations', '/audit-center', '/settings/security', '/settings/audit'],
  SUPER_ADMIN: ['/dashboard', '/workbench', '/leads', '/companies', '/campaigns', '/pipeline', '/review-queue', '/analytics', '/services', '/settings', '/settings/security'],
  SALES_MANAGER: ['/dashboard', '/workbench', '/leads', '/companies', '/campaigns', '/pipeline', '/review-queue', '/analytics', '/settings/security'],
  RESEARCHER: ['/dashboard', '/leads', '/companies', '/campaigns', '/review-queue', '/analytics', '/settings/security'],
  SALES_REP: ['/dashboard', '/workbench', '/leads', '/companies', '/pipeline', '/analytics', '/settings/security'],
  READ_ONLY: ['/dashboard', '/analytics', '/settings/security'],
};

function pageIsAllowed(role: string, pathname: string): boolean {
  const allowedPrefixes = ROLE_PAGES[role] ?? [];
  return allowedPrefixes.some((prefix) =>
    prefix === '/settings'
      ? (pathname === '/settings' || pathname.startsWith('/settings/')) && pathname !== '/settings/security'
      : pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function requiredModulesForPath(pathname: string): string[] {
  // Company administration is core tenant access, not an optional Settings
  // module. Company Admins must always manage users and service offerings.
  if (
    pathname === '/settings' ||
    pathname === '/settings/services' ||
    pathname.startsWith('/settings/services/') ||
    pathname === '/settings/users' ||
    pathname.startsWith('/settings/users/')
  ) return [];
  if (pathname === '/services' || pathname.startsWith('/services/')) return [];
  if (pathname.startsWith('/settings/') && pathname !== '/settings/security') return ['settings'];
  if (pathname.startsWith('/review-queue')) return ['leads', 'review-queue'];
  if (pathname.startsWith('/pipeline')) return ['workbench', 'pipeline'];
  if (pathname.startsWith('/workbench')) return ['workbench'];
  if (pathname.startsWith('/campaigns')) return ['campaigns'];
  if (pathname.startsWith('/companies')) return ['companies'];
  if (pathname.startsWith('/leads')) return ['leads'];
  if (pathname.startsWith('/analytics')) return ['analytics'];
  return [];
}

const TOP_NAV_ITEMS = [
  { href: '/leads', label: 'Leads', moduleKey: 'leads' },
  { href: '/companies', label: 'Companies', moduleKey: 'companies' },
  { href: '/campaigns', label: 'Sequences', moduleKey: 'campaigns' },
  { href: '/analytics', label: 'Reports', moduleKey: 'analytics' },
];

function Topbar({
  currentUser,
  pathname,
  onLogout,
}: {
  currentUser: AuthUser;
  pathname: string;
  onLogout: () => void;
}) {
  const [profileOpen, setProfileOpen] = useState(false);
  const topNavItems = useMemo(
    () => TOP_NAV_ITEMS.filter((item) => {
      if (currentUser.role === 'PLATFORM_ADMIN') return true;
      return Boolean(
        currentUser.enabledModules?.includes(item.moduleKey) &&
          pageIsAllowed(currentUser.role, item.href),
      );
    }),
    [currentUser],
  );

  const initials = currentUser.name
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <header className="sticky top-0 z-30 flex min-h-[72px] items-center justify-between gap-4 border-b border-slate-200/90 bg-white/95 px-4 backdrop-blur md:px-8">
      <nav className="hidden min-w-0 items-center gap-1 lg:flex" aria-label="Primary workspace navigation">
        {topNavItems.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`relative px-4 py-2 text-[13px] font-semibold transition-colors ${
                active ? 'text-blue-700' : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              {item.label}
              {active && <span className="absolute inset-x-3 -bottom-[21px] h-0.5 rounded-full bg-blue-600" />}
            </Link>
          );
        })}
      </nav>

      <div className="flex min-w-0 flex-1 items-center justify-end gap-2 md:gap-4">
        <div className="hidden max-w-[340px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-400 md:flex">
          <Search className="h-4 w-4 shrink-0" />
          <span className="truncate">Search leads, companies, or contacts...</span>
          <kbd className="ml-auto rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-400">⌘ K</kbd>
        </div>
        <button type="button" className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900" aria-label="Notifications">
          <Bell className="h-[18px] w-[18px]" />
          <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-blue-600" />
        </button>
        <div className="relative">
          <button
            type="button"
            aria-expanded={profileOpen}
            onClick={() => setProfileOpen((open) => !open)}
            className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 text-left hover:bg-slate-100"
          >
            <span className="grid h-8 w-8 place-items-center rounded-full bg-slate-100 text-xs font-bold text-slate-700 ring-1 ring-slate-200">
              {initials || <UserRound className="h-4 w-4" />}
            </span>
            <span className="hidden max-w-[150px] truncate text-xs font-semibold text-slate-800 sm:block">{currentUser.name}</span>
            <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${profileOpen ? 'rotate-180' : ''}`} />
          </button>
          {profileOpen && (
            <div className="absolute right-0 top-12 z-50 w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-xl shadow-slate-900/10">
              <div className="border-b border-slate-100 px-3 py-2.5">
                <p className="truncate text-sm font-semibold text-slate-900">{currentUser.name}</p>
                <p className="truncate text-xs text-slate-500">{currentUser.email}</p>
                <p className="mt-1 truncate text-[11px] text-slate-400">{currentUser.org?.name || WORKSPACE_LABEL}</p>
              </div>
              <Link href="/settings/security" onClick={() => setProfileOpen(false)} className="mt-1 flex items-center gap-2 rounded-lg px-3 py-2 text-xs text-slate-600 hover:bg-slate-50">
                <ShieldCheck className="h-4 w-4" /> Security & account
              </Link>
              <button type="button" onClick={onLogout} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-red-600 hover:bg-red-50">
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, setUser } = useAuthStore();

  const meQuery = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => api.me(),
    retry: false,
  });

  useEffect(() => {
    if (meQuery.data?.id) {
      setUser(meQuery.data);
      if (meQuery.data.mustChangePassword && pathname !== '/settings/security') {
        router.replace('/settings/security?forcePasswordChange=1');
      } else if (!pageIsAllowed(meQuery.data.role, pathname)) {
        router.replace(meQuery.data.role === 'PLATFORM_ADMIN' ? '/organizations' : '/dashboard');
      } else if (
        meQuery.data.role !== 'PLATFORM_ADMIN' &&
        requiredModulesForPath(pathname).some(
          (moduleName) => !meQuery.data.enabledModules?.includes(moduleName),
        )
      ) {
        router.replace('/dashboard');
      }
    } else if (meQuery.isError) {
      router.replace('/login');
    }
  }, [meQuery.data, meQuery.isError, setUser, router, pathname]);

  // Do not render a protected page while the session is still being resolved.
  // Previously children rendered with `user === null`, which produced a blank
  // sidebar and briefly exposed the requested route before the permission
  // redirect completed.
  const authReady = Boolean(user && meQuery.data);
  if (!authReady) {
    return (
      <div className="grid min-h-screen place-items-center bg-background px-6">
        <div className="rounded-lg border bg-card px-5 py-4 text-center text-sm text-muted-foreground shadow-sm" role="status">
          {meQuery.isError ? 'Redirecting to sign in…' : 'Verifying session…'}
        </div>
      </div>
    );
  }

  const currentUser = meQuery.data!;
  const requiredModules = requiredModulesForPath(pathname);
  const blockedPage = currentUser && (
    !pageIsAllowed(currentUser.role, pathname) ||
    (currentUser.role !== 'PLATFORM_ADMIN' && requiredModules.some(
      (moduleName) => !currentUser.enabledModules?.includes(moduleName),
    ))
  );

  async function handleLogout() {
    try {
      await api.logout();
    } finally {
      setUser(null);
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <div className="min-h-screen bg-[#f7f9fc]">
      <Sidebar />
      <div className="ml-16 flex min-h-screen min-w-0 flex-col md:ml-60">
        <Topbar currentUser={currentUser} pathname={pathname} onLogout={handleLogout} />
        <div className="border-b border-slate-200/70 bg-white px-4 py-2 text-[11px] text-slate-500 lg:hidden">
          {APP_NAME} · {currentUser?.org?.name || WORKSPACE_LABEL}
        </div>
        <main className="min-w-0 flex-1 px-4 py-5 md:px-8 md:py-7">
          {user?.mustChangePassword && (
            <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              Password change required on first login. Please update your initial password below to unlock all workspace modules.
            </div>
          )}
          {blockedPage ? (
            <div className="rounded-lg border p-6 text-sm text-muted-foreground" role="status">
              You do not have access to this page or its module is not enabled for your company.
            </div>
          ) : children}
        </main>
      </div>
    </div>
  );
}
