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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <ShieldAlert className="h-6 w-6 text-primary" />
            Super Admin Audit Center
          </h2>
          <p className="text-sm text-muted-foreground">
            Append-only security, authentication, business-record & audit-access trail ({timezone})
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link href="/settings/security">
            <Button size="sm" variant="outline">
              Security & MFA
            </Button>
          </Link>
          <Button size="sm" onClick={() => setShowExportModal(true)}>
            <Download className="mr-1.5 h-4 w-4" /> Safe Export
          </Button>
        </div>
      </div>

      <div
        role="note"
        className="flex items-start gap-2.5 rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-950"
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
        <div>
          <p className="font-semibold">Audit & Monitoring Notice</p>
          <p className="text-blue-900/90 mt-0.5">
            Sales Agent Team records server-verified authentication, permission, data-export, configuration,
            and Audit Center access events with sensitive field redaction. Keystrokes, passwords,
            clipboard contents, and unrelated screen data are never collected.
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {[
          { label: 'Total Events', value: ov?.totalEvents ?? '—', Icon: Activity },
          { label: 'Last 24h Events', value: ov?.last24hEvents ?? '—', Icon: Clock },
          { label: 'Auth Events (24h)', value: ov?.authEvents24h ?? '—', Icon: Lock },
          { label: 'Failed / Denied (24h)', value: ov?.deniedOrFailed24h ?? '—', Icon: AlertCircle },
          { label: 'Audit Access (24h)', value: ov?.auditAccessCount24h ?? '—', Icon: Eye },
        ].map(({ label, value, Icon }) => (
          <Card key={label}>
            <CardHeader className="flex flex-row items-center justify-between pb-1.5">
              <CardDescription className="text-xs font-medium">{label}</CardDescription>
              <Icon className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{value}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b pb-2">
        <Button
          size="sm"
          variant={tab === 'events' ? 'default' : 'ghost'}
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
            className="ml-auto"
          >
            {groupByUser ? 'View: Grouped by User' : 'View: All Raw Events'}
          </Button>
        )}
      </div>

      <Card>
        <CardContent className="p-4 space-y-3 text-xs">
          <div className="grid gap-3 md:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="audit-search">Search</Label>
              <Input
                id="audit-search"
                placeholder="Action, target ID, correlation ID..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-organization">Company</Label>
              <select
                id="audit-organization"
                className="h-10 w-full rounded-md border border-input bg-background px-2 text-xs"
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
              <Label htmlFor="audit-user">User</Label>
              <select
                id="audit-user"
                className="h-10 w-full rounded-md border border-input bg-background px-2 text-xs"
                value={userId}
                onChange={(e) => {
                  setUserId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Users</option>
                {(usersQuery.data ?? []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.org.name} · {formatRoleLabel(u.role)})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-role">Actor Role</Label>
              <select
                id="audit-role"
                className="h-10 w-full rounded-md border border-input bg-background px-2 text-xs"
                value={role}
                onChange={(e) => {
                  setRole(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Roles</option>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {formatRoleLabel(r)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-category">Event Category</Label>
              <select
                id="audit-category"
                className="h-10 w-full rounded-md border border-input bg-background px-2 text-xs"
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Categories</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-action">Action</Label>
              <Input
                id="audit-action"
                placeholder="USER_LOGIN_FAILED, LEAD_APPROVED..."
                value={action}
                onChange={(e) => {
                  setAction(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-entity">Target Entity</Label>
              <Input
                id="audit-entity"
                placeholder="Lead, User, AuditLog..."
                value={entityType}
                onChange={(e) => {
                  setEntityType(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="audit-result">Result</Label>
              <select
                id="audit-result"
                className="h-10 w-full rounded-md border border-input bg-background px-2 text-xs"
                value={result}
                onChange={(e) => {
                  setResult(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Results</option>
                {RESULTS.map((resOpt) => (
                  <option key={resOpt} value={resOpt}>
                    {resOpt}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="audit-from">From</Label>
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
                <Label htmlFor="audit-to">To</Label>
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

          <div className="flex justify-end">
            <Button size="sm" variant="ghost" onClick={resetFilters}>
              Reset Filters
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
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            {tab === 'events' && groupByUser ? (
              <table className="w-full text-left text-xs">
                <thead className="border-b bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="p-3 font-medium">Latest Activity</th>
                    <th className="p-3 font-medium">User / Actor</th>
                    <th className="p-3 font-medium">Role</th>
                    <th className="p-3 font-medium">Events</th>
                    <th className="p-3 font-medium">Latest Action</th>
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
                      <tr key={grp.key} className="border-b last:border-0 hover:bg-muted/20">
                        <td className="p-3 whitespace-nowrap text-muted-foreground">
                          {latest ? new Date(latest.createdAt).toLocaleString() : '—'}
                        </td>
                        <td className="p-3">
                          <p className="font-semibold">{grp.name}</p>
                          <p className="text-[10px] text-muted-foreground">{grp.email}</p>
                        </td>
                        <td className="p-3">
                          <Badge variant="outline">{grp.role}</Badge>
                        </td>
                        <td className="p-3 font-semibold">{grp.events.length}</td>
                        <td className="p-3 font-mono text-[11px]">
                          {latest?.action || '—'}
                          <span className="block text-[10px] text-muted-foreground font-sans">
                            {latest?.category || 'GENERAL'} • {latest?.entityType}
                          </span>
                        </td>
                        <td className="p-3">
                          <Badge
                            variant={
                              resStatus === 'DENIED' || resStatus === 'FAILURE'
                                ? 'default'
                                : 'secondary'
                            }
                          >
                            {resStatus}
                          </Badge>
                        </td>
                        <td className="p-3">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedUserGroup(grp)}
                          >
                            <Eye className="h-3.5 w-3.5 mr-1" /> View Detail ({grp.events.length})
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="p-3 font-medium">Local Time</th>
                  <th className="p-3 font-medium">Company</th>
                  <th className="p-3 font-medium">Actor</th>
                  <th className="p-3 font-medium">Category</th>
                  <th className="p-3 font-medium">Action</th>
                  <th className="p-3 font-medium">Target</th>
                  <th className="p-3 font-medium">Result</th>
                  <th className="p-3 font-medium">IP</th>
                  <th className="p-3 font-medium">Inspect</th>
                </tr>
              </thead>
              <tbody>
                {items.map((log) => {
                  const resStatus = log.result || 'SUCCESS';
                  return (
                    <tr key={log.id} className="border-b last:border-0 hover:bg-muted/20">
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
                        <Badge variant="outline">{log.category || 'GENERAL'}</Badge>
                      </td>
                      <td className="p-3 font-mono text-[11px]">{log.action}</td>
                      <td className="p-3">
                        <span>{log.entityType}</span>{' '}
                        <span className="text-muted-foreground font-mono text-[10px]">
                          ({log.entityId.slice(0, 8)}…)
                        </span>
                        <div className="mt-0.5">{renderEntityLink(log)}</div>
                      </td>
                      <td className="p-3">
                        <Badge
                          variant={
                            resStatus === 'DENIED' || resStatus === 'FAILURE'
                              ? 'default'
                              : 'secondary'
                          }
                        >
                          {resStatus}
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
                          <Eye className="h-3.5 w-3.5 mr-1" /> View
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            )}

            {activeQuery.isLoading && (
              <p className="p-6 text-center text-xs text-muted-foreground">
                Loading audit records...
              </p>
            )}
            {!activeQuery.isLoading && items.length === 0 && (
              <p className="p-6 text-center text-xs text-muted-foreground">
                No audit events match the selected filters.
              </p>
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
          className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <Card className="w-full max-w-4xl max-h-[85vh] flex flex-col shadow-xl">
            <CardHeader className="flex flex-row items-start justify-between border-b pb-3 shrink-0">
              <div>
                <CardTitle className="text-base">
                  {selectedUserGroup.name} — Complete Audit History
                </CardTitle>
                <CardDescription className="text-xs">
                  {selectedUserGroup.email} • {selectedUserGroup.role} • {selectedUserGroup.events.length} event(s)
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
              <table className="w-full text-left text-xs">
                <thead className="border-b bg-muted/40 text-muted-foreground sticky top-0">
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
                      <td className="p-3 font-mono text-[11px]">{ev.action}</td>
                      <td className="p-3">
                        {ev.entityType} ({ev.entityId.slice(0, 8)}…)
                      </td>
                      <td className="p-3">
                        <Badge variant={ev.result === 'DENIED' || ev.result === 'FAILURE' ? 'default' : 'secondary'}>
                          {ev.result || 'SUCCESS'}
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
          className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <Card className="w-full max-w-2xl max-h-[85vh] overflow-y-auto shadow-xl">
            <CardHeader className="flex flex-row items-start justify-between border-b pb-3">
              <div>
                <CardTitle className="text-base">Audit Event Details</CardTitle>
                <CardDescription className="font-mono text-[11px]">
                  {selectedEventId}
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
                <p className="text-muted-foreground">Loading redacted event payload...</p>
              )}
              {detailQuery.data && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 rounded-md border p-3 bg-muted/20">
                    <div>
                      <p className="text-muted-foreground">UTC Timestamp</p>
                      <p className="font-mono mt-0.5">
                        {new Date(detailQuery.data.createdAt).toISOString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Local Time ({timezone})</p>
                      <p className="mt-0.5">
                        {new Date(detailQuery.data.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Actor</p>
                      <p className="mt-0.5 font-medium">
                        {detailQuery.data.user?.name || 'System / Unauthenticated'} (
                        {detailQuery.data.actorRole || detailQuery.data.user?.role || 'SYSTEM'})
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Action & Result</p>
                      <p className="mt-0.5 font-mono">
                        {detailQuery.data.action} [{detailQuery.data.result || 'SUCCESS'}]
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Target</p>
                      <p className="mt-0.5">
                        {detailQuery.data.entityType} / {detailQuery.data.entityId}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Correlation / IP</p>
                      <p className="mt-0.5 font-mono text-[11px] break-all">
                        {detailQuery.data.correlationId || '—'} • {detailQuery.data.ipAddress || '—'}
                      </p>
                    </div>
                  </div>

                  {detailQuery.data.reason && (
                    <div className="rounded border p-2.5">
                      <span className="font-semibold">Recorded Reason: </span>
                      <span>{detailQuery.data.reason}</span>
                    </div>
                  )}

                  <div className="grid gap-3 md:grid-cols-2">
                    <div>
                      <p className="font-semibold mb-1">Previous Value (Redacted)</p>
                      <pre className="rounded border bg-muted/40 p-2.5 text-[11px] overflow-auto max-h-48">
                        {JSON.stringify(detailQuery.data.previousValue ?? null, null, 2)}
                      </pre>
                    </div>
                    <div>
                      <p className="font-semibold mb-1">New Value / Summary (Redacted)</p>
                      <pre className="rounded border bg-muted/40 p-2.5 text-[11px] overflow-auto max-h-48">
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
          className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <Card className="w-full max-w-md shadow-xl">
            <CardHeader className="flex flex-row items-start justify-between border-b pb-3">
              <div>
                <CardTitle className="text-base">Confirm Audit Export</CardTitle>
                <CardDescription className="text-xs">
                  Exports are redacted and logged in the Audit Trail.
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

                <div className="rounded border bg-muted/30 p-2.5 space-y-1">
                  <p className="font-semibold">Selected Export Scope:</p>
                  <p className="text-muted-foreground">
                    Category: {category || 'All'} • Role: {role || 'All'} • Result:{' '}
                    {result || 'All'} • Date: {fromDate || 'Any'} to {toDate || 'Now'}
                  </p>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="export-format">Format</Label>
                  <select
                    id="export-format"
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    value={exportFormat}
                    onChange={(e) => setExportFormat(e.target.value as 'csv' | 'json')}
                  >
                    <option value="csv">CSV (Redacted)</option>
                    <option value="json">JSON (Redacted)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="export-reason">Reason for Export (required)</Label>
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
                  <span>I confirm this export will be recorded with my Super Admin ID and reason.</span>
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
                    {exporting ? 'Exporting...' : 'Download Audit Export'}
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
