'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, GitMerge, Globe2, Scale, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { EvidenceShadowReview, LeadRecord } from '@/lib/types';

type DomainApprovalForm = {
  approvedDomain: string;
  websiteUrl: string;
  crossReferenceUrl: string;
  note: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readEvidenceShadow(scoringBreakdown: unknown): EvidenceShadowReview | null {
  if (!isRecord(scoringBreakdown)) return null;
  const shadow = scoringBreakdown._evidenceShadow;
  if (!isRecord(shadow) || shadow.mode !== 'SHADOW' || !isRecord(shadow.decision)) return null;
  const decision = shadow.decision;
  if (typeof decision.outcome !== 'string' || typeof decision.icp_id !== 'string' ||
      typeof decision.icp_version !== 'number' || !Array.isArray(decision.rules)) return null;

  const rules = decision.rules.flatMap((rule) => {
    if (!isRecord(rule) || typeof rule.rule_id !== 'string' || typeof rule.reason !== 'string' ||
        !['PASS', 'FAIL', 'UNKNOWN'].includes(String(rule.result)) || !Array.isArray(rule.claim_ids)) return [];
    return [{
      rule_id: rule.rule_id,
      result: rule.result as 'PASS' | 'FAIL' | 'UNKNOWN',
      reason: rule.reason,
      claim_ids: rule.claim_ids.filter((id): id is string => typeof id === 'string'),
    }];
  });
  const claims = Array.isArray(shadow.claims) ? shadow.claims.flatMap((claim) => {
    if (!isRecord(claim) || typeof claim.id !== 'string' || typeof claim.field !== 'string' ||
        typeof claim.value !== 'string' || typeof claim.source_url !== 'string' ||
        typeof claim.excerpt !== 'string' || typeof claim.status !== 'string' ||
        typeof claim.retrieved_at !== 'string') return [];
    return [{
      id: claim.id,
      field: claim.field,
      value: claim.value,
      source_url: claim.source_url,
      excerpt: claim.excerpt,
      status: claim.status,
      retrieved_at: claim.retrieved_at,
      observed_at: typeof claim.observed_at === 'string' ? claim.observed_at : null,
    }];
  }) : [];

  return {
    mode: 'SHADOW',
    decision: {
      outcome: decision.outcome,
      icp_id: decision.icp_id,
      icp_version: decision.icp_version,
      rules,
    },
    claims,
    issues: Array.isArray(shadow.issues) ? shadow.issues.filter((issue): issue is string => typeof issue === 'string') : [],
  };
}

function displayDate(value: string) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toLocaleDateString() : value;
}

