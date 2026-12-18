'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle, Globe, RefreshCw, UserPlus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { useLead, useLeadEnrichmentStatus, useUpdateLeadStatus } from '@/hooks/useLeads';
import { LeadScoreGauge } from '@/components/leads/LeadScoreGauge';
import { DecisionMakerCard } from '@/components/leads/DecisionMakerCard';
import { EvidenceCard } from '@/components/leads/EvidenceCard';
import { SalesIntelBox } from '@/components/leads/SalesIntelBox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

const TABS = [
  { id: 'overview', label: 'Company Overview' },
  { id: 'opportunities', label: 'Service Opportunities' },
  { id: 'dms', label: 'Decision Makers' },
  { id: 'intel', label: 'Sales Intelligence' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'activity', label: 'Activity' },
] as const;

const STATUSES = [
  'DISCOVERED',
  'RESEARCHING',
  'QUALIFIED',
  'NEEDS_REVIEW',
  'VERIFIED',
  'APPROVED',
  'ASSIGNED',
  'CONTACTED',
  'REPLIED',
  'INTERESTED',
  'MEETING_SCHEDULED',
  'PROPOSAL_SENT',
  'NEGOTIATION',
  'WON',
  'LOST',
  'FOLLOW_UP',
];

export default function LeadDetailPage() {
  const params = useParams<{ id: string }>();
  const leadId = params.id;
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();

  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('overview');
  const [expandedOpp, setExpandedOpp] = useState<string | null>(null);
  const [assignToId, setAssignToId] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteType, setNoteType] = useState('CALL_LOG');
  const [followUpDate, setFollowUpDate] = useState('');

  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const leadQuery = useLead(leadId);
  const canEnrich = user?.role === 'SUPER_ADMIN' || user?.role === 'SALES_MANAGER' ||
    (user?.role === 'SALES_REP' && leadQuery.data?.assignedToId === user.id);
  const enrichmentStatusQuery = useLeadEnrichmentStatus(leadId, canEnrich);
  const explanationQuery = useQuery({
    queryKey: ['lead', leadId, 'explanation'],
    queryFn: () => api.getLeadExplanation(leadId),
    enabled: Boolean(leadId),
  });
  const auditQuery = useQuery({
    queryKey: ['lead', leadId, 'audit'],
    queryFn: () => api.getLeadAudit(leadId),
    enabled: Boolean(leadId && isSuperAdmin),
  });

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'SALES_MANAGER';
  const canEditStatus = canManage || user?.role === 'SALES_REP';

  const usersQuery = useQuery({
    queryKey: ['users', 'assignable'],
    queryFn: () => api.getUsers(),
    enabled: Boolean(canManage),
  });

  const statusMutation = useUpdateLeadStatus();
  const enrichMutation = useMutation({
    mutationFn: () => api.startLeadEnrichment(leadId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['lead', leadId, 'enrichment-status'] }),
  });
  const completedEnrichmentTask = ['COMPLETED', 'PARTIAL'].includes(enrichmentStatusQuery.data?.status ?? '')
    ? enrichmentStatusQuery.data?.taskId
    : undefined;
  useEffect(() => {
    if (completedEnrichmentTask) {
      void qc.invalidateQueries({ queryKey: ['lead', leadId] });
    }
  }, [completedEnrichmentTask, leadId, qc]);

  const approveMutation = useMutation({
    mutationFn: () => api.approveLead(leadId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['lead', leadId] }),
  });

  const assignMutation = useMutation({
    mutationFn: (userId: string) => api.assignLead(leadId, userId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['lead', leadId] }),
  });

  const noteMutation = useMutation({
    mutationFn: () => api.addLeadNote(leadId, noteContent, noteType),
    onSuccess: () => {
      setNoteContent('');
      void qc.invalidateQueries({ queryKey: ['lead', leadId] });
      void qc.invalidateQueries({ queryKey: ['lead', leadId, 'audit'] });
    },
  });

  const verifyDmMutation = useMutation({
    mutationFn: (dmId: string) =>
      api.verifyDecisionMaker(dmId, { personStatus: 'VERIFIED' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['lead', leadId] }),
  });

  const deleteEvMutation = useMutation({
    mutationFn: (evId: string) => api.deleteEvidence(evId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['lead', leadId] }),
  });

  if (leadQuery.isLoading) {
    return <p className="text-sm text-muted-foreground">Loading lead details...</p>;
  }

  if (leadQuery.isError || !leadQuery.data) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-destructive">
          Unable to load lead or access denied for your role.
        </CardContent>
      </Card>
    );
  }

  const lead = leadQuery.data;
  const contactResearch = lead?.scoringBreakdown?._contactResearch as
    | { status?: string; reason?: string }
    | undefined;
  const c = lead.company;

  function handleNoteSubmit(e: FormEvent) {
    e.preventDefault();
    if (!noteContent.trim()) return;
    noteMutation.mutate();
  }

  return (
    <div className="space-y-6">
      <Link
        href="/leads"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Back to Leads
      </Link>

      <Card>
        <CardContent className="p-6 flex flex-wrap items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-2xl font-bold">{c.name}</h2>
              {c.city && <Badge variant="secondary">{c.city}</Badge>}
              {c.industry && <Badge variant="outline">{c.industry}</Badge>}
              {c.companySize && <Badge variant="outline">{c.companySize} staff</Badge>}
            </div>
            <p className="text-xs text-muted-foreground">
              Primary Service:{' '}
              <span className="font-semibold text-foreground">
                {lead.primaryService || 'N/A'}
              </span>{' '}
              • Assigned To:{' '}
              <span className="font-semibold text-foreground">
                {lead.assignedTo?.name || 'Unassigned'}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <LeadScoreGauge
              score={lead.leadScore}
              category={lead.leadCategory}
              size="lg"
            />

            {canEnrich && <div className="space-y-1 text-right">
              <Button
                size="sm"
                variant="outline"
                disabled={enrichMutation.isPending || enrichmentStatusQuery.data?.status === 'QUEUED' || enrichmentStatusQuery.data?.status === 'RUNNING'}
                onClick={() => enrichMutation.mutate()}
              >
                <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${enrichmentStatusQuery.data?.status === 'RUNNING' ? 'animate-spin' : ''}`} />
                {enrichmentStatusQuery.data?.status === 'QUEUED' || enrichmentStatusQuery.data?.status === 'RUNNING' ? 'Enriching…' : 'Refresh / Enrich'}
              </Button>
              {(enrichmentStatusQuery.data?.status === 'COMPLETED' || enrichmentStatusQuery.data?.status === 'PARTIAL') && (
                <p className="text-[11px] text-muted-foreground">
                  {enrichmentStatusQuery.data.emailsFound ?? 0} public email(s), {enrichmentStatusQuery.data.decisionMakersFound ?? 0} decision maker(s); free-only.
                  {enrichmentStatusQuery.data.status === 'PARTIAL' ? ` ${enrichmentStatusQuery.data.crawlNotReadCount ?? 0} page(s) could not be read.` : ''}
                  {(enrichmentStatusQuery.data.crawlNotFoundCount ?? 0) > 0 ? ` ${enrichmentStatusQuery.data.crawlNotFoundCount} expected page(s) do not exist on the site (404).` : ''}
                  {(enrichmentStatusQuery.data.crawlDocumentsNotParsedCount ?? 0) > 0 ? ` ${enrichmentStatusQuery.data.crawlDocumentsNotParsedCount} linked document(s) (e.g. PDF) were not opened.` : ''}
                </p>
              )}
              {(enrichMutation.isError || enrichmentStatusQuery.data?.status === 'FAILED' || enrichmentStatusQuery.isError) && (
                <p role="alert" className="text-[11px] text-destructive">
                  {enrichmentStatusQuery.data?.status === 'FAILED'
                    ? enrichmentStatusQuery.data.error || 'Free enrichment failed.'
                    : enrichMutation.error instanceof Error
                      ? enrichMutation.error.message
                      : enrichmentStatusQuery.error instanceof Error
                        ? enrichmentStatusQuery.error.message
                        : 'Enrichment status unavailable.'}
                </p>
              )}
            </div>}

            <div className="flex flex-wrap items-center gap-2">
              <select
                disabled={!canEditStatus}
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs font-medium"
                value={lead.status}
                onChange={(e) =>
                  statusMutation.mutate({ id: lead.id, status: e.target.value })
                }
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              <Input
                type="date"
                aria-label="Next follow-up date"
                className="h-9 w-auto text-xs"
                value={followUpDate || lead.nextFollowUpAt?.slice(0, 10) || ''}
                onChange={(event) => setFollowUpDate(event.target.value)}
                disabled={!canEditStatus}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!canEditStatus || !followUpDate || statusMutation.isPending}
                onClick={() => statusMutation.mutate({
                  id: lead.id,
                  status: lead.status,
                  nextFollowUpAt: new Date(`${followUpDate}T12:00:00`).toISOString(),
                  note: `Follow-up scheduled for ${followUpDate}`,
                })}
              >
                Save follow-up
              </Button>

              {canManage && lead.status !== 'APPROVED' && (
                <Button
                  size="sm"
                  onClick={() => approveMutation.mutate()}
                  disabled={approveMutation.isPending}
                >
                  <CheckCircle className="mr-1.5 h-3.5 w-3.5" /> Approve
                </Button>
              )}

              {canManage && (
                <div className="flex items-center gap-1.5">
                  <select
                    className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                    value={assignToId}
                    onChange={(e) => setAssignToId(e.target.value)}
                  >
                    <option value="">Assign rep...</option>
                    {(usersQuery.data?.items ?? [])
                      .filter(
                        (u) =>
                          u.isActive !== false &&
                          (!user?.orgId || u.orgId === user.orgId) &&
                          (u.role === 'SALES_REP' || u.role === 'SALES_MANAGER'),
                      )
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                  </select>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!assignToId || assignMutation.isPending}
                    onClick={() => assignMutation.mutate(assignToId)}
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {explanationQuery.data && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Explainable Qualification & Evidence Factors</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-4 text-xs">
            {explanationQuery.data.factors.map((f) => (
              <div key={f.factor} className="rounded border p-2.5 space-y-1">
                <div className="flex items-center justify-between font-semibold">
                  <span>{f.factor}</span>
                  <Badge variant="outline">{Math.round(f.score)}%</Badge>
                </div>
                <p className="text-muted-foreground">{f.detail}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap gap-2 border-b pb-2">
        {TABS.map((t) => (
          <Button
            key={t.id}
            size="sm"
            variant={tab === t.id ? 'default' : 'ghost'}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </Button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid gap-4 md:grid-cols-2">
          {contactResearch && (
            <Card className="md:col-span-2">
              <CardHeader className="pb-2"><CardTitle className="text-base">Website contact research</CardTitle></CardHeader>
              <CardContent className="text-sm">
                <p>{contactResearch.status?.replaceAll('_', ' ') || 'Status unavailable'}</p>
                <p className="mt-1 text-xs text-muted-foreground">{contactResearch.reason?.replaceAll('_', ' ') || 'No detail recorded'}</p>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Company Profile</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p><span className="text-muted-foreground">Type:</span> {c.businessType || 'N/A'}</p>
              <p><span className="text-muted-foreground">Location:</span> {[c.area, c.city, c.province, c.country].filter(Boolean).join(', ')}</p>
              <p><span className="text-muted-foreground">Address:</span> {c.fullAddress || 'NOT FOUND'}</p>
              <p>
                <span className="text-muted-foreground">Main Phone:</span> {c.mainPhone || 'NOT FOUND'}
                {enrichmentStatusQuery.data?.phoneSourceUrl && <> · <a className="text-primary underline" href={enrichmentStatusQuery.data.phoneSourceUrl} target="_blank" rel="noreferrer">source</a></>}
              </p>
              <p>
                <span className="text-muted-foreground">Main Email:</span> {c.mainEmail || 'NOT FOUND'}
                {enrichmentStatusQuery.data?.emailSourceUrl && <> · <a className="text-primary underline" href={enrichmentStatusQuery.data.emailSourceUrl} target="_blank" rel="noreferrer">source</a></>}
              </p>
              <p><span className="text-muted-foreground">NTN / FBR:</span> {c.ntn || 'N/A'} ({c.fbr_status || 'Unchecked'})</p>
              <p><span className="text-muted-foreground">Existing Tech:</span> {[c.existingERP, c.existingPOS, c.existingEcommerce].filter(Boolean).join(', ') || 'None detected'}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Digital Presence & Signals</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex flex-wrap gap-2">
                {c.website && (
                  <a href={c.website} target="_blank" rel="noreferrer">
                    <Button size="sm" variant="outline" className="gap-1.5">
                      <Globe className="h-3.5 w-3.5" /> Website
                    </Button>
                  </a>
                )}
                {c.facebookUrl && (
                  <a href={c.facebookUrl} target="_blank" rel="noreferrer">
                    <Button size="sm" variant="outline">Facebook</Button>
                  </a>
                )}
                {c.instagramUrl && (
                  <a href={c.instagramUrl} target="_blank" rel="noreferrer">
                    <Button size="sm" variant="outline">Instagram</Button>
                  </a>
                )}
                {c.linkedinUrl && (
                  <a href={c.linkedinUrl} target="_blank" rel="noreferrer">
                    <Button size="sm" variant="outline">LinkedIn</Button>
                  </a>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5 pt-2">
                {c.isSalesTaxRegistered && <Badge>Sales Tax Registered</Badge>}
                {c.hasWarehouse && <Badge variant="secondary">Warehouse ({c.warehouseCount ?? 1})</Badge>}
                {c.hasFieldSalesTeam && <Badge variant="secondary">Field Sales Team</Badge>}
                {c.hasDistributorNetwork && <Badge variant="secondary">Distributor Network</Badge>}
                {c.hasMultipleBranches && <Badge variant="secondary">Multi-Branch ({c.branchCount ?? '2+'})</Badge>}
                {c.hasWhatsappBusiness && <Badge variant="secondary">WhatsApp Business</Badge>}
              </div>

              {c.techStackSignals?.length > 0 && (
                <p className="text-xs text-muted-foreground pt-1">
                  Tech signals: {c.techStackSignals.join(', ')}
                </p>
              )}
            </CardContent>
          </Card>

          <Card className="md:col-span-2">
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle className="text-base">Campaign attribution</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">The discovery run that currently owns this lead.</p>
              </div>
              <Link href="/campaigns" className="text-xs font-medium text-primary hover:underline">Open campaigns</Link>
            </CardHeader>
            <CardContent>
              {lead.campaign ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-slate-50 px-3 py-2.5">
                  <div>
                    <Link href={`/campaigns?campaignId=${lead.campaign.id}`} className="text-sm font-semibold text-foreground hover:text-primary hover:underline">
                      {lead.campaign.name}
                    </Link>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">1 campaign linked · {lead.campaign.mode?.replaceAll('_', ' ') ?? 'Discovery run'}</p>
                  </div>
                  <Badge variant="outline">{lead.campaign.status}</Badge>
                </div>
              ) : (
                <div className="rounded-lg border border-dashed px-3 py-3 text-xs text-muted-foreground">
                  No campaign attribution is stored for this lead yet.
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'opportunities' && (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/40">
                <tr>
                  <th className="p-3 font-medium">Service</th>
                  <th className="p-3 font-medium">Need Status</th>
                  <th className="p-3 font-medium">Confidence</th>
                  <th className="p-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody>
                {(lead.serviceOpportunities ?? []).map((opp) => {
                  const status = opp.needStatus || opp.need_status || 'UNKNOWN';
                  const pct = opp.confidence <= 1 ? Math.round(opp.confidence * 100) : Math.round(opp.confidence);
                  const isOpen = expandedOpp === opp.service;
                  const oppPitch = opp.recommendedPitch || opp.recommended_pitch || null;
                  const displayPitch = oppPitch || lead.recommendedOpeningPitch || null;
                  const pitchLabel = oppPitch ? 'Pitch' : 'Opening Pitch';
                  const dmRoles = opp.dm_roles && opp.dm_roles.length > 0
                    ? opp.dm_roles.join(', ')
                    : opp.recommendedDMRole || null;
                  const contactTarget = lead.whoToContact || dmRoles;
                  const signalTypes = opp.supporting_signal_types ?? [];
                  const oppUrls = Array.from(
                    new Set([...(opp.evidence_urls ?? []), ...(opp.sourceUrls ?? [])].filter(Boolean)),
                  );
                  const matchingLeadEvidence = (lead.evidence ?? []).filter(
                    (ev) =>
                      ev.service === opp.service ||
                      (Boolean(ev.sourceUrl) && oppUrls.includes(ev.sourceUrl as string)),
                  );
                  const matchedUrlSet = new Set(
                    matchingLeadEvidence.map((ev) => ev.sourceUrl).filter(Boolean),
                  );
                  const extraUrls = oppUrls.filter((url) => !matchedUrlSet.has(url));
                  const hasAnyDetail = Boolean(
                    displayPitch ||
                      contactTarget ||
                      signalTypes.length > 0 ||
                      (opp.evidence && opp.evidence.length > 0) ||
                      matchingLeadEvidence.length > 0 ||
                      extraUrls.length > 0,
                  );
                  return (
                    <tr key={opp.service} className="border-b last:border-0 align-top">
                      <td className="p-3 font-semibold">{opp.service_name || opp.service}</td>
                      <td className="p-3">
                        <Badge>{status}</Badge>
                      </td>
                      <td className="p-3 w-48">
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 rounded-full bg-secondary overflow-hidden">
                            <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                          </div>
                          <span>{pct}%</span>
                        </div>
                      </td>
                      <td className="p-3 space-y-2">
                        <p>{opp.reason || opp.rationale || '—'}</p>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setExpandedOpp(isOpen ? null : opp.service)}
                        >
                          {isOpen ? 'Hide Pitch & Evidence' : 'Show Pitch & Evidence'}
                        </Button>
                        {isOpen && (
                          <div className="rounded-md bg-muted/50 p-3 space-y-2.5">
                            {displayPitch ? (
                              <p className="text-emerald-900 font-medium">
                                {pitchLabel}: {displayPitch}
                              </p>
                            ) : hasAnyDetail ? (
                              <p className="text-muted-foreground italic">
                                Pitch not generated yet — review evidence before outreach.
                              </p>
                            ) : null}
                            {contactTarget && (
                              <p className="text-foreground">
                                <span className="font-medium">Who to Contact:</span> {contactTarget}
                              </p>
                            )}
                            {signalTypes.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-muted-foreground">Signals:</span>
                                {signalTypes.map((sig) => (
                                  <Badge key={sig} variant="secondary" className="text-[10px]">
                                    {sig}
                                  </Badge>
                                ))}
                              </div>
                            )}
                            {opp.evidence && opp.evidence.length > 0 && (
                              <ul className="list-disc pl-4 text-muted-foreground space-y-1">
                                {opp.evidence.map((ev, idx) => (
                                  <li key={idx}>{ev}</li>
                                ))}
                              </ul>
                            )}
                            {matchingLeadEvidence.length > 0 && (
                              <ul className="list-disc pl-4 text-muted-foreground space-y-1">
                                {matchingLeadEvidence.map((ev) => (
                                  <li key={ev.id}>
                                    <span>{ev.signal}</span>
                                    {ev.sourceUrl && (
                                      <>
                                        {' '}
                                        <a
                                          href={ev.sourceUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="text-primary underline break-all"
                                        >
                                          Source
                                        </a>
                                      </>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}
                            {extraUrls.length > 0 && (
                              <div className="space-y-1">
                                <p className="font-medium text-muted-foreground">Evidence URLs:</p>
                                <ul className="list-disc pl-4 space-y-1">
                                  {extraUrls.map((url) => (
                                    <li key={url}>
                                      <a
                                        href={url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-primary underline break-all"
                                      >
                                        {url}
                                      </a>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {!hasAnyDetail && (
                              <p className="text-muted-foreground">
                                No pitch or evidence recorded for this opportunity yet.
                              </p>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {(lead.serviceOpportunities ?? []).length === 0 && (
              <p className="p-6 text-center text-xs text-muted-foreground">
                No service opportunities evaluated yet.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {tab === 'dms' && (
        <div className="grid gap-4 md:grid-cols-3">
          {(lead.decisionMakers ?? []).map((link) => (
            <DecisionMakerCard
              key={link.decisionMaker.id}
              dm={link.decisionMaker}
              priority={link.priority}
              relevance={link.relevanceToService}
              onVerify={
                user?.role === 'SUPER_ADMIN' || user?.role === 'RESEARCHER'
                  ? (dmId) => verifyDmMutation.mutate(dmId)
                  : undefined
              }
            />
          ))}
          {(lead.decisionMakers ?? []).length === 0 && (
            <Card className="md:col-span-3">
              <CardContent className="p-6 text-sm text-muted-foreground">
                No decision makers linked yet. Fallback contact: {c.mainPhone || c.mainEmail || 'None'}.
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {tab === 'intel' && (
        <SalesIntelBox
          summary={lead.salesIntelligenceSummary}
          whyThisCompany={lead.whyThisCompany}
          whatToSell={lead.whatToSell}
          whoToContact={lead.whoToContact}
          openingPitch={lead.recommendedOpeningPitch}
        />
      )}

      {tab === 'evidence' && (
        <div className="grid gap-4 md:grid-cols-2">
          {(lead.evidence ?? []).map((ev) => (
            <EvidenceCard
              key={ev.id}
              item={ev}
              onDelete={
                user?.role === 'SUPER_ADMIN' || user?.role === 'RESEARCHER'
                  ? (evId) => deleteEvMutation.mutate(evId)
                  : undefined
              }
            />
          ))}
          {(lead.evidence ?? []).length === 0 && (
            <Card className="md:col-span-2">
              <CardContent className="p-6 text-sm text-muted-foreground">
                No evidence records linked to this lead yet.
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {tab === 'activity' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Add Note / Call Log</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleNoteSubmit} className="space-y-3">
                <select
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={noteType}
                  onChange={(e) => setNoteType(e.target.value)}
                >
                  <option value="CALL_LOG">CALL_LOG</option>
                  <option value="MEETING">MEETING</option>
                  <option value="FOLLOW_UP">FOLLOW_UP</option>
                  <option value="GENERAL">GENERAL</option>
                </select>
                <Input
                  placeholder="Write call outcome, DM response, or follow-up note..."
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                />
                <Button type="submit" size="sm" disabled={noteMutation.isPending}>
                  Save Note
                </Button>
              </form>

              <div className="mt-6 space-y-3">
                {(lead.notes ?? []).map((n) => (
                  <div key={n.id} className="rounded-md border p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <Badge variant="outline">{n.noteType}</Badge>
                      <span className="text-muted-foreground">
                        {n.user?.name || 'System'} •{' '}
                        {new Date(n.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-sm">{n.content}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {isSuperAdmin && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Audit Timeline (Super Admin)</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {(auditQuery.data ?? []).map((a) => (
                  <div key={a.id} className="rounded-md border p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <Badge>{a.action}</Badge>
                      <span className="text-muted-foreground">
                        {new Date(a.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-muted-foreground">
                      By {a.user?.name || 'System'} ({a.user?.role || 'SYSTEM'})
                    </p>
                  </div>
                ))}
                {(auditQuery.data ?? []).length === 0 && (
                  <p className="text-xs text-muted-foreground">No audit events yet.</p>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
