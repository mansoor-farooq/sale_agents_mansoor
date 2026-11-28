'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import { useAuthStore } from '@/stores/auth-store';
import { Card, CardContent } from '@/components/ui/card';

export default function LegacyAuditRedirectPage() {
  const user = useAuthStore((s) => s.user);
  const router = useRouter();

  useEffect(() => {
    if (user?.role === 'SUPER_ADMIN' || user?.role === 'PLATFORM_ADMIN') {
      router.replace('/audit-center');
    }
  }, [user, router]);

  if (user && user.role !== 'SUPER_ADMIN' && user.role !== 'PLATFORM_ADMIN') {
    return (
      <Card>
        <CardContent className="p-8 text-center space-y-2">
          <ShieldAlert className="mx-auto h-8 w-8 text-destructive" />
          <h3 className="text-base font-semibold">403 — Super Admin Access Required</h3>
          <p className="text-xs text-muted-foreground">
            The Audit Center is strictly restricted to SUPER_ADMIN accounts.
          </p>
        </CardContent>
      </Card>
    );
  }

  return <p className="text-xs text-muted-foreground">Redirecting to Audit Center...</p>;
}