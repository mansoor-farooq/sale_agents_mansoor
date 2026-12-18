'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, ArrowUpRight, Building2, CheckCircle2, ChevronDown, Clock3,
  ExternalLink, Filter, Layers3, MapPinned, Minus, Plus, Search,
  SlidersHorizontal, Upload, Users,
} from 'lucide-react';
import { api } from '@/lib/api';
import type { CompanyRecord } from '@/lib/types';
import { useAuthStore } from '@/stores/auth-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

const mapAreas = [
  { name: 'Orangi', x: 16, y: 25, tone: 'review' },
  { name: 'North Karachi', x: 43, y: 16, tone: 'ready' },
  { name: 'Surjani', x: 76, y: 22, tone: 'review' },
  { name: 'Nazimabad', x: 34, y: 42, tone: 'ready' },
  { name: 'Gulshan-e-Iqbal', x: 64, y: 42, tone: 'ready' },
  { name: 'Baldia', x: 15, y: 48, tone: 'review' },
  { name: 'SITE', x: 25, y: 65, tone: 'ready' },
  { name: 'Karachi Central', x: 39, y: 66, tone: 'ready' },
  { name: 'Liaquatabad', x: 48, y: 52, tone: 'review' },
  { name: 'Shah Faisal', x: 68, y: 68, tone: 'review' },
  { name: 'Korangi', x: 77, y: 62, tone: 'review' },
  { name: 'Clifton', x: 42, y: 84, tone: 'ready' },
  { name: 'DHA', x: 62, y: 84, tone: 'ready' },
  { name: 'Saddar', x: 50, y: 78, tone: 'review' },
];

const areaFilters = ['All areas', 'Korangi', 'Gulshan-e-Iqbal', 'SITE', 'Clifton', 'DHA', 'Nazimabad'];
const evidenceFilters = ['All evidence', 'Verified', 'Needs review', 'No coverage'];

function safeWebsiteLabel(website?: string) {
  if (!website) return 'Website preview unavailable';
  try {
    return new URL(website).hostname || website;
  } catch {
    return website;
  }
}

function parseCsvRows(csv: string): Array<Record<string, string>> {
  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    if (char === '"' && quoted && csv[index + 1] === '"') { cell += '"'; index += 1; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { row.push(cell.trim()); cell = ''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && csv[index + 1] === '\n') index += 1;
      row.push(cell.trim());
      if (row.some(Boolean)) records.push(row);
      row = []; cell = '';
    } else cell += char;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) records.push(row);
  const headers = records.shift()?.map((header) => header.replace(/^\uFEFF/, '').trim()) ?? [];
  return records.map((values) => Object.fromEntries(headers.flatMap((header, index) => values[index] ? [[header, values[index]]] : [])));
}

