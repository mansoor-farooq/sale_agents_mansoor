'use client';

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export default function CacheSettingsPage() {
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'PLATFORM_ADMIN';
  const [clearedMsg, setClearedMsg] = useState<string | null>(null);

  const cacheQuery = useQuery({
    queryKey: ['settings', 'cache'],
    queryFn: api.getCacheStats,
  });

  const clearMutation = useMutation({
    mutationFn: (cat: string) => api.clearCacheCategory(cat),
    onSuccess: (res) => setClearedMsg(`Cleared cache category: ${res.category}`),
  });

  return (
    <div className="space-y-4">
      {clearedMsg && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {clearedMsg}
        </div>
      )}

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <Badge variant="outline">
          Mode: {cacheQuery.data?.mode ?? 'checking...'}
        </Badge>
        <span>Total Keys: {cacheQuery.data?.totalKeys ?? 0}</span>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {(cacheQuery.data?.categories ?? []).map((cat) => (
          <Card key={cat}>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm capitalize">{cat}</CardTitle>
                <Badge variant="outline">
                  {cacheQuery.data?.available ? 'redis' : 'local-fallback'}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <p className="text-muted-foreground">
                Application cache namespace: {cat}
              </p>
              {isAdmin && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => clearMutation.mutate(cat)}
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Clear Category
                </Button>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
