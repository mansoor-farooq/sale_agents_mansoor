'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Upload, Building2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export default function CompaniesPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [city, setCity] = useState('');
  const [noLeadsOnly, setNoLeadsOnly] = useState(false);
  const [showReviewRequired, setShowReviewRequired] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState(
    'name,city,area,industry,website,mainPhone\nKarachi Precision Co,Karachi,SITE,Manufacturing,https://karachiprecision.pk,+92-21-32561111',
  );
  const [importMsg, setImportMsg] = useState<string | null>(null);

  const companiesQuery = useQuery({
    queryKey: ['companies', search, city, noLeadsOnly],
    queryFn: () =>
      api.getCompanies({
        search: search || undefined,
        city: city || undefined,
        noLeadsOnly: noLeadsOnly || undefined,
      }),
    enabled: user?.role !== 'READ_ONLY',
  });

  const importMutation = useMutation({
    mutationFn: (rows: Array<Record<string, unknown>>) => api.importCompanies(rows),
    onSuccess: (res) => {
      setImportMsg(`Imported ${res.imported}, skipped ${res.skipped} duplicate(s).`);
      setShowImport(false);
      void qc.invalidateQueries({ queryKey: ['companies'] });
    },
  });

  function handleImport(e: FormEvent) {
    e.preventDefault();
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return;
    const headers = lines[0].split(',').map((h) => h.trim());
    const rows = lines.slice(1).map((line) => {
      const vals = line.split(',').map((v) => v.trim());
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        if (vals[i]) obj[h] = vals[i];
      });
      return obj;
    });
    importMutation.mutate(rows);
  }

  const canImport =
    user && ['PLATFORM_ADMIN', 'SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER'].includes(user.role);

  if (user?.role === 'READ_ONLY') {
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          READ_ONLY users only have access to Dashboard and Analytics.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Companies</h2>
          <p className="text-sm text-muted-foreground">
            Master business directory with completeness % & lead coverage
          </p>
        </div>
        {canImport && (
          <Button size="sm" variant="outline" onClick={() => setShowImport((v) => !v)}>
            <Upload className="mr-1.5 h-4 w-4" /> Import Chamber CSV
          </Button>
        )}
      </div>

      {importMsg && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {importMsg}
        </div>
      )}

      {showImport && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">CSV Import (Chambers / Directory)</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleImport} className="space-y-3">
              <textarea
                rows={4}
                className="w-full rounded-md border border-input bg-background p-2 text-xs font-mono"
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
              />
              <Button type="submit" size="sm" disabled={importMutation.isPending}>
                Import Rows
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-3">
        <Input
          className="max-w-xs"
          placeholder="Search name, industry, NTN..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="h-10 rounded-md border border-input bg-background px-3 text-sm"
          value={city}
          onChange={(e) => setCity(e.target.value)}
        >
          <option value="">All Cities</option>
          <option value="Karachi">Karachi</option>
          <option value="Lahore">Lahore</option>
          <option value="Islamabad">Islamabad</option>
        </select>
        <label className="flex items-center gap-2 text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={noLeadsOnly}
            onChange={(e) => setNoLeadsOnly(e.target.checked)}
          />
          <span>Highlight companies with no leads yet</span>
        </label>
        <label className="flex items-center gap-2 text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={showReviewRequired}
            onChange={(e) => setShowReviewRequired(e.target.checked)}
          />
          <span>Show review-required records</span>
        </label>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-muted/40 text-muted-foreground">
              <tr>
                <th className="p-3 font-medium">Company</th>
                <th className="p-3 font-medium">City / Area</th>
                <th className="p-3 font-medium">Industry</th>
                <th className="p-3 font-medium">Completeness</th>
                <th className="p-3 font-medium">DMs</th>
                <th className="p-3 font-medium">Leads</th>
                <th className="p-3 font-medium">Source</th>
              </tr>
            </thead>
            <tbody>
              {(companiesQuery.data?.items ?? [])
                .filter((c) => showReviewRequired || c.quality?.status !== 'REVIEW_REQUIRED')
                .map((c) => {
                const leadCount = c._count?.leads ?? 0;
                const quality = c.quality;
                return (
                  <tr key={c.id} className="border-b last:border-0 hover:bg-muted/20">
                    <td className="p-3 font-semibold">
                      <Link
                        href={`/companies/${c.id}`}
                        className="inline-flex items-center gap-1.5 text-primary hover:underline"
                      >
                        <Building2 className="h-3.5 w-3.5" />
                        {c.name}
                      </Link>
                    </td>
                    <td className="p-3 text-muted-foreground">
                      {c.city || '—'}
                      {c.area ? `, ${c.area}` : ''}
                    </td>
                    <td className="p-3">{c.industry || '—'}</td>
                    <td className="p-3 w-40">
                      <div className="flex items-center gap-2">
                        <div className="h-2 flex-1 rounded-full bg-secondary overflow-hidden">
                          <div
                            className="h-full bg-primary"
                            style={{ width: `${c.completeness ?? 0}%` }}
                          />
                        </div>
                        <span>{c.completeness ?? 0}%</span>
                      </div>
                    </td>
                    <td className="p-3">{c._count?.decisionMakers ?? 0}</td>
                    <td className="p-3">
                      <Badge variant={leadCount === 0 ? 'outline' : 'secondary'}>
                        {leadCount === 0 ? 'No leads yet' : `${leadCount} lead(s)`}
                      </Badge>
                    </td>
                    <td className="p-3">
                      <div className="flex flex-col gap-1">
                        <span className="text-muted-foreground">{c.primarySource || '—'}</span>
                        {quality && (
                          <Badge
                            variant={quality.status === 'REVIEW_REQUIRED' ? 'outline' : 'secondary'}
                            className={quality.status === 'REVIEW_REQUIRED' ? 'border-amber-300 text-amber-700' : ''}
                          >
                            {quality.label}
                          </Badge>
                        )}
                      </div>
                    </td>
                  </tr>
                );
                })}
            </tbody>
          </table>
          {!showReviewRequired && (companiesQuery.data?.items ?? []).some((c) => c.quality?.status === 'REVIEW_REQUIRED') && (
            <p className="border-t bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Review-required records are hidden from the sales workspace. Enable “Show review-required records” to inspect them.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
