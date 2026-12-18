'use client';

import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  CheckCircle2,
  Flame,
  Sparkles,
  MapPin,
  ShieldCheck,
  Clock,
  Cpu,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ServiceOpportunityBar } from '@/components/leads/ServiceOpportunityBar';
import { SimpleBars } from '@/components/charts/SimpleBars';
import { AgentProgressBar } from '@/components/campaigns/AgentProgressBar';

export default function DashboardPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const canViewCampaigns = Boolean(
    user && ['SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER'].includes(user.role),
  );

  const kpisQuery = useQuery({
    queryKey: ['analytics', 'dashboard'],
    queryFn: () => api.analyticsDashboard(),
  });
  const pilotReconciliationQuery = useQuery({
    queryKey: ['analytics', 'pilot-reconciliation'],
    queryFn: () => api.analyticsPilotReconciliation(),
  });
  const servicesQuery = useQuery({
    queryKey: ['analytics', 'services'],
    queryFn: () => api.analyticsServices(),
  });
  const scoreDistQuery = useQuery({
    queryKey: ['analytics', 'score-dist'],
    queryFn: () => api.analyticsScoreDist(),
  });
  const pipelineQuery = useQuery({
    queryKey: ['analytics', 'pipeline'],
    queryFn: () => api.analyticsPipeline(),
  });
  const recentLeadsQuery = useQuery({
    queryKey: ['leads', 'recent'],
    queryFn: () => api.getLeads({ limit: 10, sortBy: 'createdAt', sortOrder: 'desc' }),
    enabled: user?.role !== 'READ_ONLY',
  });
  const campaignsQuery = useQuery({
    queryKey: ['campaigns', 'dashboard'],
    queryFn: () => api.getCampaigns({ limit: 5 }),
    enabled: canViewCampaigns,
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      api.updateLeadStatus(id, status),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['leads'] });
      void qc.invalidateQueries({ queryKey: ['analytics'] });
    },
  });

  const k = kpisQuery.data;

  const row1 = [
    { label: 'Total Businesses', value: k?.totalBusinesses ?? '—', hint: 'Master company records', icon: Building2 },
    { label: 'Sales-Ready Leads', value: k?.salesReadyLeads ?? '—', hint: 'Qualified / Approved / Assigned', icon: CheckCircle2 },
    { label: 'Hot Leads', value: k?.hotLeads ?? '—', hint: 'Score 80–100', icon: Flame },
    { label: 'New Today', value: k?.newToday ?? '—', hint: 'Discovered last 24h', icon: Sparkles },
  ];

  const row2 = [
    { label: 'Karachi Leads', value: k?.karachiLeads ?? '—', hint: 'SITE / Korangi / DHA', icon: MapPin },
    { label: 'Verified Contacts', value: k?.verifiedContacts ?? '—', hint: 'Verified email / phone DMs', icon: ShieldCheck },
    { label: 'Awaiting Review', value: k?.awaitingReview ?? '—', hint: 'NEEDS_REVIEW queue', icon: Clock },
    { label: 'Jobs Running', value: k?.jobsRunning ?? '—', hint: 'Active research campaigns', icon: Cpu },
  ];

  const canQuickEdit =
    user && ['PLATFORM_ADMIN', 'SUPER_ADMIN', 'SALES_MANAGER', 'SALES_REP'].includes(user.role);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Dashboard</h2>
          <p className="text-sm text-muted-foreground">
            Live B2B Prospecting KPIs, Service Opportunities & Pipeline Overview
          </p>
        </div>
        <Badge>{user?.role ?? 'AUTHENTICATED'}</Badge>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {row1.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Card key={kpi.label}>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription className="font-medium">{kpi.label}</CardDescription>
                <Icon className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{kpi.value}</div>
                <p className="mt-1 text-xs text-muted-foreground">{kpi.hint}</p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {row2.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Card key={kpi.label}>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription className="font-medium">{kpi.label}</CardDescription>
                <Icon className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{kpi.value}</div>
                <p className="mt-1 text-xs text-muted-foreground">{kpi.hint}</p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Service Opportunity Breakdown</CardTitle>
            <CardDescription>Primary & detected service demand</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {(servicesQuery.data?.items ?? []).map((svc) => (
              <ServiceOpportunityBar
                key={svc.code}
                label={svc.name}
                count={svc.count}
                percentage={svc.percentage}
              />
            ))}
            {servicesQuery.data?.items?.length === 0 && (
              <p className="text-xs text-muted-foreground">No service signals yet.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Lead Score Distribution</CardTitle>
            <CardDescription>HOT / STRONG / POTENTIAL / LOW_PRIORITY</CardDescription>
          </CardHeader>
          <CardContent>
            <SimpleBars
              colorClass="bg-amber-500"
              items={(scoreDistQuery.data?.items ?? []).map((x) => ({
                label: x.category,
                value: x.count,
              }))}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Pipeline Funnel</CardTitle>
            <CardDescription>Leads by current stage</CardDescription>
          </CardHeader>
          <CardContent>
            <SimpleBars
              colorClass="bg-emerald-600"
              items={(pipelineQuery.data?.items ?? []).map((x) => ({
                label: x.status,
                value: x.count,
              }))}
            />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Pilot Campaign Reconciliation</CardTitle>
          <CardDescription>
            Run-reported qualified leads compared with linked leads rated Hot or Strong. Saved leads still in review are linked but not qualified.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {pilotReconciliationQuery.isLoading ? (
            <p className="py-4 text-sm text-muted-foreground">Loading campaign reconciliation…</p>
          ) : pilotReconciliationQuery.isError ? (
            <div className="flex flex-wrap items-center justify-between gap-3 py-3">
              <p className="text-sm text-destructive">Campaign reconciliation could not be loaded.</p>
              <button
                type="button"
                className="rounded border px-3 py-1.5 text-xs hover:bg-muted"
                onClick={() => void pilotReconciliationQuery.refetch()}
              >
                Retry
              </button>
            </div>
          ) : (pilotReconciliationQuery.data?.items.length ?? 0) === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">No campaigns are available to reconcile yet.</p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Campaign</th>
                  <th className="py-2 pr-3 font-medium">Run status</th>
                  <th className="py-2 pr-3 font-medium">Run-qualified</th>
                  <th className="py-2 pr-3 font-medium">Linked lead rows</th>
                  <th className="py-2 pr-3 font-medium">Linked qualified</th>
                  <th className="py-2 pr-3 font-medium">Variance</th>
                  <th className="py-2 font-medium">Reconciliation</th>
                </tr>
              </thead>
              <tbody>
                {pilotReconciliationQuery.data?.items.map((item) => (
                  <tr key={item.campaignId} className="border-b last:border-0">
                    <td className="py-2.5 pr-3 font-medium">{item.campaignName}</td>
                    <td className="py-2.5 pr-3"><Badge variant="outline">{item.campaignStatus}</Badge></td>
                    <td className="py-2.5 pr-3 tabular-nums">{item.recordedQualified}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{item.linkedLeadCount}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{item.linkedQualifiedCount}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{item.variance > 0 ? `+${item.variance}` : item.variance}</td>
                    <td className="py-2.5">
                      <Badge
                        variant={item.reconciliationStatus === 'MATCH' ? 'secondary' : 'outline'}
                        className={item.reconciliationStatus === 'REVIEW' ? 'border-amber-500 text-amber-700' : undefined}
                      >
                        {item.reconciliationStatus}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {user?.role !== 'READ_ONLY' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Recent Leads</CardTitle>
                <CardDescription>Last 10 leads discovered or updated</CardDescription>
              </div>
              <Link href="/leads" className="text-xs font-medium text-primary hover:underline">
                View all leads →
              </Link>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Company</th>
                    <th className="py-2 pr-3 font-medium">City</th>
                    <th className="py-2 pr-3 font-medium">Primary Service</th>
                    <th className="py-2 pr-3 font-medium">Score</th>
                    <th className="py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(recentLeadsQuery.data?.items ?? []).map((lead) => (
                    <tr key={lead.id} className="border-b last:border-0">
                      <td className="py-2.5 pr-3 font-medium">
                        <Link href={`/leads/${lead.id}`} className="hover:underline text-primary">
                          {lead.company.name}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-3 text-muted-foreground">
                        {lead.company.city || '—'}
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge variant="secondary">{lead.primaryService || 'N/A'}</Badge>
                      </td>
                      <td className="py-2.5 pr-3 font-semibold">
                        {Math.round(lead.leadScore)}
                      </td>
                      <td className="py-2.5">
                        {canQuickEdit ? (
                          <select
                            className="rounded border bg-background px-1.5 py-1 text-xs"
                            value={lead.status}
                            onChange={(e) =>
                              statusMutation.mutate({ id: lead.id, status: e.target.value })
                            }
                          >
                            {[
                              'DISCOVERED',
                              'RESEARCHING',
                              'QUALIFIED',
                              'NEEDS_REVIEW',
                              'VERIFIED',
                              'APPROVED',
                              'ASSIGNED',
                              'CONTACTED',
                              'MEETING_SCHEDULED',
                              'PROPOSAL_SENT',
                              'WON',
                              'LOST',
                            ].map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <Badge variant="outline">{lead.status}</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {recentLeadsQuery.data?.items?.length === 0 && (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  No leads available for your role yet.
                </p>
              )}
            </CardContent>
          </Card>

          {canViewCampaigns && <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Active Campaigns</CardTitle>
                <CardDescription>Research & discovery runs</CardDescription>
              </div>
              <Link href="/campaigns" className="text-xs font-medium text-primary hover:underline">
                Manage →
              </Link>
            </CardHeader>
            <CardContent className="space-y-4">
              {(campaignsQuery.data?.items ?? []).map((c) => (
                <div key={c.id} className="rounded-md border p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">{c.name}</span>
                    <Badge variant="outline">{c.status}</Badge>
                  </div>
                  <AgentProgressBar
                    discovered={c.totalDiscovered}
                    qualified={c.totalQualified}
                    failed={c.totalFailed}
                    total={Number(c.config?.maxCompanies || 50)}
                  />
                </div>
              ))}
              {(campaignsQuery.data?.items ?? []).length === 0 && (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  No campaigns created yet. Launch one from Campaigns.
                </p>
              )}
            </CardContent>
          </Card>}
        </div>
      )}
    </div>
  );
}
