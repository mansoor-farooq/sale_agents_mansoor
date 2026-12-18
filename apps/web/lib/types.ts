export type {
  AuthUser,
  UserRole,
  LeadCategory,
  LeadStatus,
  NeedStatus,
  LeadSummary,
  CompanySummary,
  CampaignStatus,
  DiscoveryMode,
  AgentStage,
  CampaignProgressEvent,
} from '@infa/shared-types';

export function isAdminRole(role?: string | null): boolean {
  return role === 'SUPER_ADMIN' || role === 'PLATFORM_ADMIN';
}

export function formatRoleLabel(role?: string | null): string {
  if (role === 'PLATFORM_ADMIN') return 'Sales Agent Team Admin';
  if (role === 'SUPER_ADMIN') return 'Company Admin';
  if (role === 'SALES_MANAGER') return 'Sales Manager';
  if (role === 'RESEARCHER') return 'Researcher';
  if (role === 'SALES_REP') return 'Sales Rep';
  if (role === 'READ_ONLY') return 'Read-only';
  return role || '';
}

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  enabledModules?: string[];
  services?: Array<{ id: string; code: string; name: string; isActive: boolean; sortOrder: number }>;
  createdAt: string;
  _count?: {
    users: number;
    campaigns: number;
    companies: number;
    leads: number;
    services?: number;
  };
  users?: Array<{
    id: string;
    name: string;
    email: string;
    role: string;
    isActive: boolean;
  }>;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ServiceOpportunity {
  service: string;
  service_name?: string;
  needStatus?: string;
  need_status?: string;
  confidence: number;
  evidence?: string[];
  reason?: string;
  rationale?: string;
  recommendedDMRole?: string;
  recommendedPitch?: string;
  recommended_pitch?: string;
  sourceUrls?: string[];
  evidence_urls?: string[];
  supporting_signal_types?: string[];
  dm_roles?: string[];
}

export interface DecisionMakerItem {
  id: string;
  companyId: string;
  fullName: string | null;
  normalizedName: string | null;
  jobTitle: string | null;
  department: string | null;
  linkedinUrl: string | null;
  businessEmail: string | null;
  emailStatus: 'VERIFIED' | 'LIKELY_VALID' | 'CATCH_ALL' | 'UNVERIFIED' | 'INVALID';
  emailVerifiedAt: string | null;
  workPhone: string | null;
  businessMobile: string | null;
  whatsappBusiness: string | null;
  phoneSource: 'VERIFIED_BUSINESS' | 'PUBLICLY_LISTED' | 'B2B_PROVIDER' | 'UNVERIFIED';
  personStatus: 'VERIFIED' | 'PROBABLE_MATCH' | 'UNVERIFIED';
  sourceUrl: string | null;
  sourceType: string | null;
  sourceReliability: number | null;
  fieldEvidence?: Record<string, { value: string; sourceUrl: string; excerpt: string; status: string }>;
  dateFound: string;
  lastVerifiedAt: string | null;
  confidenceScore: number | null;
  quality?: {
    status: 'VERIFIED' | 'LIKELY' | 'UNVERIFIED';
    isStale: boolean;
    reasons: string[];
    label: string;
  };
}

export interface CompanyQuality {
  status: 'VERIFIED' | 'LIKELY' | 'REVIEW_REQUIRED';
  isSalesReady: boolean;
  isStale: boolean;
  reasons: string[];
  sourceCount: number;
  label: string;
}

export interface EvidenceItem {
  id: string;
  companyId: string | null;
  leadId: string | null;
  service: string;
  signal: string;
  signalType: string;
  sourceUrl: string | null;
  sourceType: string | null;
  sourceLayer: number | null;
  sourceReliability: number | null;
  rawText: string | null;
  dateFound: string;
  isVerified: boolean;
}

export interface LeadNoteItem {
  id: string;
  leadId: string;
  userId: string;
  content: string;
  noteType: 'GENERAL' | 'CALL_LOG' | 'MEETING' | 'FOLLOW_UP' | 'SYSTEM';
  createdAt: string;
  user?: {
    id: string;
    name: string;
    role: string;
  };
}

