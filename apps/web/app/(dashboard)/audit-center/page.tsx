'use client';

import { Suspense, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  ShieldAlert,
  Download,
  Eye,
  Info,
  X,
  AlertCircle,
  Clock,
  Activity,
  Lock,
  Filter,
  RefreshCw,
  Search,
  CalendarDays,
  Database,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { formatRoleLabel, type AuditLogItem } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const CATEGORIES = [
  'AUTH',
  'USER_SECURITY',
  'BUSINESS_RECORD',
  'EXPORT',
  'ADMIN_CONFIG',
  'AUDIT_ACCESS',
] as const;

const ROLES = [
  'PLATFORM_ADMIN',
  'SUPER_ADMIN',
  'SALES_MANAGER',
  'RESEARCHER',
  'SALES_REP',
  'READ_ONLY',
] as const;

const RESULTS = ['SUCCESS', 'FAILURE', 'DENIED'] as const;

function humanizeAuditValue(value?: string | null) {
  if (!value) return '—';
  return value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function resultClass(result?: string | null) {
  if (result === 'DENIED' || result === 'FAILURE') {
    return 'border-rose-200 bg-rose-50 text-rose-700';
  }
  return 'border-emerald-200 bg-emerald-50 text-emerald-700';
}

function AuditCenterInner() {
  const user = useAuthStore((s) => s.user);
  const searchParams = useSearchParams();
  const isPlatformAdmin = user?.role === 'PLATFORM_ADMIN';

  const initialUserId = searchParams.get('userId') || '';

  const [tab, setTab] = useState<'events' | 'timeline'>(
    initialUserId ? 'timeline' : 'events',
  );
  const [search, setSearch] = useState('');
  const [userId, setUserId] = useState(initialUserId);
  const [orgId, setOrgId] = useState('');
  const [role, setRole] = useState('');
  const [category, setCategory] = useState('');
  const [entityType, setEntityType] = useState('');
  const [entityId, setEntityId] = useState('');
  const [action, setAction] = useState('');
  const [result, setResult] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [groupByUser, setGroupByUser] = useState(true);
  const [selectedUserGroup, setSelectedUserGroup] = useState<{
    key: string;
    name: string;
    email: string;
    role: string;
    events: AuditLogItem[];
  } | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);

  useEffect(() => {
    const anyModalOpen = Boolean(selectedEventId || showExportModal || selectedUserGroup);
    if (!anyModalOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [selectedEventId, showExportModal, selectedUserGroup]);
  const [exportFormat, setExportFormat] = useState<'csv' | 'json'>('csv');
  const [exportReason, setExportReason] = useState('');
  const [exportConfirmed, setExportConfirmed] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const qUserId = searchParams.get('userId');
    if (qUserId) {
      setUserId(qUserId);
      setTab('timeline');
    }
  }, [searchParams]);

  const overviewQuery = useQuery({
    queryKey: ['audit', 'overview'],
    queryFn: api.getAuditOverview,
    enabled: Boolean(isPlatformAdmin),
  });

  const usersQuery = useQuery({
    queryKey: ['users', 'audit-filter'],
    queryFn: api.getAuditUsers,
    enabled: Boolean(isPlatformAdmin),
  });
  const organizationsQuery = useQuery({
    queryKey: ['organizations', 'audit-filter'],
    queryFn: api.getOrganizations,
    enabled: Boolean(isPlatformAdmin),
  });

  const logsQuery = useQuery({
    queryKey: [
      'audit',
      'logs',
      search,
      userId,
      role,
      category,
      entityType,
      entityId,
      action,
      result,
      fromDate,
      toDate,
      orgId,
      page,
    ],
    queryFn: () =>
      api.getAuditLogs({
        search: search || undefined,
        userId: userId || undefined,
        role: role || undefined,
        category: category || undefined,
        entityType: entityType || undefined,
        entityId: entityId || undefined,
        action: action || undefined,
        result: result || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        orgId: orgId || undefined,
        page,
        limit: 20,
      }),
    enabled: Boolean(isPlatformAdmin && tab === 'events'),
  });

  const timelineQuery = useQuery({
    queryKey: ['audit', 'timeline', userId, page],
    queryFn: () => api.getAuditUserTimeline(userId, page, 25),
    enabled: Boolean(isPlatformAdmin && tab === 'timeline' && userId),
  });

  const detailQuery = useQuery({
    queryKey: ['audit', 'event', selectedEventId],
    queryFn: () => api.getAuditEvent(selectedEventId!),
    enabled: Boolean(isPlatformAdmin && selectedEventId),
  });

  if (!user) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        Verifying Super Admin permissions...
      </p>
    );
  }

  if (!isPlatformAdmin) {
    return (
      <Card>
        <CardContent className="p-10 text-center space-y-3" role="alert">
          <Lock className="mx-auto h-10 w-10 text-destructive" />
          <h2 className="text-xl font-bold">403 — Platform Super Admin Access Required</h2>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">
            The Security & Audit Center is restricted to Platform Super Admin accounts.
            Your role ({user.role}) is not permitted to view or export audit records.
          </p>
        </CardContent>
      </Card>
    );
  }

  function resetFilters() {
    setSearch('');
    setUserId('');
    setOrgId('');
    setRole('');
    setCategory('');
    setEntityType('');
    setEntityId('');
    setAction('');
    setResult('');
    setFromDate('');
    setToDate('');
    setPage(1);
  }

  async function handleExportSubmit(e: FormEvent) {
    e.preventDefault();
    setExportError(null);
    if (exportReason.trim().length < 5 || !exportConfirmed) {
      setExportError('Please enter an export reason (min 5 characters) and confirm.');
      return;
    }

    setExporting(true);
    try {
      const { blob, filename } = await api.exportAuditLogs({
        format: exportFormat,
        reason: exportReason.trim(),
        search: search || undefined,
        userId: userId || undefined,
        role: role || undefined,
        category: category || undefined,
        entityType: entityType || undefined,
        entityId: entityId || undefined,
        action: action || undefined,
        result: result || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        orgId: orgId || undefined,
      });

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setShowExportModal(false);
      setExportReason('');
      setExportConfirmed(false);
      void overviewQuery.refetch();
      void logsQuery.refetch();
    } catch (err) {
      setExportError(
        err instanceof ApiError ? err.message : 'Unable to export audit logs.',
      );
    } finally {
      setExporting(false);
    }
  }

  function renderEntityLink(item: AuditLogItem) {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        item.entityId,
      );
    if (!isUuid) return null;
    if (item.entityType === 'Lead' || item.entityType === 'Leads') {
      return (
        <Link href={`/leads/${item.entityId}`} className="text-primary hover:underline">
          Open Lead
        </Link>
      );
    }
    if (item.entityType === 'Company' || item.entityType === 'Companies') {
      return (
        <Link href={`/companies/${item.entityId}`} className="text-primary hover:underline">
          Open Company
        </Link>
      );
    }
    return null;
  }

  const ov = overviewQuery.data;
  const activeQuery = tab === 'events' ? logsQuery : timelineQuery;
  const items = activeQuery.data?.items ?? [];
  const totalPages = activeQuery.data?.totalPages ?? 1;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
  const activeFilterCount = [
    search,
    userId,
    orgId,
    role,
    category,
    entityType,
    entityId,
    action,
    result,
    fromDate,
    toDate,
  ].filter(Boolean).length;

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 pb-8">
      <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 px-5 py-5 text-white shadow-sm sm:px-7 sm:py-6">
        <div className="absolute -right-16 -top-20 h-52 w-52 rounded-full bg-blue-500/20 blur-3xl" />
        <div className="relative flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-2xl">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-blue-100">
              <ShieldAlert className="h-3.5 w-3.5" /> Platform security workspace
            </div>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Audit Center</h2>
            <p className="mt-2 max-w-xl text-sm leading-6 text-slate-300">
              Review authentication, permissions, exports, and configuration changes from one verified trail.
            </p>
            <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-slate-400">
              <Clock className="h-3.5 w-3.5" /> Showing local times in {timezone}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <Link href="/settings/security">
            <Button size="sm" variant="outline" className="border-white/20 bg-white/10 text-white hover:bg-white/15 hover:text-white">
              Security & MFA
            </Button>
          </Link>
            <Button size="sm" onClick={() => setShowExportModal(true)} className="bg-blue-500 text-white hover:bg-blue-400">
              <Download className="mr-1.5 h-4 w-4" /> Export records
            </Button>
          </div>
        </div>
      </div>

      <div
        role="note"
        className="flex items-start gap-3 rounded-xl border border-blue-100 bg-blue-50/80 px-4 py-3 text-xs text-blue-950"
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
        <div>
          <p className="font-semibold text-blue-950">Audit & monitoring notice</p>
          <p className="text-blue-900/90 mt-0.5">
            Events are server-verified and sensitive fields are redacted. Passwords, keystrokes, clipboard
            contents, and unrelated screen data are never collected.
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          { label: 'All events', value: ov?.totalEvents ?? '—', Icon: Database, tone: 'text-blue-600 bg-blue-50' },
          { label: 'Last 24 hours', value: ov?.last24hEvents ?? '—', Icon: Activity, tone: 'text-violet-600 bg-violet-50' },
          { label: 'Sign-in activity', value: ov?.authEvents24h ?? '—', Icon: Lock, tone: 'text-emerald-600 bg-emerald-50' },
          { label: 'Failed or denied', value: ov?.deniedOrFailed24h ?? '—', Icon: AlertCircle, tone: 'text-rose-600 bg-rose-50' },
          { label: 'Audit views', value: ov?.auditAccessCount24h ?? '—', Icon: Eye, tone: 'text-amber-600 bg-amber-50' },
        ].map(({ label, value, Icon, tone }) => (
          <Card key={label} className="border-slate-200/80 shadow-none">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardDescription className="text-xs font-medium text-slate-500">{label}</CardDescription>
              <span className={`rounded-lg p-2 ${tone}`}><Icon className="h-4 w-4" /></span>
            </CardHeader>
            <CardContent className="pb-4">
              <div className="text-2xl font-semibold tracking-tight text-slate-950">{value}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
        <Button
          size="sm"
          variant={tab === 'events' ? 'default' : 'ghost'}
          className={tab === 'events' ? 'shadow-sm' : 'text-slate-600'}
          onClick={() => {
            setTab('events');
            setPage(1);
          }}
        >
          Activity Log
        </Button>
        <Button
          size="sm"
          variant={tab === 'timeline' ? 'default' : 'ghost'}
          className={tab === 'timeline' ? 'shadow-sm' : 'text-slate-600'}
          onClick={() => {
            setTab('timeline');
            setPage(1);
          }}
        >
          User Timeline
        </Button>
        {tab === 'events' && (
          <Button
            size="sm"
            variant={groupByUser ? 'secondary' : 'outline'}
            onClick={() => setGroupByUser((v) => !v)}
            className="ml-auto text-xs"
          >
            {groupByUser ? 'Grouped by user' : 'All raw events'}
          </Button>
        )}
      </div>

      <Card>
        <CardHeader className="border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Filter className="h-4 w-4 text-primary" /> Filter activity
            </CardTitle>
            <CardDescription className="mt-1 text-xs">
              Narrow the verified trail by company, actor, event, or date.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {activeFilterCount > 0 && (
              <Badge variant="secondary">{activeFilterCount} active</Badge>
            )}
            {activeQuery.isFetching && <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-label="Refreshing" />}
          </div>
        </CardHeader>
        <CardContent className="space-y-4 p-4 text-xs sm:p-5">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="audit-search" className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Search events</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input
                  id="audit-search"
                  className="pl-9"
                  placeholder="Action, target, correlation ID…"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-organization" className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Company</Label>
              <select
                id="audit-organization"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-xs outline-none transition focus:ring-2 focus:ring-ring"
                value={orgId}
                onChange={(e) => {
                  setOrgId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All company records</option>
                {user?.orgId && <option value={user.orgId}>Current company</option>}
                {(organizationsQuery.data ?? []).map((org) => (
                  <option key={org.id} value={org.id}>{org.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-user" className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">User</Label>
              <select
                id="audit-user"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-xs outline-none transition focus:ring-2 focus:ring-ring"
                value={userId}
                onChange={(e) => {
                  setUserId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All users</option>
                {(usersQuery.data ?? []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.org.name} · {formatRoleLabel(u.role)})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-role" className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Actor role</Label>
              <select
                id="audit-role"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-xs outline-none transition focus:ring-2 focus:ring-ring"
                value={role}
                onChange={(e) => {
                  setRole(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All roles</option>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {formatRoleLabel(r)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-category" className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Event category</Label>
              <select
                id="audit-category"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-xs outline-none transition focus:ring-2 focus:ring-ring"
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All categories</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {humanizeAuditValue(c)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-action" className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Action</Label>
              <Input
                id="audit-action"
                placeholder="e.g. user login failed"
                value={action}
                onChange={(e) => {
                  setAction(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-entity" className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Target entity</Label>
              <Input
                id="audit-entity"
                placeholder="e.g. Lead, User, Company"
                value={entityType}
                onChange={(e) => {
                  setEntityType(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-result" className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Result</Label>
              <select
                id="audit-result"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-xs outline-none transition focus:ring-2 focus:ring-ring"
                value={result}
                onChange={(e) => {
                  setResult(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All results</option>
                {RESULTS.map((resOpt) => (
                  <option key={resOpt} value={resOpt}>
                    {humanizeAuditValue(resOpt)}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="audit-from" className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" /> From</Label>
                <Input
                  id="audit-from"
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="audit-to" className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" /> To</Label>
                <Input
                  id="audit-to"
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <p className="text-[11px] text-muted-foreground">
              {tab === 'timeline' && userId ? 'Showing this user’s chronological activity.' : 'Filters apply to the current view.'}
            </p>
            <Button size="sm" variant="ghost" onClick={resetFilters} disabled={!activeFilterCount} className="text-xs">
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Reset filters
            </Button>
          </div>
        </CardContent>
      </Card>

      {tab === 'timeline' && !userId ? (
        <Card>
          <CardContent className="p-8 text-center text-xs text-muted-foreground">
            Select a user from the User filter above to inspect their chronological activity timeline.
          </CardContent>
        </Card>
      ) : activeQuery.isError ? (
        <Card>
          <CardContent className="p-6 text-sm text-destructive" role="alert">
            Unable to load audit events. Verify Super Admin session and API connectivity.
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden border-slate-200 shadow-sm">
          <CardContent className="p-0 overflow-x-auto">
            {tab === 'events' && groupByUser ? (
              <table className={`w-full min-w-[850px] text-left text-xs ${activeQuery.isLoading || items.length === 0 ? 'hidden' : ''}`}>
                <thead className="border-b bg-slate-50 text-muted-foreground">
                  <tr>
                    <th className="p-3 font-medium">Latest activity</th>
                    <th className="p-3 font-medium">User / actor</th>
                    <th className="p-3 font-medium">Role</th>
                    <th className="p-3 font-medium">Events</th>
                    <th className="p-3 font-medium">Latest action</th>
                    <th className="p-3 font-medium">Result</th>
                    <th className="p-3 font-medium">History</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from(
                    items.reduce((map, log) => {
                      const key = log.user?.id || 'SYSTEM';
                      const existing = map.get(key);
                      if (!existing) {
                        map.set(key, {
                          key,
                          name: log.user?.name || 'System / Unauthenticated',
                          email: log.user?.email || '—',
                          role: String(log.actorRole || log.user?.role || 'SYSTEM'),
                          events: [log],
                        });
                      } else {
                        existing.events.push(log);
                      }
                      return map;
                    }, new Map<string, { key: string; name: string; email: string; role: string; events: AuditLogItem[] }>()).values(),
                  ).map((grp) => {
                    const latest = grp.events[0];
                    const resStatus = latest?.result || 'SUCCESS';
                    return (
                      <tr key={grp.key} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70">
                        <td className="p-3 whitespace-nowrap text-muted-foreground">
                          {latest ? new Date(latest.createdAt).toLocaleString() : '—'}
                        </td>
                        <td className="p-3">
                          <p className="font-semibold">{grp.name}</p>
                          <p className="text-[10px] text-muted-foreground">{grp.email}</p>
                        </td>
                        <td className="p-3">
                          <Badge variant="outline">{formatRoleLabel(grp.role)}</Badge>
                        </td>
                        <td className="p-3 font-semibold">{grp.events.length}</td>
                        <td className="p-3 font-mono text-[11px]">
                          {humanizeAuditValue(latest?.action)}
                          <span className="block text-[10px] text-muted-foreground font-sans">
                            {humanizeAuditValue(latest?.category || 'GENERAL')} · {latest?.entityType || '—'}
                          </span>
                        </td>
                        <td className="p-3">
                          <Badge variant="outline" className={resultClass(resStatus)}>
                            {humanizeAuditValue(resStatus)}
                          </Badge>
                        </td>
                        <td className="p-3">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedUserGroup(grp)}
                          >
                            <Eye className="mr-1 h-3.5 w-3.5" /> View history ({grp.events.length})
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
            <table className={`w-full min-w-[1100px] text-left text-xs ${activeQuery.isLoading || items.length === 0 ? 'hidden' : ''}`}>
              <thead className="border-b bg-slate-50 text-muted-foreground">
                <tr>
                  <th className="p-3 font-medium">Local time</th>
                  <th className="p-3 font-medium">Company</th>
                  <th className="p-3 font-medium">Actor</th>
                  <th className="p-3 font-medium">Category</th>
                  <th className="p-3 font-medium">Action</th>
                  <th className="p-3 font-medium">Target</th>
                  <th className="p-3 font-medium">Result</th>
                  <th className="p-3 font-medium">IP</th>
                  <th className="p-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody>
                {items.map((log) => {
                  const resStatus = log.result || 'SUCCESS';
                  return (
                    <tr key={log.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70">
                      <td className="p-3 whitespace-nowrap text-muted-foreground">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="p-3">{log.org?.name || '—'}</td>
                      <td className="p-3">
                        <p className="font-semibold">{log.user?.name || 'System / Unauthenticated'}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {formatRoleLabel(log.actorRole || log.user?.role || 'SYSTEM')}
                        </p>
                      </td>
                      <td className="p-3">
                        <Badge variant="outline">{humanizeAuditValue(log.category || 'GENERAL')}</Badge>
                      </td>
                      <td className="p-3 font-mono text-[11px]">{humanizeAuditValue(log.action)}</td>
                      <td className="p-3">
                        <span>{log.entityType}</span>{' '}
                        <span className="text-muted-foreground font-mono text-[10px]">
                          ({log.entityId.slice(0, 8)}…)
                        </span>
                        <div className="mt-0.5">{renderEntityLink(log)}</div>
                      </td>
                      <td className="p-3">
                        <Badge variant="outline" className={resultClass(resStatus)}>
                          {humanizeAuditValue(resStatus)}
                        </Badge>
                      </td>
                      <td className="p-3 text-muted-foreground">{log.ipAddress || '—'}</td>
                      <td className="p-3">
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Inspect audit event ${log.id}`}
                          onClick={() => setSelectedEventId(log.id)}
                        >
                          <Eye className="mr-1 h-3.5 w-3.5" /> Inspect
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            )}

            {activeQuery.isLoading && (
              <div className="space-y-3 p-5" role="status" aria-label="Loading audit events">
                {[1, 2, 3, 4].map((row) => <div key={row} className="h-10 animate-pulse rounded-md bg-slate-100" />)}
              </div>
            )}
            {!activeQuery.isLoading && items.length === 0 && (
              <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
                <div className="rounded-full bg-slate-100 p-3"><Search className="h-5 w-5 text-slate-400" /></div>
                <p className="font-medium text-slate-700">No matching audit events</p>
                <p className="max-w-sm text-xs text-muted-foreground">Try clearing a filter or changing the date range to see more activity.</p>
                {activeFilterCount > 0 && <Button size="sm" variant="outline" onClick={resetFilters}>Clear filters</Button>}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Total matching events: {activeQuery.data?.total ?? 0}</span>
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

      {selectedUserGroup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="User Audit History"
          className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
        >
          <Card className="w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden border-slate-200 shadow-2xl">
            <CardHeader className="flex flex-row items-start justify-between border-b bg-slate-50/80 pb-4 shrink-0">
              <div>
                <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-blue-100 bg-blue-50 px-2 py-1 text-[10px] font-semibold text-blue-700">
                  <Activity className="h-3 w-3" /> User activity timeline
                </div>
                <CardTitle className="text-lg">
                  {selectedUserGroup.name}
                </CardTitle>
                <CardDescription className="mt-1 text-xs">
                  {selectedUserGroup.email} · {formatRoleLabel(selectedUserGroup.role)} · {selectedUserGroup.events.length} recorded events
                </CardDescription>
              </div>
              <Button
                size="sm"
                variant="ghost"
                aria-label="Close user audit history"
                onClick={() => setSelectedUserGroup(null)}
              >
                <X className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent className="p-0 overflow-y-auto flex-1 text-xs">
              <table className="w-full min-w-[850px] text-left text-xs">
                <thead className="sticky top-0 border-b bg-white text-muted-foreground shadow-sm">
                  <tr>
                    <th className="p-3 font-medium">Time</th>
                    <th className="p-3 font-medium">Category</th>
                    <th className="p-3 font-medium">Action</th>
                    <th className="p-3 font-medium">Target</th>
                    <th className="p-3 font-medium">Result</th>
                    <th className="p-3 font-medium">IP</th>
                    <th className="p-3 font-medium">Payload</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedUserGroup.events.map((ev) => (
                    <tr key={ev.id} className="border-b last:border-0 hover:bg-muted/20">
                      <td className="p-3 whitespace-nowrap text-muted-foreground">
                        {new Date(ev.createdAt).toLocaleString()}
                      </td>
                      <td className="p-3">
                        <Badge variant="outline">{ev.category || 'GENERAL'}</Badge>
                      </td>
                      <td className="p-3 font-mono text-[11px]">{humanizeAuditValue(ev.action)}</td>
                      <td className="p-3">
                        {ev.entityType} ({ev.entityId.slice(0, 8)}…)
                      </td>
                      <td className="p-3">
                        <Badge variant="outline" className={resultClass(ev.result)}>
                          {humanizeAuditValue(ev.result || 'SUCCESS')}
                        </Badge>
                      </td>
                      <td className="p-3 text-muted-foreground">{ev.ipAddress || '—'}</td>
                      <td className="p-3">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setSelectedEventId(ev.id)}
                        >
                          <Eye className="h-3.5 w-3.5 mr-1" /> Inspect
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {selectedEventId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Audit Event Detail"
          className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
        >
          <Card className="w-full max-w-3xl max-h-[88vh] overflow-y-auto border-slate-200 shadow-2xl">
            <CardHeader className="flex flex-row items-start justify-between border-b bg-slate-50/80 pb-4">
              <div>
                <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600">
                  <Eye className="h-3 w-3" /> Event details
                </div>
                <CardTitle className="text-lg">Audit event details</CardTitle>
                <CardDescription className="mt-1 max-w-[34rem] truncate font-mono text-[11px]">
                  Event ID · {selectedEventId}
                </CardDescription>
              </div>
              <Button
                size="sm"
                variant="ghost"
                aria-label="Close event details"
                onClick={() => setSelectedEventId(null)}
              >
                <X className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent className="space-y-4 pt-4 text-xs">
              {detailQuery.isLoading && (
                <div className="space-y-3" role="status">
                  <div className="h-24 animate-pulse rounded-lg bg-slate-100" />
                  <div className="grid gap-3 md:grid-cols-2"><div className="h-32 animate-pulse rounded-lg bg-slate-100" /><div className="h-32 animate-pulse rounded-lg bg-slate-100" /></div>
                </div>
              )}
              {detailQuery.isError && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">This event could not be loaded. Close this panel and try again.</div>}
              {detailQuery.data && (
                <>
                  <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2">
                    <div>
                      <p className="text-muted-foreground">UTC Timestamp</p>
                      <p className="mt-1 font-mono text-[11px] text-slate-700">
                        {new Date(detailQuery.data.createdAt).toISOString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Local Time ({timezone})</p>
                      <p className="mt-1">
                        {new Date(detailQuery.data.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Actor</p>
                      <p className="mt-1 font-medium">
                        {detailQuery.data.user?.name || 'System / Unauthenticated'} (
                        {formatRoleLabel(detailQuery.data.actorRole || detailQuery.data.user?.role || 'SYSTEM')})
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Action & Result</p>
                      <p className="mt-1 font-mono text-[11px]">
                        {humanizeAuditValue(detailQuery.data.action)} <Badge variant="outline" className={`ml-1 ${resultClass(detailQuery.data.result)}`}>{humanizeAuditValue(detailQuery.data.result || 'SUCCESS')}</Badge>
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Target</p>
                      <p className="mt-1 break-all">
                        {detailQuery.data.entityType} / {detailQuery.data.entityId}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Correlation / IP</p>
                      <p className="mt-1 break-all font-mono text-[11px]">
                        {detailQuery.data.correlationId || '—'} · {detailQuery.data.ipAddress || '—'}
                      </p>
                    </div>
                  </div>

                  {detailQuery.data.reason && (
                    <div className="rounded-lg border border-blue-100 bg-blue-50/60 p-3 text-sm">
                      <span className="font-semibold text-blue-900">Recorded reason: </span>
                      <span>{detailQuery.data.reason}</span>
                    </div>
                  )}

                  <div className="grid gap-3 md:grid-cols-2">
                    <div>
                      <p className="mb-1.5 text-xs font-semibold text-slate-700">Previous value · redacted</p>
                      <pre className="max-h-48 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-3 text-[11px] leading-5 text-slate-200">
                        {JSON.stringify(detailQuery.data.previousValue ?? null, null, 2)}
                      </pre>
                    </div>
                    <div>
                      <p className="mb-1.5 text-xs font-semibold text-slate-700">New value / summary · redacted</p>
                      <pre className="max-h-48 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-3 text-[11px] leading-5 text-slate-200">
                        {JSON.stringify(detailQuery.data.newValue ?? null, null, 2)}
                      </pre>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {showExportModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Export Audit Records"
          className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
        >
          <Card className="w-full max-w-md border-slate-200 shadow-2xl">
            <CardHeader className="flex flex-row items-start justify-between border-b bg-slate-50/80 pb-4">
              <div>
                <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-amber-100 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-700">
                  <Download className="h-3 w-3" /> Controlled export
                </div>
                <CardTitle className="text-lg">Export audit records</CardTitle>
                <CardDescription className="text-xs">
                  Exports are redacted and recorded in the audit trail.
                </CardDescription>
              </div>
              <Button
                size="sm"
                variant="ghost"
                aria-label="Close export dialog"
                onClick={() => setShowExportModal(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent className="pt-4">
              <form onSubmit={handleExportSubmit} className="space-y-3 text-xs">
                {exportError && (
                  <div role="alert" className="rounded bg-destructive/10 p-2 text-destructive">
                    {exportError}
                  </div>
                )}

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <p className="font-semibold text-slate-700">Selected scope</p>
                  <p className="text-muted-foreground">
                    {humanizeAuditValue(category || 'All categories')} · {humanizeAuditValue(role || 'All roles')} · {humanizeAuditValue(result || 'All results')} · {fromDate || 'Any date'} to {toDate || 'Now'}
                  </p>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="export-format">File format</Label>
                  <select
                    id="export-format"
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-xs outline-none transition focus:ring-2 focus:ring-ring"
                    value={exportFormat}
                    onChange={(e) => setExportFormat(e.target.value as 'csv' | 'json')}
                  >
                    <option value="csv">CSV (Redacted)</option>
                    <option value="json">JSON (Redacted)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="export-reason">Reason for export <span className="text-muted-foreground">(required)</span></Label>
                  <Input
                    id="export-reason"
                    required
                    minLength={5}
                    placeholder="Monthly security review / compliance evidence"
                    value={exportReason}
                    onChange={(e) => setExportReason(e.target.value)}
                  />
                </div>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exportConfirmed}
                    onChange={(e) => setExportConfirmed(e.target.checked)}
                  />
                  <span>I confirm this export will be recorded with my Platform Admin ID and reason.</span>
                </label>

                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setShowExportModal(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={exporting}>
                    {exporting ? 'Preparing export…' : 'Download export'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

export default function AuditCenterPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading Audit Center...</p>}>
      <AuditCenterInner />
    </Suspense>
  );
}