function QualificationEvidence({ scoringBreakdown }: { scoringBreakdown: LeadRecord['scoringBreakdown'] }) {
  const qualification = readEvidenceShadow(scoringBreakdown);
  if (!qualification) return null;
  const { decision, claims, issues } = qualification;

  return (
    <Card className="border-blue-200 bg-blue-50/40">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>Buyer qualification · {decision.outcome} · shadow only</span>
          <span className="text-xs font-normal text-muted-foreground">ICP {decision.icp_id} · version {decision.icp_version}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-2">
          {decision.rules.map((rule) => (
            <div key={rule.rule_id} className="rounded-md border bg-white p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{rule.rule_id}</span>
                <Badge variant={rule.result === 'PASS' ? 'secondary' : 'outline'}>{rule.result}</Badge>
              </div>
              <p className="mt-1 text-muted-foreground">{rule.reason}</p>
              {rule.claim_ids.map((claimId) => {
                const claim = claims.find((item) => item.id === claimId);
                if (!claim) return null;
                return (
                  <div key={claim.id} className="mt-2 border-t pt-2">
                    <p className="font-medium">{claim.field}: {claim.value}</p>
                    <p className="mt-1 text-muted-foreground">{claim.excerpt}</p>
                    <a className="mt-1 inline-block text-blue-700 underline" href={claim.source_url} target="_blank" rel="noreferrer">
                      Open source · {claim.status} · fetched {displayDate(claim.retrieved_at)}
                    </a>
                    {claim.observed_at && <p className="text-muted-foreground">Source observed {displayDate(claim.observed_at)}</p>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {issues.length > 0 && <div className="text-amber-800">Evidence issues: {issues.join(' · ')}</div>}
      </CardContent>
    </Card>
  );
}

export default function ReviewQueuePage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const [tab, setTab] = useState<'leads' | 'duplicates' | 'domains'>('leads');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [domainForms, setDomainForms] = useState<Record<string, DomainApprovalForm>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  const canAccess = user && ['PLATFORM_ADMIN', 'SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER'].includes(user.role);
  const canManage =
    user?.role === 'PLATFORM_ADMIN' ||
    user?.role === 'SUPER_ADMIN' ||
    user?.role === 'SALES_MANAGER';
  const canApproveDomains = ['SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER'].includes(user?.role ?? '');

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

  const domainApprovalMutation = useMutation({
    mutationFn: ({ jobId, data }: { jobId: string; data: DomainApprovalForm & { companyName: string; sourceUrl: string } }) =>
      api.approveDomainReview(jobId, data),
    onSuccess: () => {
      setFeedback('Domain approved with structured evidence. Pending company leads are now visible in the sales list; re-run enrichment to refresh contacts.');
      void qc.invalidateQueries({ queryKey: ['leads', 'review-queue'] });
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
  const domainReviews = queueQuery.data?.domainReviews ?? [];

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
          <Button
            size="sm"
            variant={tab === 'domains' ? 'default' : 'outline'}
            onClick={() => setTab('domains')}
          >
            <Globe2 className="mr-1 h-3.5 w-3.5" /> Domains ({domainReviews.length})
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
                          {[lead.company.industry, lead.company.city || lead.company.fullAddress, lead.primaryService, lead.campaign?.name ? `Campaign: ${lead.campaign.name}` : null].filter(Boolean).join(' • ')}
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

                    <QualificationEvidence scoringBreakdown={lead.scoringBreakdown} />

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
      ) : tab === 'domains' ? (
        <div className="space-y-3">
          {domainReviews.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                No official domains are awaiting review.
              </CardContent>
            </Card>
          ) : (
            domainReviews.map((item) => (
              (() => {
                const key = `${item.jobId}:${item.companyName}:${item.sourceUrl ?? ''}`;
                const defaultDomain = item.candidateScores.find((candidate) => typeof candidate.candidate_domain === 'string')?.candidate_domain;
                const form = domainForms[key] ?? {
                  approvedDomain: typeof defaultDomain === 'string' ? defaultDomain : '',
                  websiteUrl: '',
                  crossReferenceUrl: item.sourceUrl ?? '',
                  note: '',
                };
                const canSubmit = canApproveDomains && Boolean(item.sourceUrl) && form.approvedDomain.trim() && form.websiteUrl.trim() &&
                  form.crossReferenceUrl.trim() && form.note.trim().length >= 3 && !domainApprovalMutation.isPending;
                return (
              <Card key={key}>
                <CardContent className="space-y-3 p-4 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-base font-semibold">{item.companyName}</p>
                      <p className="text-muted-foreground">Source: {item.source}</p>
                    </div>
                    <div className="flex gap-2">
                      <Badge variant="outline">{item.status}</Badge>
                      <Badge variant="secondary">{item.approvalStatus}</Badge>
                    </div>
                  </div>
                  {item.sourceUrl && (
                    <a className="text-blue-700 underline" href={item.sourceUrl} target="_blank" rel="noreferrer">
                      Open source record
                    </a>
                  )}
                  {item.reasons.length > 0 && (
                    <p className="text-amber-800">Review reason: {item.reasons.join(' · ')}</p>
                  )}
                  {item.candidateScores.length > 0 && (
                    <div className="space-y-1 rounded-md border bg-muted/20 p-2">
                      <p className="font-medium">Candidate evidence</p>
                      {item.candidateScores.map((candidate, index) => {
                        const domain = typeof candidate.candidate_domain === 'string' ? candidate.candidate_domain : 'Unknown domain';
                        const score = typeof candidate.score === 'number' ? ` · score ${candidate.score}` : '';
                        return <p key={`${domain}:${index}`} className="text-muted-foreground">{domain}{score}</p>;
                      })}
                    </div>
                  )}
                  {canApproveDomains ? (
                    <div className="space-y-2 rounded-md border border-blue-200 bg-blue-50/40 p-3">
                      <p className="font-medium">Approve after checking company site + cross-reference</p>
                      <Input
                        value={form.approvedDomain}
                        placeholder="Approved domain"
                        onChange={(event) => setDomainForms((previous) => ({
                          ...previous,
                          [key]: { ...form, approvedDomain: event.target.value },
                        }))}
                      />
                      <Input
                        value={form.websiteUrl}
                        placeholder="Company site URL (first-party)"
                        onChange={(event) => setDomainForms((previous) => ({
                          ...previous,
                          [key]: { ...form, websiteUrl: event.target.value },
                        }))}
                      />
                      <Input
                        value={form.crossReferenceUrl}
                        placeholder="Cross-reference URL"
                        onChange={(event) => setDomainForms((previous) => ({
                          ...previous,
                          [key]: { ...form, crossReferenceUrl: event.target.value },
                        }))}
                      />
                      <Input
                        value={form.note}
                        placeholder="Approval note"
                        onChange={(event) => setDomainForms((previous) => ({
                          ...previous,
                          [key]: { ...form, note: event.target.value },
                        }))}
                      />
                      <Button
                        size="sm"
                        disabled={!canSubmit}
                        onClick={() => domainApprovalMutation.mutate({
                          jobId: item.jobId,
                          data: {
                            ...form,
                            companyName: item.companyName,
                            sourceUrl: item.sourceUrl ?? '',
                          },
                        })}
                      >
                        <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Approve domain
                      </Button>
                    </div>
                  ) : (
                    <p className="text-muted-foreground">Domain approval requires a reviewer; this record is not a sales lead.</p>
                  )}
                  {canApproveDomains && !item.sourceUrl && (
                    <p className="text-amber-800">Approval is disabled because this review record has no source URL.</p>
                  )}
                </CardContent>
              </Card>
                );
              })()
            ))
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