export interface CompanyRecord {
  id: string;
  name: string;
  normalizedName: string;
  domain: string | null;
  website: string | null;
  hasWebsite: boolean;
  ntn: string | null;
  secp_id: string | null;
  industry: string | null;
  subIndustry: string | null;
  businessType: string | null;
  companySize: string | null;
  estimatedEmployees: number | null;
  products: string[];
  brands: string[];
  branchCount: number | null;
  city: string | null;
  area: string | null;
  province: string | null;
  country: string;
  fullAddress: string | null;
  websiteHasEcommerce: boolean;
  linkedinUrl: string | null;
  facebookUrl: string | null;
  instagramUrl: string | null;
  hasFacebookBusiness: boolean;
  hasInstagramBusiness: boolean;
  hasWhatsappBusiness: boolean;
  whatsappNumber: string | null;
  existingERP: string | null;
  existingPOS: string | null;
  existingEcommerce: string | null;
  techStackSignals: string[];
  hasWarehouse: boolean;
  warehouseCount: number | null;
  hasDistributorNetwork: boolean;
  hasFieldSalesTeam: boolean;
  hasMultipleBranches: boolean;
  mainPhone: string | null;
  mainEmail: string | null;
  isSalesTaxRegistered: boolean;
  fbr_status: string | null;
  sourceUrls: string[];
  primarySource: string | null;
  sourceReliability: number | null;
  firstDiscoveredAt: string;
  lastResearchedAt: string | null;
  lastVerifiedAt: string | null;
  nextVerificationDue?: string | null;
  quality?: CompanyQuality;
  completeness?: number;
  _count?: {
    leads: number;
    decisionMakers: number;
    evidences: number;
  };
  decisionMakers?: DecisionMakerItem[];
  leads?: LeadRecord[];
  evidences?: EvidenceItem[];
}

export interface LeadRecord {
  id: string;
  companyId: string;
  campaignId: string | null;
  primaryService: string | null;
  secondaryService: string | null;
  crossSellService: string | null;
  serviceOpportunities: ServiceOpportunity[];
  leadScore: number;
  leadCategory: 'HOT' | 'STRONG' | 'POTENTIAL' | 'LOW_PRIORITY' | null;
  scoringBreakdown: Record<string, unknown>;
  salesIntelligenceSummary: string | null;
  whyThisCompany: string | null;
  whatToSell: string | null;
  whoToContact: string | null;
  recommendedOpeningPitch: string | null;
  status: string;
  reviewedAt: string | null;
  approvedById: string | null;
  assignedToId: string | null;
  assignedAt: string | null;
  lastContactedAt: string | null;
  nextFollowUpAt: string | null;
  firstDiscoveredAt: string;
  lastResearchedAt: string | null;
  lastVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  company: CompanyRecord;
  campaign?: {
    id: string;
    name: string;
    status: string;
    mode?: string;
    createdAt?: string;
  } | null;
  assignedTo?: { id: string; name: string; email: string } | null;
  approvedBy?: { id: string; name: string } | null;
  decisionMakers?: Array<{
    priority: number;
    relevanceToService: string | null;
    decisionMaker: DecisionMakerItem;
  }>;
  evidence?: EvidenceItem[];
  notes?: LeadNoteItem[];
  _count?: {
    evidence: number;
    notes: number;
  };
}

export interface LeadEnrichmentJob {
  taskId?: string;
  leadId: string;
  orgId: string;
  status: 'NOT_STARTED' | 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'FAILED';
  freeOnly: true;
  paidApiCalls: 0;
  decisionMakersFound?: number;
  emailsFound?: number;
  crawlNotReadCount?: number;
  /** Probed pages that returned 404: the page does not exist, which is not a read failure. */
  crawlNotFoundCount?: number;
  /** Linked files (e.g. PDF profiles) the crawler does not open; informational, not a read failure. */
  crawlDocumentsNotParsedCount?: number;
  websiteAccess?: string;
  emailSourceUrl?: string | null;
  phoneSourceUrl?: string | null;
  deduplicated?: boolean;
  error?: string | null;
}

export interface CampaignRecord {
  id: string;
  name: string;
  description: string | null;
  status: string;
  mode: string;
  config: Record<string, unknown>;
  totalDiscovered: number;
  totalResearched: number;
  totalQualified: number;
  totalFailed: number;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  createdBy?: { id: string; name: string; email: string };
    deletedAt?: string | null;
    _count?: { leads: number };
}

export interface DashboardKPIs {
  totalBusinesses: number;
  salesReadyLeads: number;
  hotLeads: number;
  newToday: number;
  karachiLeads: number;
  verifiedContacts: number;
  awaitingReview: number;
  jobsRunning: number;
}

export interface PilotReconciliationResponse {
  items: Array<{
    campaignId: string;
    campaignName: string;
    campaignStatus: string;
    recordedQualified: number;
    linkedLeadCount: number;
    linkedQualifiedCount: number;
    variance: number;
    reconciliationStatus: 'MATCH' | 'REVIEW';
  }>;
}

export interface ServiceConfigItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  signals: unknown;
  dmRoles: unknown;
  qualificationRules: unknown;
  isActive: boolean;
  sortOrder: number;
}

