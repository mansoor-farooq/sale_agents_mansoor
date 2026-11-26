'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export default function ServicesSettingsPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const isAdmin = user?.role === 'SUPER_ADMIN';

  const servicesQuery = useQuery({
    queryKey: ['settings', 'services'],
    queryFn: api.getServicesSettings,
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api.updateServiceSetting(id, { isActive }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['settings', 'services'] }),
  });

  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {(servicesQuery.data ?? []).map((svc) => (
        <Card key={svc.id}>
          <CardHeader className="pb-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">{svc.name}</CardTitle>
                <p className="text-xs text-muted-foreground">{svc.code}</p>
              </div>
              <Badge variant={svc.isActive ? 'default' : 'secondary'}>
                {svc.isActive ? 'Active' : 'Disabled'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <p className="text-muted-foreground">{svc.description || 'No description'}</p>
            <div>
              <p className="font-medium">Priority DM Roles:</p>
              <p className="text-muted-foreground">
                {Array.isArray(svc.dmRoles) ? svc.dmRoles.join(', ') : 'Configured'}
              </p>
            </div>
            {isAdmin && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  toggleMutation.mutate({ id: svc.id, isActive: !svc.isActive })
                }
              >
                {svc.isActive ? 'Disable Service' : 'Enable Service'}
              </Button>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}