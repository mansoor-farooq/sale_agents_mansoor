export interface CompanySummary {
  id: string;
  name: string;
  normalizedName: string;
  domain: string | null;
  city: string | null;
  area: string | null;
  industry: string | null;
  companySize: string | null;
  hasWebsite: boolean;
  website: string | null;
}
