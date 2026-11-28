'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, CheckCheck, UserPlus, ArrowUpDown } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { useLeads } from '@/hooks/useLeads';
import {
  EMPTY_LEAD_FILTERS,
  LeadFilters,
  type LeadFilterState,
} from '@/components/leads/LeadFilters';
import { LeadScoreGauge } from '@/components/leads/LeadScoreGauge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export default function LeadsPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();

  const [filters, setFilters] = useState<LeadFilterState>(EMPTY_LEAD_FILTERS);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [sortBy, setSortBy] = useState<'leadScore' | 'createdAt' | 'companyName'>('leadScore');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [assignUserId, setAssignUserId] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const queryParams = {
    ...filters,
    hasDm: filters.hasDm || undefined,
    hasPhone: filters.hasPhone || undefined,
    hasEmail: filters.hasEmail || undefined,
    hasWhatsapp: filters.hasWhatsapp || undefined,
    hasWebsite: filters.hasWebsite || undefined,
    hasFacebook: filters.hasFacebook || undefined,
    verified: filters.verified || undefined,
    page,
    limit,
    sortBy,
    sortOrder,
  };

  const leadsQuery = useLeads(queryParams);
  const servicesQuery = useQuery({
    queryKey: ['settings', 'services'],
    queryFn: api.getServicesSettings,
  });
  const canManage =
    user?.role === 'PLATFORM_ADMIN' ||
    user?.role === 'SUPER_ADMIN' ||
    user?.role === 'SALES_MANAGER';

  const usersQuery = useQuery({
    queryKey: ['users', 'assignable'],
    queryFn: () => api.getUsers(),
    enabled: Boolean(canManage),
  });

  const bulkApprove = useMutation({
    mutationFn: (ids: string[]) => api.bulkApproveLeads(ids),
    onSuccess: (res) => {
      setSelectedIds([]);
      setFeedback(`Approved ${res.updated} lead(s).`);
      void qc.invalidateQueries({ queryKey: ['leads'] });
    },
  });

  const bulkAssign = useMutation({
    mutationFn: ({ ids, userId }: { ids: string[]; userId: string }) =>
      api.bulkAssignLeads(ids, userId),
    onSuccess: (res) => {
      setSelectedIds([]);
      setFeedback(`Assigned ${res.updated} lead(s).`);
      void qc.invalidateQueries({ queryKey: ['leads'] });
    },
  });

  const items = leadsQuery.data?.items ?? [];
  const total = leadsQuery.data?.total ?? 0;
  const totalPages = leadsQuery.data?.totalPages ?? 1;

  function toggleSort(col: 'leadScore' | 'createdAt' | 'companyName') {
    if (sortBy === col) {
      setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortOrder('desc');
    }
  }

  function toggleAll() {
    if (selectedIds.length === items.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((l) => l.id));
    }
  }

  function toggleOne(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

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
          <h2 className="text-2xl font-bold tracking-tight">Leads</h2>
          <p className="text-sm text-muted-foreground">
            {total} total qualified & discovered B2B leads
          </p>
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={api.getLeadsExportUrl({ ...queryParams, format: 'xlsx' })}
              target="_blank"
              rel="noreferrer"
            >
              <Button variant="outline" size="sm" className="gap-1.5">
                <Download className="h-4 w-4" /> Export Excel
              </Button>
            </a>
            <a
              href={api.getLeadsExportUrl({ ...queryParams, format: 'csv' })}
              target="_blank"
              rel="noreferrer"
            >
              <Button variant="outline" size="sm" className="gap-1.5">
                <Download className="h-4 w-4" /> Export CSV
              </Button>
            </a>
          </div>
        )}
      </div>

      {feedback && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {feedback}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <LeadFilters
          filters={filters}
          services={servicesQuery.data ?? []}
          onChange={(next) => {
            setFilters(next);
            setPage(1);
          }}
          onReset={() => {
            setFilters(EMPTY_LEAD_FILTERS);
            setPage(1);
          }}
        />

        <div className="space-y-3 min-w-0">
          {canManage && selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3">
              <span className="text-xs font-semibold">
                {selectedIds.length} selected
              </span>
              <Button
                size="sm"
                onClick={() => bulkApprove.mutate(selectedIds)}
                disabled={bulkApprove.isPending}
              >
                <CheckCheck className="mr-1.5 h-3.5 w-3.5" /> Bulk Approve
              </Button>
              <select
                className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                value={assignUserId}
                onChange={(e) => setAssignUserId(e.target.value)}
              >
                <option value="">Select sales rep...</option>
                {(usersQuery.data?.items ?? [])
                  .filter((u) => u.role === 'SALES_REP' || u.role === 'SALES_MANAGER')
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role})
                    </option>
                  ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                disabled={!assignUserId || bulkAssign.isPending}
                onClick={() =>
                  bulkAssign.mutate({ ids: selectedIds, userId: assignUserId })
                }
              >
                <UserPlus className="mr-1.5 h-3.5 w-3.5" /> Bulk Assign
              </Button>
            </div>
          )}

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b bg-muted/40 text-muted-foreground">
                  <tr>
                    {canManage && (
                      <th className="p-3 w-8">
                        <input
                          type="checkbox"
                          checked={items.length > 0 && selectedIds.length === items.length}
                          onChange={toggleAll}
                        />
                      </th>
                    )}
                    <th className="p-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('companyName')}
                        className="inline-flex items-center gap-1 font-medium"
                      >
                        Company <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="p-3 font-medium">City / Area</th>
                    <th className="p-3 font-medium">Industry</th>
                    <th className="p-3 font-medium">Primary Service</th>
                    <th className="p-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('leadScore')}
                        className="inline-flex items-center gap-1 font-medium"
                      >
                        Score <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="p-3 font-medium">DMs</th>
                    <th className="p-3 font-medium">Contact</th>
                    <th className="p-3 font-medium">Status</th>
                    <th className="p-3 font-medium">Assigned</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((lead) => {
                    const topOpp = (lead.serviceOpportunities ?? []).find(
                      (o) => o.service === lead.primaryService,
                    );
                    const needStatus =
                      topOpp?.needStatus || topOpp?.need_status || 'PROBABLE';
                    const dmCount = lead.decisionMakers?.length ?? 0;
                    const hasContact =
                      Boolean(lead.company.mainPhone) ||
                      Boolean(lead.company.mainEmail) ||
                      Boolean(
                        lead.decisionMakers?.some(
                          (d) =>
                            d.decisionMaker.businessEmail ||
                            d.decisionMaker.workPhone ||
                            d.decisionMaker.businessMobile,
                        ),
                      );
                    return (
                      <tr key={lead.id} className="border-b last:border-0 hover:bg-muted/20">
                        {canManage && (
                          <td className="p-3">
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(lead.id)}
                              onChange={() => toggleOne(lead.id)}
                            />
                          </td>
                        )}
                        <td className="p-3 font-semibold">
                          <Link
                            href={`/leads/${lead.id}`}
                            className="text-primary hover:underline"
                          >
                            {lead.company.name}
                          </Link>
                        </td>
                        <td className="p-3 text-muted-foreground">
                          {lead.company.city || '—'}
                          {lead.company.area ? `, ${lead.company.area}` : ''}
                        </td>
                        <td className="p-3 text-muted-foreground">
                          {lead.company.industry || '—'}
                        </td>
                        <td className="p-3">
                          <div className="flex flex-col gap-1">
                            <Badge variant="secondary" className="w-fit">
                              {lead.primaryService || 'N/A'}
                            </Badge>
                            <span className="text-[10px] text-muted-foreground">
                              Need: {needStatus}
                            </span>
                          </div>
                        </td>
                        <td className="p-3">
                          <LeadScoreGauge
                            score={lead.leadScore}
                            category={lead.leadCategory}
                            size="sm"
                          />
                        </td>
                        <td className="p-3">{dmCount}</td>
                        <td className="p-3">
                          <Badge variant={hasContact ? 'default' : 'outline'}>
                            {hasContact ? 'Ready' : 'Missing'}
                          </Badge>
                        </td>
                        <td className="p-3">
                          <Badge variant="outline">{lead.status}</Badge>
                        </td>
                        <td className="p-3 text-muted-foreground">
                          {lead.assignedTo?.name || 'Unassigned'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {leadsQuery.isLoading && (
                <p className="p-6 text-center text-xs text-muted-foreground">
                  Loading leads...
                </p>
              )}
              {!leadsQuery.isLoading && items.length === 0 && (
                <p className="p-6 text-center text-xs text-muted-foreground">
                  No leads match the selected filters.
                </p>
              )}
            </CardContent>
          </Card>

          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <div className="flex items-center gap-2">
              <span>Per page:</span>
              <select
                className="rounded border bg-background px-2 py-1"
                value={limit}
                onChange={(e) => {
                  setLimit(Number(e.target.value));
                  setPage(1);
                }}
              >
                {[10, 20, 50].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <span>
                Page {page} of {totalPages}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
