'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';

export default function SettingsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const user = useAuthStore((s) => s.user);
  const role = user?.role || '';
  const isStandalonePage = [
    '/settings/users',
    '/settings/security',
    '/settings/services',
    '/settings/audit',
  ].includes(pathname);
  const allTabs = [
    { href: '/settings/sources', label: 'Sources', roles: ['SUPER_ADMIN'], module: 'settings' },
    { href: '/settings/waterfalls', label: 'Waterfalls', roles: ['SUPER_ADMIN'], module: 'settings' },
    { href: '/settings/scoring', label: 'Scoring', roles: ['SUPER_ADMIN'], module: 'settings' },
    { href: '/settings/users', label: 'Users', roles: ['SUPER_ADMIN'], module: null },
    { href: '/settings/security', label: 'Security & MFA', roles: ['PLATFORM_ADMIN', 'SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER', 'SALES_REP', 'READ_ONLY'], module: null },
    { href: '/settings/cache', label: 'Cache', roles: ['SUPER_ADMIN'], module: 'settings' },
    { href: '/audit-center', label: 'Audit Center', roles: ['PLATFORM_ADMIN'], module: null },
  ];
  const tabs = allTabs.filter(
    (tab) =>
      tab.roles.includes(role) &&
      (!tab.module || role === 'PLATFORM_ADMIN' || user?.enabledModules?.includes(tab.module)),
  );

  // Team Users, Security, Company Services, and the legacy audit link are
  // primary destinations, not settings sub-tabs. Keep their URLs stable, but
  // never wrap them in settings chrome.
  if (isStandalonePage) {
    return <>{children}</>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Settings</h2>
        <p className="text-sm text-muted-foreground">
          Workspace configuration and account security
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b pb-2">
        {tabs.map((tab) => {
          const active = pathname === tab.href;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                active
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </div>

      {children}
    </div>
  );
}
