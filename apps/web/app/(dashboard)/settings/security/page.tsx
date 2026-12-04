'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck, LogOut, DatabaseBackup, AlertCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/ui/password-input';

export default function SecuritySettingsPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const canManageMfa = user?.role === 'SUPER_ADMIN' || user?.role === 'PLATFORM_ADMIN';
  const isPlatformAdmin = user?.role === 'PLATFORM_ADMIN';

  const meQuery = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: api.me,
  });

  const mfaEnabled = Boolean(meQuery.data?.mfaEnabled);

  // Password Change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwTotp, setPwTotp] = useState('');
  const [pwMessage, setPwMessage] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);

  // MFA Enrollment state (Super Admin)
  const [setupData, setSetupData] = useState<{ otpauthUrl: string; manualKey: string } | null>(null);
  const [mfaPassword, setMfaPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaMsg, setMfaMsg] = useState<string | null>(null);
  const [mfaErr, setMfaErr] = useState<string | null>(null);

  // Session Revocation
  const [sessionMsg, setSessionMsg] = useState<string | null>(null);

  // Audit Retention Policy (Super Admin)
  const retentionQuery = useQuery({
    queryKey: ['audit', 'retention'],
    queryFn: api.getAuditRetention,
    enabled: isPlatformAdmin,
  });
  const [retentionDays, setRetentionDays] = useState('365');
  const [purgeReason, setPurgeReason] = useState('');
  const [retentionMsg, setRetentionMsg] = useState<string | null>(null);

  useEffect(() => {
    if (retentionQuery.data?.retentionDays) {
      setRetentionDays(String(retentionQuery.data.retentionDays));
    }
  }, [retentionQuery.data]);

  const changePasswordMutation = useMutation({
    mutationFn: () => api.changePassword(currentPassword, newPassword, pwTotp || undefined),
    onSuccess: (res) => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwTotp('');
      setPwError(null);
      setPwMessage(res.message || 'Password updated securely.');
      void qc.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
    onError: (err) => {
      setPwMessage(null);
      setPwError(err instanceof ApiError ? err.message : 'Failed to change password.');
    },
  });

  const setupMfaMutation = useMutation({
    mutationFn: () => api.setupMfa(),
    onSuccess: (data) => {
      setSetupData(data);
      setMfaErr(null);
      setMfaMsg('Scan or enter the setup key in your authenticator app, then verify below.');
    },
    onError: (err) => {
      setMfaErr(err instanceof ApiError ? err.message : 'Unable to start MFA setup.');
    },
  });

  const enableMfaMutation = useMutation({
    mutationFn: () => api.enableMfa(mfaPassword, mfaCode),
    onSuccess: () => {
      setSetupData(null);
      setMfaPassword('');
      setMfaCode('');
      setMfaErr(null);
      setMfaMsg('Two-factor authentication (TOTP) is now enabled for your Super Admin account.');
      void qc.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
    onError: (err) => {
      setMfaErr(err instanceof ApiError ? err.message : 'MFA verification failed.');
    },
  });

  const disableMfaMutation = useMutation({
    mutationFn: () => api.disableMfa(mfaPassword, mfaCode),
    onSuccess: () => {
      setMfaPassword('');
      setMfaCode('');
      setMfaErr(null);
      setMfaMsg('Two-factor authentication has been disabled.');
      void qc.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
    onError: (err) => {
      setMfaErr(err instanceof ApiError ? err.message : 'Unable to disable MFA.');
    },
  });

  const revokeSessionsMutation = useMutation({
    mutationFn: () => api.revokeSessions(false),
    onSuccess: (res) => {
      setSessionMsg(res.message);
    },
  });

  const updateRetentionMutation = useMutation({
    mutationFn: () => api.updateAuditRetention(Number(retentionDays)),
    onSuccess: (res) => {
      setRetentionMsg(`Audit retention window saved (${res.retentionDays} days).`);
      void qc.invalidateQueries({ queryKey: ['audit', 'retention'] });
    },
  });

  const purgeMutation = useMutation({
    mutationFn: () => api.purgeAuditRetention(purgeReason.trim()),
    onSuccess: (res) => {
      setPurgeReason('');
      setRetentionMsg(
        `Retention cleanup completed: removed ${res.deletedCount} record(s) older than ${res.retentionDays} days.`,
      );
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
  });

  function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setPwError(null);
    setPwMessage(null);
    if (newPassword !== confirmPassword) {
      setPwError('New password and confirmation do not match.');
      return;
    }
    changePasswordMutation.mutate();
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Security</h2>
        <p className="text-sm text-muted-foreground">
          Manage your password, active sessions, and multi-factor authentication.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Password Change */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4 text-primary" />
              Change Password
            </CardTitle>
            <CardDescription>
              Requires current password confirmation{mfaEnabled ? ' and your 6-digit MFA code' : ''}.
              Credentials are never logged.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleChangePassword} className="space-y-3">
              {pwError && (
                <div role="alert" className="flex items-center gap-2 rounded bg-destructive/10 p-2.5 text-xs text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{pwError}</span>
                </div>
              )}
              {pwMessage && (
                <div className="rounded bg-emerald-50 border border-emerald-200 p-2.5 text-xs text-emerald-900">
                  {pwMessage}
                </div>
              )}

              <div className="space-y-1">
                <Label htmlFor="currentPassword">Current Password</Label>
                <PasswordInput
                  id="currentPassword"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="newPassword">New Password (min 8 characters)</Label>
                <PasswordInput
                  id="newPassword"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="confirmPassword">Confirm New Password</Label>
                <PasswordInput
                  id="confirmPassword"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
              {mfaEnabled && (
                <div className="space-y-1">
                  <Label htmlFor="pwTotp">Authenticator Code</Label>
                  <Input
                    id="pwTotp"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    placeholder="123456"
                    value={pwTotp}
                    onChange={(e) => setPwTotp(e.target.value.replace(/\D/g, ''))}
                  />
                </div>
              )}
              <Button type="submit" size="sm" disabled={changePasswordMutation.isPending}>
                Update Password
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Session Revocation + MFA */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <LogOut className="h-4 w-4 text-primary" />
                Active Session Control
              </CardTitle>
              <CardDescription>
                Invalidate previously issued access & refresh tokens across other devices.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {sessionMsg && (
                <p className="rounded bg-emerald-50 border border-emerald-200 p-2 text-xs text-emerald-900">
                  {sessionMsg}
                </p>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={revokeSessionsMutation.isPending}
                onClick={() => revokeSessionsMutation.mutate()}
              >
                Revoke Prior Sessions
              </Button>
            </CardContent>
          </Card>

          {canManageMfa && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    Account TOTP MFA
                  </CardTitle>
                  <Badge variant={mfaEnabled ? 'default' : 'outline'}>
                    {mfaEnabled ? 'Enabled' : 'Disabled'}
                  </Badge>
                </div>
                <CardDescription>
                  Encrypted TOTP secret at rest (AES-256-GCM). Protects sign-in and password changes.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {mfaErr && (
                  <div role="alert" className="rounded bg-destructive/10 p-2 text-destructive">
                    {mfaErr}
                  </div>
                )}
                {mfaMsg && (
                  <div className="rounded bg-emerald-50 border border-emerald-200 p-2 text-emerald-900">
                    {mfaMsg}
                  </div>
                )}

                {!mfaEnabled && !setupData && (
                  <Button
                    size="sm"
                    onClick={() => setupMfaMutation.mutate()}
                    disabled={setupMfaMutation.isPending}
                  >
                    Enroll Authenticator MFA
                  </Button>
                )}

                {!mfaEnabled && setupData && (
                  <div className="space-y-3 rounded-md border p-3 bg-muted/30">
                    <p className="font-semibold">Authenticator Setup Key (shown once):</p>
                    <p className="font-mono text-xs break-all rounded bg-background p-2 border">
                      {setupData.manualKey}
                    </p>
                    <p className="text-[11px] text-muted-foreground break-all">
                      URI: {setupData.otpauthUrl}
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <PasswordInput
                        placeholder="Confirm current password"
                        value={mfaPassword}
                        onChange={(e) => setMfaPassword(e.target.value)}
                      />
                      <Input
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="6-digit TOTP code"
                        value={mfaCode}
                        onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ''))}
                      />
                    </div>
                    <Button
                      size="sm"
                      disabled={!mfaPassword || mfaCode.length !== 6 || enableMfaMutation.isPending}
                      onClick={() => enableMfaMutation.mutate()}
                    >
                      Verify & Enable MFA
                    </Button>
                  </div>
                )}

                {mfaEnabled && (
                  <div className="space-y-2 rounded-md border p-3">
                    <p className="font-medium">Disable MFA (requires current password + TOTP):</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <PasswordInput
                        placeholder="Current password"
                        value={mfaPassword}
                        onChange={(e) => setMfaPassword(e.target.value)}
                      />
                      <Input
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="6-digit TOTP code"
                        value={mfaCode}
                        onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ''))}
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={!mfaPassword || mfaCode.length !== 6 || disableMfaMutation.isPending}
                      onClick={() => disableMfaMutation.mutate()}
                    >
                      Disable MFA
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {isPlatformAdmin && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <DatabaseBackup className="h-4 w-4 text-primary" />
              Audit Retention & Safe Cleanup Policy
            </CardTitle>
            <CardDescription>
              Audit logs are database-enforced append-only. Records inside the retention period cannot be removed.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            {retentionMsg && (
              <div className="rounded bg-emerald-50 border border-emerald-200 p-2.5 text-emerald-900">
                {retentionMsg}
              </div>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <Label htmlFor="retentionDays">Retention Window (30–3650 days)</Label>
                <Input
                  id="retentionDays"
                  type="number"
                  min={30}
                  max={3650}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(e.target.value)}
                  className="w-40"
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={updateRetentionMutation.isPending}
                onClick={() => updateRetentionMutation.mutate()}
              >
                Save Retention Policy
              </Button>
              <span className="text-muted-foreground">
                Eligible records older than window: {retentionQuery.data?.eligibleForPurgeCount ?? 0}
              </span>
            </div>

            <div className="flex flex-wrap items-end gap-3 border-t pt-3">
              <div className="space-y-1 flex-1 min-w-[240px]">
                <Label htmlFor="purgeReason">Cleanup Reason (min 5 chars)</Label>
                <Input
                  id="purgeReason"
                  placeholder="Scheduled quarterly compliance retention cleanup"
                  value={purgeReason}
                  onChange={(e) => setPurgeReason(e.target.value)}
                />
              </div>
              <Button
                size="sm"
                variant="destructive"
                disabled={purgeReason.trim().length < 5 || purgeMutation.isPending}
                onClick={() => purgeMutation.mutate()}
              >
                Purge Expired Records Only
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
