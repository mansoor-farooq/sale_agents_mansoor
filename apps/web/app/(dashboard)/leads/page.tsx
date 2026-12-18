'use client';

import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpDown,
  Check,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  Download,
  Filter,
  Layers,
  Mail,
  MapPin,
  MoreHorizontal,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { useLeads } from '@/hooks/useLeads';
import {
  EMPTY_LEAD_FILTERS,
  LeadFilters,
  type LeadFilterState,
} from '@/components/leads/LeadFilters';
import { LeadEvidenceDrawer } from '@/components/leads/LeadEvidenceDrawer';
import { LeadScoreGauge } from '@/components/leads/LeadScoreGauge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { LeadRecord } from '@/lib/types';

type SavedView = 'all' | 'verified' | 'likely' | 'review';
const EMPTY_LEADS: LeadRecord[] = [];

function serviceLabel(service: string | null | undefined) {
  if (!service) return 'Opportunity not assigned';
  return service.toLowerCase().split('_').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

function getEvidenceTone(lead: LeadRecord) {
  const count = lead._count?.evidence ?? lead.company._count?.evidences ?? 0;
  if (lead.company.quality?.status === 'VERIFIED' || count >= 2) return { label: 'Strong', className: 'bg-emerald-50 text-emerald-700 ring-emerald-200' };
  if (count > 0) return { label: 'Potential', className: 'bg-amber-50 text-amber-700 ring-amber-200' };
  return { label: 'Unknown', className: 'bg-slate-100 text-slate-600 ring-slate-200' };
}

function getContactState(lead: LeadRecord) {
  const hasDm = Boolean(lead.decisionMakers?.length);
  const hasEmail = Boolean(lead.company.mainEmail);
  const hasPhone = Boolean(lead.company.mainPhone);
  if (hasDm) return { label: 'Decision maker ready', tone: 'good' as const, icon: Users };
  if (hasEmail || hasPhone) return { label: 'Verify contact', tone: 'warn' as const, icon: Mail };
  return { label: 'Missing contact', tone: 'bad' as const, icon: CircleAlert };
}

function getNextAction(lead: LeadRecord) {
  if (lead.decisionMakers?.length) return 'Start outreach';
  if (lead.company.mainEmail || lead.company.mainPhone) return 'Verify contact';
  return 'Add evidence';
}

export default function LeadsPage() {
  return <Suspense fallback={<p role="status">Loading leads…</p>}><LeadRoute /></Suspense>;
}

function LeadRoute() {
  const campaignId = useSearchParams().get('campaignId') || undefined;
  return <LeadWorkspace key={campaignId ?? 'general'} campaignId={campaignId} />;
}

function LeadWorkspace({ campaignId }: { campaignId?: string }) {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const [filters, setFilters] = useState<LeadFilterState>(EMPTY_LEAD_FILTERS);
  const [activeView, setActiveView] = useState<SavedView>(campaignId ? 'all' : 'likely');
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [sortBy, setSortBy] = useState<'leadScore' | 'createdAt' | 'companyName'>('leadScore');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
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
    campaignId,
  };

  const leadsQuery = useLeads(queryParams);
  const countsQuery = useQuery({
    queryKey: ['leads', 'status-counts', campaignId ?? null],
    queryFn: () => api.getLeadStatusCounts(campaignId || undefined),
  });
  const tabCounts = countsQuery.data;
  const canManage = user?.role === 'PLATFORM_ADMIN' || user?.role === 'SUPER_ADMIN' || user?.role === 'SALES_MANAGER';
  const servicesQuery = useQuery({
    queryKey: ['settings', 'services'],
    queryFn: api.getServicesSettings,
    enabled: Boolean(canManage),
  });
  const usersQuery = useQuery({ queryKey: ['users', 'assignable'], queryFn: () => api.getUsers(), enabled: Boolean(canManage) });

  const bulkApprove = useMutation({
    mutationFn: (ids: string[]) => api.bulkApproveLeads(ids),
    onSuccess: (res) => {
      setSelectedIds([]);
      setFeedback(`Approved ${res.updated} lead(s).`);
      void qc.invalidateQueries({ queryKey: ['leads'] });
    },
  });
  const bulkAssign = useMutation({
    mutationFn: ({ ids, userId }: { ids: string[]; userId: string }) => api.bulkAssignLeads(ids, userId),
    onSuccess: (res) => {
      setSelectedIds([]);
      setFeedback(`Assigned ${res.updated} lead(s).`);
      void qc.invalidateQueries({ queryKey: ['leads'] });
    },
  });

  const items = leadsQuery.data?.items ?? EMPTY_LEADS;
  const total = leadsQuery.data?.total ?? 0;
  const totalPages = leadsQuery.data?.totalPages ?? 1;
  const selectedLead = items.find((lead) => lead.id === selectedLeadId);
  const summary = useMemo(() => {
    const ready = items.filter((lead) => ['VERIFIED', 'APPROVED', 'ASSIGNED', 'CONTACTED', 'REPLIED', 'QUALIFIED'].includes(lead.status) && Boolean(lead.company.mainEmail || lead.company.mainPhone)).length;
    const review = items.filter((lead) => ['NEEDS_REVIEW', 'DISCOVERED', 'RESEARCHING'].includes(lead.status) || !lead.decisionMakers?.length).length;
    const blocked = items.filter((lead) => lead.status === 'LOST' || lead.company.quality?.status === 'REVIEW_REQUIRED').length;
    return { ready, review, blocked };
  }, [items]);

  function toggleSort(col: 'leadScore' | 'createdAt' | 'companyName') {
    if (sortBy === col) setSortOrder((order) => (order === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortOrder('desc');
    }
  }

  function toggleAll() {
    setSelectedIds(selectedIds.length === items.length ? [] : items.map((lead) => lead.id));
  }

  function setView(view: SavedView) {
    setActiveView(view);
    setPage(1);
    if (view === 'review') setFilters({ ...filters, status: 'NEEDS_REVIEW', verified: false });
    else if (view === 'verified') setFilters({ ...filters, status: '', verified: true });
    else setFilters({ ...filters, status: '', verified: false });
  }

  if (user?.role === 'READ_ONLY') {
    return <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">READ_ONLY users only have access to Dashboard and Analytics.</CardContent></Card>;
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-700"><ShieldCheck className="h-4 w-4" />Evidence-first workspace</div>
          <h1 className="mt-1 text-3xl font-bold tracking-[-0.03em] text-slate-950">Leads</h1>
          <p className="mt-1 text-sm text-slate-500">Qualify, verify, and activate B2B leads without losing the next action.</p>
        </div>
        {canManage && <div className="flex items-center gap-2"><a href={api.getLeadsExportUrl({ ...queryParams, format: 'xlsx' })} target="_blank" rel="noreferrer"><Button variant="outline" size="sm" className="gap-2 border-slate-200 bg-white"><Download className="h-4 w-4" />Export Excel</Button></a><a href={api.getLeadsExportUrl({ ...queryParams, format: 'csv' })} target="_blank" rel="noreferrer"><Button variant="outline" size="sm" className="gap-2 border-slate-200 bg-white"><Download className="h-4 w-4" />Export CSV</Button></a></div>}
      </div>

      {campaignId && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-cyan-100 bg-cyan-50/70 px-4 py-3 text-xs text-cyan-950">
          <span><strong>Campaign view:</strong> showing leads attributed to the selected discovery run.</span>
          <Link href="/leads" className="font-semibold text-cyan-800 hover:underline">Clear filter</Link>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-2xl border border-emerald-100 bg-emerald-50/80 px-5 py-4"><p className="flex items-center gap-2 text-sm font-semibold text-emerald-900"><Check className="h-4 w-4" />Ready for outreach</p><div className="mt-2 flex items-end gap-2"><strong className="text-3xl tracking-tight text-emerald-950">{summary.ready}</strong><span className="mb-1 rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-bold text-emerald-700">this view</span></div></div>
        <div className="rounded-2xl border border-amber-100 bg-amber-50/80 px-5 py-4"><p className="flex items-center gap-2 text-sm font-semibold text-amber-900"><CircleAlert className="h-4 w-4" />Needs review</p><div className="mt-2 flex items-end gap-2"><strong className="text-3xl tracking-tight text-amber-950">{summary.review}</strong><span className="mb-1 rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-bold text-amber-700">this view</span></div></div>
        <div className="rounded-2xl border border-rose-100 bg-rose-50/80 px-5 py-4"><p className="flex items-center gap-2 text-sm font-semibold text-rose-900"><X className="h-4 w-4" />Blocked</p><div className="mt-2 flex items-end gap-2"><strong className="text-3xl tracking-tight text-rose-950">{summary.blocked}</strong><span className="mb-1 rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-bold text-rose-700">this view</span></div></div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200">
        {campaignId && <button type="button" aria-pressed={activeView === 'all'} onClick={() => setView('all')} className={`border-b-2 px-2 py-3 text-sm font-semibold ${activeView === 'all' ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-900'}`}>All campaign leads</button>}
        {([
          ['verified', 'Verified', tabCounts?.verified ?? '–'],
          ['likely', 'Likely valid', tabCounts?.likely ?? '–'],
          ['review', 'Needs review', tabCounts?.needsReview ?? '–'],
        ] as const).map(([value, label, count]) => (
          <button key={value} type="button" onClick={() => setView(value)} className={`flex items-center gap-2 border-b-2 px-2 py-3 text-sm font-semibold ${activeView === value ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-900'}`}><span className={`h-2 w-2 rounded-full ${value === 'verified' ? 'bg-emerald-500' : value === 'likely' ? 'bg-amber-400' : 'bg-rose-500'}`} />{label}<span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">{count}</span></button>
        ))}
        <div className="ml-auto flex items-center gap-2 pb-1"><button type="button" onClick={() => setShowFilters((open) => !open)} className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${showFilters ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}><SlidersHorizontal className="h-4 w-4" />Filters<ChevronDown className={`h-3.5 w-3.5 transition-transform ${showFilters ? 'rotate-180' : ''}`} /></button><button type="button" className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"><Filter className="h-4 w-4" />My queue</button></div>
      </div>

      {showFilters && <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="mb-3 flex items-center justify-between"><p className="text-sm font-bold text-slate-900">Refine this queue</p><button type="button" onClick={() => setShowFilters(false)} aria-label="Close filters" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button></div><LeadFilters filters={filters} services={servicesQuery.data ?? []} onChange={(next) => { setFilters(next); setPage(1); }} onReset={() => { setFilters(EMPTY_LEAD_FILTERS); setPage(1); }} /></div>}

      {feedback && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">{feedback}</div>}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_12px_40px_rgba(15,23,42,0.05)]">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs text-slate-400"><Search className="h-4 w-4" /><input aria-label="Search leads" value={filters.search} onChange={(event) => { setFilters({ ...filters, search: event.target.value }); setPage(1); }} placeholder="Search in leads..." className="w-full bg-transparent text-xs text-slate-700 outline-none placeholder:text-slate-400" /></div>
          {canManage && selectedIds.length > 0 && <><span className="text-xs font-bold text-slate-700">{selectedIds.length} selected</span><Button size="sm" onClick={() => bulkApprove.mutate(selectedIds)} disabled={bulkApprove.isPending} className="gap-1.5"><CheckCheck className="h-3.5 w-3.5" />Approve</Button><select aria-label="Assign selected leads" className="h-9 rounded-md border border-slate-200 bg-white px-2 text-xs" value={assignUserId} onChange={(event) => setAssignUserId(event.target.value)}><option value="">Assign owner...</option>{(usersQuery.data?.items ?? []).filter((u) => u.isActive !== false && (!user?.orgId || u.orgId === user.orgId) && (u.role === 'SALES_REP' || u.role === 'SALES_MANAGER')).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select><Button size="sm" variant="outline" disabled={!assignUserId || bulkAssign.isPending} onClick={() => bulkAssign.mutate({ ids: selectedIds, userId: assignUserId })} className="gap-1.5"><UserPlus className="h-3.5 w-3.5" />Assign</Button></>}
          <button type="button" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="More lead actions"><MoreHorizontal className="h-4 w-4" /></button>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-[980px] w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-bold text-slate-500"><tr>{canManage && <th className="w-10 px-4 py-3"><input type="checkbox" aria-label="Select all leads" checked={items.length > 0 && selectedIds.length === items.length} onChange={toggleAll} className="h-4 w-4 rounded border-slate-300 accent-blue-600" /></th>}<th className="px-3 py-3"><button type="button" onClick={() => toggleSort('companyName')} className="inline-flex items-center gap-1">Company <ArrowUpDown className="h-3 w-3" /></button></th><th className="px-3 py-3">Location</th><th className="px-3 py-3">Opportunity</th><th className="px-3 py-3">Evidence</th><th className="px-3 py-3">Contact confidence</th><th className="px-3 py-3">Decision maker</th><th className="px-3 py-3">Next action</th></tr></thead>
            <tbody>
              {items.map((lead) => {
                const evidenceTone = getEvidenceTone(lead);
                const contact = getContactState(lead);
                const ContactIcon = contact.icon;
                const evidenceCount = lead._count?.evidence ?? lead.company._count?.evidences ?? 0;
                const active = lead.id === selectedLeadId;
                return <tr key={lead.id} tabIndex={0} onClick={() => setSelectedLeadId(lead.id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') setSelectedLeadId(lead.id); }} className={`cursor-pointer border-b border-slate-100 align-middle outline-none transition-colors last:border-0 hover:bg-blue-50/50 focus-visible:bg-blue-50/70 ${active ? 'bg-blue-50/80 ring-1 ring-inset ring-blue-300' : ''}`}>
                  {canManage && <td className="px-4 py-3" onClick={(event) => event.stopPropagation()}><input type="checkbox" aria-label={`Select ${lead.company.name}`} checked={selectedIds.includes(lead.id)} onChange={() => setSelectedIds((current) => current.includes(lead.id) ? current.filter((id) => id !== lead.id) : [...current, lead.id])} className="h-4 w-4 rounded border-slate-300 accent-blue-600" /></td>}
                  <td className="max-w-[260px] px-3 py-3"><Link href={`/leads/${lead.id}`} onClick={(event) => { event.stopPropagation(); setSelectedLeadId(lead.id); }} className="block font-bold leading-4 text-blue-700 hover:underline">{lead.company.name}</Link><p className="mt-1 truncate text-[10px] text-slate-400">{lead.company.domain || lead.company.website || 'Company profile pending'}</p>{lead.campaign?.name && <p className="mt-0.5 truncate text-[10px] font-semibold text-cyan-700" title={`Campaign: ${lead.campaign.name}`}>Campaign: {lead.campaign.name}</p>}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-slate-600"><span className="flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5 text-slate-400" />{lead.company.city || 'Unknown'}</span>{!lead.company.city && lead.company.fullAddress && <span className="mt-1 block max-w-[180px] truncate text-[10px] text-slate-400" title={lead.company.fullAddress}>{lead.company.fullAddress}</span>}{lead.company.area && <span className="mt-1 block text-[10px] text-slate-400">{lead.company.area}</span>}</td>
                  <td className="px-3 py-3"><p className="max-w-[160px] font-semibold text-slate-800">{serviceLabel(lead.primaryService)}</p><p className="mt-1 text-[10px] text-slate-400">{lead.company.industry || 'Industry pending'}</p></td>
                  <td className="px-3 py-3"><div className="flex items-center gap-2"><span className="grid h-7 w-7 place-items-center rounded-lg bg-blue-50 text-blue-700"><Layers className="h-3.5 w-3.5" /></span><div><p className="font-bold text-slate-800">{evidenceCount}</p><span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ring-1 ${evidenceTone.className}`}>{evidenceTone.label}</span></div></div></td>
                  <td className="px-3 py-3"><LeadScoreGauge score={lead.leadScore} category={lead.leadCategory} size="sm" /></td>
                  <td className="max-w-[160px] px-3 py-3"><div className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[10px] font-semibold ${contact.tone === 'good' ? 'bg-emerald-50 text-emerald-700' : contact.tone === 'warn' ? 'bg-amber-50 text-amber-700' : 'bg-rose-50 text-rose-700'}`}><ContactIcon className="h-3 w-3" />{lead.decisionMakers?.[0]?.decisionMaker.fullName || contact.label}</div></td>
                  <td className="px-3 py-3" onClick={(event) => event.stopPropagation()}><button type="button" onClick={() => setSelectedLeadId(lead.id)} className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-bold text-slate-700 shadow-sm hover:border-blue-300 hover:text-blue-700">{getNextAction(lead)}<ChevronDown className="h-3.5 w-3.5 text-slate-400" /></button></td>
                </tr>;
              })}
            </tbody>
          </table>
          {leadsQuery.isLoading && <p className="p-10 text-center text-xs text-slate-500">Loading leads...</p>}
          {leadsQuery.isError && <p role="alert" className="p-10 text-center text-xs text-destructive">Could not load leads. <button type="button" className="underline" onClick={() => void leadsQuery.refetch()}>Retry</button></p>}
          {leadsQuery.isSuccess && items.length === 0 && <p className="p-10 text-center text-xs text-slate-500">No leads match the selected filters.</p>}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/50 px-4 py-3 text-xs text-slate-500"><div className="flex items-center gap-2"><span>Showing {items.length} of {total}</span><select aria-label="Leads per page" className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs" value={limit} onChange={(event) => { setLimit(Number(event.target.value)); setPage(1); }}>{[10, 20, 50].map((size) => <option key={size} value={size}>{size} / page</option>)}</select></div><div className="flex items-center gap-2"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>Previous</Button><span>Page {page} of {totalPages}</span><Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((current) => current + 1)}>Next</Button></div></div>
      </div>

      {selectedLeadId && <LeadEvidenceDrawer leadId={selectedLeadId} fallbackLead={selectedLead} onClose={() => setSelectedLeadId(null)} />}
    </div>
  );
}
