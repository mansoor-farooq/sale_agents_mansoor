'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Play, Plus, ShieldCheck, Sparkles, Wallet } from 'lucide-react';
import { api } from '@/lib/api';
import type { EnrichmentRunItem, WaterfallStepConfig } from '@/lib/types';
import { useAuthStore } from '@/stores/auth-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default function WaterfallsSettingsPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'PLATFORM_ADMIN';
  const canRun = isAdmin || user?.role === 'SALES_MANAGER';

  const [code, setCode] = useState('EMAIL_STANDARD_WF');
  const [name, setName] = useState('Standard B2B Email Waterfall');
  const [targetField, setTargetField] = useState<'businessEmail' | 'workPhone' | 'companyProfile' | 'techStack'>('businessEmail');
  const [stopCriteria, setStopCriteria] = useState<'VERIFIED' | 'LIKELY_VALID' | 'NON_EMPTY'>('VERIFIED');
  const [maxCreditsPerRun, setMaxCreditsPerRun] = useState('25');
  const [steps, setSteps] = useState<WaterfallStepConfig[]>([
    { order: 1, sourceCode: 'LAYER_A_INTERNAL', condition: 'IF_MISSING', costCredits: 0 },
    { order: 2, sourceCode: 'LAYER_G_WEBSITE', condition: 'IF_MISSING', costCredits: 1 },
    { order: 3, sourceCode: 'LAYER_I_B2B', condition: 'IF_UNVERIFIED', costCredits: 3 },
  ]);

  const [budgetSource, setBudgetSource] = useState('ORG_TOTAL');
  const [monthlyLimit, setMonthlyLimit] = useState('1000');
  const [dailyCalls, setDailyCalls] = useState('500');
  const [selectedRun, setSelectedRun] = useState<EnrichmentRunItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['waterfalls', 'overview'],
    queryFn: api.getWaterfallsOverview,
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['waterfalls', 'overview'] });

  const createMutation = useMutation({
    mutationFn: () =>
      api.createWaterfall({
        code,
        name,
        targetField,
        stopCriteria,
        maxCreditsPerRun: Number(maxCreditsPerRun) || 25,
        isReusable: true,
        steps,
      }),
    onSuccess: (wf) => {
      setNotice(`Saved waterfall ${wf.code} v${wf.version}.`);
      invalidate();
    },
    onError: (e: Error) => setNotice(e.message),
  });

  const cloneMutation = useMutation({
    mutationFn: (id: string) => api.cloneWaterfallVersion(id),
    onSuccess: (wf) => {
      setNotice(`Cloned ${wf.code} to v${wf.version}.`);
      invalidate();
    },
  });

  const budgetMutation = useMutation({
    mutationFn: () =>
      api.updateProviderBudget(budgetSource, {
        monthlyLimitCredits: Number(monthlyLimit) || 1000,
        dailyLimitCalls: Number(dailyCalls) || 500,
      }),
    onSuccess: (b) => {
      setNotice(`Updated budget for ${b.sourceCode}.`);
      invalidate();
    },
  });

  const previewMutation = useMutation({
    mutationFn: (id: string) => api.previewWaterfall(id, 3),
    onSuccess: (run) => {
      setSelectedRun(run);
      setNotice(`Dry-run preview completed (${run.recordsProcessed} records, 0 credits spent).`);
      invalidate();
    },
  });

  const sampleRunMutation = useMutation({
    mutationFn: (id: string) => api.runWaterfallSample(id, 3),
    onSuccess: (run) => {
      setSelectedRun(run);
      setNotice(`Sample run completed (${run.totalCreditsUsed} credits used).`);
      invalidate();
    },
  });

  if (overviewQuery.isLoading) {
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          Loading enrichment waterfalls & budgets...
        </CardContent>
      </Card>
    );
  }

  const data = overviewQuery.data;
  const sources = data?.sources ?? [];

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    createMutation.mutate();
  }

  return (
    <div className="space-y-6">
      {notice && (
        <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          {notice}
        </div>
      )}

      {isAdmin && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" /> Create / Publish Versioned Waterfall
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreate} className="space-y-4 text-xs">
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="space-y-1">
                    <Label>Waterfall Code</Label>
                    <Input value={code} onChange={(e) => setCode(e.target.value)} required />
                  </div>
                  <div className="space-y-1">
                    <Label>Name</Label>
                    <Input value={name} onChange={(e) => setName(e.target.value)} required />
                  </div>
                  <div className="space-y-1">
                    <Label>Target Field</Label>
                    <select
                      className="h-10 w-full rounded-md border border-input bg-background px-2 text-xs"
                      value={targetField}
                      onChange={(e) => setTargetField(e.target.value as typeof targetField)}
                    >
                      <option value="businessEmail">businessEmail</option>
                      <option value="workPhone">workPhone</option>
                      <option value="companyProfile">companyProfile</option>
                      <option value="techStack">techStack</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label>Stop Criteria</Label>
                    <select
                      className="h-10 w-full rounded-md border border-input bg-background px-2 text-xs"
                      value={stopCriteria}
                      onChange={(e) => setStopCriteria(e.target.value as typeof stopCriteria)}
                    >
                      <option value="VERIFIED">VERIFIED</option>
                      <option value="LIKELY_VALID">LIKELY_VALID</option>
                      <option value="NON_EMPTY">NON_EMPTY</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label>Max Credits / Run</Label>
                    <Input
                      type="number"
                      min={1}
                      value={maxCreditsPerRun}
                      onChange={(e) => setMaxCreditsPerRun(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Ordered Provider Steps</Label>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setSteps((prev) => [
                          ...prev,
                          {
                            order: prev.length + 1,
                            sourceCode: sources[0]?.code || 'LAYER_E_SEARCH',
                            condition: 'IF_MISSING',
                            costCredits: 1,
                          },
                        ])
                      }
                    >
                      <Plus className="mr-1 h-3 w-3" /> Add Step
                    </Button>
                  </div>
                  {steps.map((step, idx) => (
                    <div key={idx} className="grid gap-2 md:grid-cols-4 items-center rounded border p-2">
                      <span className="font-medium">Step #{step.order}</span>
                      <select
                        className="h-8 rounded border border-input bg-background px-2 text-xs"
                        value={step.sourceCode}
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, sourceCode: e.target.value } : s)),
                          )
                        }
                      >
                        {(sources.length > 0
                          ? sources
                          : [
                              { code: 'LAYER_A_INTERNAL', name: 'Internal DB' },
                              { code: 'LAYER_G_WEBSITE', name: 'Website' },
                              { code: 'LAYER_I_B2B', name: 'Commercial B2B' },
                            ]
                        ).map((src) => (
                          <option key={src.code} value={src.code}>
                            {src.code}
                          </option>
                        ))}
                      </select>
                      <select
                        className="h-8 rounded border border-input bg-background px-2 text-xs"
                        value={step.condition || 'IF_MISSING'}
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, condition: e.target.value } : s)),
                          )
                        }
                      >
                        <option value="IF_MISSING">IF_MISSING</option>
                        <option value="IF_UNVERIFIED">IF_UNVERIFIED</option>
                        <option value="ALWAYS">ALWAYS</option>
                      </select>
                      <Input
                        type="number"
                        min={0}
                        className="h-8 text-xs"
                        value={step.costCredits ?? 1}
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((s, i) =>
                              i === idx ? { ...s, costCredits: Number(e.target.value) } : s,
                            ),
                          )
                        }
                      />
                    </div>
                  ))}
                </div>

                <Button type="submit" size="sm" disabled={createMutation.isPending}>
                  Save Waterfall Version
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Wallet className="h-4 w-4 text-primary" /> Org & Provider Budgets
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="space-y-1">
                <Label>Scope / Source Code</Label>
                <select
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                  value={budgetSource}
                  onChange={(e) => setBudgetSource(e.target.value)}
                >
                  <option value="ORG_TOTAL">ORG_TOTAL (Organization Cap)</option>
                  {sources.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label>Monthly Credits</Label>
                  <Input type="number" value={monthlyLimit} onChange={(e) => setMonthlyLimit(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>Daily Calls</Label>
                  <Input type="number" value={dailyCalls} onChange={(e) => setDailyCalls(e.target.value)} />
                </div>
              </div>
              <Button size="sm" variant="outline" onClick={() => budgetMutation.mutate()}>
                Update Budget Cap
              </Button>

              <div className="space-y-1.5 pt-2">
                {(data?.budgets ?? []).map((b) => (
                  <div key={b.id} className="rounded border p-2">
                    <div className="flex justify-between font-medium">
                      <span>{b.sourceCode}</span>
                      <span>
                        {b.usedCredits} / {b.monthlyLimitCredits} cr
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Daily calls: {b.usedCallsToday} / {b.dailyLimitCalls}
                    </p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {(data?.definitions ?? []).map((wf) => (
          <Card key={wf.id}>
            <CardHeader className="pb-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    {wf.name} (v{wf.version})
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {wf.code} • Field: {wf.targetField} • Stop: {wf.stopCriteria}
                  </p>
                </div>
                <Badge variant={wf.isActive ? 'default' : 'secondary'}>
                  {wf.isActive ? 'Active' : 'Archived'}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <div className="space-y-1">
                {wf.steps.map((s) => (
                  <div key={s.order} className="flex justify-between rounded bg-muted/50 px-2 py-1">
                    <span>
                      #{s.order} {s.sourceCode} ({s.condition || 'IF_MISSING'})
                    </span>
                    <span>{s.costCredits ?? 1} cr</span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5 pt-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={previewMutation.isPending}
                  onClick={() => previewMutation.mutate(wf.id)}
                >
                  <ShieldCheck className="mr-1 h-3.5 w-3.5" /> Dry-Run Preview
                </Button>
                {canRun && (
                  <Button
                    size="sm"
                    disabled={sampleRunMutation.isPending}
                    onClick={() => sampleRunMutation.mutate(wf.id)}
                  >
                    <Play className="mr-1 h-3.5 w-3.5" /> Run Sample (3)
                  </Button>
                )}
                {isAdmin && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => cloneMutation.mutate(wf.id)}
                  >
                    <Copy className="mr-1 h-3.5 w-3.5" /> New Version
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
        {(data?.definitions ?? []).length === 0 && (
          <Card className="md:col-span-2">
            <CardContent className="p-8 text-center text-sm text-muted-foreground">
              No enrichment waterfalls configured yet.
            </CardContent>
          </Card>
        )}
      </div>

      {selectedRun && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">
              Run Provenance ({selectedRun.isDryRun ? 'DRY RUN' : 'EXECUTED'}) — {selectedRun.status}
            </CardTitle>
            <Button size="sm" variant="outline" onClick={() => setSelectedRun(null)}>
              Close
            </Button>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <p className="text-muted-foreground">
              Records: {selectedRun.recordsProcessed} • Credits Used: {selectedRun.totalCreditsUsed} • Winner:{' '}
              {selectedRun.winningSourceCode || 'None'}
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="py-1.5 pr-3">Step</th>
                    <th className="py-1.5 pr-3">Provider</th>
                    <th className="py-1.5 pr-3">Status</th>
                    <th className="py-1.5 pr-3">Quality</th>
                    <th className="py-1.5 pr-3">Credits</th>
                    <th className="py-1.5">Failure / Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {(selectedRun.fieldLogs ?? []).map((log) => (
                    <tr key={log.id} className="border-b last:border-0">
                      <td className="py-1.5 pr-3">#{log.stepOrder}</td>
                      <td className="py-1.5 pr-3 font-medium">{log.sourceCode}</td>
                      <td className="py-1.5 pr-3">{log.status}</td>
                      <td className="py-1.5 pr-3">{log.qualityStatus || '—'}</td>
                      <td className="py-1.5 pr-3">{log.creditsUsed}</td>
                      <td className="py-1.5 text-muted-foreground">{log.failureReason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent Enrichment Run History</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {(data?.runs ?? []).length === 0 ? (
            <p className="text-muted-foreground">No waterfall runs executed yet.</p>
          ) : (
            (data?.runs ?? []).map((run) => (
              <div key={run.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2.5">
                <div>
                  <span className="font-semibold">
                    {run.waterfall?.name || run.waterfallId} (v{run.waterfall?.version ?? 1})
                  </span>
                  <span className="ml-2 text-muted-foreground">
                    {run.isDryRun ? 'Dry-Run' : 'Live Sample'} • {run.recordsProcessed} records •{' '}
                    {run.totalCreditsUsed} credits
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline">{run.status}</Badge>
                  <Button size="sm" variant="ghost" onClick={() => setSelectedRun(run)}>
                    Inspect Logs
                  </Button>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}