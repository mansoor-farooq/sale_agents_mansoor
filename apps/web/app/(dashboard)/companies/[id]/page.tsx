'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, RefreshCw, GitMerge } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { DecisionMakerCard } from '@/components/leads/DecisionMakerCard';
import { EvidenceCard } from '@/components/leads/EvidenceCard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export default function CompanyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();

  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergeReason, setMergeReason] = useState('FUZZY_NAME_DUPLICATE');
  const [msg, setMsg] = useState<string | null>(null);
  const [sigCategory, setSigCategory] = useState('HIRING');
  const [sigTitle, setSigTitle] = useState('');
  const [sigUrl, setSigUrl] = useState('');

  const companyQuery = useQuery({
    queryKey: ['company', id],
    queryFn: () => api.getCompany(id),
    enabled: Boolean(id),
  });

  const signalsQuery = useQuery({
    queryKey: ['company', id, 'signals'],
    queryFn: () => api.getCompanySignals(id),
    enabled: Boolean(id),
  });

  const allCompaniesQuery = useQuery({
    queryKey: ['companies', 'merge-targets'],
    queryFn: () => api.getCompanies({ limit: 50 }),
    enabled: user?.role === 'SUPER_ADMIN' || user?.role === 'RESEARCHER',
  });

  const refreshMutation = useMutation({
    mutationFn: () => api.refreshCompany(id),
    onSuccess: () => {
      setMsg('Research queued. The company profile will update when enrichment finishes.');
      void qc.invalidateQueries({ queryKey: ['company', id] });
    },
    onError: (error: Error) => setMsg(`Research could not be queued: ${error.message}`),
  });

  const mergeMutation = useMutation({
    mutationFn: () => api.mergeCompany(id, mergeTargetId, mergeReason),
    onSuccess: () => {
      setMsg('Company records merged into target company.');
      void qc.invalidateQueries({ queryKey: ['companies'] });
    },
  });

  const addSignalMutation = useMutation({
    mutationFn: () =>
      api.recordCompanySignal(id, {
        signalCategory: sigCategory,
        title: sigTitle.trim(),
        evidenceUrl: sigUrl.trim(),
        sourceCode: 'MANUAL_RESEARCH',
        confidence: 0.85,
      }),
    onSuccess: () => {
      setSigTitle('');
      setSigUrl('');
      setMsg('Evidence-backed signal recorded.');
      void qc.invalidateQueries({ queryKey: ['company', id, 'signals'] });
    },
  });

  if (companyQuery.isLoading) {
    return <p className="text-sm text-muted-foreground">Loading company...</p>;
  }
  if (!companyQuery.data) {
    return <p className="text-sm text-destructive">Company not found.</p>;
  }

  const c = companyQuery.data;
  const canResearch =
    user && ['SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER'].includes(user.role);

  return (
    <div className="space-y-6">
      <Link
        href="/companies"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Back to Companies
      </Link>

      {msg && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {msg}
        </div>
      )}

      <Card>
        <CardContent className="p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-2xl font-bold">{c.name}</h2>
            <p className="text-xs text-muted-foreground">
              {[c.businessType, c.industry, c.area, c.city].filter(Boolean).join(' • ')}
            </p>
            <div className="flex flex-wrap gap-1.5 pt-2">
              <Badge>Completeness {c.completeness ?? 0}%</Badge>
              {c.quality && (
                <Badge
                  variant={c.quality.status === 'REVIEW_REQUIRED' ? 'outline' : 'secondary'}
                  className={c.quality.status === 'REVIEW_REQUIRED' ? 'border-amber-300 text-amber-700' : ''}
                >
                  {c.quality.label}
                </Badge>
              )}
              {c.ntn && <Badge variant="outline">NTN: {c.ntn}</Badge>}
              {c.website && <Badge variant="secondary">{c.website}</Badge>}
            </div>
          </div>

          {canResearch && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => refreshMutation.mutate()}
              disabled={refreshMutation.isPending}
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Refresh Research
            </Button>
          )}
        </CardContent>
      </Card>

      {c.quality && c.quality.status !== 'VERIFIED' && (
        <Card className="border-amber-200 bg-amber-50/40">
          <CardContent className="p-4 text-xs text-amber-900">
            <p className="font-semibold">Data quality gate</p>
            <p className="mt-1">This record is not a 100% verified company profile. Review the evidence before contacting.</p>
            {c.quality.reasons.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {c.quality.reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Company profile</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="text-xs text-muted-foreground">Location</p>
            <p className="font-medium">{[c.fullAddress, c.area, c.city, c.province, c.country].filter(Boolean).join(', ') || 'Not captured'}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Industry / business type</p>
            <p className="font-medium">{[c.industry, c.subIndustry, c.businessType].filter(Boolean).join(' • ') || 'Not captured'}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Company contact route</p>
            <p className="font-medium">{c.mainEmail || c.mainPhone || c.whatsappNumber || 'Not captured'}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Sales context</p>
            <p className="font-medium">{[c.existingERP, c.existingPOS, c.existingEcommerce, ...c.techStackSignals].filter(Boolean).join(' • ') || 'No software signals yet'}</p>
          </div>
          <div className="sm:col-span-2 lg:col-span-4 border-t pt-3">
            <p className="text-xs text-muted-foreground">Products / brands</p>
            <p className="font-medium">{[...c.products, ...c.brands].filter(Boolean).join(' • ') || 'Not captured'}</p>
          </div>
          <div className="sm:col-span-2 lg:col-span-4 border-t pt-3 text-xs text-muted-foreground">
            Last researched: {c.lastResearchedAt ? new Date(c.lastResearchedAt).toLocaleString() : 'Not researched'}
            {' • '}
            Last verified: {c.lastVerifiedAt ? new Date(c.lastVerifiedAt).toLocaleString() : 'Not verified'}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Linked Leads</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {(c.leads ?? []).map((l) => (
              <Link
                key={l.id}
                href={`/leads/${l.id}`}
                className="flex items-center justify-between rounded-md border p-3 hover:bg-muted/30"
              >
                <div>
                  <p className="text-sm font-semibold">{l.primaryService || 'General Lead'}</p>
                  <p className="text-xs text-muted-foreground">Status: {l.status}</p>
                </div>
                <Badge>Score {Math.round(l.leadScore)}</Badge>
              </Link>
            ))}
            {(c.leads ?? []).length === 0 && (
              <p className="text-xs text-muted-foreground">No leads linked yet.</p>
            )}
          </CardContent>
        </Card>

        {canResearch && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <GitMerge className="h-4 w-4" /> Merge Duplicate Into Target
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                value={mergeTargetId}
                onChange={(e) => setMergeTargetId(e.target.value)}
              >
                <option value="">Select surviving company...</option>
                {(allCompaniesQuery.data?.items ?? [])
                  .filter((other) => other.id !== c.id)
                  .map((other) => (
                    <option key={other.id} value={other.id}>
                      {other.name} ({other.city || 'PK'})
                    </option>
                  ))}
              </select>
              <Input
                value={mergeReason}
                onChange={(e) => setMergeReason(e.target.value)}
                placeholder="Merge reason (DOMAIN_MATCH, FUZZY_NAME...)"
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!mergeTargetId || mergeMutation.isPending}
                onClick={() => mergeMutation.mutate()}
              >
                Merge Records
              </Button>
            </CardContent>
          </Card>
        )}
      </div>

      <div className="space-y-3">
        <h3 className="text-lg font-semibold">Decision Makers</h3>
        <div className="grid gap-4 md:grid-cols-3">
          {(c.decisionMakers ?? []).map((dm) => (
            <DecisionMakerCard key={dm.id} dm={dm} />
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold">Signal Registry Timeline</h3>
          <span className="text-xs text-muted-foreground">
            Observed company signals with source URL, confidence & freshness
          </span>
        </div>

        {canResearch && (
          <Card>
            <CardContent className="p-4 flex flex-wrap items-end gap-2">
              <select
                aria-label="Signal Category"
                className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                value={sigCategory}
                onChange={(e) => setSigCategory(e.target.value)}
              >
                {['HIRING', 'NEW_BRANCH', 'TECH_CHANGE', 'EXPANSION', 'PUBLIC_INITIATIVE', 'TAX_COMPLIANCE'].map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
              <Input
                className="flex-1 min-w-[180px] h-9 text-xs"
                placeholder="Observed signal title (e.g. Hiring SAP / FBR billing lead)"
                value={sigTitle}
                onChange={(e) => setSigTitle(e.target.value)}
              />
              <Input
                className="flex-1 min-w-[180px] h-9 text-xs"
                placeholder="Evidence URL (https://...)"
                value={sigUrl}
                onChange={(e) => setSigUrl(e.target.value)}
              />
              <Button
                size="sm"
                disabled={!sigTitle.trim() || !sigUrl.trim() || addSignalMutation.isPending}
                onClick={() => addSignalMutation.mutate()}
              >
                Record Signal
              </Button>
            </CardContent>
          </Card>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          {(signalsQuery.data ?? []).map((sig) => (
            <Card key={sig.id} className={sig.isStale ? 'opacity-75 border-amber-300' : ''}>
              <CardContent className="p-4 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="outline">{sig.signalCategory}</Badge>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={sig.isStale ? 'secondary' : 'default'}>
                      {sig.isStale ? 'Stale' : 'Fresh'}
                    </Badge>
                    <span className="text-muted-foreground">
                      {Math.round(sig.confidence * 100)}% conf
                    </span>
                  </div>
                </div>
                <p className="font-semibold text-sm">{sig.title}</p>
                {sig.summary && <p className="text-muted-foreground">{sig.summary}</p>}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-muted-foreground">
                  <span>
                    {sig.sourceCode} • {new Date(sig.observedAt).toLocaleDateString()}
                  </span>
                  <a
                    href={sig.evidenceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary underline truncate max-w-[220px]"
                  >
                    {sig.evidenceUrl}
                  </a>
                </div>
              </CardContent>
            </Card>
          ))}
          {(signalsQuery.data ?? []).length === 0 && (
            <p className="text-xs text-muted-foreground">
              No structured signals recorded for this company yet.
            </p>
          )}
        </div>
      </div>

      <div className="space-y-3">
        <h3 className="text-lg font-semibold">Evidence</h3>
        <div className="grid gap-4 md:grid-cols-2">
          {(c.evidences ?? []).map((ev) => (
            <EvidenceCard key={ev.id} item={ev} />
          ))}
        </div>
      </div>
    </div>
  );
}
