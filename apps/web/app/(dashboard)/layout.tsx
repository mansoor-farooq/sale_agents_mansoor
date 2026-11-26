'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { Sidebar } from '@/components/layout/Sidebar';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { user, setUser } = useAuthStore();

  const meQuery = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => api.me(),
    retry: false,
  });

  useEffect(() => {
    if (meQuery.data?.id) {
      setUser(meQuery.data);
    } else if (meQuery.isError) {
      router.replace('/login');
    }
  }, [meQuery.data, meQuery.isError, setUser, router]);

  return (
    <div className="flex min-h-screen bg-background">
      <Sidebar />
      <div className="flex flex-1 flex-col">
        <header className="flex h-16 items-center justify-between border-b bg-card px-6">
          <div>
            <h1 className="text-base font-semibold">
              Sales Prospecting & Lead Intelligence
            </h1>
            <p className="text-xs text-muted-foreground">
              Karachi B2B Intelligence Workspace
            </p>
          </div>
          <div className="text-xs text-muted-foreground">
            {user ? `Signed in as ${user.name}` : 'Verifying session...'}
          </div>
        </header>
        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
