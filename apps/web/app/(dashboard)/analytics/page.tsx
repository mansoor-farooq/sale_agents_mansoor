'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ServiceOpportunityBar } from '@/components/leads/ServiceOpportunityBar';
import { SimpleBars } from '@/components/charts/SimpleBars';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export default function AnalyticsPage() {
  const services = useQuery({ queryKey: ['analytics', 'services'], queryFn: api.analyticsServices });
  const cities = useQuery({ queryKey: ['analytics', 'cities'], queryFn: api.analyticsCities });
  const scoreDist = useQuery({ queryKey: ['analytics', 'score-dist'], queryFn: api.analyticsScoreDist });
  const pipeline = useQuery({ queryKey: ['analytics', 'pipeline'], queryFn: api.analyticsPipeline });
  const trend = useQuery({ queryKey: ['analytics', 'trend'], queryFn: api.analyticsTrend });
  const coverage = useQuery({
    queryKey: ['analytics', 'contact-coverage'],
    queryFn: api.analyticsContactCoverage,
  });
  const governance = useQuery({
    queryKey: ['analytics', 'governance'],
    queryFn: api.analyticsGovernance,
  });

  const cov = coverage.data;
  const gov = governance.data;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Analytics</h2>
        <p className="text-sm text-muted-foreground">
          Service opportunities, geographic reach, score distribution & contact verification coverage
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Total Decision Makers</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-bold">{cov?.totalDMs ?? '—'}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Verified Emails</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-bold">
            {cov ? `${cov.verifiedEmails} (${cov.emailCoveragePct}%)` : '—'}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Phone Coverage</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-bold">
            {cov ? `${cov.withPhone} (${cov.phoneCoveragePct}%)` : '—'}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">WhatsApp Business DMs</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-bold">{cov?.withWhatsapp ?? '—'}</CardContent>
        </Card>
      </div>

      {gov && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-muted-foreground">Source Health</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              <p className="text-xl font-bold">{gov.sources.healthy} Healthy</p>
              <p className="text-xs text-muted-foreground">
                {gov.sources.pausedOrKilled} Paused/Killed • {gov.sources.openIncidents} Open Incidents
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-muted-foreground">Waterfall ROI</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              <p className="text-xl font-bold">{gov.waterfalls.hitRatePct}% Hit Rate</p>
              <p className="text-xs text-muted-foreground">
                {gov.waterfalls.totalRuns} runs • {gov.waterfalls.totalCreditsUsed} credits spent
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-muted-foreground">Signal & Suppression</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              <p className="text-xl font-bold">{gov.signals.totalSignals} Signals</p>
              <p className="text-xs text-muted-foreground">
                {gov.workbench.suppressionsCount} Opt-out / DNC rules active
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-muted-foreground">Deals Pipeline (PKR)</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              <p className="text-xl font-bold">PKR {gov.workbench.pipelineValuePkr.toLocaleString()}</p>
              <p className="text-xs text-muted-foreground">
                {gov.workbench.activeDealsCount} deals • {gov.workbench.overdueTasks} overdue tasks
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Leads by Service</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {(services.data?.items ?? []).map((svc) => (
              <ServiceOpportunityBar
                key={svc.code}
                label={svc.name}
                count={svc.count}
                percentage={svc.percentage}
              />
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Leads by City</CardTitle>
          </CardHeader>
          <CardContent>
            <SimpleBars
              items={(cities.data?.items ?? []).map((c) => ({
                label: c.city,
                value: c.count,
              }))}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Lead Score Distribution</CardTitle>
          </CardHeader>
          <CardContent>
            <SimpleBars
              colorClass="bg-amber-500"
              items={(scoreDist.data?.items ?? []).map((s) => ({
                label: s.category,
                value: s.count,
              }))}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Pipeline Funnel</CardTitle>
          </CardHeader>
          <CardContent>
            <SimpleBars
              colorClass="bg-emerald-600"
              items={(pipeline.data?.items ?? []).map((p) => ({
                label: p.status,
                value: p.count,
              }))}
            />
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Discovery Trend (By Date)</CardTitle>
          </CardHeader>
          <CardContent>
            <SimpleBars
              items={(trend.data?.items ?? []).map((t) => ({
                label: t.date,
                value: t.count,
              }))}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}