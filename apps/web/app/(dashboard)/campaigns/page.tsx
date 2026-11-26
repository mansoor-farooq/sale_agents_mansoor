'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookmarkPlus, CheckCircle2, Eye, Plus, Radio, Sparkles, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { useCampaigns, useCreateCampaign } from '@/hooks/useCampaign';
import { useAgentSocket } from '@/hooks/useSocket';
import type { CampaignRecord, IcpMatchPreviewResponse, SavedIcpItem } from '@/lib/types';
import { CampaignCard } from '@/components/campaigns/CampaignCard';
import { AgentProgressBar } from '@/components/campaigns/AgentProgressBar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

function splitCsv(val: string): string[] {
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function CampaignsPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();

  const [name, setName] = useState('');
  const [mode, setMode] = useState('INDUSTRY_DISCOVERY');
  const [city, setCity] = useState('Karachi');
  const [area, setArea] = useState('SITE');
  const [industry, setIndustry] = useState('Pharmaceuticals');
  const [service, setService] = useState('FBR_INVOICING');
  const [companySize, setCompanySize] = useState('');
  const [businessType, setBusinessType] = useState('');
  const [technologies, setTechnologies] = useState('');
  const [buyingSignals, setBuyingSignals] = useState('TAX_REGISTRY, JOB_POSTING_SPECIFIC');
  const [selectedIcpId, setSelectedIcpId] = useState<string | undefined>(undefined);
  const [saveAsTemplate, setSaveAsTemplate] = useState(true);
  const [maxCompanies, setMaxCompanies] = useState('50');
  const [selectedCampaign, setSelectedCampaign] = useState<CampaignRecord | null>(null);
  const [matchPreview, setMatchPreview] = useState<IcpMatchPreviewResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const campaignsQuery = useCampaigns();
  const icpsQuery = useQuery({
    queryKey: ['icps'],
    queryFn: api.getIcps,
    enabled: user?.role !== 'READ_ONLY',
  });
  const createMutation = useCreateCampaign();
  const socketState = useAgentSocket(selectedCampaign?.id);

  const saveIcpMutation = useMutation({
    mutationFn: () =>
      api.createIcp({
        name: name.trim() || `${city || 'Pakistan'} ${industry || 'B2B'} ICP`,
        isTemplate: saveAsTemplate,
        industries: splitCsv(industry),
        cities: splitCsv(city),
        companySizes: splitCsv(companySize),
        businessTypes: splitCsv(businessType),
        technologies: splitCsv(technologies),
        buyingSignals: splitCsv(buyingSignals),
        targetServices: service ? [service] : [],
        discoveryMode: mode,
      }),
    onSuccess: (icp) => {
      setSelectedIcpId(icp.id);
      setNotice(`Saved ICP "${icp.name}"${icp.isTemplate ? ' as reusable template' : ''}.`);
      void qc.invalidateQueries({ queryKey: ['icps'] });
    },
  });

  const deleteIcpMutation = useMutation({
    mutationFn: (id: string) => api.deleteIcp(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['icps'] }),
  });

  const previewMutation = useMutation({
    mutationFn: (id: string) => api.matchPreviewIcp(id),
    onSuccess: (data) => setMatchPreview(data),
  });

  const pauseMutation = useMutation({
    mutationFn: (id: string) => api.pauseCampaign(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['campaigns'] }),
  });
  const resumeMutation = useMutation({
    mutationFn: (id: string) => api.resumeCampaign(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['campaigns'] }),
  });
  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.cancelCampaign(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['campaigns'] }),
  });

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'SALES_MANAGER';
  const canAuthorIcp = canManage || user?.role === 'RESEARCHER';

  if (user?.role === 'READ_ONLY') {
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          READ_ONLY users only have access to Dashboard and Analytics.
        </CardContent>
      </Card>
    );
  }

  function loadIcpIntoForm(icp: SavedIcpItem) {
    setSelectedIcpId(icp.id);
    setName(`${icp.name} Run`);
    setMode(icp.discoveryMode || 'INDUSTRY_DISCOVERY');
    setCity(icp.cities.join(', '));
    setIndustry(icp.industries.join(', '));
    setCompanySize(icp.companySizes.join(', '));
    setBusinessType(icp.businessTypes.join(', '));
    setTechnologies(icp.technologies.join(', '));
    setBuyingSignals(icp.buyingSignals.join(', '));
    if (icp.targetServices[0]) setService(icp.targetServices[0]);
    setNotice(`Loaded ICP "${icp.name}".`);
  }

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setNotice(null);
    createMutation.mutate(
      {
        name: name.trim(),
        mode,
        ...(selectedIcpId ? { icpId: selectedIcpId } : {}),
        config: {
          city,
          area,
          industry,
          service,
          companySizes: splitCsv(companySize),
          businessTypes: splitCsv(businessType),
          technologies: splitCsv(technologies),
          buyingSignals: splitCsv(buyingSignals),
          maxCompanies: Number(maxCompanies) || 50,
          sourceLayers: ['A', 'B', 'C', 'E', 'F', 'G', 'H'],
        },
      },
      {
        onSuccess: (created) => {
          setName('');
          setSelectedCampaign(created);
          setNotice(
            created.agentDispatchWarning
              ? `Campaign created (${created.status}). Note: ${created.agentDispatchWarning}`
              : `Campaign "${created.name}" created and dispatched.`,
          );
        },
      },
    );
  }

  const readySources = (icpsQuery.data?.sourceReadiness ?? []).filter((s) => s.ready);
  const allSources = icpsQuery.data?.sourceReadiness ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">ICP Discovery & Campaign Manager</h2>
          <p className="text-sm text-muted-foreground">
            Build reusable ICP playbooks, inspect source readiness, and launch B2B discovery campaigns
          </p>
        </div>
        <Badge variant="outline" className="gap-1.5">
          <Radio className={`h-3 w-3 ${socketState.connected ? 'text-emerald-600' : 'text-slate-400'}`} />
          WebSocket {socketState.connected ? 'Connected' : 'Standby'}
        </Badge>
      </div>

      {notice && (
        <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          {notice}
        </div>
      )}

      {allSources.length > 0 && (
        <Card>
          <CardContent className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Source Readiness: {readySources.length}/{allSources.length} connectors ready
            </span>
            <div className="flex flex-wrap gap-1.5">
              {allSources.map((src) => (
                <Badge key={src.id} variant={src.ready ? 'outline' : 'secondary'} className="text-[10px]">
                  L{src.layer} {src.code.replace('LAYER_', '')} •{' '}
                  {src.lastCheckedAt ? new Date(src.lastCheckedAt).toLocaleDateString() : 'Never'}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">ICP Criteria & Research Campaign Builder</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="grid gap-3 md:grid-cols-4">
              <div className="space-y-1 md:col-span-2">
                <Label>Campaign / ICP Name</Label>
                <Input
                  required
                  placeholder="Karachi Pharma FBR Outreach Q4"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Discovery Mode</Label>
                <select
                  className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={mode}
                  onChange={(e) => setMode(e.target.value)}
                >
                  <option value="INDUSTRY_DISCOVERY">INDUSTRY_DISCOVERY</option>
                  <option value="SERVICE_OPPORTUNITY">SERVICE_OPPORTUNITY</option>
                  <option value="GEOGRAPHIC">GEOGRAPHIC</option>
                  <option value="SOURCE_IMPORT">SOURCE_IMPORT</option>
                  <option value="CROSS_SELL">CROSS_SELL</option>
                  <option value="SIMILAR_COMPANY">SIMILAR_COMPANY</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label>Service Focus</Label>
                <select
                  className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={service}
                  onChange={(e) => setService(e.target.value)}
                >
                  {[
                    'FBR_INVOICING',
                    'ECOMMERCE',
                    'WMS',
                    'ORDER_BOOKING',
                    'ERP_INTEGRATION',
                    'WEBSITE_DEV',
                    'MOBILE_APP',
                    'CLOUD_INFRA',
                    'CUSTOM_SOFTWARE',
                  ].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label>City / Geography</Label>
                <Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Karachi, Lahore" />
              </div>
              <div className="space-y-1">
                <Label>Area</Label>
                <Input value={area} onChange={(e) => setArea(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Industry</Label>
                <Input value={industry} onChange={(e) => setIndustry(e.target.value)} placeholder="Pharmaceuticals, Textiles" />
              </div>
              <div className="space-y-1">
                <Label>Max Companies</Label>
                <Input
                  type="number"
                  min={1}
                  max={500}
                  value={maxCompanies}
                  onChange={(e) => setMaxCompanies(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Company Size</Label>
                <Input value={companySize} onChange={(e) => setCompanySize(e.target.value)} placeholder="51-200, 201-500" />
              </div>
              <div className="space-y-1">
                <Label>Business Type</Label>
                <Input value={businessType} onChange={(e) => setBusinessType(e.target.value)} placeholder="Manufacturer, Distributor" />
              </div>
              <div className="space-y-1">
                <Label>Technologies</Label>
                <Input value={technologies} onChange={(e) => setTechnologies(e.target.value)} placeholder="SAP, Odoo, Shopify" />
              </div>
              <div className="space-y-1">
                <Label>Buying Signals</Label>
                <Input value={buyingSignals} onChange={(e) => setBuyingSignals(e.target.value)} placeholder="HIRING, TECH_CHANGE" />
              </div>
              <div className="md:col-span-4 flex flex-wrap items-center gap-2 pt-1">
                <Button type="submit" disabled={createMutation.isPending}>
                  <Plus className="mr-1.5 h-4 w-4" /> Launch Campaign
                </Button>
                {canAuthorIcp && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={saveIcpMutation.isPending}
                    onClick={() => saveIcpMutation.mutate()}
                  >
                    <BookmarkPlus className="mr-1.5 h-4 w-4" /> Save ICP Playbook
                  </Button>
                )}
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground ml-2">
                  <input
                    type="checkbox"
                    checked={saveAsTemplate}
                    onChange={(e) => setSaveAsTemplate(e.target.checked)}
                  />
                  Reusable Template
                </label>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {(icpsQuery.data?.items ?? []).length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" /> Saved ICPs & Campaign Templates
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-3">
            {(icpsQuery.data?.items ?? []).map((icp) => (
              <div key={icp.id} className="rounded-md border p-3 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{icp.name}</p>
                    <p className="text-muted-foreground">
                      {[...icp.industries, ...icp.cities].slice(0, 3).join(' • ') || icp.discoveryMode}
                    </p>
                  </div>
                  {icp.isTemplate && <Badge variant="secondary">Template</Badge>}
                </div>
                <div className="flex flex-wrap gap-1">
                  {icp.technologies.map((t) => (
                    <Badge key={t} variant="outline" className="text-[10px]">{t}</Badge>
                  ))}
                  {icp.buyingSignals.map((s) => (
                    <Badge key={s} variant="outline" className="text-[10px]">{s}</Badge>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <Button size="sm" variant="outline" onClick={() => loadIcpIntoForm(icp)}>
                    Use ICP
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={previewMutation.isPending}
                    onClick={() => previewMutation.mutate(icp.id)}
                  >
                    <Eye className="mr-1 h-3.5 w-3.5" /> Match Preview ({icp.lastMatchedCount})
                  </Button>
                  {canManage && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Delete ICP ${icp.name}`}
                      onClick={() => deleteIcpMutation.mutate(icp.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {matchPreview && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">
              ICP Match Preview: {matchPreview.icpName} ({matchPreview.totalMatches} matched)
            </CardTitle>
            <Button size="sm" variant="outline" onClick={() => setMatchPreview(null)}>
              Close Preview
            </Button>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {matchPreview.matches.length === 0 ? (
              <p className="text-muted-foreground">
                No existing accounts matched these ICP filters yet. Launch the campaign above to discover new accounts.
              </p>
            ) : (
              matchPreview.matches.map((m) => (
                <div key={m.companyId} className="rounded-md border p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Link href={`/companies/${m.companyId}`} className="font-semibold text-sm text-primary hover:underline">
                      {m.name}
                    </Link>
                    <span className="text-muted-foreground">
                      {[m.industry, m.city, m.companySize].filter(Boolean).join(' • ')}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {m.matchedCriteria.map((crit) => (
                      <Badge key={crit} variant="secondary" className="text-[10px]">{crit}</Badge>
                    ))}
                  </div>
                  {m.signals.slice(0, 2).map((sig) => (
                    <div key={sig.id} className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>• {sig.title} ({sig.sourceCode})</span>
                      <Badge variant={sig.isStale ? 'secondary' : 'outline'} className="text-[10px]">
                        {sig.isStale ? 'Stale' : 'Fresh'}
                      </Badge>
                    </div>
                  ))}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 grid gap-4 md:grid-cols-2">
          {(campaignsQuery.data?.items ?? []).map((c) => (
            <CampaignCard
              key={c.id}
              campaign={c}
              onSelect={(item) => setSelectedCampaign(item)}
              onPause={(id) => pauseMutation.mutate(id)}
              onResume={(id) => resumeMutation.mutate(id)}
              onCancel={(id) => cancelMutation.mutate(id)}
            />
          ))}
          {(campaignsQuery.data?.items ?? []).length === 0 && (
            <Card className="md:col-span-2">
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                No campaigns created yet.
              </CardContent>
            </Card>
          )}
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Campaign Progress Drawer</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {selectedCampaign ? (
              <>
                <p className="font-semibold text-sm">{selectedCampaign.name}</p>
                <Badge>{selectedCampaign.status}</Badge>
                <AgentProgressBar
                  discovered={selectedCampaign.totalDiscovered}
                  qualified={selectedCampaign.totalQualified}
                  failed={selectedCampaign.totalFailed}
                  total={Number(selectedCampaign.config?.maxCompanies || 50)}
                />
                <pre className="rounded bg-muted p-2 text-[11px] overflow-auto">
                  {JSON.stringify(selectedCampaign.config, null, 2)}
                </pre>
              </>
            ) : (
              <p className="text-muted-foreground">
                Select any campaign card to inspect live stage progress and target configuration.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}