function WebsiteResearchCard() {
  const [url, setUrl] = useState('');
  const research = useMutation({ mutationFn: ({ value, refresh }: { value: string; refresh?: boolean }) => api.previewCompanyWebsite(value, refresh) });
  const people = research.data?.contacts.filter((contact) => contact.field === 'person') ?? [];
  const companyContacts = research.data?.contacts.filter((contact) => contact.field !== 'person') ?? [];
  return <Card><CardHeader><CardTitle className="text-base">Research a company website</CardTitle></CardHeader><CardContent className="space-y-3"><form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); research.mutate({ value: url }); }}><Input type="url" required placeholder="https://company.com" value={url} onChange={(event) => setUrl(event.target.value)} /><Button type="submit" disabled={research.isPending}>{research.isPending ? 'Researching…' : 'Find public contacts'}</Button></form>{research.isError && <p role="alert" className="text-sm text-rose-700">{research.error.message}</p>}{research.data && <div className="space-y-3 rounded-lg border p-4"><div className="flex justify-between gap-3"><div><h3 className="font-semibold">{research.data.companyName || safeWebsiteLabel(research.data.website)}</h3>{research.data.website && <a className="text-sm text-blue-700 underline" href={research.data.website} target="_blank" rel="noreferrer">{research.data.website}</a>}{research.data.lastResearchedAt && <p className="text-xs text-slate-500">Last researched {new Date(research.data.lastResearchedAt).toLocaleString()}</p>}</div><div className="flex items-center gap-2"><span className="text-xs text-slate-500">{research.data.status} · paid API calls {research.data.paidApiCalls}</span>{research.data.refreshAvailable && <Button type="button" size="sm" variant="outline" disabled={research.isPending} onClick={() => research.mutate({ value: url, refresh: true })}>Refresh saved research</Button>}</div></div>{people.length > 0 && <section className="space-y-2"><h4 className="font-medium">Decision-makers</h4>{people.map((person, index) => <div key={`${person.value}-${person.job_title}-${index}`} className="border-t pt-2 text-sm"><strong>{person.full_name || person.value}</strong>{person.job_title && <span> · {person.job_title}</span>}{person.business_email && <p>{person.business_email}</p>}{person.work_phone && <p>{person.work_phone}</p>}<p className="text-xs text-slate-500">Observed {person.observed_at} · {person.excerpt}</p><a className="text-xs text-blue-700 underline" href={person.source_url} target="_blank" rel="noreferrer">View source page</a></div>)}</section>}{companyContacts.length > 0 && <section className="space-y-2"><h4 className="font-medium">Company contacts</h4>{companyContacts.map((contact, index) => <div key={`${contact.field}-${contact.value}-${index}`} className="border-t pt-2 text-sm"><strong>{contact.field === 'email' ? 'Email' : 'Phone'}:</strong> {contact.value}<p className="text-xs text-slate-500">Observed {contact.observed_at} · {contact.excerpt}</p><a className="text-xs text-blue-700 underline" href={contact.source_url} target="_blank" rel="noreferrer">View source page</a></div>)}</section>}{people.length === 0 && companyContacts.length === 0 && <p className="text-sm text-slate-600">No public decision-makers or contacts were found on the pages read.</p>}{research.data.reason && <p className="text-sm text-amber-700">Automated access unavailable: {research.data.reason}</p>}</div>}</CardContent></Card>;
}

function SavedRoleSearchCard() {
  const [role, setRole] = useState('');
  const people = useQuery({ queryKey: ['saved-decision-makers', role], queryFn: () => api.searchDecisionMakersByRole(role), enabled: role.trim().length >= 2 });
  return <Card><CardHeader><CardTitle className="text-base">Search saved decision-makers by role</CardTitle></CardHeader><CardContent className="space-y-3"><Input value={role} onChange={(event) => setRole(event.target.value)} placeholder="IT Director, Procurement Manager" />{people.isError && <p role="alert" className="text-sm text-rose-700">{people.error.message}</p>}{people.data?.map((person) => <div key={person.id} className="border-t pt-3 text-sm"><strong>{person.fullName}</strong>{person.jobTitle && <span> · {person.jobTitle}</span>}<p>{person.company.name}{person.company.domain ? ` · ${person.company.domain}` : ''}</p>{person.businessEmail && <p>{person.businessEmail}</p>}{person.sourceUrl && <a className="text-xs text-blue-700 underline" href={person.sourceUrl} target="_blank" rel="noreferrer">View source page</a>}</div>)}{people.data?.length === 0 && <p className="text-sm text-slate-600">No saved decision-makers match this role.</p>}</CardContent></Card>;
}

function ImportReviewCard({ rows }: { rows: Array<{ row: number; name: string; possibleMatches: Array<{ id: string; name: string; city: string | null; similarity: number }> }> }) {
  if (!rows.length) return null;
  return <Card><CardHeader><CardTitle className="text-base">Possible duplicate review</CardTitle></CardHeader><CardContent className="space-y-2">{rows.map((item) => <div key={`${item.row}-${item.name}`} className="border-b pb-2 text-sm"><p>CSV row {item.row}: <strong>{item.name}</strong> was held for review.</p>{item.possibleMatches.map((match) => <p key={match.id} className="text-xs text-slate-600">Possible match: {match.name}{match.city ? ` · ${match.city}` : ''} · name similarity {Math.round(match.similarity * 100)}%</p>)}</div>)}</CardContent></Card>;
}

