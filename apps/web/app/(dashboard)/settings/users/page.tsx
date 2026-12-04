'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info, MailCheck, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { formatRoleLabel, type UserRole } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';

const ROLES: UserRole[] = [
  'SUPER_ADMIN',
  'SALES_MANAGER',
  'RESEARCHER',
  'SALES_REP',
  'READ_ONLY',
];

const ROLE_RIGHTS: Record<Exclude<UserRole, 'PLATFORM_ADMIN'>, string> = {
  SUPER_ADMIN:
    'Manage users, team roles, company services and settings, and all modules enabled for this company. No other-company or platform audit access.',
  SALES_MANAGER:
    'Run and manage campaigns, assign team leads and follow-ups, and view team pipeline and reports. Cannot manage company users or settings.',
  RESEARCHER:
    'Build ICPs, research companies, run discovery, and review research results. Cannot administer users or company settings.',
  SALES_REP:
    'Work assigned leads, update sales progress, add notes, and manage own follow-ups and deals.',
  READ_ONLY:
    'View permitted dashboard and analytics information. Cannot change sales records or manage users.',
};

export default function UsersSettingsPage() {
  const currentUser = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const isAdmin = currentUser?.role === 'SUPER_ADMIN';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('SALES_REP');

  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [formNotice, setFormNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const usersQuery = useQuery({
    queryKey: ['users', 'list'],
    queryFn: api.getUsers,
    enabled:
      currentUser?.role === 'SUPER_ADMIN' ||
      currentUser?.role === 'SALES_MANAGER',
  });

  const detailsQuery = useQuery({
    queryKey: ['users', 'details', selectedUserId],
    queryFn: () => api.getUserDetails(selectedUserId!),
    enabled: Boolean(isAdmin && selectedUserId),
  });

  const createMutation = useMutation({
    mutationFn: () => api.createUser({ name, email, password, role }),
    onMutate: () => setFormNotice(null),
    onSuccess: (createdUser) => {
      setName('');
      setEmail('');
      setPassword('');
      setRole('SALES_REP');
      setFormNotice({
        kind: 'success',
        text: `${createdUser.name} was added to your current company as ${formatRoleLabel(createdUser.role)}. They must change the initial password after signing in.`,
      });
      void qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (error: Error) => setFormNotice({ kind: 'error', text: error.message }),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      api.toggleUserActive(id, active),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['users'] }),
  });

  const roleMutation = useMutation({
    mutationFn: ({ id, nextRole }: { id: string; nextRole: UserRole }) =>
      api.updateUserRole(id, nextRole),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['users'] });
      if (selectedUserId) {
        void qc.invalidateQueries({ queryKey: ['users', 'details', selectedUserId] });
      }
    },
  });

  const recoveryMutation = useMutation({
    mutationFn: (id: string) => api.initiateUserRecovery(id),
    onSuccess: (res) => {
      setRecoveryNotice(
        `Password recovery initiated (expires ${new Date(res.expiresAt).toLocaleString()}). Credentials are never displayed or logged.`,
      );
    },
  });

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !email.trim() || !password) return;
    createMutation.mutate();
  }

  function openUserDetails(id: string) {
    setSelectedUserId(id);
    setRecoveryNotice(null);
  }

  const details = detailsQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Team Users</h2>
        <p className="text-sm text-muted-foreground">
          Create and manage users for {currentUser?.org?.name || 'your company'}.
        </p>
      </div>

      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add Team Member</CardTitle>
            <p className="text-sm text-muted-foreground">
              New users are automatically linked to your current company. You do not need to enter a company name.
            </p>
          </CardHeader>
          <CardContent>
            {formNotice && (
              <div
                role={formNotice.kind === 'error' ? 'alert' : 'status'}
                className={`mb-3 rounded-md border px-3 py-2 text-sm ${
                  formNotice.kind === 'error'
                    ? 'border-destructive/40 bg-destructive/10 text-destructive'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                }`}
              >
                {formNotice.text}
              </div>
            )}
            <form onSubmit={handleCreate} autoComplete="off" className="grid gap-3 md:grid-cols-5">
              <Input
                required
                placeholder="Full name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <Input
                required
                type="email"
                autoComplete="off"
                placeholder="user@infotech.com.pk"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <PasswordInput
                required
                autoComplete="new-password"
                placeholder="Min 8 chars"
                minLength={8}
                maxLength={128}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <select
                aria-label="New user role"
                className="h-10 rounded-md border border-input bg-background px-2 text-sm"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {formatRoleLabel(r)}
                  </option>
                ))}
              </select>
              <Button type="submit" disabled={createMutation.isPending}>
                Create User
              </Button>
            </form>
            <div className="mt-3 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground" aria-live="polite">
              <span className="font-semibold text-foreground">{formatRoleLabel(role)} rights: </span>
              {ROLE_RIGHTS[role as Exclude<UserRole, 'PLATFORM_ADMIN'>]}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        {usersQuery.isError && (
          <CardContent className="pb-0">
            <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              Could not load company users: {(usersQuery.error as Error).message}
            </p>
          </CardContent>
        )}
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-muted/40 text-muted-foreground">
              <tr>
                <th className="p-3 font-medium">Name</th>
                <th className="p-3 font-medium">Email</th>
                <th className="p-3 font-medium">Role</th>
                <th className="p-3 font-medium">MFA</th>
                <th className="p-3 font-medium">Status</th>
                <th className="p-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(usersQuery.data?.items ?? []).map((u) => (
                <tr key={u.id} className="border-b last:border-0">
                  <td className="p-3 font-semibold">{u.name}</td>
                  <td className="p-3 text-muted-foreground">{u.email}</td>
                  <td className="p-3">
                    {isAdmin && u.id !== currentUser?.id ? (
                      <select
                        aria-label={`Role for ${u.name}`}
                        className="rounded border bg-background px-2 py-1 text-xs"
                        value={u.role}
                        onChange={(e) =>
                          roleMutation.mutate({
                            id: u.id,
                            nextRole: e.target.value as UserRole,
                          })
                        }
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {formatRoleLabel(r)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <Badge title={ROLE_RIGHTS[u.role as Exclude<UserRole, 'PLATFORM_ADMIN'>]}>
                        {formatRoleLabel(u.role)}
                      </Badge>
                    )}
                  </td>
                  <td className="p-3">
                    <Badge variant={u.mfaEnabled ? 'default' : 'outline'}>
                      {u.mfaEnabled ? 'MFA On' : 'MFA Off'}
                    </Badge>
                  </td>
                  <td className="p-3">
                    <Badge variant={u.isActive ? 'secondary' : 'outline'}>
                      {u.isActive ? 'Active' : 'Inactive'}
                    </Badge>
                  </td>
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      {isAdmin && (
                        <Button
                          size="sm"
                          variant="outline"
                          title="View User Security Profile"
                          aria-label={`View details for ${u.name}`}
                          onClick={() => openUserDetails(u.id)}
                        >
                          <Info className="h-3.5 w-3.5 mr-1" /> Details
                        </Button>
                      )}
                      {isAdmin && u.id !== currentUser?.id && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            toggleMutation.mutate({ id: u.id, active: !u.isActive })
                          }
                        >
                          {u.isActive ? 'Deactivate' : 'Activate'}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {isAdmin && selectedUserId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="User Security Details"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <Card className="w-full max-w-lg shadow-xl">
            <CardHeader className="flex flex-row items-start justify-between border-b pb-3">
              <div>
                <CardTitle className="text-lg">
                  {details?.name ?? 'Loading user details...'}
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Super Admin Security & Activity Profile
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                aria-label="Close user details"
                onClick={() => setSelectedUserId(null)}
              >
                <X className="h-4 w-4" />
              </Button>
            </CardHeader>

            <CardContent className="space-y-4 pt-4 text-xs">
              {detailsQuery.isLoading && (
                <p className="text-muted-foreground">Loading detailed user data...</p>
              )}

              {details && (
                <>
                  <div className="grid grid-cols-2 gap-3 rounded-md border p-3 bg-muted/20">
                    <div>
                      <p className="text-muted-foreground">Email</p>
                      <p className="mt-0.5 font-medium truncate">{details.email}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Role & Status</p>
                      <div className="mt-1 flex items-center gap-1.5">
                        <Badge>{details.role}</Badge>
                        <Badge variant={details.isActive ? 'secondary' : 'outline'}>
                          {details.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                      </div>
                    </div>
                    <div>
                      <p className="text-muted-foreground">MFA Status</p>
                      <p className="mt-0.5 inline-flex items-center gap-1 font-medium">
                        <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                        {details.mfaEnabled ? 'TOTP Enabled' : 'Not Enrolled'}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">User ID</p>
                      <p className="mt-0.5 font-mono text-[11px] truncate">{details.id}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Created At</p>
                      <p className="mt-0.5">{new Date(details.createdAt).toLocaleString()}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Last Login</p>
                      <p className="mt-0.5">
                        {details.lastLoginAt
                          ? new Date(details.lastLoginAt).toLocaleString()
                          : 'Never'}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-5 gap-2 text-center">
                    {[
                      ['Assigned', details._count?.assignedLeads ?? 0],
                      ['Approved', details._count?.approvedLeads ?? 0],
                      ['Campaigns', details._count?.campaigns ?? 0],
                      ['Notes', details._count?.leadNotes ?? 0],
                      ['Audits', details._count?.auditLogs ?? 0],
                    ].map(([label, val]) => (
                      <div key={String(label)} className="rounded border p-2">
                        <p className="text-base font-bold">{val}</p>
                        <p className="text-[10px] text-muted-foreground">{label}</p>
                      </div>
                    ))}
                  </div>

                  {recoveryNotice && (
                    <div className="rounded-md border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-900">
                      {recoveryNotice}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t">
                    <Link href={`/audit-center?userId=${details.id}`}>
                      <Button size="sm" variant="outline" className="gap-1.5">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        View Audit Timeline
                      </Button>
                    </Link>

                    <Button
                      size="sm"
                      variant="outline"
                      disabled={recoveryMutation.isPending}
                      onClick={() => recoveryMutation.mutate(details.id)}
                      className="gap-1.5"
                    >
                      <MailCheck className="h-3.5 w-3.5" />
                      Initiate Password Recovery
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
