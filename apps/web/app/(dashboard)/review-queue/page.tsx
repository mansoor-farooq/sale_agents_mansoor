'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, GitMerge, Scale, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export default function ReviewQueuePage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const [tab, setTab] = useState<'leads' | 'duplicates'>('leads');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  const canAccess = user && ['PLATFORM_ADMIN', 'SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER'].includes(user.role);
  const canManage =
    user?.role === 'PLATFORM_ADMIN' ||
    user?.role === 'SUPER_ADMIN' ||
    user?.role === 'SALES_MANAGER';

  const queueQuery = useQuery({
    queryKey: ['leads', 'review-queue'],
    queryFn: api.getLeadReviewQueue,
    enabled: Boolean(canAccess),
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['leads', 'review-queue'] });
    void qc.invalidateQueries({ queryKey: ['leads'] });
  };

  const resolveMutation = useMutation({
    mutationFn: ({
      id,
      decision,
      note,
    }: {
      id: string;
      decision: 'APPROVE' | 'DISCARD' | 'KEEP_DISCOVERED';
      note: string;
    }) => api.resolveLeadReview(id, decision, note),
    onSuccess: () => {
      setFeedback('Lead review decision saved and audited.');
      invalidate();
    },
    onError: (e: Error) => setFeedback(e.message),
  });

  const mergeMutation = useMutation({
    mutationFn: ({ sourceId, targetId, reason }: { sourceId: string; targetId: string; reason: string }) =>
      api.mergeCompany(sourceId, targetId, reason),
    onSuccess: () => {
      setFeedback('Duplicate companies merged cleanly.');
      invalidate();
    },
    onError: (e: Error) => setFeedback(e.message),
  });

  if (!canAccess) {
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          Review & Conflict Resolution Queue is restricted to Super Admin, Sales Manager, and Researcher roles.
        </CardContent>
      </Card>
    );
  }

  const reviewLeads = queueQuery.data?.reviewLeads ?? [];
  const duplicatePairs = queueQuery.data?.duplicatePairs ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Scale className="h-6 w-6 text-primary" /> Human Review & Conflict Queue
          </h2>
          <p className="text-sm text-muted-foreground">
            Triage ambiguous/low-confidence leads and resolve duplicate company conflicts
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant={tab === 'leads' ? 'default' : 'outline'}
            onClick={() => setTab('leads')}
          >
            Needs Review ({reviewLeads.length})
          </Button>
          <Button
            size="sm"
            variant={tab === 'duplicates' ? 'default' : 'outline'}
            onClick={() => setTab('duplicates')}
          >
            Duplicate Conflicts ({duplicatePairs.length})
          </Button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          {feedback}
        </div>
      )}

      {queueQuery.isLoading ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            Loading review queue...
          </CardContent>
        </Card>
      ) : tab === 'leads' ? (
        <div className="space-y-3">
          {reviewLeads.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                No leads currently awaiting human review.
              </CardContent>
            </Card>
          ) : (
            reviewLeads.map((lead) => {
              const noteVal = notes[lead.id] ?? '';
              return (
                <Card key={lead.id}>
                  <CardContent className="p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <Link href={`/leads/${lead.id}`} className="text-base font-semibold text-primary hover:underline">
                          {lead.company.name}
                        </Link>
                        <p className="text-muted-foreground">
                          {[lead.company.industry, lead.company.city, lead.primaryService].filter(Boolean).join(' • ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline">Score {Math.round(lead.leadScore)}</Badge>
                        <Badge variant="secondary">{lead.status}</Badge>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {lead.reviewReasons.map((r) => (
                        <Badge key={r} variant="outline" className="border-amber-400 bg-amber-50 text-amber-900">
                          <AlertTriangle className="mr-1 h-3 w-3" /> {r}
                        </Badge>
                      ))}
                    </div>

                    {canManage && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Input
                          className="flex-1 min-w-[220px] h-8 text-xs"
                          placeholder="Resolution note (e.g. Verified corporate website & NTN)"
                          value={noteVal}
                          onChange={(e) => setNotes((prev) => ({ ...prev, [lead.id]: e.target.value }))}
                        />
                        <Button
                          size="sm"
                          disabled={noteVal.trim().length < 3 || resolveMutation.isPending}
                          onClick={() =>
                            resolveMutation.mutate({
                              id: lead.id,
                              decision: 'APPROVE',
                              note: noteVal.trim(),
                            })
                          }
                        >
                          <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={noteVal.trim().length < 3 || resolveMutation.isPending}
                          onClick={() =>
                            resolveMutation.mutate({
                              id: lead.id,
                              decision: 'DISCARD',
                              note: noteVal.trim(),
                            })
                          }
                        >
                          <XCircle className="mr-1 h-3.5 w-3.5" /> Mark Lost
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {duplicatePairs.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                No duplicate company candidates detected in this organization.
              </CardContent>
            </Card>
          ) : (
            duplicatePairs.map((pair, idx) => (
              <Card key={idx}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <GitMerge className="h-4 w-4 text-primary" /> Potential Duplicate ({pair.reason})
                    </span>
                    <Badge variant="outline">{pair.reason}</Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid gap-4 md:grid-cols-2 text-xs">
                  <div className="rounded border p-3 space-y-1">
                    <p className="font-semibold text-sm">{pair.primary.name}</p>
                    <p className="text-muted-foreground">
                      Domain: {pair.primary.domain || '—'} • Phone: {pair.primary.mainPhone || '—'}
                    </p>
                    <p className="text-muted-foreground">
                      Leads: {pair.primary._count.leads} • DMs: {pair.primary._count.decisionMakers}
                    </p>
                    <Link href={`/companies/${pair.primary.id}`} className="text-primary underline">
                      Inspect Primary
                    </Link>
                  </div>
                  <div className="rounded border p-3 space-y-1">
                    <p className="font-semibold text-sm">{pair.duplicate.name}</p>
                    <p className="text-muted-foreground">
                      Domain: {pair.duplicate.domain || '—'} • Phone: {pair.duplicate.mainPhone || '—'}
                    </p>
                    <p className="text-muted-foreground">
                      Leads: {pair.duplicate._count.leads} • DMs: {pair.duplicate._count.decisionMakers}
                    </p>
                    <div className="flex items-center justify-between pt-1">
                      <Link href={`/companies/${pair.duplicate.id}`} className="text-primary underline">
                        Inspect Duplicate
                      </Link>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={mergeMutation.isPending}
                        onClick={() =>
                          mergeMutation.mutate({
                            sourceId: pair.duplicate.id,
                            targetId: pair.primary.id,
                            reason: pair.reason,
                          })
                        }
                      >
                        <GitMerge className="mr-1 h-3.5 w-3.5" /> Merge into Primary
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      )}
    </div>
  );
}