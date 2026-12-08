'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Users,
  Building2,
  Radar,
  Kanban,
  BarChart3,
  Shield,
  ShieldAlert,
  KeyRound,
  Scale,
  Briefcase,
  Building,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { APP_NAME, WORKSPACE_LABEL } from '@/lib/branding';
import { formatRoleLabel } from '@/lib/types';
import { useAuthStore } from '@/stores/auth-store';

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
  const { user } = useAuthStore();

  const role = user?.role || '';
  const enabledModules = user?.enabledModules;
  const navItems = ALL_NAV_ITEMS.filter((item) => {
    if (!item.roles.includes(role)) return false;
    if (role !== 'PLATFORM_ADMIN' && item.moduleKey) {
      return Array.isArray(enabledModules) && enabledModules.includes(item.moduleKey);
    }
    return true;
  });

  return (
    <aside className="fixed inset-y-0 left-0 z-40 flex h-dvh w-16 shrink-0 flex-col overflow-hidden border-r border-slate-200 bg-white text-slate-700 md:w-60">
      <div className="flex h-[72px] items-center gap-3 border-b border-slate-200 px-3 md:px-5">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600 ring-1 ring-inset ring-blue-100">
          <Shield className="h-[18px] w-[18px]" strokeWidth={2.4} />
        </div>
        <div className="hidden min-w-0 md:block">
          <p className="truncate text-[13px] font-bold tracking-tight text-slate-950">{APP_NAME}</p>
          <p className="truncate text-[11px] text-slate-400">{WORKSPACE_LABEL}</p>
        </div>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-5 md:px-3" aria-label="Main Navigation">
        <p className="mb-2 hidden px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 md:block">Workspace</p>
        <div className="space-y-1">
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
                title={item.label}
                className={cn(
                  'group flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-semibold transition-colors',
                  active
                    ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/20'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950',
                )}
              >
                <Icon className={cn('h-[17px] w-[17px] shrink-0', active ? 'text-white' : 'text-slate-500 group-hover:text-slate-800')} />
                <span className="hidden truncate md:inline">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      <div className="border-t border-slate-200 p-2 md:p-3">
        <div className="hidden rounded-xl bg-slate-50 px-3 py-3 md:block">
          <p className="truncate text-xs font-semibold text-slate-800">{user?.org?.name || WORKSPACE_LABEL}</p>
          <p className="mt-1 truncate text-[11px] text-slate-500">{user ? formatRoleLabel(user.role) : 'Workspace'}</p>
          <p className="mt-2 text-[10px] leading-4 text-slate-400">Private sales workspace</p>
        </div>
        <div className="mt-2 flex justify-center text-slate-400 md:hidden" title={user?.name || 'Workspace'}>
          <Shield className="h-4 w-4" />
        </div>
      </div>
    </aside>
  );
}
