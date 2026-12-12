'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertOctagon,
  Briefcase,
  CheckCircle2,
  Clock,
  DollarSign,
  Plus,
  ShieldBan,
  Trash2,
} from 'lucide-react';
import { api } from '@/lib/api';
import type { SalesTaskItem } from '@/lib/types';
import { useAuthStore } from '@/stores/auth-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default function SalesWorkbenchPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();

  const [repFilter, setRepFilter] = useState('');
  const [tab, setTab] = useState<'today' | 'leads' | 'deals' | 'suppression'>('today');
  const [feedback, setFeedback] = useState<string | null>(null);

  // Task form
  const [taskLeadId, setTaskLeadId] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskType, setTaskType] = useState('CALL');
  const [taskPriority, setTaskPriority] = useState('MEDIUM');
  const [taskDue, setTaskDue] = useState(() => new Date().toISOString().slice(0, 16));

  // Deal form
  const [dealLeadId, setDealLeadId] = useState('');
  const [dealTaskId, setDealTaskId] = useState<string | null>(null);
  const [dealTitle, setDealTitle] = useState('');
  const [dealValue, setDealValue] = useState('');

  // Suppression form
  const [supType, setSupType] = useState<'EMAIL' | 'DOMAIN' | 'PHONE' | 'COMPANY'>('DOMAIN');
  const [supValue, setSupValue] = useState('');
  const [supReason, setSupReason] = useState('OPT_OUT');

  const canAccess = user && ['PLATFORM_ADMIN', 'SUPER_ADMIN', 'SALES_MANAGER', 'SALES_REP'].includes(user.role);
  const canManage =
    user?.role === 'PLATFORM_ADMIN' ||
    user?.role === 'SUPER_ADMIN' ||
    user?.role === 'SALES_MANAGER';

  const workbenchQuery = useQuery({
    queryKey: ['workbench', repFilter],
    queryFn: () => api.getWorkbench(repFilter || undefined),
    enabled: Boolean(canAccess),
  });

  const usersQuery = useQuery({
    queryKey: ['users', 'reps'],
    queryFn: api.getUsers,
    enabled: Boolean(canManage),
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['workbench'] });

  const createTaskMutation = useMutation({
    mutationFn: () =>
      api.createSalesTask({
        leadId: taskLeadId,
        title: taskTitle.trim(),
        taskType,
        priority: taskPriority,
        dueAt: new Date(taskDue).toISOString(),
      }),
    onSuccess: () => {
      setTaskTitle('');
      setFeedback('Follow-up task scheduled.');
      invalidate();
    },
    onError: (e: Error) => setFeedback(e.message),
  });

  const updateTaskMutation = useMutation({
    mutationFn: ({ id, status, dueAt }: { id: string; status?: string; dueAt?: string }) =>
      api.updateSalesTask(id, { status, dueAt }),
    onSuccess: () => {
      setFeedback('Task updated.');
      invalidate();
    },
  });

  const createDealMutation = useMutation({
    mutationFn: () => dealTaskId
      ? api.convertCompletedTaskToDeal(dealTaskId, {
        title: dealTitle.trim(),
        ...(dealValue.trim() ? { valuePkr: Number(dealValue) } : {}),
      })
      : api.createDeal({
        leadId: dealLeadId,
        title: dealTitle.trim(),
        ...(dealValue.trim() ? { valuePkr: Number(dealValue) } : {}),
      }),
    onSuccess: () => {
      setDealTaskId(null);
      setDealLeadId('');
      setDealTitle('');
      setDealValue('');
      setFeedback(dealTaskId ? 'Deal created from the completed follow-up.' : 'Deal created and linked to lead/company.');
      invalidate();
    },
    onError: (e: Error) => setFeedback(e.message),
  });

  const updateDealMutation = useMutation({
    mutationFn: ({ id, stage }: { id: string; stage: string }) =>
      api.updateDeal(id, { stage }),
    onSuccess: () => invalidate(),
  });

  const addSuppressionMutation = useMutation({
    mutationFn: () =>
      api.addSuppression({
        entryType: supType,
        value: supValue.trim(),
        reason: supReason,
      }),
    onSuccess: () => {
      setSupValue('');
      setFeedback('Suppression / Opt-out entry recorded. Exports & outreach now honor this rule.');
      invalidate();
    },
  });

  const removeSuppressionMutation = useMutation({
    mutationFn: (id: string) => api.removeSuppression(id),
    onSuccess: () => invalidate(),
  });

  if (!canAccess) {
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          Sales Workbench is available to Sales Reps, Sales Managers, and Super Admins.
        </CardContent>
      </Card>
    );
  }

  const data = workbenchQuery.data;

  function startDealConversion(task: SalesTaskItem) {
    if (!task.lead) return;
    setDealTaskId(task.id);
    setDealLeadId(task.leadId);
    setDealTitle(task.title);
    setDealValue('');
    setTab('deals');
    setFeedback('Review the deal title and enter a value only if it is known.');
  }

  function renderCompletedTask(task: SalesTaskItem) {
    return (
      <div key={task.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-xs">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Badge variant="outline">{task.taskType}</Badge>
            <span className="font-semibold text-sm">{task.title}</span>
            <Badge variant={task.status === 'CONVERTED' ? 'secondary' : 'outline'}>{task.status}</Badge>
          </div>
          <p className="text-muted-foreground">
            {task.lead?.company.name || 'Lead'} · Completed {task.completedAt ? new Date(task.completedAt).toLocaleString() : ''}
          </p>
        </div>
        {task.status === 'COMPLETED' && task.lead && (
          <Button size="sm" variant="outline" onClick={() => startDealConversion(task)}>
            Convert to Deal
          </Button>
        )}
      </div>
    );
  }

  function renderTaskRow(t: SalesTaskItem, isOverdue = false) {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    return (
      <div
        key={t.id}
        className={`flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-xs ${
          isOverdue ? 'border-destructive/40 bg-destructive/5' : ''
        }`}
      >
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Badge variant="outline">{t.taskType}</Badge>
            <span className="font-semibold text-sm">{t.title}</span>
            <Badge variant="secondary">{t.priority}</Badge>
          </div>
          <p className="text-muted-foreground">
            {t.lead?.company.name || 'Lead'} • Due: {new Date(t.dueAt).toLocaleString()}
            {t.assignedTo ? ` • Rep: ${t.assignedTo.name}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {t.lead && (
            <Link href={`/leads/${t.lead.id}`}>
              <Button size="sm" variant="ghost">Open Lead</Button>
            </Link>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => updateTaskMutation.mutate({ id: t.id, status: 'SNOOZED', dueAt: tomorrow })}
          >
            Snooze +1d
          </Button>
          <Button
            size="sm"
            onClick={() => updateTaskMutation.mutate({ id: t.id, status: 'COMPLETED' })}
          >
            <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Done
          </Button>
        </div>
      </div>
    );
  }

  function handleTaskSubmit(e: FormEvent) {
    e.preventDefault();
    if (!taskLeadId || !taskTitle.trim()) return;
    createTaskMutation.mutate();
  }

  function handleDealSubmit(e: FormEvent) {
    e.preventDefault();
    if ((!dealTaskId && !dealLeadId) || !dealTitle.trim()) return;
    createDealMutation.mutate();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Briefcase className="h-6 w-6 text-primary" /> Daily Sales Workbench
          </h2>
          <p className="text-sm text-muted-foreground">
            Prioritized tasks, overdue follow-ups, assigned leads, deals & opt-out safeguards
          </p>
        </div>

        {canManage && (
          <select
            aria-label="Filter by Sales Rep"
            className="h-9 rounded-md border border-input bg-background px-3 text-xs"
            value={repFilter}
            onChange={(e) => setRepFilter(e.target.value)}
          >
            <option value="">All Team Reps</option>
            {(usersQuery.data?.items ?? [])
              .filter((u) => ['SALES_REP', 'SALES_MANAGER', 'SUPER_ADMIN', 'PLATFORM_ADMIN'].includes(u.role))
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.role})
                </option>
              ))}
          </select>
        )}
      </div>

      {feedback && (
        <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          {feedback}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Overdue Tasks</p>
            <p className="text-2xl font-bold text-destructive">{data?.summary.overdueCount ?? 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Due Today</p>
            <p className="text-2xl font-bold">{data?.summary.dueTodayCount ?? 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Completed Today</p>
            <p className="text-2xl font-bold text-emerald-700">{data?.summary.completedTodayCount ?? 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Active Assigned Leads</p>
            <p className="text-2xl font-bold">{data?.summary.activeLeadsCount ?? 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Active Deals</p>
            <p className="text-2xl font-bold">{data?.summary.activeDealsCount ?? 0}</p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap gap-2 border-b pb-2">
        <Button size="sm" variant={tab === 'today' ? 'default' : 'outline'} onClick={() => setTab('today')}>
          <Clock className="mr-1.5 h-3.5 w-3.5" /> Today & Tasks
        </Button>
        <Button size="sm" variant={tab === 'leads' ? 'default' : 'outline'} onClick={() => setTab('leads')}>
          Assigned Leads ({data?.assignedLeads.length ?? 0})
        </Button>
        <Button size="sm" variant={tab === 'deals' ? 'default' : 'outline'} onClick={() => setTab('deals')}>
          <DollarSign className="mr-1.5 h-3.5 w-3.5" /> Deals ({data?.deals.length ?? 0})
        </Button>
        <Button size="sm" variant={tab === 'suppression' ? 'default' : 'outline'} onClick={() => setTab('suppression')}>
          <ShieldBan className="mr-1.5 h-3.5 w-3.5" /> Suppression / Opt-Outs ({data?.suppressions.length ?? 0})
        </Button>
      </div>

      {workbenchQuery.isLoading ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            Loading daily workbench...
          </CardContent>
        </Card>
      ) : tab === 'today' ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Schedule Follow-Up / Call / Meeting</CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleTaskSubmit} className="grid gap-2 md:grid-cols-5 text-xs">
                  <select
                    className="h-9 rounded border border-input bg-background px-2 md:col-span-2"
                    value={taskLeadId}
                    onChange={(e) => setTaskLeadId(e.target.value)}
                    required
                  >
                    <option value="">Select assigned lead...</option>
                    {(data?.assignedLeads ?? []).map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.company.name} ({l.status})
                      </option>
                    ))}
                  </select>
                  <Input
                    className="h-9 md:col-span-2"
                    placeholder="Next action (e.g. Call CFO on FBR API)"
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    required
                  />
                  <select
                    className="h-9 rounded border border-input bg-background px-2"
                    value={taskType}
                    onChange={(e) => setTaskType(e.target.value)}
                  >
                    <option value="CALL">CALL</option>
                    <option value="MEETING">MEETING</option>
                    <option value="EMAIL">EMAIL</option>
                    <option value="FOLLOW_UP">FOLLOW_UP</option>
                    <option value="MANAGER_REVIEW">MANAGER_REVIEW</option>
                  </select>
                  <select
                    className="h-9 rounded border border-input bg-background px-2"
                    value={taskPriority}
                    onChange={(e) => setTaskPriority(e.target.value)}
                  >
                    <option value="HIGH">HIGH</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="LOW">LOW</option>
                  </select>
                  <Input
                    type="datetime-local"
                    className="h-9 md:col-span-2"
                    value={taskDue}
                    onChange={(e) => setTaskDue(e.target.value)}
                    required
                  />
                  <Button type="submit" size="sm" className="md:col-span-2" disabled={createTaskMutation.isPending}>
                    <Plus className="mr-1 h-3.5 w-3.5" /> Add Task
                  </Button>
                </form>
              </CardContent>
            </Card>

            {(data?.overdueTasks ?? []).length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-destructive">Overdue Follow-Ups</h3>
                {(data?.overdueTasks ?? []).map((t) => renderTaskRow(t, true))}
              </div>
            )}

            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Due Today</h3>
              {(data?.dueTodayTasks ?? []).length === 0 ? (
                <p className="text-xs text-muted-foreground">No tasks due today.</p>
              ) : (
                (data?.dueTodayTasks ?? []).map((t) => renderTaskRow(t))
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Recent Completed Follow-Ups</h3>
              {(data?.completedTasks ?? []).length === 0 ? (
                <p className="text-xs text-muted-foreground">No recent completed follow-ups.</p>
              ) : (
                <div className="space-y-2">{data?.completedTasks.map(renderCompletedTask)}</div>
              )}
            </div>

            {(data?.upcomingTasks ?? []).length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-semibold">Upcoming</h3>
                {(data?.upcomingTasks ?? []).map((t) => renderTaskRow(t))}
              </div>
            )}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Recent Rep Activity</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {(data?.recentActivities ?? []).length === 0 ? (
                <p className="text-muted-foreground">No recent call/meeting notes logged.</p>
              ) : (
                (data?.recentActivities ?? []).map((act) => (
                  <div key={act.id} className="rounded border p-2.5 space-y-1">
                    <div className="flex justify-between">
                      <Badge variant="outline">{act.noteType}</Badge>
                      <span className="text-[11px] text-muted-foreground">
                        {new Date(act.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="font-medium">{act.lead?.company.name}</p>
                    <p className="text-muted-foreground">{act.content}</p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      ) : tab === 'leads' ? (
        <div className="space-y-2">
          {(data?.assignedLeads ?? []).length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                No active leads assigned.
              </CardContent>
            </Card>
          ) : (
            (data?.assignedLeads ?? []).map((l) => (
              <Card key={l.id} className={l.isSuppressed ? 'border-destructive/50' : ''}>
                <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Link href={`/leads/${l.id}`} className="text-sm font-semibold text-primary hover:underline">
                        {l.company.name}
                      </Link>
                      <Badge variant="outline">Score {Math.round(l.leadScore)}</Badge>
                      <Badge variant="secondary">{l.status}</Badge>
                      {l.isSuppressed && (
                        <Badge variant="outline" className="border-destructive/40 bg-destructive/10 text-destructive">
                          <AlertOctagon className="mr-1 h-3 w-3" /> SUPPRESSED — DO NOT CONTACT
                        </Badge>
                      )}
                    </div>
                    <p className="text-muted-foreground">
                      {[l.company.industry, l.company.city, l.primaryService].filter(Boolean).join(' • ')}
                    </p>
                    {l.suppressionReasons.length > 0 && (
                      <p className="text-destructive">{l.suppressionReasons.join(', ')}</p>
                    )}
                  </div>
                  <Link href={`/leads/${l.id}`}>
                    <Button size="sm" variant="outline">Open & Log Activity</Button>
                  </Link>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      ) : tab === 'deals' ? (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{dealTaskId ? 'Review Deal from Completed Follow-Up' : 'Create Deal from Lead'}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleDealSubmit} className="grid gap-2 md:grid-cols-4 text-xs">
                {dealTaskId ? (
                  <div className="h-9 rounded border border-input bg-muted px-2 py-2 text-muted-foreground md:col-span-1">
                    From completed follow-up
                  </div>
                ) : (
                  <select
                    className="h-9 rounded border border-input bg-background px-2"
                    value={dealLeadId}
                    onChange={(e) => setDealLeadId(e.target.value)}
                    required
                  >
                    <option value="">Select lead...</option>
                    {(data?.assignedLeads ?? []).map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.company.name}
                      </option>
                    ))}
                  </select>
                )}
                <Input
                  className="h-9 md:col-span-2"
                  placeholder="Deal title"
                  value={dealTitle}
                  onChange={(e) => setDealTitle(e.target.value)}
                  required
                />
                <Input
                  type="number"
                  min="0"
                  step="any"
                  className="h-9"
                  placeholder="Value (PKR, optional)"
                  value={dealValue}
                  onChange={(e) => setDealValue(e.target.value)}
                />
                <Button type="submit" size="sm" disabled={createDealMutation.isPending || (!dealTaskId && !dealLeadId)}>
                  {dealTaskId ? 'Confirm & Create Deal' : 'Create Deal'}
                </Button>
                {dealTaskId && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setDealTaskId(null);
                      setDealLeadId('');
                      setDealTitle('');
                      setDealValue('');
                    }}
                  >
                    Cancel conversion
                  </Button>
                )}
              </form>
            </CardContent>
          </Card>

          <div className="grid gap-3 md:grid-cols-2">
            {(data?.deals ?? []).map((d) => (
              <Card key={d.id}>
                <CardContent className="p-4 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-sm">{d.title}</p>
                      <p className="text-muted-foreground">
                        {d.company?.name} • {d.valuePkr > 0 ? `PKR ${d.valuePkr.toLocaleString()}` : 'Value unestimated'}
                      </p>
                    </div>
                    <select
                      className="h-8 rounded border border-input bg-background px-2 text-xs"
                      value={d.stage}
                      onChange={(e) => updateDealMutation.mutate({ id: d.id, stage: e.target.value })}
                    >
                      {['DISCOVERY', 'QUALIFICATION', 'PROPOSAL', 'NEGOTIATION', 'CLOSED_WON', 'CLOSED_LOST'].map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Add Suppression / Opt-Out Rule</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap items-end gap-2 text-xs">
              <div className="space-y-1">
                <Label>Type</Label>
                <select
                  className="h-9 rounded border border-input bg-background px-2"
                  value={supType}
                  onChange={(e) => setSupType(e.target.value as typeof supType)}
                >
                  <option value="DOMAIN">DOMAIN</option>
                  <option value="EMAIL">EMAIL</option>
                  <option value="PHONE">PHONE</option>
                  <option value="COMPANY">COMPANY</option>
                </select>
              </div>
              <div className="flex-1 min-w-[200px] space-y-1">
                <Label>Value</Label>
                <Input
                  className="h-9"
                  placeholder="example.pk or contact@example.pk"
                  value={supValue}
                  onChange={(e) => setSupValue(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Reason</Label>
                <select
                  className="h-9 rounded border border-input bg-background px-2"
                  value={supReason}
                  onChange={(e) => setSupReason(e.target.value)}
                >
                  <option value="OPT_OUT">OPT_OUT</option>
                  <option value="DO_NOT_CONTACT">DO_NOT_CONTACT</option>
                  <option value="BOUNCED">BOUNCED</option>
                  <option value="COMPLAINT">COMPLAINT</option>
                </select>
              </div>
              <Button
                size="sm"
                disabled={!supValue.trim() || addSuppressionMutation.isPending}
                onClick={() => addSuppressionMutation.mutate()}
              >
                Add Suppression
              </Button>
            </CardContent>
          </Card>

          <div className="space-y-2">
            {(data?.suppressions ?? []).map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded border px-3 py-2 text-xs">
                <div>
                  <Badge variant="outline" className="mr-2">{s.entryType}</Badge>
                  <span className="font-semibold">{s.value}</span>
                  <span className="ml-2 text-muted-foreground">({s.reason})</span>
                </div>
                {canManage && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => removeSuppressionMutation.mutate(s.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-destructive" />
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
