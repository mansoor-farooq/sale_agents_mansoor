'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  Calendar,
  Check,
  CircleAlert,
  ExternalLink,
  FileText,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  UserRound,
  X,
} from 'lucide-react';
import { useLead } from '@/hooks/useLeads';
import type { LeadRecord } from '@/lib/types';
import { Button } from '@/components/ui/button';

function sourceQuality(lead: LeadRecord) {
  const verifiedEvidenceCount = (lead.evidence ?? []).filter((item) => item.isVerified).length;
  const evidenceCount = lead.evidence?.length ?? lead._count?.evidence ?? 0;
  if (lead.company.quality?.status === 'VERIFIED' && verifiedEvidenceCount > 0) {
    return { label: 'Verified', className: 'bg-emerald-50 text-emerald-700 ring-emerald-200' };
  }
  if (evidenceCount > 0) {
    return { label: 'Needs review', className: 'bg-amber-50 text-amber-700 ring-amber-200' };
  }
  return { label: 'Unknown', className: 'bg-slate-100 text-slate-600 ring-slate-200' };
}

export function LeadEvidenceDrawer({
  leadId,
  fallbackLead,
  onClose,
}: {
  leadId: string;
  fallbackLead?: LeadRecord;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'evidence' | 'details' | 'activity' | 'notes'>('evidence');
  const leadQuery = useLead(leadId);
  const lead = leadQuery.data ?? fallbackLead;

  if (!lead) {
    return (
      <aside className="fixed bottom-0 right-0 top-[73px] z-50 flex w-full max-w-[430px] flex-col border-l border-slate-200 bg-white shadow-2xl shadow-slate-900/10">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <span className="text-sm font-semibold text-slate-900">Loading lead</span>
          <button type="button" onClick={onClose} aria-label="Close lead drawer" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
        </div>
        <p className="p-5 text-sm text-slate-500">Loading evidence and company details...</p>
      </aside>
    );
  }

  const quality = sourceQuality(lead);
  const decisionMaker = lead.decisionMakers?.[0]?.decisionMaker;
  const evidence = lead.evidence ?? [];
  const contactConfidence = decisionMaker
    ? decisionMaker.emailStatus === 'VERIFIED' ? 'High' : 'Medium'
    : lead.company.mainEmail || lead.company.mainPhone ? 'Medium' : 'Low';

  return (
    <>
      <button type="button" aria-label="Close lead drawer" onClick={onClose} className="fixed inset-0 top-[73px] z-40 bg-slate-950/10 backdrop-blur-[1px]" />
      <aside className="fixed bottom-0 right-0 top-[73px] z-50 flex w-full max-w-[430px] flex-col border-l border-slate-200 bg-white shadow-2xl shadow-slate-900/10">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 pb-4 pt-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-lg font-bold tracking-tight text-slate-950">{lead.company.name}</h2>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${quality.className}`}>{quality.label}</span>
            </div>
            <p className="mt-1 flex items-center gap-1 text-xs text-slate-500"><MapPin className="h-3.5 w-3.5" />{lead.company.city || 'Location unknown'}{lead.company.industry ? ` · ${lead.company.industry}` : ''}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close lead drawer" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
        </div>

        <div className="grid grid-cols-4 border-b border-slate-200 px-3 pt-2">
          {(['evidence', 'details', 'activity', 'notes'] as const).map((item) => (
            <button key={item} type="button" onClick={() => setTab(item)} className={`border-b-2 px-2 py-2.5 text-xs font-semibold capitalize ${tab === item ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
              {item}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {tab === 'evidence' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] text-slate-500">Contact confidence</p>
                  <p className="mt-1 text-lg font-bold text-slate-950">{contactConfidence}</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] text-slate-500">Evidence records</p>
                  <p className="mt-1 text-lg font-bold text-slate-950">{evidence.length || lead._count?.evidence || 0}</p>
                </div>
              </div>
              <section>
                <div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-bold text-slate-900">Source timeline</h3><span className="text-[11px] text-slate-400">{evidence.length} sources</span></div>
                {evidence.length > 0 ? (
                  <div className="space-y-3 border-l border-slate-200 pl-4">
                    {evidence.map((item) => (
                      <div key={item.id} className="relative">
                        <span className={`absolute -left-[21px] top-1.5 grid h-3 w-3 place-items-center rounded-full ring-4 ring-white ${item.isVerified ? 'bg-emerald-500' : 'bg-amber-400'}`}><Check className="h-2 w-2 text-white" /></span>
                        <div className="flex items-start justify-between gap-3"><p className="text-xs font-semibold leading-4 text-slate-800">{item.signal || 'Supporting evidence'}</p><span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">{item.isVerified ? 'Verified' : 'Review'}</span></div>
                        <p className="mt-1 text-[11px] leading-4 text-slate-500">{item.sourceType || 'Public source'} · {item.dateFound ? new Date(item.dateFound).toLocaleDateString() : 'Date unavailable'}</p>
                        {item.sourceUrl && <a href={item.sourceUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline">Open source <ExternalLink className="h-3 w-3" /></a>}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/60 p-4 text-xs text-amber-800"><CircleAlert className="mb-2 h-4 w-4" />No supporting evidence is attached yet.</div>
                )}
              </section>
            </div>
          )}

          {tab === 'details' && (
            <div className="space-y-5 text-sm">
              <section><h3 className="mb-3 text-sm font-bold text-slate-900">Opportunity</h3><dl className="space-y-2 text-xs"><div className="flex justify-between gap-4"><dt className="text-slate-500">Primary service</dt><dd className="font-semibold text-slate-800">{lead.primaryService || 'Not assigned'}</dd></div><div className="flex justify-between gap-4"><dt className="text-slate-500">Need status</dt><dd className="font-semibold text-slate-800">{(lead.serviceOpportunities?.[0]?.needStatus || lead.serviceOpportunities?.[0]?.need_status || 'Review').toString()}</dd></div><div className="flex justify-between gap-4"><dt className="text-slate-500">Lead score</dt><dd className="font-semibold text-slate-800">{Math.round(lead.leadScore)}</dd></div></dl></section>
              <section><h3 className="mb-3 text-sm font-bold text-slate-900">Contact coverage</h3><div className="space-y-2 text-xs"><p className="flex items-center gap-2 text-slate-700"><Mail className="h-3.5 w-3.5 text-slate-400" />{lead.company.mainEmail || 'No company email'}</p><p className="flex items-center gap-2 text-slate-700"><Phone className="h-3.5 w-3.5 text-slate-400" />{lead.company.mainPhone || 'No company phone'}</p><p className="flex items-center gap-2 text-slate-700"><UserRound className="h-3.5 w-3.5 text-slate-400" />{decisionMaker?.fullName || 'Decision maker missing'}</p></div></section>
            </div>
          )}

          {tab === 'activity' && (
            <div className="space-y-3 text-xs"><p className="flex items-center gap-2 text-slate-700"><Calendar className="h-4 w-4 text-slate-400" />Discovered {new Date(lead.firstDiscoveredAt).toLocaleDateString()}</p><p className="flex items-center gap-2 text-slate-700"><ShieldCheck className="h-4 w-4 text-slate-400" />Last researched {lead.lastResearchedAt ? new Date(lead.lastResearchedAt).toLocaleDateString() : 'Not researched'}</p><p className="flex items-center gap-2 text-slate-700"><FileText className="h-4 w-4 text-slate-400" />Current status {lead.status}</p></div>
          )}

          {tab === 'notes' && <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-500">Notes and call logs are available from the full lead record.</div>}
        </div>

        <div className="border-t border-slate-200 p-4">
          <Link href={`/leads/${lead.id}`} className="block">
            <Button className="h-11 w-full justify-center gap-2 bg-blue-600 text-sm font-semibold hover:bg-blue-700"><ShieldCheck className="h-4 w-4" />Open full lead record</Button>
          </Link>
        </div>
      </aside>
    </>
  );
}
