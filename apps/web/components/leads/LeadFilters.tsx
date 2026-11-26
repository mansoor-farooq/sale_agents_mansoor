'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';

export interface LeadFilterState {
  search: string;
  city: string;
  area: string;
  industry: string;
  service: string;
  needStatus: string;
  status: string;
  minScore: string;
  maxScore: string;
  hasDm: boolean;
  hasPhone: boolean;
  hasEmail: boolean;
  hasWhatsapp: boolean;
  hasWebsite: boolean;
  hasFacebook: boolean;
  verified: boolean;
}

export const EMPTY_LEAD_FILTERS: LeadFilterState = {
  search: '',
  city: '',
  area: '',
  industry: '',
  service: '',
  needStatus: '',
  status: '',
  minScore: '',
  maxScore: '',
  hasDm: false,
  hasPhone: false,
  hasEmail: false,
  hasWhatsapp: false,
  hasWebsite: false,
  hasFacebook: false,
  verified: false,
};

const SERVICES = [
  'FBR_INVOICING',
  'ECOMMERCE',
  'WMS',
  'ORDER_BOOKING',
  'ERP_INTEGRATION',
  'WEBSITE_DEV',
  'MOBILE_APP',
  'CLOUD_INFRA',
  'CUSTOM_SOFTWARE',
];

const LEAD_STATUSES = [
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

export function LeadFilters({
  filters,
  onChange,
  onReset,
}: {
  filters: LeadFilterState;
  onChange: (next: LeadFilterState) => void;
  onReset: () => void;
}) {
  const update = <K extends keyof LeadFilterState>(key: K, val: LeadFilterState[K]) => {
    onChange({ ...filters, [key]: val });
  };

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4 text-sm">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Filters</h3>
        <Button variant="ghost" size="sm" onClick={onReset}>
          Reset
        </Button>
      </div>

      <div className="space-y-1.5">
        <Label>Search</Label>
        <Input
          placeholder="Company, industry, pitch..."
          value={filters.search}
          onChange={(e) => update('search', e.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <Label>City</Label>
        <select
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          value={filters.city}
          onChange={(e) => update('city', e.target.value)}
        >
          <option value="">All Cities</option>
          <option value="Karachi">Karachi</option>
          <option value="Lahore">Lahore</option>
          <option value="Islamabad">Islamabad</option>
          <option value="Faisalabad">Faisalabad</option>
          <option value="Sialkot">Sialkot</option>
        </select>
      </div>

      <div className="space-y-1.5">
        <Label>Area (Karachi Zones)</Label>
        <Input
          placeholder="SITE, Korangi, DHA, Clifton..."
          value={filters.area}
          onChange={(e) => update('area', e.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <Label>Industry</Label>
        <Input
          placeholder="Pharmaceuticals, Textiles..."
          value={filters.industry}
          onChange={(e) => update('industry', e.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <Label>Primary Service</Label>
        <select
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          value={filters.service}
          onChange={(e) => update('service', e.target.value)}
        >
          <option value="">All Services</option>
          {SERVICES.map((svc) => (
            <option key={svc} value={svc}>
              {svc}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1.5">
        <Label>Need Status</Label>
        <select
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          value={filters.needStatus}
          onChange={(e) => update('needStatus', e.target.value)}
        >
          <option value="">Any Need Status</option>
          <option value="CONFIRMED">CONFIRMED</option>
          <option value="PROBABLE">PROBABLE</option>
          <option value="POSSIBLE">POSSIBLE</option>
        </select>
      </div>

      <div className="space-y-1.5">
        <Label>Pipeline Status</Label>
        <select
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          value={filters.status}
          onChange={(e) => update('status', e.target.value)}
        >
          <option value="">All Statuses</option>
          {LEAD_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label>Min Score</Label>
          <Input
            type="number"
            min={0}
            max={100}
            placeholder="0"
            value={filters.minScore}
            onChange={(e) => update('minScore', e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label>Max Score</Label>
          <Input
            type="number"
            min={0}
            max={100}
            placeholder="100"
            value={filters.maxScore}
            onChange={(e) => update('maxScore', e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-2 border-t pt-3">
        <Label className="text-xs uppercase text-muted-foreground">
          Data Availability
        </Label>
        {(
          [
            ['hasDm', 'Decision Maker available'],
            ['hasPhone', 'Phone available'],
            ['hasEmail', 'Email available'],
            ['hasWhatsapp', 'WhatsApp available'],
            ['hasWebsite', 'Website available'],
            ['hasFacebook', 'Facebook available'],
            ['verified', 'Verified email/lead'],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={filters[key]}
              onChange={(e) => update(key, e.target.checked)}
              className="rounded border-input"
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}