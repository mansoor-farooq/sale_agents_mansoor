'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BookmarkPlus, CheckCircle2, Eye, Plus, Radio, Sparkles, Trash2, XCircle } from 'lucide-react';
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

const DISCOVERY_MODE_OPTIONS = [
  { value: 'INDUSTRY_DISCOVERY', label: 'Industry & market search', description: 'Find companies in the selected industries.' },
  { value: 'SERVICE_OPPORTUNITY', label: 'Service need search', description: 'Find companies likely to need your selected services.' },
  { value: 'GEOGRAPHIC', label: 'Location-focused search', description: 'Prioritize the selected country, province, city, and area.' },
  { value: 'SOURCE_IMPORT', label: 'Imported list search', description: 'Process companies from an uploaded or imported list.' },
  { value: 'CROSS_SELL', label: 'Existing customer cross-sell', description: 'Find another service opportunity in companies you already know.' },
  { value: 'SIMILAR_COMPANY', label: 'Lookalike company search', description: 'Find companies similar to your selected examples.' },
];

function SelectionDropdown({
  label,
  options,
  selected,
  onChange,
  formatOption = (value) => value,
}: {
  label: string;
  options: string[];
  selected: string[];
  onChange: (values: string[]) => void;
  formatOption?: (value: string) => string;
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
        onClick={() => setOpen((current) => !current)}
        className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 text-left text-sm"
      >
        <span className={selected.length === 0 ? 'text-muted-foreground' : 'text-foreground'}>{summary}</span>
        <span className={open ? 'rotate-180 text-muted-foreground transition-transform' : 'text-muted-foreground transition-transform'}>⌄</span>
      </button>
      {open && (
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
  const [selectedModes, setSelectedModes] = useState<string[]>([
    'INDUSTRY_DISCOVERY',
    'SERVICE_OPPORTUNITY',
    'GEOGRAPHIC',
  ]);
  const [country, setCountry] = useState('Pakistan');
  const [selectedProvinces, setSelectedProvinces] = useState<string[]>(['Sindh']);
  const [selectedCities, setSelectedCities] = useState<string[]>(['Karachi']);
  const [selectedAreas, setSelectedAreas] = useState<string[]>(['SITE']);
  const [selectedIndustries, setSelectedIndustries] = useState<string[]>(['Pharmaceuticals']);
  const [selectedServiceCodes, setSelectedServiceCodes] = useState<string[]>([]);
  const [companySize, setCompanySize] = useState('');
  const [selectedBusinessTypes, setSelectedBusinessTypes] = useState<string[]>([]);
  const [enableOsm, setEnableOsm] = useState(false);
  const [enableWikidata, setEnableWikidata] = useState(false);
  const [selectedIcpId, setSelectedIcpId] = useState<string | undefined>(undefined);
  const [saveAsTemplate, setSaveAsTemplate] = useState(true);
  const [maxCompanies, setMaxCompanies] = useState('50');
  const [selectedCampaign, setSelectedCampaign] = useState<CampaignRecord | null>(null);
  const [selectedCampaignIds, setSelectedCampaignIds] = useState<string[]>([]);
  const [campaignDate, setCampaignDate] = useState('ALL');
  const [liveProgress, setLiveProgress] = useState<CampaignProgressSnapshot | null>(null);
  const [matchPreview, setMatchPreview] = useState<IcpMatchPreviewResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [modeDropdownOpen, setModeDropdownOpen] = useState(false);
  const modeDropdownRef = useRef<HTMLDivElement>(null);
  const serviceDefaultsInitializedRef = useRef(false);

  const campaignsQuery = useCampaigns();
  const campaignItems = campaignsQuery.data?.items ?? [];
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
  const mode = selectedModes[0] ?? 'INDUSTRY_DISCOVERY';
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
    const event = socketState.lastEvent;
    const campaignId = selectedCampaign?.id;
    if (!event || !campaignId) return;

    const payload = (event.payload ?? {}) as {
      campaignId?: string;
      summary?: CampaignProgressSnapshot;
    } & CampaignProgressSnapshot;
    const snapshot = event.event === 'campaign:completed' || event.event === 'campaign:failed'
      ? (payload.summary ?? payload)
      : payload;
    setLiveProgress({
      ...snapshot,
      status: event.event === 'campaign:completed'
        ? 'COMPLETED'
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
    if (!serviceDefaultsInitializedRef.current && activeServices.length > 0) {
      serviceDefaultsInitializedRef.current = true;
      setSelectedServiceCodes(activeServices.map((item) => item.code));
    }
  }, [activeServices]);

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

  useEffect(() => {
    if (!modeDropdownOpen) return undefined;

    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!modeDropdownRef.current?.contains(event.target as Node)) setModeDropdownOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setModeDropdownOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [modeDropdownOpen]);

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
    setSelectedModes(icp.discoveryMode ? [icp.discoveryMode] : ['INDUSTRY_DISCOVERY', 'SERVICE_OPPORTUNITY', 'GEOGRAPHIC']);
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
    if (!name.trim()) return;
    setNotice(null);
    createMutation.mutate(
      {
        name: name.trim(),
        mode,
        ...(selectedIcpId ? { icpId: selectedIcpId } : {}),
        config: {
          city,
          country,
          discoveryModes: selectedModes,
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
          maxCompanies: Number(maxCompanies) || 50,
          enableOsm,
          enableWikidata,
          sourceLayers: [
            'A', 'B', 'C', 'E', 'F', 'G',
            ...(enableOsm ? ['J'] : []),
            ...(enableWikidata ? ['L'] : []),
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
                <Label>Discovery approach</Label>
                <div ref={modeDropdownRef} className="relative">
                  <button
                    type="button"
                    aria-expanded={modeDropdownOpen}
                    onClick={() => setModeDropdownOpen((current) => !current)}
                    className="flex min-h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-left text-sm"
                  >
                    <span>{selectedModes.length} approach{selectedModes.length === 1 ? '' : 'es'} selected</span>
                    <span className={modeDropdownOpen ? 'rotate-180 text-muted-foreground transition-transform' : 'text-muted-foreground transition-transform'}>⌄</span>
                  </button>
                  {modeDropdownOpen && (
                    <div className="absolute left-0 right-0 z-20 mt-1 max-h-72 overflow-y-auto rounded-md border bg-background p-2 shadow-lg">
                      <div className="mb-2 flex gap-2">
                        <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setSelectedModes(DISCOVERY_MODE_OPTIONS.map((item) => item.value))}>
                          Select all
                        </Button>
                        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setSelectedModes([])}>
                          Clear
                        </Button>
                      </div>
                      {DISCOVERY_MODE_OPTIONS.map((item) => (
                        <label key={item.value} className="flex items-start gap-2 rounded px-2 py-2 text-xs hover:bg-muted">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={selectedModes.includes(item.value)}
                            onChange={(event) => setSelectedModes((current) =>
                              event.target.checked
                                ? [...current, item.value]
                                : current.filter((value) => value !== item.value),
                            )}
                          />
                          <span><strong>{item.label}</strong><br /><span className="text-muted-foreground">{item.description}</span></span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">Use the focused approaches you need; selecting every approach broadens search and uses more provider quota.</p>
              </div>
              <div className="space-y-1">
                <Label>Services / Products to search</Label>
                <fieldset className="rounded-md border border-input p-2.5" disabled={servicesQuery.isLoading || activeServices.length === 0}>
                  <legend className="sr-only">Services / Products to search</legend>
                  <div className="mb-2 flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setSelectedServiceCodes(activeServices.map((item) => item.code))}>
                      Select all
                    </Button>
                    <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setSelectedServiceCodes([])}>
                      Clear
                    </Button>
                  </div>
                  <div className="grid gap-1.5">
                    {activeServices.map((item) => (
                      <label key={item.id} className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={selectedServiceCodes.includes(item.code)}
                          onChange={(event) => setSelectedServiceCodes((current) =>
                            event.target.checked
                              ? [...current, item.code]
                              : current.filter((code) => code !== item.code),
                          )}
                        />
                        <span>{item.name}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                {selectedServices.length > 0 && (
                  <p className="text-xs text-muted-foreground">{selectedServices.length} service{selectedServices.length === 1 ? '' : 's'} selected. Their signals will be combined for discovery.</p>
                )}
                {activeServices.length === 0 && (
                  <p className="text-xs text-destructive">Add and enable at least one service in Settings → Services.</p>
                )}
              </div>
              <div className="space-y-1">
                <Label>Country / Market</Label>
                <Input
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
                  placeholder="Pakistan, United Arab Emirates"
                />
              </div>
              <div className="space-y-1">
                <Label>Provinces / Regions</Label>
                <fieldset className="max-h-36 space-y-1 overflow-y-auto rounded-md border border-input p-2.5" disabled={provinceOptions.length === 0}>
                  <legend className="sr-only">Provinces / Regions</legend>
                  <div className="mb-1 flex gap-2">
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setSelectedProvinces(provinceOptions)}>
                      All four provinces
                    </Button>
                    <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setSelectedProvinces([])}>
                      Pakistan-wide
                    </Button>
                  </div>
                  {provinceOptions.map((province) => (
                    <label key={province} className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={selectedProvinces.includes(province)}
                        onChange={(event) => setSelectedProvinces((current) =>
                          event.target.checked
                            ? [...current, province]
                            : current.filter((item) => item !== province),
                        )}
                      />
                      <span>{province}</span>
                    </label>
                  ))}
                </fieldset>
                <p className="text-[11px] text-muted-foreground">
                  No province means all of {country || 'the selected country'}; province + city narrows to the selected cities.
                </p>
              </div>
              <div className="space-y-1">
                <Label>City / Geography</Label>
                <fieldset className="max-h-36 space-y-1 overflow-y-auto rounded-md border border-input p-2.5" disabled={cityOptions.length === 0}>
                  <legend className="sr-only">City / Geography</legend>
                  {cityOptions.map((cityName) => (
                    <label key={cityName} className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={selectedCities.includes(cityName)}
                        onChange={(event) => setSelectedCities((current) =>
                          event.target.checked
                            ? [...current, cityName]
                            : current.filter((item) => item !== cityName),
                        )}
                      />
                      <span>{cityName}</span>
                    </label>
                  ))}
                </fieldset>
                {selectedCities.length > 0 && (
                  <p className="text-[11px] text-muted-foreground">Selected: {selectedCities.join(', ')}</p>
                )}
              </div>
              <div className="space-y-1">
                <Label>Specific Areas</Label>
                <fieldset className="max-h-36 space-y-1 overflow-y-auto rounded-md border border-input p-2.5" disabled={areaOptions.length === 0}>
                  <legend className="sr-only">Specific Areas</legend>
                  {areaOptions.map((areaName) => (
                    <label key={areaName} className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={selectedAreas.includes(areaName)}
                        onChange={(event) => setSelectedAreas((current) =>
                          event.target.checked
                            ? [...current, areaName]
                            : current.filter((item) => item !== areaName),
                        )}
                      />
                      <span>{areaName}</span>
                    </label>
                  ))}
                </fieldset>
                {selectedAreas.length > 0 && (
                  <p className="text-[11px] text-muted-foreground">Selected: {selectedAreas.join(', ')}</p>
                )}
              </div>
              <div className="space-y-1">
                <Label>Industry</Label>
                <SelectionDropdown
                  label="industries"
                  options={INDUSTRY_OPTIONS}
                  selected={selectedIndustries}
                  onChange={setSelectedIndustries}
                />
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
                <Label>Company Size <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input value={companySize} onChange={(e) => setCompanySize(e.target.value)} placeholder="Leave blank for future enrichment" />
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
              <fieldset className="space-y-2 rounded-md border border-input p-3 md:col-span-2">
                <legend className="px-1 text-sm font-medium">Free public discovery sources</legend>
                <label className="flex items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={enableOsm}
                    onChange={(event) => setEnableOsm(event.target.checked)}
                  />
                  <span>
                    <strong>OpenStreetMap</strong> — local business records with map/source links; ODbL attribution applies.
                  </span>
                </label>
                <label className="flex items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={enableWikidata}
                    onChange={(event) => setEnableWikidata(event.target.checked)}
                  />
                  <span>
                    <strong>Wikidata</strong> — structured company candidates and official website references under CC0.
                  </span>
                </label>
              </fieldset>
              <div className="md:col-span-4 flex flex-wrap items-center gap-2 pt-1">
                <Button type="submit" disabled={createMutation.isPending || servicesQuery.isLoading || selectedServices.length === 0 || selectedModes.length === 0}>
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

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3">
            <div>
              <p className="text-sm font-semibold">Campaign runs</p>
              <p className="text-xs text-muted-foreground">One compact row per run — open a row for details.</p>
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

          <div className="overflow-hidden rounded-lg border bg-card">
            {visibleCampaigns.map((campaign) => {
              const isSelected = selectedCampaign?.id === campaign.id;
              return (
                <div
                  key={campaign.id}
                  className={`grid gap-3 border-b p-4 last:border-b-0 sm:grid-cols-[28px_minmax(0,1fr)_150px_120px] sm:items-center ${isSelected ? 'bg-primary/5' : 'hover:bg-muted/20'}`}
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
                      <Badge variant="outline" className="shrink-0 text-[10px]">{campaign.status}</Badge>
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
                      <span className={campaign.totalFailed > 0 ? 'text-destructive' : ''}>{campaign.totalFailed} failed</span>
                    </p>
                  </button>
                  <div className="text-xs text-muted-foreground">
                    <div className="mb-1 flex justify-between"><span>Discovered</span><span className="font-medium text-foreground">{campaign.totalDiscovered}</span></div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${getCampaignProgressPercent({ discovered: campaign.totalDiscovered, researched: campaign.totalResearched, qualified: campaign.totalQualified, failed: campaign.totalFailed, total: Number(campaign.config?.maxCompanies || 50), status: campaign.status })}%` }} /></div>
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
            <CardTitle className="text-base">Campaign Progress Drawer</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {selectedCampaign ? (
              <>
                <p className="font-semibold text-sm">{selectedCampaign.name}</p>
                <Badge>{selectedCampaign.status}</Badge>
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
                    const stage = e.stage || 'UNKNOWN';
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
                          {rs.savedLeads} lead{rs.savedLeads !== 1 ? 's' : ''} saved
                          {rs.discovered > 0 && ` from ${rs.discovered} discovered`}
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
                          {rs.saveFailures} records could not be saved to the database.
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
                {(campaignDetailQuery.data?.discoveredCompanies?.length ?? 0) > 0 && (
                  <div className="space-y-1.5">
                    <p className="font-semibold text-[11px] text-muted-foreground uppercase">
                      Qualified Companies ({campaignDetailQuery.data!.discoveredCompanies!.length})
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
