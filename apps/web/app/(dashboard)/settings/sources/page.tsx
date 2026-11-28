'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  History,
  PauseCircle,
  Power,
  ShieldAlert,
} from 'lucide-react';
import { api } from '@/lib/api';
import type { SourceConfigItem } from '@/lib/types';
import { useAuthStore } from '@/stores/auth-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

function healthBadgeVariant(status?: string): 'default' | 'secondary' | 'outline' {
  switch (status) {
    case 'HEALTHY':
      return 'default';
    case 'PAUSED_INCIDENT':
    case 'KILLED':
    case 'DEGRADED':
      return 'outline';
    default:
      return 'secondary';
  }
}

function healthBadgeClass(status?: string): string {
  if (status === 'PAUSED_INCIDENT' || status === 'KILLED') {
    return 'border-destructive/40 bg-destructive/10 text-destructive';
  }
  if (status === 'DEGRADED') {
    return 'border-amber-400 bg-amber-50 text-amber-800';
  }
  return '';
}

export default function SourcesSettingsPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'PLATFORM_ADMIN';

  const [resumeTarget, setResumeTarget] = useState<SourceConfigItem | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [historyTarget, setHistoryTarget] = useState<SourceConfigItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const sourcesQuery = useQuery({
    queryKey: ['settings', 'sources'],
    queryFn: api.getSourcesSettings,
  });

  const incidentsQuery = useQuery({
    queryKey: ['settings', 'sources', historyTarget?.id, 'incidents'],
    queryFn: () => api.getSourceIncidents(historyTarget!.id),
    enabled: Boolean(historyTarget?.id),
  });

  const syncHistoryQuery = useQuery({
    queryKey: ['settings', 'sources', historyTarget?.id, 'sync-history'],
    queryFn: () => api.getSourceSyncHistory(historyTarget!.id),
    enabled: Boolean(historyTarget?.id),
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['settings', 'sources'] });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api.updateSourceSetting(id, { isActive }),
    onSuccess: () => {
      setActionError(null);
      setActionSuccess('Source status updated.');
      invalidate();
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const killSwitchMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.toggleSourceKillSwitch(
        id,
        enabled,
        enabled ? 'Emergency kill switch activated from Source Governance' : 'Kill switch cleared',
      ),
    onSuccess: () => {
      setActionError(null);
      setActionSuccess('Kill switch state updated.');
      invalidate();
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const resumeMutation = useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      api.resumeSourceConnector(id, note),
    onSuccess: () => {
      setActionError(null);
      setActionSuccess('Incident resolved and connector resumed.');
      setResumeTarget(null);
      setResolutionNote('');
      invalidate();
    },
    onError: (err: Error) => setActionError(err.message),
  });

  if (sourcesQuery.isLoading) {
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          Loading source registry & connector health...
        </CardContent>
      </Card>
    );
  }

  if (sourcesQuery.isError) {
    return (
      <Card className="border-destructive/40">
        <CardContent className="p-6 text-sm text-destructive">
          Failed to load source registry: {(sourcesQuery.error as Error).message}
        </CardContent>
      </Card>
    );
  }

  const sources = sourcesQuery.data ?? [];

  if (sources.length === 0) {
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          No source connectors configured for this organization.
        </CardContent>
      </Card>
    );
  }

  const pausedCount = sources.filter(
    (s) => s.healthStatus === 'PAUSED_INCIDENT' || s.healthStatus === 'KILLED',
  ).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-4 py-3 text-xs">
        <div className="flex items-center gap-2 text-muted-foreground">
          <ShieldAlert className="h-4 w-4 text-primary" />
          <span>
            Permitted APIs & public sources only. HTTP 401/403/429 automatically pauses the connector and logs a sanitized incident requiring Super Admin review.
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline">Active: {sources.filter((s) => s.isActive).length}/{sources.length}</Badge>
          {pausedCount > 0 && (
            <Badge variant="outline" className="border-destructive/40 bg-destructive/10 text-destructive">
              Paused/Killed: {pausedCount}
            </Badge>
          )}
        </div>
      </div>

      {actionError && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
          {actionSuccess}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {sources.map((src) => {
          const isPausedIncident = src.healthStatus === 'PAUSED_INCIDENT';
          const isKilled = Boolean(src.killSwitch || src.healthStatus === 'KILLED');
          const openIncidents = src._count?.incidents ?? src.incidents?.length ?? 0;

          return (
            <Card key={src.id} className={isPausedIncident || isKilled ? 'border-destructive/50' : ''}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">
                      Layer {src.layer}: {src.name}
                    </CardTitle>
                    <p className="text-xs text-muted-foreground">
                      {src.code} • {src.sourceType || 'PUBLIC_WEB'}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <Badge variant={healthBadgeVariant(src.healthStatus)} className={healthBadgeClass(src.healthStatus)}>
                      {src.healthStatus || (src.isActive ? 'HEALTHY' : 'DISABLED')}
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      {src.permissionStatus || 'APPROVED'}
                    </Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="grid grid-cols-2 gap-1 text-muted-foreground">
                  <span>
                    Reliability:{' '}
                    <strong className="text-foreground">{Math.round(src.reliabilityScore * 100)}%</strong>
                  </span>
                  <span>
                    Concurrency:{' '}
                    <strong className="text-foreground">{src.concurrencyLimit ?? 2}</strong>
                  </span>
                  <span>
                    Rate:{' '}
                    <strong className="text-foreground">
                      {src.rateLimit?.requestsPerMinute ?? '—'}/min
                    </strong>
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    Cadence: {src.cadenceMinutes ?? 60}m
                  </span>
                </div>

                <p className="text-muted-foreground">
                  Last Checked:{' '}
                  {src.lastCheckedAt ? new Date(src.lastCheckedAt).toLocaleString() : 'Never checked'}
                </p>
                <p className="text-muted-foreground">
                  Credential Ref: {src.apiKeyRef || 'Public / No Key'}
                </p>

                {(src.pausedReason || src.lastError) && (
                  <div className="rounded border border-destructive/30 bg-destructive/5 p-2 text-[11px] text-destructive">
                    <span className="font-semibold flex items-center gap-1">
                      <AlertTriangle className="h-3 w-3" />
                      {isKilled ? 'Kill Switch Active' : 'Incident / Error'}:
                    </span>
                    <p className="mt-0.5 break-words">{src.pausedReason || src.lastError}</p>
                    {src.retryAfterAt && (
                      <p className="mt-0.5">
                        Retry-After until: {new Date(src.retryAfterAt).toLocaleString()}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5 pt-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setHistoryTarget(src)}
                  >
                    <History className="mr-1 h-3.5 w-3.5" />
                    History ({src._count?.syncHistories ?? 0})
                    {openIncidents > 0 ? ` • ${openIncidents} Open` : ''}
                  </Button>

                  {isAdmin && (isPausedIncident || openIncidents > 0) && !isKilled && (
                    <Button
                      size="sm"
                      variant="default"
                      onClick={() => {
                        setResumeTarget(src);
                        setResolutionNote('');
                      }}
                    >
                      <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                      Review & Resume
                    </Button>
                  )}

                  {isAdmin && !isPausedIncident && !isKilled && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={toggleMutation.isPending}
                      onClick={() =>
                        toggleMutation.mutate({ id: src.id, isActive: !src.isActive })
                      }
                    >
                      {src.isActive ? (
                        <>
                          <PauseCircle className="mr-1 h-3.5 w-3.5" /> Disable
                        </>
                      ) : (
                        <>
                          <Activity className="mr-1 h-3.5 w-3.5" /> Enable
                        </>
                      )}
                    </Button>
                  )}

                  {isAdmin && (
                    <Button
                      size="sm"
                      variant={isKilled ? 'secondary' : 'destructive'}
                      disabled={killSwitchMutation.isPending}
                      onClick={() =>
                        killSwitchMutation.mutate({ id: src.id, enabled: !isKilled })
                      }
                    >
                      <Power className="mr-1 h-3.5 w-3.5" />
                      {isKilled ? 'Clear Kill Switch' : 'Kill Switch'}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {resumeTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Review and Resume Connector"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle className="text-base">
                Review & Resume: {resumeTarget.name}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <p className="text-muted-foreground">
                Paused Reason: {resumeTarget.pausedReason || 'Access/Rate limit incident'}
              </p>
              <div className="space-y-1">
                <Label htmlFor="resume-note">Super Admin Review Note (Required)</Label>
                <Input
                  id="resume-note"
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                  placeholder="Verified API quota/permission; safe to resume"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" size="sm" onClick={() => setResumeTarget(null)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={resolutionNote.trim().length < 5 || resumeMutation.isPending}
                  onClick={() =>
                    resumeMutation.mutate({ id: resumeTarget.id, note: resolutionNote.trim() })
                  }
                >
                  Confirm Resume
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {historyTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Connector Incidents and Sync History"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <Card className="max-h-[85vh] w-full max-w-2xl overflow-y-auto">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">
                {historyTarget.name} — Incidents & Sync History
              </CardTitle>
              <Button variant="outline" size="sm" onClick={() => setHistoryTarget(null)}>
                Close
              </Button>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div>
                <h4 className="font-semibold mb-2">Recent Incidents</h4>
                {incidentsQuery.isLoading ? (
                  <p className="text-muted-foreground">Loading incidents...</p>
                ) : (incidentsQuery.data ?? []).length === 0 ? (
                  <p className="text-muted-foreground">No incidents recorded.</p>
                ) : (
                  <div className="space-y-2">
                    {(incidentsQuery.data ?? []).map((inc) => (
                      <div key={inc.id} className="rounded border p-2">
                        <div className="flex justify-between font-medium">
                          <span>
                            {inc.incidentType} {inc.httpStatus ? `(HTTP ${inc.httpStatus})` : ''}
                          </span>
                          <Badge
                            variant={inc.status === 'OPEN' ? 'outline' : 'secondary'}
                            className={inc.status === 'OPEN' ? 'border-destructive/40 bg-destructive/10 text-destructive' : ''}
                          >
                            {inc.status}
                          </Badge>
                        </div>
                        <p className="mt-1 text-muted-foreground">{inc.summary}</p>
                        {inc.resolutionNote && (
                          <p className="mt-1 text-emerald-700">
                            Resolved: {inc.resolutionNote} ({inc.resolvedBy?.name || 'Admin'})
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 className="font-semibold mb-2">Recent Sync Runs</h4>
                {syncHistoryQuery.isLoading ? (
                  <p className="text-muted-foreground">Loading sync history...</p>
                ) : (syncHistoryQuery.data ?? []).length === 0 ? (
                  <p className="text-muted-foreground">No sync runs recorded yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {(syncHistoryQuery.data ?? []).map((run) => (
                      <div key={run.id} className="flex items-center justify-between rounded border px-2.5 py-1.5">
                        <div>
                          <span className="font-medium">{run.status}</span>
                          <span className="ml-2 text-muted-foreground">
                            {run.recordsFetched} record(s)
                            {run.durationMs != null ? ` • ${run.durationMs}ms` : ''}
                          </span>
                          {run.errorSummary && (
                            <p className="text-destructive text-[11px]">{run.errorSummary}</p>
                          )}
                        </div>
                        <span className="text-muted-foreground">
                          {new Date(run.startedAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}