'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { Sidebar } from '@/components/layout/Sidebar';

const ROLE_PAGES: Record<string, string[]> = {
  PLATFORM_ADMIN: ['/organizations', '/audit-center', '/settings/security'],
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

  const currentUser = meQuery.data ?? user;
  const requiredModules = requiredModulesForPath(pathname);
  const blockedPage = currentUser && (
    !pageIsAllowed(currentUser.role, pathname) ||
    (currentUser.role !== 'PLATFORM_ADMIN' && requiredModules.some(
      (moduleName) => !currentUser.enabledModules?.includes(moduleName),
    ))
  );

  return (
    <div className="min-h-screen bg-background">
      <Sidebar />
      <div className="ml-64 flex min-h-screen min-w-0 flex-col">
        <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between border-b bg-card/95 px-6 backdrop-blur">
          <div>
            <h1 className="text-base font-semibold">
              Sales Prospecting & Lead Intelligence
            </h1>
            <p className="text-xs text-muted-foreground">
              {currentUser?.org
                ? `${currentUser.org.name} · ${currentUser.org.slug}`
                : 'Tenant Workspace'}
            </p>
          </div>
          <div className="text-xs text-muted-foreground">
            {user ? `Signed in as ${user.name}` : 'Verifying session...'}
          </div>
        </header>
        <main className="min-w-0 flex-1 p-6">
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
