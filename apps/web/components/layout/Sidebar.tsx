'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Users,
  Building2,
  Radar,
  Kanban,
  BarChart3,
  LogOut,
  Shield,
  ShieldAlert,
  KeyRound,
  Scale,
  Briefcase,
  Building,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { api } from '@/lib/api';
import { APP_NAME, WORKSPACE_LABEL } from '@/lib/branding';
import { formatRoleLabel, isAdminRole } from '@/lib/types';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

const ALL_NAV_ITEMS = [
  {
    href: '/dashboard',
    label: 'Dashboard',
    moduleKey: 'dashboard',
    icon: LayoutDashboard,
    roles: ['SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER', 'SALES_REP', 'READ_ONLY'],
  },
  {
    href: '/workbench',
    label: 'My Workbench',
    moduleKey: 'workbench',
    icon: Briefcase,
    roles: ['SUPER_ADMIN', 'SALES_MANAGER', 'SALES_REP'],
  },
  {
    href: '/leads',
    label: 'Leads',
    moduleKey: 'leads',
    icon: Users,
    roles: ['SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER', 'SALES_REP'],
  },
  {
    href: '/companies',
    label: 'Companies',
    moduleKey: 'companies',
    icon: Building2,
    roles: ['SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER', 'SALES_REP'],
  },
  {
    href: '/campaigns',
    label: 'Campaigns',
    moduleKey: 'campaigns',
    icon: Radar,
    roles: ['SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER'],
  },
  {
    href: '/pipeline',
    label: 'Pipeline',
    moduleKey: 'pipeline',
    icon: Kanban,
    roles: ['SUPER_ADMIN', 'SALES_MANAGER', 'SALES_REP'],
  },
  {
    href: '/review-queue',
    label: 'Review Queue',
    moduleKey: 'review-queue',
    icon: Scale,
    roles: ['SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER'],
  },
  {
    href: '/analytics',
    label: 'Analytics',
    moduleKey: 'analytics',
    icon: BarChart3,
    roles: ['SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER', 'SALES_REP', 'READ_ONLY'],
  },
  {
    href: '/organizations',
    label: 'Organizations',
    moduleKey: null,
    icon: Building,
    roles: ['PLATFORM_ADMIN'],
  },
  {
    href: '/settings/users',
    label: 'Team Users',
    moduleKey: null,
    icon: Users,
    roles: ['SUPER_ADMIN'],
  },
  {
    href: '/services',
    label: 'Company Services',
    moduleKey: null,
    icon: Briefcase,
    roles: ['SUPER_ADMIN'],
  },
  {
    href: '/audit-center',
    label: 'Audit Center',
    moduleKey: null,
    icon: ShieldAlert,
    roles: ['PLATFORM_ADMIN'],
  },
  {
    href: '/settings/security',
    label: 'Security',
    moduleKey: null,
    icon: KeyRound,
    roles: ['PLATFORM_ADMIN', 'SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER', 'SALES_REP', 'READ_ONLY'],
  },
];

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, clear } = useAuthStore();

  const role = user?.role || '';
  const enabledModules = user?.enabledModules;
  const navItems = ALL_NAV_ITEMS.filter((item) => {
    if (!item.roles.includes(role)) return false;
    if (role !== 'PLATFORM_ADMIN' && item.moduleKey) {
      return Array.isArray(enabledModules) && enabledModules.includes(item.moduleKey);
    }
    return true;
  });

  async function handleLogout() {
    try {
      await api.logout();
    } finally {
      clear();
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <aside className="fixed inset-y-0 left-0 z-30 flex h-dvh w-64 shrink-0 flex-col overflow-hidden border-r bg-card">
      <div className="flex h-16 items-center gap-2 border-b px-6">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Shield className="h-4 w-4" />
        </div>
        <div>
            <p className="text-sm font-bold tracking-tight">{APP_NAME}</p>
          <p className="text-[11px] text-muted-foreground">
            {WORKSPACE_LABEL}
          </p>
        </div>
      </div>

      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-3" aria-label="Main Navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active =
            item.href === '/settings'
              ? pathname.startsWith('/settings') && !pathname.startsWith('/settings/security')
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium transition-colors',
                active
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
              )}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4" />
                {item.label}
              </span>
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto shrink-0 border-t bg-card p-4">
        {user && (
          <div className="mb-3 rounded-md bg-muted/60 p-2.5">
            <p className="truncate text-xs font-semibold">{user.name}</p>
            <p className="truncate text-[11px] text-muted-foreground">
              {user.role === 'PLATFORM_ADMIN' ? 'Platform account' : user.email}
            </p>
            {user.org && (
              <p className="mt-1 truncate text-[11px] text-muted-foreground" title={`${user.org.name} · ${user.org.slug}`}>
                {user.org.name} · {user.org.slug}
              </p>
            )}
            <Badge className="mt-1.5 text-[10px]">{formatRoleLabel(user.role)}</Badge>
          </div>
        )}
        <Button
          variant="outline"
          size="sm"
          className="w-full justify-start gap-2"
          onClick={handleLogout}
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </Button>
      </div>
    </aside>
  );
}
