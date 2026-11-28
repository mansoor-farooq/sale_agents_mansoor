'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import type { ServiceConfigItem } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

function splitList(value: string): string[] {
  return Array.from(new Set(value.split(/[\n,]/).map((item) => item.trim()).filter(Boolean)));
}

function readList(value: unknown): string {
  return Array.isArray(value) ? value.map(String).join(', ') : '';
}

function suggestCode(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

export default function ServicesSettingsPage() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const canManage = user?.role === 'SUPER_ADMIN';
  const [editing, setEditing] = useState<ServiceConfigItem | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [signals, setSignals] = useState('');
  const [keywords, setKeywords] = useState('');
  const [dmRoles, setDmRoles] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const servicesQuery = useQuery({
    queryKey: ['settings', 'services'],
    queryFn: api.getServicesSettings,
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const serviceSignals = splitList(signals);
      const qualificationKeywords = splitList(keywords);
      const payload = {
        name: name.trim(),
        description: description.trim(),
        signals: serviceSignals,
        dmRoles: splitList(dmRoles),
        qualificationRules: { keywords: qualificationKeywords },
      };
      return editing
        ? api.updateServiceSetting(editing.id, payload)
        : api.createServiceSetting({ ...payload, code: suggestCode(code || name), isActive: true });
    },
    onSuccess: (saved) => {
      setNotice(`Service "${saved.name}" ${editing ? 'updated' : 'added'} for this company.`);
      resetForm();
      void qc.invalidateQueries({ queryKey: ['settings', 'services'] });
      void qc.invalidateQueries({ queryKey: ['icps'] });
    },
    onError: (error: Error) => setNotice(error.message),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api.updateServiceSetting(id, { isActive }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['settings', 'services'] });
      void qc.invalidateQueries({ queryKey: ['icps'] });
    },
    onError: (error: Error) => setNotice(error.message),
  });

  function resetForm() {
    setEditing(null);
    setCode('');
    setName('');
    setDescription('');
    setSignals('');
    setKeywords('');
    setDmRoles('');
  }

  function beginEdit(service: ServiceConfigItem) {
    setEditing(service);
    setCode(service.code);
    setName(service.name);
    setDescription(service.description || '');
    setSignals(readList(service.signals));
    const rules = service.qualificationRules;
    const ruleKeywords = rules && typeof rules === 'object' && 'keywords' in rules
      ? (rules as { keywords?: unknown }).keywords
      : [];
    setKeywords(readList(ruleKeywords));
    setDmRoles(readList(service.dmRoles));
    setNotice(null);
  }

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) return;
    setNotice(null);
    saveMutation.mutate();
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Company Services</h2>
        <p className="text-sm text-muted-foreground">
          Add the services this company sells. Campaign search and lead qualification use these signals.
        </p>
      </div>

      {notice && (
        <div className="rounded-md border bg-muted px-3 py-2 text-sm" role="status">
          {notice}
        </div>
      )}

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{editing ? `Edit ${editing.name}` : 'Add a service'}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="service-name">Service name</Label>
                <Input
                  id="service-name"
                  required
                  value={name}
                  onChange={(event) => {
                    const nextName = event.target.value;
                    setName(nextName);
                    if (!editing) setCode(suggestCode(nextName));
                  }}
                  placeholder="e.g. Sales CRM Implementation"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="service-code">Service code</Label>
                <Input
                  id="service-code"
                  required
                  disabled={Boolean(editing)}
                  value={code}
                  onChange={(event) => setCode(suggestCode(event.target.value))}
                  placeholder="SALES_CRM_IMPLEMENTATION"
                />
                <p className="text-xs text-muted-foreground">Unique inside this company; auto-suggested from the name.</p>
              </div>
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="service-description">What does your company provide?</Label>
                <textarea
                  id="service-description"
                  className="min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Describe the product or service in plain language."
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="service-signals">Search and buying signals</Label>
                <textarea
                  id="service-signals"
                  className="min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={signals}
                  onChange={(event) => setSignals(event.target.value)}
                  placeholder="One phrase per line, e.g. manual order booking, tax invoicing, warehouse expansion"
                />
                <p className="text-xs text-muted-foreground">These phrases guide discovery queries and evidence matching.</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="service-keywords">Qualification keywords</Label>
                <textarea
                  id="service-keywords"
                  className="min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={keywords}
                  onChange={(event) => setKeywords(event.target.value)}
                  placeholder="Comma separated, e.g. order booker, distributor, field sales"
                />
              </div>
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="service-dm-roles">Decision-maker roles to look for</Label>
                <Input
                  id="service-dm-roles"
                  value={dmRoles}
                  onChange={(event) => setDmRoles(event.target.value)}
                  placeholder="e.g. Sales Director, CFO, Operations Manager"
                />
              </div>
              <div className="flex gap-2 md:col-span-2">
                <Button type="submit" disabled={saveMutation.isPending || !canManage}>
                  {saveMutation.isPending ? 'Saving…' : editing ? 'Save changes' : 'Add service'}
                </Button>
                {editing && (
                  <Button type="button" variant="outline" onClick={resetForm}>
                    Cancel
                  </Button>
                )}
              </div>
            </form>
            {!canManage && <p className="mt-3 text-xs text-muted-foreground">Only the company admin can change its service catalog.</p>}
          </CardContent>
        </Card>
      )}

      {servicesQuery.isLoading ? (
        <Card><CardContent className="p-6 text-sm text-muted-foreground">Loading services…</CardContent></Card>
      ) : servicesQuery.isError ? (
        <Card><CardContent className="p-6 text-sm text-destructive">Could not load this company&apos;s services.</CardContent></Card>
      ) : (servicesQuery.data ?? []).length === 0 ? (
        <Card><CardContent className="p-6 text-sm text-muted-foreground">No services yet. Add a service above to make campaign criteria company-specific.</CardContent></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {(servicesQuery.data ?? []).map((service) => (
            <Card key={service.id}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">{service.name}</CardTitle>
                    <p className="text-xs text-muted-foreground">{service.code}</p>
                  </div>
                  <Badge variant={service.isActive ? 'default' : 'secondary'}>
                    {service.isActive ? 'Active' : 'Disabled'}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p className="text-muted-foreground">{service.description || 'No description'}</p>
                <div>
                  <p className="text-xs font-medium">Buying signals</p>
                  <p className="text-xs text-muted-foreground">{readList(service.signals) || 'None configured'}</p>
                </div>
                <div>
                  <p className="text-xs font-medium">Decision-maker roles</p>
                  <p className="text-xs text-muted-foreground">{readList(service.dmRoles) || 'None configured'}</p>
                </div>
                {canManage && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button size="sm" variant="outline" onClick={() => beginEdit(service)}>Edit</Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={toggleMutation.isPending}
                      onClick={() => toggleMutation.mutate({ id: service.id, isActive: !service.isActive })}
                    >
                      {service.isActive ? 'Disable' : 'Enable'}
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
