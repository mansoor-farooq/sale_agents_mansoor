'use client';

import { Suspense, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ShieldCheck, AlertCircle, Loader2, KeyRound } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const setUser = useAuthStore((s) => s.setUser);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [orgSlug, setOrgSlug] = useState('');
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (challengeToken) {
        const verified = await api.verifyMfaLogin(challengeToken, totpCode.trim());
        setUser(verified.user);
        const defaultHome = verified.user.role === 'PLATFORM_ADMIN' ? '/organizations' : '/dashboard';
        const next = searchParams.get('next') || defaultHome;
        router.replace(next);
        router.refresh();
        return;
      }

      const result = await api.login(
        email.trim(),
        password,
        undefined,
        orgSlug.trim() || undefined,
      );
      if ('mfaRequired' in result && result.mfaRequired) {
        setChallengeToken(result.challengeToken);
        setTotpCode('');
        return;
      }

      if ('user' in result) {
        setUser(result.user);
        const defaultHome = result.user.role === 'PLATFORM_ADMIN' ? '/organizations' : '/dashboard';
        const next = searchParams.get('next') || defaultHome;
        router.replace(next);
        router.refresh();
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach authentication service. Please verify API status.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card className="w-full max-w-md shadow-md">
      <CardHeader className="space-y-2 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
          {challengeToken ? (
            <KeyRound className="h-6 w-6" />
          ) : (
            <ShieldCheck className="h-6 w-6" />
          )}
        </div>
        <CardTitle className="text-2xl font-bold">
          {challengeToken ? 'Two-Factor Verification' : 'INFA Field Agent'}
        </CardTitle>
        <CardDescription>
          {challengeToken
            ? 'Enter the 6-digit code from your authenticator app'
            : 'Sign in to your company workspace'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {!challengeToken ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="email">Username or Work Email</Label>
                <Input
                  id="email"
                  type="text"
                  required
                  autoComplete="username"
                  placeholder="superadmin@infotech.com.pk or user@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="organization">Company workspace</Label>
                <Input
                  id="organization"
                  autoComplete="organization"
                  placeholder="infotech-solutions"
                  value={orgSlug}
                  onChange={(e) => setOrgSlug(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Enter the company slug if this email is registered with more than one company. Your session will stay within the selected company.
                </p>
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="totpCode">Authenticator Code (6 digits)</Label>
              <Input
                id="totpCode"
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                autoFocus
                placeholder="123456"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="px-0 text-xs"
                onClick={() => {
                  setChallengeToken(null);
                  setTotpCode('');
                  setError(null);
                }}
              >
                ← Back to email & password
              </Button>
            </div>
          )}

          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {challengeToken ? 'Verifying code...' : 'Signing in...'}
              </>
            ) : challengeToken ? (
              'Verify & Sign In'
            ) : (
              'Sign In'
            )}
          </Button>

          <p className="text-center text-xs text-muted-foreground">
            Protected by JWT httpOnly sessions, RBAC & server-side audit logging
          </p>
        </form>
      </CardContent>
    </Card>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="text-sm text-muted-foreground">Loading...</div>}>
      <LoginForm />
    </Suspense>
  );
}
