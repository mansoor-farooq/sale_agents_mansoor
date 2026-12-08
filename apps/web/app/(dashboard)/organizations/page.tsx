'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, ChevronDown, Pencil, Plus, Search, ShieldAlert, UserPlus, Users, X } from 'lucide-react';
import { api } from '@/lib/api';
import { type OrganizationRecord } from '@/lib/types';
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
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [search, setSearch] = useState('');
  const [accessFilter, setAccessFilter] = useState<'ALL' | 'ENABLED' | 'BLOCKED'>('ALL');
  const [adminStatusFilter, setAdminStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);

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
      setCreatingOrg(false);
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

  const organizations = orgsQuery.data ?? [];
  const filteredOrganizations = organizations.filter((org) => {
    const companyAdmin = org.users?.find((candidate) => candidate.role === 'SUPER_ADMIN');
    const searchMatches = `${org.name} ${org.slug} ${companyAdmin?.name ?? ''} ${companyAdmin?.email ?? ''}`
      .toLowerCase()
      .includes(search.trim().toLowerCase());
    const accessMatches = accessFilter === 'ALL' || (accessFilter === 'ENABLED' ? org.isActive : !org.isActive);
    const adminStatusMatches =
      adminStatusFilter === 'ALL' ||
      (adminStatusFilter === 'ACTIVE'
        ? Boolean(companyAdmin?.isActive)
        : Boolean(companyAdmin && !companyAdmin.isActive));
    return searchMatches && accessMatches && adminStatusMatches;
  });
  const selectedOrg =
    filteredOrganizations.find((org) => org.id === selectedOrgId) ?? filteredOrganizations[0] ?? null;
  const selectedAdmins = selectedOrg?.users?.filter((candidate) => candidate.role === 'SUPER_ADMIN') ?? [];
  const enabledModuleCount = (org: OrganizationRecord) =>
    (org.enabledModules ?? TENANT_MODULES).length;
  const enabledServiceCount = (org: OrganizationRecord) =>
    org.services?.filter((service) => service.isActive).length ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Building2 className="h-5 w-5 text-primary" /> Companies
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage company access and each company&apos;s administrator.
          </p>
        </div>
        <Button onClick={() => setCreatingOrg(true)}>
          <Plus className="mr-1.5 h-4 w-4" /> Add company
        </Button>
      </div>

      {feedback && (
        <div role="status" className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
          {feedback}
        </div>
      )}

      <section className="grid min-h-[620px] grid-cols-1 overflow-hidden rounded-xl border bg-background shadow-sm xl:grid-cols-[minmax(0,1fr)_370px]">
        <div className="min-w-0">
          <div className="flex flex-wrap gap-2 border-b p-4">
            <label className="relative min-w-[210px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search companies"
                placeholder="Search companies..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="pl-9"
              />
            </label>
            <select
              aria-label="Filter company access"
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
              value={accessFilter}
              onChange={(event) => setAccessFilter(event.target.value as typeof accessFilter)}
            >
              <option value="ALL">Access: All</option>
              <option value="ENABLED">Access: Enabled</option>
              <option value="BLOCKED">Access: Blocked</option>
            </select>
            <select
              aria-label="Filter Company Admin status"
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
              value={adminStatusFilter}
              onChange={(event) => setAdminStatusFilter(event.target.value as typeof adminStatusFilter)}
            >
              <option value="ALL">Status: All</option>
              <option value="ACTIVE">Admin active</option>
              <option value="INACTIVE">Admin inactive</option>
            </select>
          </div>

          {orgsQuery.isLoading ? (
            <div className="p-8 text-center text-sm text-muted-foreground">Loading companies...</div>
          ) : orgsQuery.isError ? (
            <div role="alert" className="m-4 rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
              Could not load companies: {(orgsQuery.error as Error).message}
            </div>
          ) : filteredOrganizations.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-medium">No companies match these filters</p>
              <p className="mt-1 text-xs text-muted-foreground">Change the search or access filters to see more companies.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-left text-sm">
                <thead className="border-b bg-muted/30 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Company</th>
                    <th className="px-3 py-3 font-medium">Company Admin</th>
                    <th className="px-3 py-3 text-right font-medium">Users</th>
                    <th className="px-3 py-3 text-right font-medium">Leads</th>
                    <th className="px-4 py-3 text-right font-medium">Access</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredOrganizations.map((org) => {
                    const admin = org.users?.find((candidate) => candidate.role === 'SUPER_ADMIN');
                    const selected = selectedOrg?.id === org.id;
                    return (
                      <tr
                        key={org.id}
                        onClick={() => setSelectedOrgId(org.id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setSelectedOrgId(org.id);
                          }
                        }}
                        role="button"
                        aria-label={`Select ${org.name}`}
                        tabIndex={0}
                        aria-current={selected ? 'true' : undefined}
                        className={`cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${selected ? 'bg-blue-50/80' : 'hover:bg-muted/40'}`}
                      >
                        <td className={`border-l-4 px-4 py-3 ${selected ? 'border-l-primary' : 'border-l-transparent'}`}>
                          <p className="font-semibold text-foreground">{org.name}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{org.slug}</p>
                        </td>
                        <td className="max-w-[190px] px-3 py-3">
                          {admin ? (
                            <>
                              <p className="truncate font-medium">{admin.name}</p>
                              <p className="truncate text-xs text-muted-foreground">{admin.email}</p>
                            </>
                          ) : (
                            <span className="text-xs text-muted-foreground">Not assigned</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">{org._count?.users ?? 0}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{org._count?.leads ?? 0}</td>
                        <td className="px-4 py-3 text-right">
                          <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${org.isActive ? 'text-emerald-700' : 'text-muted-foreground'}`}>
                            <span className={`h-2 w-2 rounded-full ${org.isActive ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                            {org.isActive ? 'Enabled' : 'Blocked'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="border-t px-4 py-2.5 text-xs text-muted-foreground">
                Showing {filteredOrganizations.length} of {organizations.length} companies
              </div>
            </div>
          )}
        </div>

        <aside className="border-t bg-background xl:border-l xl:border-t-0" aria-label="Selected company details">
          {selectedOrg ? (
            <div className="flex h-full flex-col">
              <div className="border-b px-5 py-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-lg font-semibold tracking-tight">{selectedOrg.name}</h3>
                    <p className="mt-1 truncate text-xs text-muted-foreground">{selectedOrg.slug}</p>
                  </div>
                  <Badge variant={selectedOrg.isActive ? 'default' : 'secondary'}>
                    {selectedOrg.isActive ? 'Access enabled' : 'Access blocked'}
                  </Badge>
                </div>
                <dl className="mt-5 grid grid-cols-2 gap-x-5 gap-y-4 text-xs">
                  <div>
                    <dt className="text-muted-foreground">Users</dt>
                    <dd className="mt-1 text-base font-semibold tabular-nums">{selectedOrg._count?.users ?? 0}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Leads</dt>
                    <dd className="mt-1 text-base font-semibold tabular-nums">{selectedOrg._count?.leads ?? 0}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Companies</dt>
                    <dd className="mt-1 text-base font-semibold tabular-nums">{selectedOrg._count?.companies ?? 0}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Campaigns</dt>
                    <dd className="mt-1 text-base font-semibold tabular-nums">{selectedOrg._count?.campaigns ?? 0}</dd>
                  </div>
                </dl>
              </div>

              <div className="space-y-5 px-5 py-5">
                <section aria-labelledby="company-admin-heading">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h4 id="company-admin-heading" className="text-sm font-semibold">Company Admin</h4>
                    <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => setTargetOrg(selectedOrg)}>
                      <UserPlus className="mr-1 h-3.5 w-3.5" /> Add
                    </Button>
                  </div>
                  {selectedAdmins.length ? selectedAdmins.map((admin) => (
                    <div key={admin.id} className="flex min-w-0 items-start gap-3 border-t py-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                        <Users className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{admin.name}</p>
                        <p className="truncate text-xs text-muted-foreground">{admin.email}</p>
                      </div>
                      <span className={`mt-1 inline-flex items-center gap-1 text-[11px] ${admin.isActive ? 'text-emerald-700' : 'text-muted-foreground'}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${admin.isActive ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                        {admin.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                  )) : (
                    <div className="border-t py-3 text-xs text-muted-foreground">No Company Admin assigned.</div>
                  )}
                </section>

                <section aria-labelledby="company-access-heading" className="border-t pt-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h4 id="company-access-heading" className="text-sm font-semibold">Company access</h4>
                      <p className="mt-1 text-xs text-muted-foreground">Applies to every account in this company.</p>
                    </div>
                    <Button
                      size="sm"
                      variant={selectedOrg.isActive ? 'outline' : 'default'}
                      className={selectedOrg.isActive ? 'border-destructive/40 text-destructive hover:bg-destructive/5' : undefined}
                      disabled={toggleOrgMutation.isPending}
                      onClick={() => {
                        if (selectedOrg.isActive) setDeactivatingOrg(selectedOrg);
                        else toggleOrgMutation.mutate({ id: selectedOrg.id, isActive: true });
                      }}
                    >
                      {selectedOrg.isActive ? 'Block company' : 'Restore access'}
                    </Button>
                  </div>
                  {!selectedOrg.isActive && (
                    <p className="mt-3 rounded-md bg-muted/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                      Sign-in and app access are blocked for this company. Member account statuses are preserved.
                    </p>
                  )}
                </section>

                <details className="group border-t pt-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                    <span>Modules <span className="ml-1 font-normal text-muted-foreground">{enabledModuleCount(selectedOrg)} enabled</span></span>
                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  </summary>
                  <div className="mt-3 space-y-1">
                    {TENANT_MODULES.map((module) => {
                      const currentModules = selectedOrg.enabledModules ?? [...TENANT_MODULES];
                      const active = currentModules.includes(module);
                      return (
                        <button
                          key={module}
                          type="button"
                          aria-pressed={active}
                          disabled={toggleOrgMutation.isPending}
                          onClick={() => toggleOrgMutation.mutate({
                            id: selectedOrg.id,
                            enabledModules: active
                              ? currentModules.filter((item) => item !== module)
                              : [...currentModules, module],
                          })}
                          className="flex w-full items-center justify-between border-b py-2 text-left text-xs hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          <span>{module}</span>
                          <span className={active ? 'font-medium text-primary' : 'text-muted-foreground'}>{active ? 'Enabled' : 'Off'}</span>
                        </button>
                      );
                    })}
                  </div>
                </details>

                <details className="group border-t pt-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                    <span>Services <span className="ml-1 font-normal text-muted-foreground">{enabledServiceCount(selectedOrg)} enabled</span></span>
                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  </summary>
                  {selectedOrg.services?.length ? (
                    <div className="mt-3 space-y-1">
                      {selectedOrg.services.map((service) => {
                        const activeCodes = selectedOrg.services?.filter((item) => item.isActive).map((item) => item.code) ?? [];
                        return (
                          <button
                            key={service.id}
                            type="button"
                            aria-pressed={service.isActive}
                            disabled={toggleOrgMutation.isPending}
                            onClick={() => toggleOrgMutation.mutate({
                              id: selectedOrg.id,
                              enabledServiceCodes: service.isActive
                                ? activeCodes.filter((code) => code !== service.code)
                                : [...activeCodes, service.code],
                            })}
                            className="flex w-full items-center justify-between border-b py-2 text-left text-xs hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                          >
                            <span>{service.name}</span>
                            <span className={service.isActive ? 'font-medium text-primary' : 'text-muted-foreground'}>{service.isActive ? 'Enabled' : 'Off'}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-muted-foreground">No services configured.</p>
                  )}
                </details>

                <div className="flex gap-2 border-t pt-4">
                  <Button size="sm" variant="outline" onClick={() => { setEditingOrg(selectedOrg); setEditOrgName(selectedOrg.name); }}>
                    <Pencil className="mr-1 h-3.5 w-3.5" /> Edit company
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full min-h-60 items-center justify-center p-8 text-center text-sm text-muted-foreground">
              Select a company to review its access and administrator.
            </div>
          )}
        </aside>
      </section>

      {creatingOrg && (
        <div role="dialog" aria-modal="true" aria-label="Add company" className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="max-h-[90dvh] w-full max-w-3xl overflow-y-auto shadow-xl">
            <CardHeader className="flex flex-row items-start justify-between border-b">
              <div>
                <CardTitle className="text-lg">Add company</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">Create a company workspace and its first Company Admin.</p>
              </div>
              <Button size="sm" variant="ghost" aria-label="Close add company" onClick={() => setCreatingOrg(false)}><X className="h-4 w-4" /></Button>
            </CardHeader>
            <CardContent className="pt-5">
              <form onSubmit={handleCreateOrg} autoComplete="off" className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1"><Label>Company name</Label><Input required value={name} onChange={(event) => setName(event.target.value)} placeholder="InfoTech Solutions" /></div>
                <div className="space-y-1"><Label>Slug (optional)</Label><Input value={slug} onChange={(event) => setSlug(event.target.value)} placeholder="infotech-solutions" /></div>
                <div className="space-y-1"><Label>Target market</Label><select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={market} onChange={(event) => setMarket(event.target.value as 'PAKISTAN' | 'INTERNATIONAL')}><option value="PAKISTAN">Pakistan</option><option value="INTERNATIONAL">International</option></select></div>
                <div className="space-y-1"><Label>Services or offerings (optional)</Label><Input value={customServices} onChange={(event) => setCustomServices(event.target.value)} placeholder="FMCG distribution, retail supply..." /></div>
                <fieldset className="space-y-3 rounded-md border p-4 md:col-span-2">
                  <legend className="px-1 text-sm font-medium">Enabled modules</legend>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {TENANT_MODULES.map((module) => <label key={module} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabledModules.includes(module)} onChange={(event) => setEnabledModules((current) => event.target.checked ? [...current, module] : current.filter((item) => item !== module))} />{module}</label>)}
                  </div>
                </fieldset>
                <fieldset className="space-y-3 rounded-md border p-4 md:col-span-2">
                  <legend className="px-1 text-sm font-medium">Enabled services</legend>
                  {serviceCatalogQuery.isLoading ? <p className="text-xs text-muted-foreground">Loading services...</p> : serviceCatalogQuery.isError ? <p role="alert" className="text-xs text-destructive">Could not load services: {(serviceCatalogQuery.error as Error).message}</p> : serviceCatalogQuery.data?.length ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{serviceCatalogQuery.data.map((service) => { const current = enabledServices ?? serviceCatalogQuery.data!.filter((item) => item.isActive).map((item) => item.code); return <label key={service.code} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={current.includes(service.code)} onChange={(event) => setEnabledServices((prev) => { const base = prev ?? serviceCatalogQuery.data!.filter((item) => item.isActive).map((item) => item.code); return event.target.checked ? [...base, service.code] : base.filter((code) => code !== service.code); })} />{service.name}</label>; })}</div> : <p className="text-xs text-muted-foreground">No shared service catalog is configured.</p>}
                </fieldset>
                <div className="space-y-1"><Label>Company Admin name (optional)</Label><Input value={adminName} onChange={(event) => setAdminName(event.target.value)} placeholder="Full name" /></div>
                <div className="space-y-1"><Label>Company Admin email</Label><Input type="email" value={adminEmail} onChange={(event) => setAdminEmail(event.target.value)} placeholder="admin@company.com" /></div>
                <div className="space-y-1"><Label>Initial password</Label><PasswordInput minLength={8} autoComplete="new-password" value={adminPassword} onChange={(event) => setAdminPassword(event.target.value)} placeholder="At least 8 characters" /></div>
                <div className="flex items-end justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setCreatingOrg(false)}>Cancel</Button>
                  <Button type="submit" disabled={createOrgMutation.isPending}><Plus className="mr-1.5 h-4 w-4" />Create company</Button>
                </div>
              </form>
            </CardContent>
          </Card>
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
          aria-labelledby="block-company-title"
          className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <Card className="w-full max-w-md shadow-xl">
            <CardHeader>
              <CardTitle id="block-company-title" className="text-base">Block {deactivatingOrg.name}?</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <p className="text-muted-foreground">
                This blocks sign-in and API access for every account in this company. User accounts and sales data stay in place. Restoring access re-enables members whose own accounts are active.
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
                  Block company
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
