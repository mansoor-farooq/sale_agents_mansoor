export type UserRole =
  | 'PLATFORM_ADMIN'
  | 'SUPER_ADMIN'
  | 'SALES_MANAGER'
  | 'RESEARCHER'
  | 'SALES_REP'
  | 'READ_ONLY';

export type LeadCategory = 'HOT' | 'STRONG' | 'POTENTIAL' | 'LOW_PRIORITY';

export type LeadStatus =
  | 'DISCOVERED'
  | 'RESEARCHING'
  | 'QUALIFIED'
  | 'NEEDS_REVIEW'
  | 'VERIFIED'
  | 'APPROVED'
  | 'ASSIGNED'
  | 'CONTACTED'
  | 'REPLIED'
  | 'INTERESTED'
  | 'MEETING_SCHEDULED'
  | 'PROPOSAL_SENT'
  | 'NEGOTIATION'
  | 'WON'
  | 'LOST'
  | 'FOLLOW_UP';

export type NeedStatus = 'CONFIRMED' | 'PROBABLE' | 'POSSIBLE' | 'UNKNOWN';

export const TENANT_MODULES = [
  'dashboard',
  'workbench',
  'leads',
  'companies',
  'campaigns',
  'pipeline',
  'review-queue',
  'analytics',
  'settings',
] as const;

export type TenantModule = (typeof TENANT_MODULES)[number];

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  orgId: string;
  isActive: boolean;
  mustChangePassword?: boolean;
  enabledModules?: string[];
  org?: { id: string; name: string; slug: string };
}

export interface LeadSummary {
  id: string;
  companyId: string;
  companyName: string;
  city: string | null;
  industry: string | null;
  primaryService: string | null;
  leadScore: number;
  leadCategory: LeadCategory | null;
  status: LeadStatus;
}