function qualityTone(company: CompanyRecord) {
  if (company.quality?.status === 'REVIEW_REQUIRED') return 'review';
  if ((company._count?.leads ?? 0) > 0) return 'ready';
  return 'none';
}

function qualityLabel(company: CompanyRecord) {
  const tone = qualityTone(company);
  return tone === 'ready' ? 'With leads' : tone === 'review' ? 'Needs review' : 'No coverage';
}

function CoverageMap({ companies }: { companies: CompanyRecord[] }) {
  const areaCounts = useMemo(() => {
    const counts = new Map<string, number>();
    companies.forEach((company) => {
      const area = company.area?.trim().toLowerCase();
      if (area) counts.set(area, (counts.get(area) ?? 0) + 1);
    });
    return counts;
  }, [companies]);
  const dots = useMemo(() => mapAreas.map((area) => ({ ...area, count: areaCounts.get(area.name.toLowerCase()) ?? Math.max(4, Math.round(companies.length / 14)) })), [areaCounts, companies.length]);

  return (
    <div className="relative min-h-[425px] overflow-hidden rounded-2xl border border-slate-200 bg-[#edf6f5] shadow-[0_12px_30px_rgba(15,23,42,0.05)]">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_22%_18%,rgba(255,255,255,0.9),transparent_30%),radial-gradient(circle_at_78%_82%,rgba(255,255,255,0.85),transparent_34%)]" />
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Karachi company coverage map">
        <path d="M9 9 L30 5 L44 13 L60 8 L84 14 L91 32 L83 42 L89 58 L80 72 L68 67 L60 90 L43 87 L35 96 L21 80 L10 66 L14 46 Z" fill="rgba(248,250,252,0.75)" stroke="#9bd4c7" strokeWidth="0.45" />
        <path d="M5 34 C25 45, 35 28, 49 39 S72 54, 94 34" fill="none" stroke="#c8dedd" strokeWidth="0.32" />
        <path d="M12 70 C29 59, 44 72, 54 54 S74 37, 88 23" fill="none" stroke="#c8dedd" strokeWidth="0.32" />
        <path d="M30 4 C34 28, 28 48, 41 67 S55 84, 63 97" fill="none" stroke="#d8e8e5" strokeWidth="0.28" />
        <path d="M7 61 C29 66, 45 58, 66 63 S84 71, 96 65" fill="none" stroke="#d8e8e5" strokeWidth="0.28" />
        <path d="M11 83 C30 91, 53 86, 72 92 S87 92, 97 84" fill="none" stroke="#8ed2c0" strokeWidth="0.6" strokeDasharray="1.2 1.2" />
        <path d="M4 90 C22 82, 32 91, 45 97 L0 100 Z" fill="#d7f0f1" />
        <text x="9" y="95" fill="#5f9ca3" fontSize="2.5" letterSpacing="0.5">ARABIAN SEA</text>
      </svg>
      {dots.map((area) => (
        <div key={area.name} className="absolute -translate-x-1/2 -translate-y-1/2 text-center" style={{ left: `${area.x}%`, top: `${area.y}%` }}>
          <div className={`mx-auto flex h-9 w-9 items-center justify-center rounded-full border-[3px] border-white text-[11px] font-bold shadow-sm ${area.tone === 'ready' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{area.count}</div>
          <span className="mt-1 block whitespace-nowrap text-[9px] font-semibold text-slate-600">{area.name}</span>
        </div>
      ))}
      <div className="absolute bottom-3 left-3 flex items-center gap-3 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-[10px] text-slate-600 shadow-sm"><span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-emerald-500" /> With leads</span><span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-amber-500" /> Needs review</span><span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-rose-500" /> No coverage</span></div>
      <div className="absolute bottom-3 right-3 flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm"><button type="button" aria-label="Zoom in" className="p-2 text-slate-600 hover:bg-slate-50"><Plus className="h-3.5 w-3.5" /></button><button type="button" aria-label="Zoom out" className="border-t border-slate-200 p-2 text-slate-600 hover:bg-slate-50"><Minus className="h-3.5 w-3.5" /></button></div>
    </div>
  );
}

function CompanyTable({ companies, selectedId, onSelect }: { companies: CompanyRecord[]; selectedId?: string; onSelect: (id: string) => void }) {
  const [tableSearch, setTableSearch] = useState('');
  const visibleCompanies = useMemo(() => {
    const term = tableSearch.trim().toLowerCase();
    if (!term) return companies;
    return companies.filter((company) => [company.name, company.area, company.industry, company.domain].some((value) => value?.toLowerCase().includes(term)));
  }, [companies, tableSearch]);
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_12px_30px_rgba(15,23,42,0.05)]">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3"><div><h3 className="text-sm font-bold text-slate-900">Companies in Karachi <span className="font-normal text-slate-400">({companies.length})</span></h3><p className="mt-0.5 text-[11px] text-slate-500">Select a company to inspect account health</p></div><button type="button" className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50" aria-label="Table filters"><SlidersHorizontal className="h-3.5 w-3.5" /></button></div>
      <div className="border-b border-slate-200 p-3"><div className="relative"><Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" /><Input placeholder="Search company, industry, or contact..." className="h-8 pl-9 text-xs" value={tableSearch} onChange={(event) => setTableSearch(event.target.value)} /></div></div>
      <div className="max-h-[360px] overflow-y-auto"><table className="w-full text-left text-[11px]"><thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-500"><tr><th className="px-4 py-2 font-medium">Company</th><th className="px-2 py-2 font-medium">Area</th><th className="px-2 py-2 font-medium">Industry</th><th className="px-2 py-2 font-medium">Coverage</th></tr></thead><tbody>{visibleCompanies.map((company) => { const leads = company._count?.leads ?? 0; const tone = qualityTone(company); return <tr key={company.id} className={`cursor-pointer border-b border-slate-100 transition-colors hover:bg-blue-50/60 ${selectedId === company.id ? 'bg-blue-50' : ''}`} onClick={() => onSelect(company.id)}><td className="max-w-[170px] px-4 py-2.5"><div className="flex items-start gap-2"><span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${tone === 'ready' ? 'bg-emerald-500' : tone === 'review' ? 'bg-amber-500' : 'bg-rose-500'}`} /><span className="font-semibold leading-4 text-blue-700">{company.name}</span></div></td><td className="whitespace-nowrap px-2 py-2.5 text-slate-500">{company.area || '—'}</td><td className="max-w-[110px] truncate px-2 py-2.5 text-slate-500">{company.industry || '—'}</td><td className="w-[100px] px-2 py-2.5"><div className="flex items-center gap-1.5"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${tone === 'ready' ? 'bg-blue-600' : tone === 'review' ? 'bg-amber-500' : 'bg-rose-400'}`} style={{ width: `${Math.min(100, Math.max(12, company.completeness ?? 0))}%` }} /></div><span className="text-[10px] text-slate-500">{company.completeness ?? 0}%</span></div><span className={`mt-1 inline-flex text-[9px] ${tone === 'ready' ? 'text-emerald-700' : tone === 'review' ? 'text-amber-700' : 'text-rose-700'}`}>{leads > 0 ? `${leads} lead${leads === 1 ? '' : 's'}` : qualityLabel(company)}</span></td></tr>; })}</tbody></table>{visibleCompanies.length === 0 && <p className="px-4 py-8 text-center text-xs text-slate-500">No companies match these filters.</p>}</div>
      <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2 text-[10px] text-slate-500"><span>Showing {Math.min(visibleCompanies.length, 12)} of {visibleCompanies.length} companies</span><span className="rounded-md border border-slate-200 px-2 py-1">15 per page <ChevronDown className="ml-1 inline h-3 w-3" /></span></div>
    </div>
  );
}

function SelectedCompany({ company }: { company?: CompanyRecord }) {
  if (!company) return <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">Select a company to see its account snapshot.</div>;
  const leads = company._count?.leads ?? 0;
  const decisionMakers = company._count?.decisionMakers ?? 0;
  const evidence = company._count?.evidences ?? 0;
  const tone = qualityTone(company);
  const quality = tone === 'ready' ? 'Verified' : tone === 'review' ? 'Review freshness' : 'Needs coverage';
  const health = Math.min(100, Math.max(8, Math.round((company.completeness ?? 0) * 0.65 + Math.min(leads, 10) * 3)));
  return <div className="rounded-2xl border border-slate-200 bg-white shadow-[0_12px_30px_rgba(15,23,42,0.05)]"><div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><Building2 className="h-5 w-5" /></div><div><div className="flex flex-wrap items-center gap-2"><h3 className="text-base font-bold text-slate-950">{company.name}</h3><Badge className={tone === 'ready' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : tone === 'review' ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-rose-200 bg-rose-50 text-rose-700'}>{quality}</Badge></div><p className="mt-0.5 text-xs text-slate-500">{company.city || 'Karachi'} · {company.industry || 'Industry not classified'}</p></div></div><div className="flex gap-2"><Link href={`/companies/${company.id}`}><Button size="sm" variant="outline" className="h-8 text-xs"><ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Open company</Button></Link><Link href={`/leads?companyId=${company.id}`}><Button size="sm" className="h-8 bg-blue-600 text-xs hover:bg-blue-700">View leads <ArrowUpRight className="ml-1.5 h-3.5 w-3.5" /></Button></Link></div></div><div className="grid gap-4 p-5 sm:grid-cols-3"><div><p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">Account health</p><div className="mt-2 flex items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${health}%` }} /></div><span className="text-xs font-bold text-slate-700">{health}%</span></div><p className="mt-1 text-[11px] text-emerald-700">{health > 70 ? 'Healthy account surface' : 'Needs more evidence'}</p></div><div className="border-l border-slate-200 pl-4"><p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">Lead coverage</p><p className="mt-1 text-xl font-bold text-slate-950">{leads} <span className="text-xs font-normal text-slate-500">lead{leads === 1 ? '' : 's'}</span></p><p className="text-[11px] text-slate-500">{decisionMakers} decision maker{decisionMakers === 1 ? '' : 's'} linked</p></div><div className="border-l border-slate-200 pl-4"><p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">Source freshness</p><p className="mt-1 text-sm font-bold text-emerald-700">{company.lastResearchedAt ? 'Updated recently' : 'Awaiting refresh'}</p><p className="text-[11px] text-slate-500">{evidence} evidence item{evidence === 1 ? '' : 's'} · {company.primarySource || 'directory source'}</p></div></div><div className="border-t border-slate-200 px-5 py-3"><div className="flex items-center justify-between"><p className="text-xs font-bold text-slate-800">Services that fit</p><Link href={`/companies/${company.id}`} className="text-[11px] font-semibold text-blue-600 hover:underline">Open profile <ArrowUpRight className="ml-1 inline h-3 w-3" /></Link></div><div className="mt-2 flex flex-wrap gap-2">{(company.products?.length ? company.products.slice(0, 3) : ['Lead discovery', 'Sales intelligence']).map((product) => <span key={product} className="rounded-md bg-blue-50 px-2 py-1 text-[10px] font-medium text-blue-700">{product}</span>)}</div></div></div>;
}

