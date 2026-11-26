export type CampaignStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'PAUSED'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type DiscoveryMode =
  | 'INDUSTRY_DISCOVERY'
  | 'SERVICE_OPPORTUNITY'
  | 'GEOGRAPHIC'
  | 'SOURCE_IMPORT'
  | 'CROSS_SELL'
  | 'SIMILAR_COMPANY';

export type AgentStage =
  | 'DISCOVERY'
  | 'IDENTITY_RESOLUTION'
  | 'RESEARCH'
  | 'OPPORTUNITY_ANALYSIS'
  | 'DM_FINDER'
  | 'CONTACT_ENRICHMENT'
  | 'VERIFICATION'
  | 'LEAD_SCORING'
  | 'SALES_INTELLIGENCE'
  | 'COMPLETED';

export interface CampaignProgressEvent {
  campaignId: string;
  currentCompany: string | null;
  currentStage: AgentStage;
  discovered: number;
  researching: number;
  qualified: number;
  failed: number;
  total: number;
  estimatedMinutesRemaining: number;
}
