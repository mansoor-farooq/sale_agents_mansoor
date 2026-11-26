'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';

export default function SettingsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const user = useAuthStore((s) => s.user);
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const canViewUsers = isSuperAdmin || user?.role === 'SALES_MANAGER';

  const tabs = [
    { href: '/settings/services', label: 'Services' },
    { href: '/settings/sources', label: 'Sources' },
    { href: '/settings/waterfalls', label: 'Waterfalls' },
    { href: '/settings/scoring', label: 'Scoring' },
    ...(canViewUsers ? [{ href: '/settings/users', label: 'Users' }] : []),
    { href: '/settings/security', label: 'Security & MFA' },
    { href: '/settings/cache', label: 'Cache' },
    ...(isSuperAdmin ? [{ href: '/audit-center', label: 'Audit Center' }] : []),
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Settings</h2>
        <p className="text-sm text-muted-foreground">
          Platform configuration, account security, MFA, and Super Admin controls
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