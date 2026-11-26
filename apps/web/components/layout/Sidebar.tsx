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
  Settings,
  LogOut,
  Shield,
  ShieldAlert,
  KeyRound,
  Scale,
  Briefcase,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

const BASE_NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/leads', label: 'Leads', icon: Users },
  { href: '/companies', label: 'Companies', icon: Building2 },
  { href: '/campaigns', label: 'Campaigns', icon: Radar },
  { href: '/pipeline', label: 'Pipeline', icon: Kanban },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/settings/security', label: 'Security', icon: KeyRound },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, clear } = useAuthStore();

  const canReview = user && ['SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER'].includes(user.role);
  const canWorkbench = user && ['SUPER_ADMIN', 'SALES_MANAGER', 'SALES_REP'].includes(user.role);
  const navItems = [
    BASE_NAV_ITEMS[0],
    ...(canWorkbench ? [{ href: '/workbench', label: 'My Workbench', icon: Briefcase }] : []),
    ...BASE_NAV_ITEMS.slice(1, 5),
    ...(canReview ? [{ href: '/review-queue', label: 'Review Queue', icon: Scale }] : []),
    ...BASE_NAV_ITEMS.slice(5, 6),
    ...(user?.role === 'SUPER_ADMIN'
      ? [{ href: '/audit-center', label: 'Audit Center', icon: ShieldAlert }]
      : []),
    ...BASE_NAV_ITEMS.slice(6),
  ];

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
    <aside className="flex w-64 shrink-0 flex-col border-r bg-card">
      <div className="flex h-16 items-center gap-2 border-b px-6">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Shield className="h-4 w-4" />
        </div>
        <div>
          <p className="text-sm font-bold tracking-tight">INFA Platform</p>
          <p className="text-[11px] text-muted-foreground">InfoTech Solutions</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 p-3" aria-label="Main Navigation">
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

      <div className="border-t p-4">
        {user && (
          <div className="mb-3 rounded-md bg-muted/60 p-2.5">
            <p className="truncate text-xs font-semibold">{user.name}</p>
            <p className="truncate text-[11px] text-muted-foreground">
              {user.email}
            </p>
            <Badge className="mt-1.5 text-[10px]">{user.role}</Badge>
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