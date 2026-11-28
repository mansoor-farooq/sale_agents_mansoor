'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default function ScoringSettingsPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'PLATFORM_ADMIN';

  const scoringQuery = useQuery({
    queryKey: ['settings', 'scoring'],
    queryFn: api.getScoringSettings,
  });

  const [weights, setWeights] = useState<Record<string, number>>({});
  const [thresholds, setThresholds] = useState({ hot: 80, strong: 60, potential: 40 });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (scoringQuery.data) {
      setWeights(scoringQuery.data.weights || {});
      setThresholds(scoringQuery.data.thresholds || { hot: 80, strong: 60, potential: 40 });
    }
  }, [scoringQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => api.updateScoringSettings({ weights, thresholds }),
    onSuccess: () => {
      setSaved(true);
      void qc.invalidateQueries({ queryKey: ['settings', 'scoring'] });
    },
  });

  const entries = Object.entries(weights);
  const samplePreview = Math.min(
    100,
    Math.round(
      entries.reduce((acc, [, w]) => acc + w * 0.85, 0) /
        Math.max(1, entries.reduce((acc, [, w]) => acc + w, 0)) *
        100,
    ),
  );

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Scoring Dimension Weights</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {entries.map(([key, val]) => (
            <div key={key} className="space-y-1">
              <div className="flex justify-between text-xs">
                <Label className="capitalize">{key}</Label>
                <span className="font-semibold">{val}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                disabled={!isAdmin}
                value={val}
                onChange={(e) =>
                  setWeights((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                }
                className="w-full"
              />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Category Thresholds & Preview</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="grid grid-cols-3 gap-3">
            {(['hot', 'strong', 'potential'] as const).map((k) => (
              <div key={k} className="space-y-1">
                <Label className="capitalize">{k}</Label>
                <Input
                  type="number"
                  disabled={!isAdmin}
                  value={thresholds[k]}
                  onChange={(e) =>
                    setThresholds((prev) => ({ ...prev, [k]: Number(e.target.value) }))
                  }
                />
              </div>
            ))}
          </div>

          <div className="rounded-md bg-muted/60 p-4 text-xs">
            <p className="font-semibold">Sample Lead Preview Score: {samplePreview} / 100</p>
            <p className="text-muted-foreground mt-1">
              Category:{' '}
              {samplePreview >= thresholds.hot
                ? 'HOT'
                : samplePreview >= thresholds.strong
                  ? 'STRONG'
                  : samplePreview >= thresholds.potential
                    ? 'POTENTIAL'
                    : 'LOW_PRIORITY'}
            </p>
          </div>

          {saved && (
            <p className="text-xs text-emerald-700">Scoring configuration saved.</p>
          )}

          {isAdmin && (
            <Button
              size="sm"
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending}
            >
              Save Scoring Weights
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}