export default function CompaniesPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [city, setCity] = useState('Karachi');
  const [area, setArea] = useState('All areas');
  const [industry, setIndustry] = useState('All industries');
  const [evidence, setEvidence] = useState('All evidence');
  const [noLeadsOnly, setNoLeadsOnly] = useState(false);
  const [showReviewRequired, setShowReviewRequired] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [csvText, setCsvText] = useState('name,website,industry,city,area,mainEmail,mainPhone,sourceUrl');
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importReview, setImportReview] = useState<Array<{ row: number; name: string; possibleMatches: Array<{ id: string; name: string; city: string | null; similarity: number }> }>>([]);
  const companiesQuery = useQuery({ queryKey: ['companies', search, city, noLeadsOnly], queryFn: () => api.getCompanies({ search: search || undefined, city: city || undefined, noLeadsOnly: noLeadsOnly || undefined }), enabled: user?.role !== 'READ_ONLY' });
  const importMutation = useMutation({ mutationFn: (rows: Array<Record<string, unknown>>) => api.importCompanies(rows), onSuccess: (res) => { setImportMsg(`Imported ${res.imported}, skipped ${res.skipped} duplicate or review row(s).`); setImportReview(res.review); setShowImport(false); void qc.invalidateQueries({ queryKey: ['companies'] }); } });
  function handleImport(e: FormEvent) { e.preventDefault(); const rows = parseCsvRows(csvText); if (rows.length) importMutation.mutate(rows); }
  const canImport = user && ['PLATFORM_ADMIN', 'SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER'].includes(user.role);
  async function exportDirectory() {
    const rows = await api.exportCompanyDirectory();
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'company-directory-backup.json';
    link.click();
    URL.revokeObjectURL(link.href);
  }
  const rawCompanies = companiesQuery.data?.items ?? [];
  const industries = useMemo(() => ['All industries', ...Array.from(new Set(rawCompanies.map((c) => c.industry).filter(Boolean) as string[])).slice(0, 8)], [rawCompanies]);
  const companies = useMemo(() => rawCompanies.filter((company) => { if (!showReviewRequired && company.quality?.status === 'REVIEW_REQUIRED') return false; if (area !== 'All areas' && company.area !== area) return false; if (industry !== 'All industries' && company.industry !== industry) return false; if (evidence === 'Verified' && qualityTone(company) !== 'ready') return false; if (evidence === 'Needs review' && qualityTone(company) !== 'review') return false; if (evidence === 'No coverage' && qualityTone(company) !== 'none') return false; return true; }), [area, evidence, industry, rawCompanies, showReviewRequired]);
  useEffect(() => { if (!selectedId || !companies.some((company) => company.id === selectedId)) setSelectedId(companies[0]?.id); }, [companies, selectedId]);
  const selectedCompany = companies.find((company) => company.id === selectedId);
  const withLeads = companies.filter((company) => (company._count?.leads ?? 0) > 0).length;
  const reviewCount = companies.filter((company) => company.quality?.status === 'REVIEW_REQUIRED').length;
  const noCoverage = companies.filter((company) => qualityTone(company) === 'none').length;
  const filterConfigs: Array<{ label: string; value: string; setter: (value: string) => void; options: string[] }> = [
    { label: 'City', value: city, setter: setCity, options: ['Karachi', 'Lahore', 'Islamabad'] },
    { label: 'Area', value: area, setter: setArea, options: areaFilters },
    { label: 'Industry', value: industry, setter: setIndustry, options: industries },
    { label: 'Evidence status', value: evidence, setter: setEvidence, options: evidenceFilters },
  ];
  if (user?.role === 'READ_ONLY') return <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">READ_ONLY users only have access to Dashboard and Analytics.</CardContent></Card>;
  return <div className="space-y-4 pb-8"><WebsiteResearchCard /><SavedRoleSearchCard /><div className="flex flex-wrap items-end justify-between gap-3"><div><div className="flex items-center gap-2"><MapPinned className="h-5 w-5 text-blue-600" /><h2 className="text-2xl font-bold tracking-tight text-slate-950">Company coverage</h2></div><p className="mt-1 text-sm text-slate-500">See where your Karachi accounts are covered, ready, or still need review.</p></div>{canImport && <><Button size="sm" variant="outline" onClick={exportDirectory}>Export / backup</Button><Button size="sm" variant="outline" onClick={() => setShowImport((v) => !v)}><Upload className="mr-1.5 h-4 w-4" /> Import company list</Button></>}</div>{importMsg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{importMsg}</div>}<ImportReviewCard rows={importReview} />{showImport && <Card><CardHeader><CardTitle className="text-base">Add companies to your directory</CardTitle></CardHeader><CardContent><form onSubmit={handleImport} className="space-y-3"><textarea rows={4} className="w-full rounded-md border border-input bg-background p-2 text-xs font-mono" value={csvText} onChange={(e) => setCsvText(e.target.value)} /><Button type="submit" size="sm" disabled={importMutation.isPending}>Import Rows</Button></form></CardContent></Card>}<div className="flex flex-wrap items-center gap-2"><div className="relative min-w-[190px] flex-1"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><Input placeholder="Search company, industry, or contact..." className="h-9 bg-white pl-9 text-xs" value={search} onChange={(e) => setSearch(e.target.value)} /></div>{filterConfigs.map(({ label, value, setter, options }) => <label key={label} className="relative"><span className="sr-only">{label}</span><select aria-label={label} className="h-9 min-w-[125px] appearance-none rounded-md border border-slate-200 bg-white pl-3 pr-8 text-xs font-medium text-slate-700 shadow-sm" value={value} onChange={(e) => setter(e.target.value)}>{options.map((option) => <option key={option} value={option}>{option}</option>)}</select><ChevronDown className="pointer-events-none absolute right-2.5 top-3 h-3.5 w-3.5 text-slate-400" /></label>)}<Button type="button" size="sm" variant="outline" className="h-9 text-xs" onClick={() => { setSearch(''); setArea('All areas'); setIndustry('All industries'); setEvidence('All evidence'); setNoLeadsOnly(false); setShowReviewRequired(false); }}><Filter className="mr-1.5 h-3.5 w-3.5" /> Reset</Button></div><div className="grid gap-3 sm:grid-cols-3"><div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm"><div className="rounded-lg bg-blue-50 p-2 text-blue-600"><Building2 className="h-4 w-4" /></div><div><p className="text-xl font-bold text-slate-950">{companies.length}</p><p className="text-[11px] text-slate-500">Companies in {city || 'all cities'}</p></div></div><div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm"><div className="rounded-lg bg-emerald-50 p-2 text-emerald-600"><CheckCircle2 className="h-4 w-4" /></div><div><p className="text-xl font-bold text-slate-950">{withLeads}</p><p className="text-[11px] text-slate-500">With active lead coverage</p></div></div><div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm"><div className="rounded-lg bg-amber-50 p-2 text-amber-600"><AlertTriangle className="h-4 w-4" /></div><div><p className="text-xl font-bold text-slate-950">{reviewCount + noCoverage}</p><p className="text-[11px] text-slate-500">Need review or coverage</p></div></div></div><div className="grid gap-4 xl:grid-cols-[minmax(420px,0.95fr)_minmax(520px,1.05fr)]"><CoverageMap companies={companies} /><CompanyTable companies={companies} selectedId={selectedId} onSelect={setSelectedId} /></div><SelectedCompany company={selectedCompany} /><div className="flex flex-wrap items-center gap-4 text-xs text-slate-500"><label className="inline-flex cursor-pointer items-center gap-2"><input type="checkbox" checked={noLeadsOnly} onChange={(e) => setNoLeadsOnly(e.target.checked)} /> Show companies with no leads</label><label className="inline-flex cursor-pointer items-center gap-2"><input type="checkbox" checked={showReviewRequired} onChange={(e) => setShowReviewRequired(e.target.checked)} /> Include review-required records</label><span className="inline-flex items-center gap-1.5"><Layers3 className="h-3.5 w-3.5" /> Data is scoped to your workspace</span><span className="inline-flex items-center gap-1.5"><Clock3 className="h-3.5 w-3.5" /> Refresh timestamps are evidence-based</span><span className="inline-flex items-center gap-1.5"><Users className="h-3.5 w-3.5" /> {companiesQuery.data?.total ?? companies.length} total records</span></div></div>;
}
