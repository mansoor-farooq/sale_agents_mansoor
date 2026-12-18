'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpRight, BookmarkPlus, Building2, CheckCircle2, Eye, Layers3, Plus, Radio, Sparkles, Target, Trash2, Users, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { useCampaigns, useCreateCampaign } from '@/hooks/useCampaign';
import { useAgentSocket } from '@/hooks/useSocket';
import type { CampaignRecord, IcpMatchPreviewResponse, SavedIcpItem, ServiceConfigItem } from '@/lib/types';
import { AgentProgressBar, getCampaignProgressPercent } from '@/components/campaigns/AgentProgressBar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type CampaignProgressSnapshot = {
  status?: string;
  currentStage?: string;
  stage?: string;
  targetTotal?: number;
  discovered?: number;
  researched?: number;
  qualified?: number;
  failed?: number;
};

const EMPTY_CAMPAIGNS: CampaignRecord[] = [];

function splitCsv(val: string): string[] {
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function formatCampaignDate(value: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(value));
}

function campaignStatusTone(status: string): string {
  if (status === 'COMPLETED') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  if (status === 'RUNNING') return 'border-blue-200 bg-blue-50 text-blue-700';
  if (status === 'FAILED') return 'border-rose-200 bg-rose-50 text-rose-700';
  if (status === 'PAUSED') return 'border-amber-200 bg-amber-50 text-amber-700';
  return 'border-slate-200 bg-slate-50 text-slate-600';
}

const PAKISTAN_GEO: Record<string, Record<string, string[]>> = {
  Sindh: {
    Karachi: ['SITE', 'Korangi', 'Landhi', 'Port Qasim', 'KATI', 'DHA', 'Clifton', 'Shahrah-e-Faisal'],
    Hyderabad: [],
    Sukkur: [],
    Larkana: [],
  },
  Punjab: {
    Lahore: ['Sundar Industrial Estate', 'Kot Lakhpat', 'Quaid-e-Azam Industrial Estate', 'Gulberg', 'DHA Lahore'],
    Faisalabad: ['FIEDMC', 'M3 Industrial City', 'Khurrianwala'],
    Multan: [],
    Rawalpindi: ['Rawat Industrial Estate', 'Chaklala'],
    Islamabad: ['I-9 Industrial Area', 'I-10 Industrial Area', 'Blue Area'],
  },
  'Khyber Pakhtunkhwa': {
    Peshawar: [],
    Abbottabad: [],
  },
  Balochistan: {
    Quetta: [],
    Gwadar: [],
  },
};

const INDUSTRY_OPTIONS = [
  'FMCG', 'Pharmaceuticals', 'Healthcare', 'Textiles', 'Apparel', 'Food & Beverage',
  'Manufacturing', 'Logistics & Distribution', 'Retail', 'Wholesale', 'Construction',
  'Real Estate', 'Banking & Finance', 'Insurance', 'Education', 'Hospitality',
  'Agriculture', 'Automotive', 'Energy & Utilities', 'Software & IT', 'Telecom',
  'Professional Services', 'Government',
];

const BUSINESS_TYPE_OPTIONS = [
  'Manufacturer', 'Distributor', 'Wholesaler', 'Retailer', 'Importer', 'Exporter',
  'Service Provider', 'Startup', 'Enterprise', 'Government', 'Nonprofit', 'Marketplace',
];

const STANDARD_SALES_BUYING_SIGNALS = [
  'TAX_REGISTRY',
  'MANUAL_PROCESS',
  'EXPANSION',
  'IMPORT_EXPORT',
  'NEW_BRANCH',
  'WAREHOUSE_GROWTH',
];

function deriveSmartDiscoveryModes({
  hasService,
  hasLocation,
  hasIndustry,
}: {
  hasService: boolean;
  hasLocation: boolean;
  hasIndustry: boolean;
}): string[] {
  return [
    hasService ? 'SERVICE_OPPORTUNITY' : null,
    hasLocation ? 'GEOGRAPHIC' : null,
    hasIndustry ? 'INDUSTRY_DISCOVERY' : null,
  ].filter((mode): mode is string => Boolean(mode));
}

