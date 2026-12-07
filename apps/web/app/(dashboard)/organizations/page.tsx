'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Pencil, Plus, ShieldAlert, UserPlus, X } from 'lucide-react';
import { api } from '@/lib/api';
import { formatRoleLabel, type OrganizationRecord } from '@/lib/types';
import { TENANT_MODULES } from '@infa/shared-types';
import { useAuthStore } from '@/stores/auth-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/ui/password-input';

export default function OrganizationsPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const isPlatformAdmin = user?.role === 'PLATFORM_ADMIN';

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [market, setMarket] = useState<'PAKISTAN' | 'INTERNATIONAL'>('PAKISTAN');
  const [customServices, setCustomServices] = useState('');
  const [enabledModules, setEnabledModules] = useState<string[]>([...TENANT_MODULES]);
  const [enabledServices, setEnabledServices] = useState<string[] | null>(null);
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  const [targetOrg, setTargetOrg] = useState<OrganizationRecord | null>(null);
  const [deactivatingOrg, setDeactivatingOrg] = useState<OrganizationRecord | null>(null);
  const [editingOrg, setEditingOrg] = useState<OrganizationRecord | null>(null);
  const [editOrgName, setEditOrgName] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const orgsQuery = useQuery({
    queryKey: ['organizations'],
    queryFn: api.getOrganizations,
    enabled: Boolean(isPlatformAdmin),
  });
  const serviceCatalogQuery = useQuery({
    queryKey: ['organization-service-catalog'],
    queryFn: api.getOrganizationServiceCatalog,
    enabled: Boolean(isPlatformAdmin),
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['organizations'] });

  const createOrgMutation = useMutation({
    mutationFn: () =>
      api.createOrganization({
        name: name.trim(),
        market,
        enabledModules,
        enabledServices: enabledServices ?? serviceCatalogQuery.data?.filter((service) => service.isActive).map((service) => service.code) ?? [],
        ...(customServices.trim() ? { customServices: customServices.trim() } : {}),
        ...(slug.trim() ? { slug: slug.trim() } : {}),
        ...(adminEmail.trim()
          ? {
              adminName: adminName.trim(),
              adminEmail: adminEmail.trim(),
              adminPassword,
            }
          : {}),
      }),
    onSuccess: (res) => {
      setName('');
      setSlug('');
      setCustomServices('');
      setEnabledModules([...TENANT_MODULES]);
      setEnabledServices(null);
      setAdminName('');
      setAdminEmail('');
      setAdminPassword('');
      setFeedback(
        `Company "${res.org.name}" created${res.orgAdmin ? ' with its Company Admin account' : ''}.`,
      );
      invalidate();
    },
    onError: (e: Error) => setFeedback(e.message),
  });

  const toggleOrgMutation = useMutation({
    mutationFn: ({
      id,
      name: nextName,
      isActive,
      enabledModules,
      enabledServiceCodes,
    }: {
      id: string;
      name?: string;
      isActive?: boolean;
      enabledModules?: string[];
      enabledServiceCodes?: string[];
    }) => api.updateOrganization(id, { name: nextName, isActive, enabledModules, enabledServiceCodes }),
    onSuccess: () => {
      setEditingOrg(null);
      invalidate();
    },
    onError: (e: Error) => setFeedback(e.message),
  });

  const addOrgAdminMutation = useMutation({
    mutationFn: () =>
      api.createOrganizationAdmin(targetOrg!.id, {
        name: newAdminName.trim(),
        email: newAdminEmail.trim(),
        password: newAdminPassword,
      }),
    onSuccess: (created) => {
      setTargetOrg(null);
      setNewAdminName('');
      setNewAdminEmail('');
      setNewAdminPassword('');
      setFeedback(
        `Company Admin (${created.email}) created for ${targetOrg?.name}. They must change the initial password at first sign-in.`,
      );
      invalidate();
    },
    onError: (e: Error) => setFeedback(e.message),
  });

  const setUserActiveMutation = useMutation({
    mutationFn: ({ orgId, userId, isActive }: { orgId: string; userId: string; isActive: boolean }) =>
      api.setOrganizationUserActive(orgId, userId, isActive),
    onSuccess: (updated) => {
      setFeedback(`${updated.isActive ? 'Activated' : 'Blocked'} ${updated.email}.`);
      invalidate();
    },
    onError: (e: Error) => setFeedback(e.message),
  });

  if (user && !isPlatformAdmin) {
    return (
      <Card>
        <CardContent className="p-8 text-center space-y-2">
          <ShieldAlert className="mx-auto h-8 w-8 text-destructive" />
          <h3 className="text-base font-semibold">403 — Sales Agent Team Admin Access Required</h3>
          <p className="text-xs text-muted-foreground">
            Company Admins manage only their assigned company. Multi-company control is restricted to Sales Agent Team Admin.
          </p>
        </CardContent>
      </Card>
    );
  }

  function handleCreateOrg(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setFeedback(null);
    createOrgMutation.mutate();
  }

  function handleAddAdmin(e: FormEvent) {
    e.preventDefault();
    if (!targetOrg) return;
    setFeedback(null);
    addOrgAdminMutation.mutate();
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2">
          <Building2 className="h-6 w-6 text-primary" /> Platform Organizations
        </h2>
        <p className="text-sm text-muted-foreground">
          Manage companies, enable modules, and provision each company&apos;s own Company Admin.
        </p>
      </div>

      {feedback && (
        <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          {feedback}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Create Company & assign access</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateOrg} autoComplete="off" className="grid gap-3 md:grid-cols-3 text-xs">
            <div className="space-y-1">
                <Label>Company Name</Label>
              <Input
                required
                placeholder="InfoTech Solutions Sales Team"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Slug (Optional)</Label>
              <Input
                placeholder="shangrila-sales"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Target Market</Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-xs"
                value={market}
                onChange={(e) => setMarket(e.target.value as 'PAKISTAN' | 'INTERNATIONAL')}
              >
                <option value="PAKISTAN">Pakistan (Local + Global Sources)</option>
                <option value="INTERNATIONAL">International / Global</option>
              </select>
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label>Company services / offerings (Optional)</Label>
              <Input
                placeholder="e.g. FMCG Distribution, Retail Supply, Export B2B (blank copies the current service template)"
                value={customServices}
                onChange={(e) => setCustomServices(e.target.value)}
              />
            </div>
            <fieldset className="space-y-2 rounded-md border p-3 md:col-span-3">
              <legend className="px-1 font-medium">Modules assigned to this company</legend>
              <p className="text-muted-foreground">The Company Admin and team can use only these enabled modules, subject to their role.</p>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {TENANT_MODULES.map((module) => (
                  <label key={module} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={enabledModules.includes(module)}
                      onChange={(event) => setEnabledModules((current) =>
                        event.target.checked
                          ? [...current, module]
                          : current.filter((item) => item !== module),
                      )}
                    />
                    <span>{module}</span>
                  </label>
                ))}
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => setEnabledModules([...TENANT_MODULES])}>
                Enable all modules
              </Button>
            </fieldset>
            <fieldset className="space-y-2 rounded-md border p-3 md:col-span-3">
              <legend className="px-1 font-medium">Services assigned to this company</legend>
              {serviceCatalogQuery.isLoading ? (
                <p className="text-muted-foreground">Loading service catalog...</p>
              ) : serviceCatalogQuery.isError ? (
                <p role="alert" className="text-destructive">Could not load services: {(serviceCatalogQuery.error as Error).message}</p>
              ) : serviceCatalogQuery.data?.length ? (
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {serviceCatalogQuery.data.map((service) => {
                    const selected = enabledServices ?? serviceCatalogQuery.data!.filter((item) => item.isActive).map((item) => item.code);
                    return (
                      <label key={service.code} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selected.includes(service.code)}
                          onChange={(event) => setEnabledServices((current) => {
                            const base = current ?? serviceCatalogQuery.data!.filter((item) => item.isActive).map((item) => item.code);
                            return event.target.checked
                              ? [...base, service.code]
                              : base.filter((code) => code !== service.code);
                          })}
                        />
                        <span>{service.name}</span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <p className="text-muted-foreground">No shared service catalog is configured yet. Add offerings above or configure company services after creation.</p>
              )}
            </fieldset>
            <div className="space-y-1">
              <Label>Company Admin Name (Optional)</Label>
              <Input
                placeholder="Full name"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Company Admin Email</Label>
              <Input
                type="email"
                autoComplete="off"
                placeholder="admin@company.com"
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Company Admin Initial Password (Min 8 chars)</Label>
              <PasswordInput
                autoComplete="new-password"
                minLength={8}
                placeholder="One-time setup password"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" disabled={createOrgMutation.isPending}>
                <Plus className="mr-1.5 h-4 w-4" /> Create company
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {orgsQuery.isLoading ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            Loading organizations...
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {(orgsQuery.data ?? []).map((org) => (
            <Card key={org.id}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">{org.name}</CardTitle>
                    <p className="text-xs text-muted-foreground">Slug: {org.slug}</p>
                  </div>
                  <Badge variant={org.isActive ? 'default' : 'secondary'}>
                    {org.isActive ? 'Active' : 'Inactive'}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="flex flex-wrap gap-3 text-muted-foreground">
                  <span>Users: <strong className="text-foreground">{org._count?.users ?? 0}</strong></span>
                  <span>Companies: <strong className="text-foreground">{org._count?.companies ?? 0}</strong></span>
                  <span>Leads: <strong className="text-foreground">{org._count?.leads ?? 0}</strong></span>
                  <span>Campaigns: <strong className="text-foreground">{org._count?.campaigns ?? 0}</strong></span>
                  <span>Services: <strong className="text-foreground">{org._count?.services ?? 0}</strong></span>
                </div>

                <div className="space-y-1">
                  <p className="font-semibold text-[11px] text-muted-foreground">Enabled Modules</p>
                  <div className="flex flex-wrap gap-1.5">
                    {TENANT_MODULES.map((mod) => {
                      const currentModules = org.enabledModules ?? [...TENANT_MODULES];
                      const active = currentModules.includes(mod);
                      return (
                        <button
                          key={mod}
                          type="button"
                          onClick={() => {
                            const next = active
                              ? currentModules.filter((m) => m !== mod)
                              : [...currentModules, mod];
                            toggleOrgMutation.mutate({ id: org.id, enabledModules: next });
                          }}
                          className={`rounded border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                            active
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border text-muted-foreground opacity-60'
                          }`}
                        >
                          {mod}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1">
                  <p className="font-semibold text-[11px] text-muted-foreground">Company Services</p>
                  {org.services?.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {org.services.map((service) => (
                        <button
                          key={service.id}
                          type="button"
                          onClick={() => {
                            const services = org.services ?? [];
                            const next = service.isActive
                              ? services.filter((item) => item.isActive && item.code !== service.code).map((item) => item.code)
                              : [...services.filter((item) => item.isActive).map((item) => item.code), service.code];
                            toggleOrgMutation.mutate({ id: org.id, enabledServiceCodes: next });
                          }}
                          className={`rounded border px-2 py-0.5 text-[10px] font-medium transition-colors ${service.isActive ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground opacity-60'}`}
                        >
                          {service.name}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-muted-foreground">No services configured for this company.</p>
                  )}
                </div>

                <div className="space-y-1">
                  <p className="font-semibold text-[11px] text-muted-foreground">Company Users</p>
                  {(org.users ?? []).length === 0 ? (
                    <p className="text-muted-foreground">No admin assigned yet.</p>
                  ) : (
                    (org.users ?? []).map((u) => (
                      <div key={u.id} className="flex items-center justify-between gap-2 rounded border px-2 py-1">
                        <span>{u.name} ({u.email})</span>
                        <div className="flex items-center gap-2">
                          <Badge variant={u.isActive ? 'outline' : 'secondary'}>
                            {u.isActive ? formatRoleLabel(u.role) : 'Blocked'}
                          </Badge>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={setUserActiveMutation.isPending}
                            onClick={() => setUserActiveMutation.mutate({ orgId: org.id, userId: u.id, isActive: !u.isActive })}
                          >
                            {u.isActive ? 'Block user' : 'Unblock'}
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setEditingOrg(org);
                      setEditOrgName(org.name);
                    }}
                  >
                    <Pencil className="mr-1 h-3.5 w-3.5" /> Edit company
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setTargetOrg(org)}>
                    <UserPlus className="mr-1 h-3.5 w-3.5" /> Add Company Admin
                  </Button>
                  <Button
                    size="sm"
                    variant={org.isActive ? 'destructive' : 'outline'}
                    className={!org.isActive ? 'border-emerald-500/40 text-emerald-700 hover:bg-emerald-50' : undefined}
                    disabled={toggleOrgMutation.isPending}
                    onClick={() => {
                      if (org.isActive) setDeactivatingOrg(org);
                      else toggleOrgMutation.mutate({ id: org.id, isActive: true });
                    }}
                  >
                    {org.isActive ? <><X className="mr-1 h-3.5 w-3.5" /> Deactivate company</> : 'Activate company'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {editingOrg && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit Company"
          className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <Card className="w-full max-w-md shadow-xl">
            <CardHeader>
              <CardTitle className="text-base">Edit Company</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!editOrgName.trim()) return;
                  toggleOrgMutation.mutate({
                    id: editingOrg.id,
                    name: editOrgName.trim(),
                  });
                }}
                className="space-y-3 text-xs"
              >
                <div className="space-y-1">
                  <Label>Company Name</Label>
                  <Input
                    required
                    value={editOrgName}
                    onChange={(e) => setEditOrgName(e.target.value)}
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setEditingOrg(null)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={toggleOrgMutation.isPending}>
                    Save Changes
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {targetOrg && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add Company Admin"
          className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle className="text-base">
                Add Company Admin for {targetOrg.name}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleAddAdmin} className="space-y-3 text-xs">
                <p className="text-muted-foreground">
                  This creates a <strong>Company Admin</strong> inside {targetOrg.name}. The account can manage only this company&apos;s users, settings, and enabled modules. Change the initial password at first sign-in.
                </p>
                <div className="space-y-1">
                  <Label>Full Name</Label>
                  <Input required value={newAdminName} onChange={(e) => setNewAdminName(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>Email</Label>
                  <Input required type="email" value={newAdminEmail} onChange={(e) => setNewAdminEmail(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>Initial Password (Min 8 chars)</Label>
                  <PasswordInput required minLength={8} value={newAdminPassword} onChange={(e) => setNewAdminPassword(e.target.value)} />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setTargetOrg(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={addOrgAdminMutation.isPending}>
                    Create Company Admin
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {deactivatingOrg && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="deactivate-company-title"
          className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <Card className="w-full max-w-md shadow-xl">
            <CardHeader>
              <CardTitle id="deactivate-company-title" className="text-base">Deactivate {deactivatingOrg.name}?</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <p className="text-muted-foreground">
                This blocks sign-in and API access for this company. Its users and sales data remain stored. You can reactivate it later.
              </p>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setDeactivatingOrg(null)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={toggleOrgMutation.isPending}
                  onClick={() => {
                    const id = deactivatingOrg.id;
                    setDeactivatingOrg(null);
                    toggleOrgMutation.mutate({ id, isActive: false });
                  }}
                >
                  Deactivate company
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