export interface SourceIncidentItem {
  id: string;
  sourceId: string;
  sourceCode: string;
  httpStatus: number | null;
  incidentType: string;
  summary: string;
  retryAfterSec: number | null;
  status: string;
  resolvedById: string | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  createdAt: string;
  resolvedBy?: { id: string; name: string; email: string } | null;
}

export interface SourceSyncHistoryItem {
  id: string;
  sourceId: string;
  sourceCode: string;
  status: string;
  recordsFetched: number;
  durationMs: number | null;
  errorSummary: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface SourceConfigItem {
  id: string;
  code: string;
  name: string;
  layer: number;
  sourceType?: string;
  permissionStatus?: string;
  healthStatus?: string;
  killSwitch?: boolean;
  reliabilityScore: number;
  rateLimit: {
    requestsPerMinute?: number;
    requestsPerDay?: number;
    concurrent?: number;
  };
  concurrencyLimit?: number;
  cadenceMinutes?: number;
  isActive: boolean;
  apiKeyRef: string | null;
  lastCheckedAt?: string | null;
  lastSuccessAt?: string | null;
  lastError?: string | null;
  pausedReason?: string | null;
  pausedAt?: string | null;
  retryAfterAt?: string | null;
  consecutiveFailures?: number;
  _count?: {
    incidents: number;
    syncHistories: number;
  };
  incidents?: SourceIncidentItem[];
  syncHistories?: SourceSyncHistoryItem[];
}

export interface ScoringConfigItem {
  id: string;
  orgId: string;
  weights: Record<string, number>;
  thresholds: { hot: number; strong: number; potential: number };
  updatedAt: string;
}

export type AuditCategory =
  | 'AUTH'
  | 'USER_SECURITY'
  | 'BUSINESS_RECORD'
  | 'EXPORT'
  | 'ADMIN_CONFIG'
  | 'AUDIT_ACCESS';

export type AuditResultStatus = 'SUCCESS' | 'FAILURE' | 'DENIED';

export interface AuditLogItem {
  id: string;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  previousValue: unknown;
  newValue: unknown;
  ipAddress: string | null;
  userAgent?: string | null;
  createdAt: string;
  category?: AuditCategory;
  result?: AuditResultStatus;
  actorRole?: string | null;
  correlationId?: string | null;
  reason?: string | null;
  affectedFields?: string[];
  summary?: string | null;
  user?: { id: string; name: string; email: string; role: string } | null;
  org?: { id: string; name: string; slug: string } | null;
}

export interface AuditOverviewResponse {
  totalEvents: number;
  last24hEvents: number;
  authEvents24h: number;
  deniedOrFailed24h: number;
  auditAccessCount24h: number;
  recentEvents: AuditLogItem[];
}

export interface AuditRetentionPolicy {
  retentionDays: number;
  updatedAt?: string;
  updatedById?: string | null;
  eligibleForPurgeCount?: number;
}

export interface CompanySignalItem {
  id: string;
  companyId: string;
  signalCategory: string;
  title: string;
  summary: string | null;
  sourceCode: string;
  evidenceUrl: string;
  confidence: number;
  observedAt: string;
  expiresAt: string | null;
  isVerified: boolean;
  isStale?: boolean;
}

export interface SavedIcpItem {
  id: string;
  name: string;
  description: string | null;
  isTemplate: boolean;
  industries: string[];
  cities: string[];
  provinces: string[];
  companySizes: string[];
  businessTypes: string[];
  technologies: string[];
  buyingSignals: string[];
  targetServices: string[];
  discoveryMode: string;
  lastMatchedCount: number;
  lastUsedAt: string | null;
  updatedAt: string;
  _count?: { campaigns: number };
}

export interface SourceReadinessItem {
  id: string;
  code: string;
  name: string;
  layer: number;
  sourceType: string;
  healthStatus: string;
  permissionStatus: string;
  lastCheckedAt: string | null;
  cadenceMinutes: number;
  ready: boolean;
}

export interface WaterfallStepConfig {
  order: number;
  sourceCode: string;
  condition?: string;
  costCredits?: number;
  timeoutMs?: number;
}

export interface WaterfallDefinitionItem {
  id: string;
  code: string;
  name: string;
  targetField: string;
  version: number;
  isActive: boolean;
  isReusable: boolean;
  stopCriteria: string;
  maxCreditsPerRun: number;
  steps: WaterfallStepConfig[];
  createdAt: string;
  updatedAt: string;
  _count?: { runs: number };
}

export interface ProviderBudgetItem {
  id: string;
  sourceCode: string;
  monthlyLimitCredits: number;
  usedCredits: number;
  dailyLimitCalls: number;
  usedCallsToday: number;
  resetAt: string;
}

export interface EnrichmentFieldLogItem {
  id: string;
  companyId: string | null;
  targetField: string;
  stepOrder: number;
  sourceCode: string;
  status: string;
  qualityStatus: string | null;
  confidence: number | null;
  creditsUsed: number;
  failureReason: string | null;
  createdAt: string;
}

export interface EnrichmentRunItem {
  id: string;
  waterfallId: string;
  isDryRun: boolean;
  status: string;
  totalCreditsUsed: number;
  recordsProcessed: number;
  winningSourceCode: string | null;
  startedAt: string;
  completedAt: string | null;
  waterfall?: { code: string; name: string; version: number; targetField: string };
  fieldLogs?: EnrichmentFieldLogItem[];
}

export interface LeadExplanationResponse {
  leadId: string;
  leadScore: number;
  leadCategory: string | null;
  status: string;
  whyThisCompany: string | null;
  factors: Array<{
    factor: string;
    score: number;
    detail: string;
  }>;
  evidences: Array<{
    id: string;
    signal: string;
    signalType: string;
    sourceUrl: string;
    sourceType: string;
    dateFound: string;
    isStale: boolean;
  }>;
}

export interface ReviewQueueResponse {
  reviewLeads: Array<LeadRecord & { reviewReasons: string[] }>;
  duplicatePairs: Array<{
    reason: string;
    primary: {
      id: string;
      name: string;
      domain: string | null;
      mainPhone: string | null;
      city: string | null;
      industry: string | null;
      _count: { leads: number; decisionMakers: number };
    };
    duplicate: {
      id: string;
      name: string;
      domain: string | null;
      mainPhone: string | null;
      city: string | null;
      industry: string | null;
      _count: { leads: number; decisionMakers: number };
    };
  }>;
  domainReviews: Array<{
    jobId: string;
    campaignId: string | null;
    companyName: string;
    source: string;
    sourceUrl: string | null;
    status: string;
    approvalStatus: string;
    candidateScores: Array<Record<string, unknown>>;
    reasons: string[];
  }>;
}

export interface EvidenceShadowReview {
  mode: 'SHADOW';
  decision: {
    outcome: string;
    icp_id: string;
    icp_version: number;
    rules: Array<{
      rule_id: string;
      result: 'PASS' | 'FAIL' | 'UNKNOWN';
      reason: string;
      claim_ids: string[];
    }>;
  };
  claims: Array<{
    id: string;
    field: string;
    value: string;
    source_url: string;
    excerpt: string;
    status: string;
    retrieved_at: string;
    observed_at?: string | null;
  }>;
  issues: string[];
}

export interface SalesTaskItem {
  id: string;
  leadId: string;
  assignedToId: string;
  title: string;
  taskType: string;
  priority: string;
  status: string;
  dueAt: string;
  completedAt: string | null;
  notes: string | null;
  lead?: {
    id: string;
    status: string;
    primaryService: string | null;
    leadScore: number;
    company: { id: string; name: string; city: string | null };
  };
  assignedTo?: { id: string; name: string };
}

export interface DealItem {
  id: string;
  leadId: string;
  companyId: string;
  ownerId: string;
  title: string;
  stage: string;
  valuePkr: number;
  expectedCloseAt: string | null;
  nextStep: string | null;
  company?: { id: string; name: string; city: string | null };
  owner?: { id: string; name: string };
}

export interface SuppressionEntryItem {
  id: string;
  entryType: 'EMAIL' | 'DOMAIN' | 'PHONE' | 'COMPANY';
  value: string;
  reason: string;
  notes: string | null;
  createdAt: string;
}

export interface WorkbenchResponse {
  summary: {
    overdueCount: number;
    dueTodayCount: number;
    upcomingCount: number;
    completedTodayCount: number;
    activeLeadsCount: number;
    activeDealsCount: number;
    suppressedLeadsCount: number;
  };
  overdueTasks: SalesTaskItem[];
  dueTodayTasks: SalesTaskItem[];
  upcomingTasks: SalesTaskItem[];
  completedTasks: SalesTaskItem[];
  assignedLeads: Array<LeadRecord & { isSuppressed: boolean; suppressionReasons: string[] }>;
  deals: DealItem[];
  recentActivities: Array<LeadNoteItem & { lead?: { id: string; company: { name: string } } }>;
  suppressions: SuppressionEntryItem[];
}

export interface IcpMatchPreviewResponse {
  icpId: string;
  icpName: string;
  totalMatches: number;
  matches: Array<{
    companyId: string;
    name: string;
    city: string | null;
    industry: string | null;
    companySize: string | null;
    businessType: string | null;
    techStackSignals: string[];
    matchedCriteria: string[];
    signals: CompanySignalItem[];
    evidences: Array<{
      id: string;
      signal: string;
      signalType: string;
      sourceUrl: string;
      sourceType: string;
      dateFound: string;
      isStale: boolean;
    }>;
  }>;
}