function SelectionDropdown({
  label,
  options,
  selected,
  onChange,
  formatOption = (value) => value,
  required = false,
  disabled = false,
}: {
  label: string;
  options: string[];
  selected: string[];
  onChange: (values: string[]) => void;
  formatOption?: (value: string) => string;
  required?: boolean;
  disabled?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const summary = selected.length === 0 ? `Select ${label.toLowerCase()}` : `${selected.length} selected`;

  useEffect(() => {
    if (!open) return undefined;

    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        className={`flex h-10 w-full items-center justify-between rounded-md border bg-background px-3 text-left text-sm disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-70 ${required && selected.length === 0 ? 'border-amber-300' : 'border-input'}`}
      >
        <span className={selected.length === 0 ? 'text-muted-foreground' : 'text-foreground'}>{summary}</span>
        <span className={open ? 'rotate-180 text-muted-foreground transition-transform' : 'text-muted-foreground transition-transform'}>⌄</span>
      </button>
      {open && !disabled && (
        <div className="absolute left-0 right-0 z-20 mt-1 max-h-56 overflow-y-auto rounded-md border bg-background p-2 shadow-lg">
          {options.map((option) => (
            <label key={option} className="flex items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-muted">
              <input
                type="checkbox"
                checked={selected.includes(option)}
                onChange={(event) => onChange(
                  event.target.checked
                    ? [...selected, option]
                    : selected.filter((item) => item !== option),
                )}
              />
              <span>{formatOption(option)}</span>
            </label>
          ))}
        </div>
      )}
      {required && selected.length === 0 && (
        <p className="mt-1 text-[11px] text-amber-700">Select at least one {label.toLowerCase()} to continue.</p>
      )}
    </div>
  );
}

function serviceKeywordsFor(services: ServiceConfigItem[]): string[] {
  const values: unknown[] = [];
  for (const service of services) {
    if (Array.isArray(service.signals)) values.push(...service.signals);
    if (service.qualificationRules && typeof service.qualificationRules === 'object') {
      const keywords = (service.qualificationRules as { keywords?: unknown }).keywords;
      if (Array.isArray(keywords)) values.push(...keywords);
    }
    values.push(service.description);
  }
  return Array.from(new Set(values
    .filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
    .map((value) => value.trim())
    .filter((value) => value.length <= 120)))
    .slice(0, 24);
}

export default function CampaignsPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();

  const [name, setName] = useState('');
  const [country, setCountry] = useState('Pakistan');
  const [selectedProvinces, setSelectedProvinces] = useState<string[]>(['Sindh']);
  const [selectedCities, setSelectedCities] = useState<string[]>(['Karachi']);
  const [selectedAreas, setSelectedAreas] = useState<string[]>(['SITE']);
  const [selectedIndustries, setSelectedIndustries] = useState<string[]>(['Pharmaceuticals']);
  const [selectedServiceCodes, setSelectedServiceCodes] = useState<string[]>([]);
  const [companySize, setCompanySize] = useState('');
  const [selectedBusinessTypes, setSelectedBusinessTypes] = useState<string[]>([]);
  const [selectedIcpId, setSelectedIcpId] = useState<string | undefined>(undefined);
  const [saveAsTemplate, setSaveAsTemplate] = useState(true);
  const [maxCompanies, setMaxCompanies] = useState('25');
  const [qualityProfile, setQualityProfile] = useState<'BEST_QUALITY' | 'MORE_RESULTS'>('BEST_QUALITY');
  const [selectedCampaign, setSelectedCampaign] = useState<CampaignRecord | null>(null);
  const [selectedCampaignIds, setSelectedCampaignIds] = useState<string[]>([]);
  const [campaignDate, setCampaignDate] = useState('ALL');
  const [liveProgress, setLiveProgress] = useState<CampaignProgressSnapshot | null>(null);
  const [matchPreview, setMatchPreview] = useState<IcpMatchPreviewResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [campaignIdFromUrl, setCampaignIdFromUrl] = useState<string | null>(null);

  const campaignsQuery = useCampaigns();
  const campaignItems = campaignsQuery.data?.items ?? EMPTY_CAMPAIGNS;
  const campaignStats = useMemo(() => ({
    total: campaignItems.length,
    active: campaignItems.filter((campaign) => ['RUNNING', 'PENDING', 'PAUSED'].includes(campaign.status)).length,
    qualified: campaignItems.reduce((sum, campaign) => sum + campaign.totalQualified, 0),
    leads: campaignItems.reduce((sum, campaign) => sum + (campaign._count?.leads ?? 0), 0),
  }), [campaignItems]);
  const campaignDates = useMemo(
    () => Array.from(new Set(campaignItems.map((campaign) => campaign.createdAt.slice(0, 10)))).sort().reverse(),
    [campaignItems],
  );
  const visibleCampaigns = useMemo(
    () => campaignDate === 'ALL'
      ? campaignItems
      : campaignItems.filter((campaign) => campaign.createdAt.startsWith(campaignDate)),
    [campaignDate, campaignItems],
  );
  const servicesQuery = useQuery({
    queryKey: ['settings', 'services'],
    queryFn: api.getServicesSettings,
  });
  const activeServices = (servicesQuery.data ?? []).filter((item) => item.isActive);
  const selectedServices = activeServices.filter((item) => selectedServiceCodes.includes(item.code));
  const provinceOptions = country.trim().toLowerCase() === 'pakistan' ? Object.keys(PAKISTAN_GEO) : [];
  const cityOptions = selectedProvinces.flatMap((province) => Object.keys(PAKISTAN_GEO[province] ?? {}));
  const areaOptions = selectedCities.flatMap((cityName) =>
    selectedProvinces.flatMap((province) => PAKISTAN_GEO[province]?.[cityName] ?? []),
  );
  const city = selectedCities.join(', ');
  const area = selectedAreas.join(', ');
  const industry = selectedIndustries.join(', ');
  const businessType = selectedBusinessTypes.join(', ');
  const smartDiscoveryModes = deriveSmartDiscoveryModes({
    hasService: selectedServices.length > 0,
    hasLocation: Boolean(country.trim() || selectedProvinces.length || selectedCities.length || selectedAreas.length),
    hasIndustry: selectedIndustries.length > 0,
  });
  const mode = smartDiscoveryModes[0] ?? 'INDUSTRY_DISCOVERY';
  const campaignDetailQuery = useQuery({
    queryKey: ['campaign', selectedCampaign?.id],
    queryFn: () => api.getCampaign(selectedCampaign!.id),
    enabled: Boolean(selectedCampaign?.id),
    refetchInterval: selectedCampaign?.status === 'RUNNING' || liveProgress?.status === 'RUNNING' ? 5000 : false,
  });
  const icpsQuery = useQuery({
    queryKey: ['icps'],
    queryFn: api.getIcps,
    enabled: user?.role !== 'READ_ONLY',
  });
  const createMutation = useCreateCampaign();
  const socketState = useAgentSocket(selectedCampaign?.id);

  useEffect(() => {
    setLiveProgress(null);
  }, [selectedCampaign?.id]);

  useEffect(() => {
    setCampaignIdFromUrl(new URLSearchParams(window.location.search).get('campaignId'));
  }, []);

  useEffect(() => {
    if (!campaignIdFromUrl) return;
    const campaign = campaignItems.find((item) => item.id === campaignIdFromUrl);
    if (campaign) {
      setSelectedCampaign(campaign);
      setCampaignIdFromUrl(null);
    }
  }, [campaignIdFromUrl, campaignItems]);

  useEffect(() => {
    const event = socketState.lastEvent;
    const campaignId = selectedCampaign?.id;
    if (!event || !campaignId || !event.event.startsWith('campaign:')) return;

    const payload = (event.payload ?? {}) as {
      campaignId?: string;
      summary?: CampaignProgressSnapshot & { totalDiscovered?: number; totalResearched?: number; totalQualified?: number; totalFailed?: number };
    } & CampaignProgressSnapshot;
    if (payload.campaignId !== campaignId) return;
    const snapshot = payload.summary ?? payload;
    setLiveProgress({
      ...snapshot,
      discovered: payload.summary?.totalDiscovered ?? snapshot.discovered,
      researched: payload.summary?.totalResearched ?? snapshot.researched,
      qualified: payload.summary?.totalQualified ?? snapshot.qualified,
      failed: payload.summary?.totalFailed ?? snapshot.failed,
      status: event.event === 'campaign:completed'
        ? (snapshot.status ?? 'COMPLETED')
        : event.event === 'campaign:failed'
          ? 'FAILED'
          : snapshot.status,
    });
    void qc.invalidateQueries({ queryKey: ['campaigns'] });
    void qc.invalidateQueries({ queryKey: ['campaign', campaignId] });
  }, [qc, selectedCampaign?.id, socketState.lastEvent]);

  useEffect(() => {
    const hasRunningCampaign = (campaignsQuery.data?.items ?? []).some((campaign) => campaign.status === 'RUNNING');
    if (!hasRunningCampaign) return undefined;
    const timer = window.setInterval(() => {
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [campaignsQuery.data?.items, qc]);

  useEffect(() => {
    const isPakistan = country.trim().toLowerCase() === 'pakistan';
    const validCities = isPakistan
      ? selectedProvinces.flatMap((province) => Object.keys(PAKISTAN_GEO[province] ?? {}))
      : [];
    const validAreas = isPakistan
      ? selectedCities.flatMap((cityName) => selectedProvinces.flatMap((province) => PAKISTAN_GEO[province]?.[cityName] ?? []))
      : [];
    setSelectedCities((current) => {
      const next = current.filter((item) => validCities.includes(item));
      return next.length === current.length ? current : next;
    });
    setSelectedAreas((current) => {
      const next = current.filter((item) => validAreas.includes(item));
      return next.length === current.length ? current : next;
    });
  }, [country, selectedProvinces, selectedCities]);

  const saveIcpMutation = useMutation({
    mutationFn: () =>
      api.createIcp({
        name: name.trim() || `${city || country || 'Pakistan'} ${industry || 'B2B'} ICP`,
        isTemplate: saveAsTemplate,
        industries: splitCsv(industry),
        cities: selectedCities,
        companySizes: splitCsv(companySize),
        businessTypes: splitCsv(businessType),
        technologies: [],
        buyingSignals: STANDARD_SALES_BUYING_SIGNALS,
        targetServices: selectedServiceCodes,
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
  const bulkDeleteMutation = useMutation({
    mutationFn: (ids: string[]) => api.bulkDeleteCampaigns(ids),
    onSuccess: (result) => {
      setSelectedCampaignIds([]);
      if (selectedCampaign && result.ids.includes(selectedCampaign.id)) setSelectedCampaign(null);
      setNotice(`Moved ${result.deleted} campaign${result.deleted === 1 ? '' : 's'} to trash.`);
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
    },
  });

  const canManage =
    user?.role === 'PLATFORM_ADMIN' ||
    user?.role === 'SUPER_ADMIN' ||
    user?.role === 'SALES_MANAGER';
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
    const restoredCities = icp.cities.filter((cityName) => cityOptions.includes(cityName));
    setSelectedCities(restoredCities);
    setSelectedIndustries(icp.industries);
    setCompanySize(icp.companySizes.join(', '));
    setSelectedBusinessTypes(icp.businessTypes);
    const availableCodes = new Set(activeServices.map((item) => item.code));
    const restoredServices = icp.targetServices.filter((code) => availableCodes.has(code));
    setSelectedServiceCodes(restoredServices.length > 0 ? restoredServices : activeServices.map((item) => item.code));
    setNotice(`Loaded ICP "${icp.name}".`);
  }

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || selectedServices.length === 0) return;
    setNotice(null);
    createMutation.mutate(
      {
        name: name.trim(),
        mode,
        ...(selectedIcpId ? { icpId: selectedIcpId } : {}),
        config: {
          city,
          country,
          discoveryModes: smartDiscoveryModes,
          area,
          industry,
          province: selectedProvinces[0] ?? '',
          provinces: selectedProvinces,
          cities: selectedCities,
          areas: selectedAreas,
          locationScope: {
            country,
            provinces: selectedProvinces,
            cities: selectedCities,
            areas: selectedAreas,
          },
          service: selectedServices[0]?.code ?? '',
          serviceCodes: selectedServices.map((item) => item.code),
          service_codes: selectedServices.map((item) => item.code),
          service_focus: selectedServices.map((item) => item.name).join(', '),
          service_focuses: selectedServices.map((item) => item.name),
          serviceKeywords: serviceKeywordsFor(selectedServices),
          salesOnly: true,
          includeJobSignals: false,
          companySizes: splitCsv(companySize),
          businessTypes: splitCsv(businessType),
          technologies: [],
          buyingSignals: STANDARD_SALES_BUYING_SIGNALS,
          maxCompanies: Number(maxCompanies) || (qualityProfile === 'BEST_QUALITY' ? 25 : 50),
          qualityProfile,
          require80Accuracy: qualityProfile === 'BEST_QUALITY',
          aiPreVerify: qualityProfile === 'BEST_QUALITY',
          enableOsm: true,
          enableWikidata: true,
          sourceLayers: [
            'A', 'B', 'C', 'E', 'F', 'G', 'J', 'L',
          ],
        },
      },
      {
        onSuccess: (created) => {
          const payload = created as unknown as {
            campaign?: CampaignRecord;
            agentDispatchWarning?: string | null;
          } & CampaignRecord;
          const createdCampaign = payload.campaign ?? payload;
          const warning = payload.agentDispatchWarning;
          setName('');
          setSelectedCampaign(createdCampaign);
          setNotice(
            warning
              ? `Campaign "${createdCampaign.name}" created (${createdCampaign.status}). Note: ${warning}`
              : `Campaign "${createdCampaign.name}" created and dispatched.`,
          );
        },
      },
    );
  }

  const readySources = (icpsQuery.data?.sourceReadiness ?? []).filter((s) => s.ready);
  const allSources = icpsQuery.data?.sourceReadiness ?? [];
  const linkedLeads = campaignDetailQuery.data?._count?.leads ?? selectedCampaign?._count?.leads ?? 0;

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-2xl border border-slate-800 bg-[#0d1b2a] text-white shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-5 px-5 py-5 sm:px-6">
          <div>
            <div className="mb-2 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-cyan-300">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-300" /> Sales command center
            </div>
            <h2 className="text-2xl font-semibold tracking-tight">Campaigns</h2>
            <p className="mt-1 max-w-xl text-sm text-slate-300">
              Launch focused discovery runs, then move from campaign signal to company and lead in one click.
            </p>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-300">
            <Radio className={`h-3.5 w-3.5 ${socketState.connected ? 'text-emerald-300' : 'text-slate-400'}`} />
            {socketState.connected ? 'Live updates on' : 'Live updates standby'}
          </div>
        </div>
        <div className="grid grid-cols-2 border-t border-white/10 sm:grid-cols-4">
          {[
            { label: 'Campaigns', value: campaignStats.total, icon: Layers3 },
            { label: 'Active runs', value: campaignStats.active, icon: Radio },
            { label: 'Qualified', value: campaignStats.qualified, icon: Target },
            { label: 'Saved leads', value: campaignStats.leads, icon: Users },
          ].map(({ label, value, icon: Icon }) => (
            <div key={label} className="flex items-center gap-3 border-white/10 px-4 py-3 first:border-l-0 sm:border-l">
              <Icon className="h-4 w-4 text-cyan-300" />
              <div>
                <p className="text-lg font-semibold leading-none">{value}</p>
                <p className="mt-1 text-[10px] uppercase tracking-[0.12em] text-slate-400">{label}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <p className="text-sm font-semibold text-foreground">Build a focused run</p>
          <p className="text-xs text-muted-foreground">Smart discovery selects the right sources from your service, industry, and location inputs.</p>
        </div>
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
                <Label>Service / Product <span className="text-rose-600">*</span></Label>
                <SelectionDropdown
                  label="services or products"
                  options={activeServices.map((item) => item.code)}
                  selected={selectedServiceCodes}
                  onChange={setSelectedServiceCodes}
                  formatOption={(code) => activeServices.find((item) => item.code === code)?.name ?? code}
                  required
                  disabled={servicesQuery.isLoading || activeServices.length === 0}
                />
                {activeServices.length === 0 && (
                  <p className="text-xs text-destructive">Add and enable at least one service in Settings → Services.</p>
                )}
              </div>
              <div className="space-y-1">
                <Label>Country / Market</Label>
                <select
                  required
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={country}
                  onChange={(e) => {
                    const nextCountry = e.target.value;
                    setCountry(nextCountry);
                    if (nextCountry.trim().toLowerCase() !== 'pakistan') {
                      setSelectedProvinces([]);
                      setSelectedCities([]);
                      setSelectedAreas([]);
                    }
                  }}
                >
                  <option value="Pakistan">Pakistan</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label>Provinces / Regions</Label>
                <SelectionDropdown
                  label="provinces or regions"
                  options={provinceOptions}
                  selected={selectedProvinces}
                  onChange={setSelectedProvinces}
                  disabled={provinceOptions.length === 0}
                />
                <p className="text-[11px] text-muted-foreground">
                  Leave empty for all of {country || 'the selected country'}.
                </p>
              </div>
              <div className="space-y-1">
                <Label>City / Geography</Label>
                <SelectionDropdown
                  label="cities or geographies"
                  options={cityOptions}
                  selected={selectedCities}
                  onChange={setSelectedCities}
                  disabled={cityOptions.length === 0}
                />
              </div>
              <div className="space-y-1">
                <Label>Specific Areas</Label>
                <SelectionDropdown
                  label="specific areas"
                  options={areaOptions}
                  selected={selectedAreas}
                  onChange={setSelectedAreas}
                  disabled={areaOptions.length === 0}
                />
              </div>
              <div className="space-y-1">
                <Label>Industry</Label>
                <SelectionDropdown
                  label="industries"
                  options={INDUSTRY_OPTIONS}
                  selected={selectedIndustries}
                  onChange={setSelectedIndustries}
                />
                <p className="text-xs text-muted-foreground">Leave empty for broader discovery. Public source coverage, location and Max Companies still limit results.</p>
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
                 <p className="text-[11px] text-muted-foreground">Best Quality starts with 25 focused companies.</p>
              </div>
               <div className="space-y-1">
                 <Label>Result quality</Label>
                 <div className="grid gap-2 sm:grid-cols-2">
                   <button type="button" onClick={() => setQualityProfile('BEST_QUALITY')} className={`rounded-md border px-3 py-2 text-left text-xs ${qualityProfile === 'BEST_QUALITY' ? 'border-blue-400 bg-blue-50 text-blue-900' : 'border-input bg-background'}`}>
                     <strong className="block">Best Quality</strong>
                     <span className="text-muted-foreground">Stronger evidence, focused results</span>
                   </button>
                   <button type="button" onClick={() => setQualityProfile('MORE_RESULTS')} className={`rounded-md border px-3 py-2 text-left text-xs ${qualityProfile === 'MORE_RESULTS' ? 'border-blue-400 bg-blue-50 text-blue-900' : 'border-input bg-background'}`}>
                     <strong className="block">More Results</strong>
                     <span className="text-muted-foreground">Broader search with evidence retained</span>
                   </button>
                 </div>
               </div>
              <div className="space-y-1">
                <Label>Business Type</Label>
                <SelectionDropdown
                  label="business types"
                  options={BUSINESS_TYPE_OPTIONS}
                  selected={selectedBusinessTypes}
                  onChange={setSelectedBusinessTypes}
                />
              </div>
              <div className="md:col-span-4 flex flex-wrap items-center gap-2 pt-1">
               <Button type="submit" disabled={createMutation.isPending || servicesQuery.isLoading || selectedServices.length === 0 || smartDiscoveryModes.length === 0}>
                 <Plus className="mr-1.5 h-4 w-4" /> Find Candidate Companies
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
                <p className="text-[11px] text-muted-foreground">Sales qualification signals are applied automatically.</p>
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

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(320px,0.85fr)]">
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 shadow-sm">
            <div>
              <p className="text-sm font-semibold">Campaign runs</p>
              <p className="text-xs text-muted-foreground">Select a run to inspect companies, leads, sources, and failures.</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {canManage && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={visibleCampaigns.length === 0}
                    onClick={() => setSelectedCampaignIds((current) =>
                      visibleCampaigns.length > 0 && visibleCampaigns.every((campaign) => current.includes(campaign.id))
                        ? []
                        : Array.from(new Set([...current, ...visibleCampaigns.map((campaign) => campaign.id)])),
                    )}
                  >
                    {selectedCampaignIds.length === visibleCampaigns.length && visibleCampaigns.length > 0 ? 'Clear selection' : 'Select visible'}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={selectedCampaignIds.length === 0 || bulkDeleteMutation.isPending}
                    onClick={() => {
                      if (window.confirm(`Move ${selectedCampaignIds.length} campaign${selectedCampaignIds.length === 1 ? '' : 's'} to trash?`)) {
                        bulkDeleteMutation.mutate(selectedCampaignIds);
                      }
                    }}
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    Delete selected{selectedCampaignIds.length > 0 ? ` (${selectedCampaignIds.length})` : ''}
                  </Button>
                </>
              )}
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                Date
                <select
                  className="h-9 min-w-44 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                  value={campaignDate}
                  onChange={(event) => setCampaignDate(event.target.value)}
                >
                  <option value="ALL">All campaign dates</option>
                  {campaignDates.map((date) => (
                    <option key={date} value={date}>{formatCampaignDate(date)}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
            {visibleCampaigns.map((campaign) => {
              const isSelected = selectedCampaign?.id === campaign.id;
              return (
                <div
                  key={campaign.id}
                  className={`grid gap-3 border-b p-3.5 last:border-b-0 sm:grid-cols-[28px_minmax(0,1fr)_180px_138px] sm:items-center ${isSelected ? 'bg-cyan-50/60 ring-inset ring-1 ring-cyan-100' : 'hover:bg-slate-50'}`}
                >
                  {canManage ? (
                    <input
                      type="checkbox"
                      aria-label={`Select campaign ${campaign.name}`}
                      checked={selectedCampaignIds.includes(campaign.id)}
                      onChange={() => setSelectedCampaignIds((current) =>
                        current.includes(campaign.id)
                          ? current.filter((id) => id !== campaign.id)
                          : [...current, campaign.id],
                      )}
                      onClick={(event) => event.stopPropagation()}
                    />
                  ) : <span aria-hidden="true" />}
                  <button type="button" className="min-w-0 text-left" onClick={() => setSelectedCampaign(campaign)}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="truncate text-sm font-semibold">{campaign.name}</span>
                      <Badge variant="outline" className={`shrink-0 text-[10px] ${campaignStatusTone(campaign.status)}`}>{campaign.status}</Badge>
                      {campaign.status === 'COMPLETED' && campaign.totalQualified === 0 && campaign.totalDiscovered > 0 && (
                        <Badge variant="secondary" className="shrink-0 text-[10px] gap-1 text-destructive border-destructive/30">
                          <AlertTriangle className="h-2.5 w-2.5" /> No qualified leads
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {formatCampaignDate(campaign.createdAt)}
                      {' · '}
                      <span className={campaign.totalQualified > 0 ? 'text-emerald-600 font-medium' : ''}>{campaign.totalQualified} qualified</span>
                      {' · '}
                      <span>{campaign._count?.leads ?? 0} linked leads</span>
                      {' · '}
                      <span className={campaign.totalFailed > 0 ? 'text-destructive' : ''}>{campaign.totalFailed} error entries</span>
                    </p>
                  </button>
                  <div className="text-xs text-muted-foreground">
                    <div className="mb-1 flex justify-between"><span>Discovered</span><span className="font-medium text-foreground">{campaign.totalDiscovered}</span></div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${getCampaignProgressPercent({ discovered: campaign.totalDiscovered, researched: campaign.totalResearched, qualified: campaign.totalQualified, failed: campaign.totalFailed, total: Number(campaign.config?.maxCompanies || 50), status: campaign.status })}%` }} /></div>
                    <div className="mt-1 flex items-center justify-between text-[10px]"><span>{campaign.totalQualified} qualified</span><span>{campaign._count?.leads ?? 0} leads</span></div>
                  </div>
                  <div className="flex items-center gap-1 sm:justify-end" onClick={(event) => event.stopPropagation()}>
                    {campaign.status === 'RUNNING' && <Button size="sm" variant="outline" onClick={() => pauseMutation.mutate(campaign.id)}>Pause</Button>}
                    {campaign.status === 'PAUSED' && <Button size="sm" variant="outline" onClick={() => resumeMutation.mutate(campaign.id)}>Resume</Button>}
                    {['PENDING', 'RUNNING', 'PAUSED'].includes(campaign.status) && <Button size="sm" variant="ghost" onClick={() => cancelMutation.mutate(campaign.id)}>Cancel</Button>}
                  </div>
                </div>
              );
            })}
            {visibleCampaigns.length === 0 && (
              <p className="p-8 text-center text-sm text-muted-foreground">No campaigns found for this date.</p>
            )}
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-base">
              <span>Run intelligence</span>
              {selectedCampaign && <span className="text-[10px] font-normal uppercase tracking-[0.12em] text-muted-foreground">Selected run</span>}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {selectedCampaign ? (
              <>
                <p className="font-semibold text-sm">{selectedCampaign.name}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className={`text-[10px] ${campaignStatusTone(selectedCampaign.status)}`}>{selectedCampaign.status}</Badge>
                  <Link href={`/leads?campaignId=${selectedCampaign.id}`} className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline">
                    Open lead workspace <ArrowUpRight className="h-3 w-3" />
                  </Link>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2">
                  {[
                    ['Discovered', campaignDetailQuery.data?.totalDiscovered ?? selectedCampaign.totalDiscovered],
                    ['Researched', campaignDetailQuery.data?.totalResearched ?? selectedCampaign.totalResearched],
                    ['Qualified', campaignDetailQuery.data?.totalQualified ?? selectedCampaign.totalQualified],
                    ['Linked leads', linkedLeads],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-md border bg-slate-50 px-2.5 py-2">
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
                      <p className="mt-0.5 text-base font-semibold text-foreground">{value}</p>
                    </div>
                  ))}
                </div>
                <AgentProgressBar
                  discovered={liveProgress?.discovered ?? campaignDetailQuery.data?.totalDiscovered ?? selectedCampaign.totalDiscovered}
                  researched={liveProgress?.researched ?? campaignDetailQuery.data?.totalResearched ?? selectedCampaign.totalResearched}
                  qualified={liveProgress?.qualified ?? campaignDetailQuery.data?.totalQualified ?? selectedCampaign.totalQualified}
                  failed={liveProgress?.failed ?? campaignDetailQuery.data?.totalFailed ?? selectedCampaign.totalFailed}
                  total={liveProgress?.targetTotal ?? Number(selectedCampaign.config?.maxCompanies || 50)}
                  status={liveProgress?.status ?? campaignDetailQuery.data?.status ?? selectedCampaign.status}
                  currentStage={liveProgress?.currentStage ?? liveProgress?.stage}
                />
                {campaignDetailQuery.data?.runSummary && (() => {
                  const rs = campaignDetailQuery.data.runSummary;
                  const isBad = rs.outcome === 'NO_VERIFIED_RESULTS' || rs.outcome === 'FAILED';
                  const hasProblems = Object.keys(rs.providerProblems).length > 0;
                  const errors = rs.errorLog ?? [];
                  const stageGroups = errors.reduce<Record<string, string[]>>((acc, e) => {
                    const stage = e.stage === 'COMPLETED' && e.error.startsWith('Could not save ')
                      ? 'PERSISTENCE' : (e.stage || 'UNKNOWN');
                    acc[stage] = acc[stage] ?? [];
                    acc[stage].push(e.error);
                    return acc;
                  }, {});
                  return (
                    <div className={`space-y-2 rounded-md border p-3 ${isBad ? 'border-destructive/40 bg-destructive/5' : 'border-border'}`} role="status">
                      <div className="flex items-center gap-2">
                        {isBad
                          ? <XCircle className="h-4 w-4 text-destructive shrink-0" />
                          : <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />}
                        <p className="font-semibold text-sm">
                          {rs.outcome.replaceAll('_', ' ')}
                          {' — '}
                          {rs.savedLeads} lead{rs.savedLeads !== 1 ? 's' : ''} saved or updated in latest run
                        </p>
                      </div>
                      {hasProblems && (
                        <div className="space-y-1">
                          <p className="text-[11px] font-semibold uppercase text-muted-foreground">Provider issues</p>
                          {Object.entries(rs.providerProblems).map(([name, problem]) => (
                            <div key={name} className="flex items-start gap-1.5 text-xs">
                              <AlertTriangle className="h-3 w-3 text-amber-500 mt-0.5 shrink-0" />
                              <span><span className="font-medium">{name}:</span> {problem.replaceAll('_', ' ')}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {Object.keys(stageGroups).length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[11px] font-semibold uppercase text-muted-foreground">Stage failures</p>
                          {Object.entries(stageGroups).map(([stage, msgs]) => (
                            <details key={stage} className="text-xs">
                              <summary className="cursor-pointer text-destructive font-medium">
                                {stage.replaceAll('_', ' ')} — {msgs.length} error{msgs.length !== 1 ? 's' : ''}
                              </summary>
                              <ul className="mt-1 ml-3 space-y-0.5 text-muted-foreground">
                                {msgs.slice(0, 5).map((msg, i) => (
                                  <li key={i}>• {msg}</li>
                                ))}
                                {msgs.length > 5 && <li className="italic">…and {msgs.length - 5} more</li>}
                              </ul>
                            </details>
                          ))}
                        </div>
                      )}
                      {rs.saveFailures > 0 && (
                        <p className="text-xs text-muted-foreground">
                          {rs.saveFailures} save operation{rs.saveFailures !== 1 ? 's' : ''} failed in the latest run.
                        </p>
                      )}
                    </div>
                  );
                })()}
                {resumeMutation.isError && (
                  <p className="text-destructive" role="alert">{(resumeMutation.error as Error).message}</p>
                )}
                {(campaignDetailQuery.data?.sourcesUsed?.length ?? 0) > 0 && (
                  <div className="space-y-1">
                    <p className="font-semibold text-[11px] text-muted-foreground uppercase">
                      Sources Used
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {campaignDetailQuery.data!.sourcesUsed!.map((src) => (
                        <Badge key={src.sourceCode} variant="secondary" className="text-[10px]">
                          {src.sourceCode} ({src.count})
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                {campaignDetailQuery.data && (campaignDetailQuery.data.discoveredCompanies?.length ?? 0) === 0 && (campaignDetailQuery.data.totalDiscovered ?? 0) > 0 && campaignDetailQuery.data.status === 'COMPLETED' && (
                  <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                      <div>
                        <p className="font-semibold">{campaignDetailQuery.data.totalDiscovered} companies discovered — 0 leads saved</p>
                        <p className="mt-0.5 text-amber-700">Companies were found but none passed all qualification gates (verification, scoring, ICP match). Check provider issues and stage failures above.</p>
                      </div>
                    </div>
                  </div>
                )}
                {(campaignDetailQuery.data?.leads?.length ?? 0) > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-[11px] uppercase text-muted-foreground">
                        Leads in this campaign ({linkedLeads})
                      </p>
                      <Link href={`/leads?campaignId=${selectedCampaign.id}`} className="text-[11px] font-medium text-primary hover:underline">
                        View all
                      </Link>
                    </div>
                    <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                      {campaignDetailQuery.data!.leads!.map((lead) => (
                        <Link
                          key={lead.id}
                          href={`/leads/${lead.id}`}
                          className="group flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 transition-colors hover:border-cyan-200 hover:bg-cyan-50/50"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-foreground">{lead.company?.name ?? 'Company unavailable'}</p>
                            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                              {lead.status.replaceAll('_', ' ')}{lead.company?.city ? ` · ${lead.company.city}` : ''}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="text-[10px] font-semibold text-emerald-700">{Math.round(lead.leadScore)} score</span>
                            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                          </div>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
                {(campaignDetailQuery.data?.discoveredCompanies?.length ?? 0) > 0 && (
                  <div className="space-y-1.5">
                    <p className="font-semibold text-[11px] text-muted-foreground uppercase">
                      Companies in saved leads ({campaignDetailQuery.data!.discoveredCompanies!.length} shown)
                    </p>
                    <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                      {campaignDetailQuery.data!.discoveredCompanies!.map((comp) => (
                        <div key={comp.id} className="rounded border p-2 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <Link
                              href={`/companies/${comp.id}`}
                              className="font-semibold text-primary hover:underline truncate"
                            >
                              {comp.name}
                            </Link>
                            <Badge variant="outline" className="text-[10px] shrink-0">
                              Score {Math.round(comp.bestScore)}
                            </Badge>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                            <span className="truncate">{comp.domain || comp.city || comp.primarySource}</span>
                            {(comp.website || comp.sourceUrls[0]) && (
                              <a
                                href={comp.website || comp.sourceUrls[0]}
                                target="_blank"
                                rel="noreferrer"
                                className="text-blue-600 hover:underline shrink-0"
                              >
                                Source ↗
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <details className="text-[11px]">
                  <summary className="cursor-pointer text-muted-foreground font-medium">
                    Target Config
                  </summary>
                  <pre className="mt-1 rounded bg-muted p-2 overflow-auto">
                    {JSON.stringify(selectedCampaign.config, null, 2)}
                  </pre>
                </details>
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
