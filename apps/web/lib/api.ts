import type {
  AuditLogItem,
  AuditOverviewResponse,
  AuditRetentionPolicy,
  AuthUser,
  CampaignRecord,
  CompanyRecord,
  DashboardKPIs,
  DecisionMakerItem,
  LeadNoteItem,
  LeadRecord,
  PaginatedResponse,
  ScoringConfigItem,
  ServiceConfigItem,
  SourceConfigItem,
  UserRole,
} from './types';

export function getApiBase(): string {
  if (typeof window !== 'undefined') {
    return process.env.NEXT_PUBLIC_API_URL || `${window.location.protocol}//${window.location.hostname}:5001`;
  }
  return process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5001';
}

export const API_BASE = getApiBase();

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let refreshInFlight: Promise<boolean> | null = null;

async function tryRefreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${getApiBase()}/api/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

async function request<T>(path: string, init: RequestInit = {}, canRetry = true): Promise<T> {
  const res = await fetch(`${getApiBase()}${path}`, {
    ...init,
    // Product data is user/tenant scoped and must not be served from a browser cache.
    // React Query controls in-memory reuse; the network request always asks for current data.
    cache: 'no-store',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  if (
    res.status === 401 &&
    canRetry &&
    !path.startsWith('/api/auth/login') &&
    !path.startsWith('/api/auth/mfa/verify-login') &&
    !path.startsWith('/api/auth/refresh')
  ) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return request<T>(path, init, false);
    }
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      (data && (Array.isArray(data.message) ? data.message.join(', ') : data.message)) ||
      `Request failed (${res.status})`;
    throw new ApiError(message, res.status, data);
  }
  return data as T;
}

function toQueryString(params: Record<string, string | number | boolean | undefined | null>): string {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      usp.set(k, String(v));
    }
  }
  const qs = usp.toString();
  return qs ? `?${qs}` : '';
}

export interface LoginResponse {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
}

export interface MfaChallengeResponse {
  mfaRequired: true;
  challengeToken: string;
}

export const api = {
  // Auth & MFA
  login(email: string, password: string, totpCode?: string, orgSlug?: string) {
    return request<LoginResponse | MfaChallengeResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        ...(totpCode ? { totpCode } : {}),
        ...(orgSlug ? { orgSlug } : {}),
      }),
    });
  },
  verifyMfaLogin(challengeToken: string, totpCode: string) {
    return request<LoginResponse>('/api/auth/mfa/verify-login', {
      method: 'POST',
      body: JSON.stringify({ challengeToken, totpCode }),
    });
  },
  setupMfa() {
    return request<{ otpauthUrl: string; manualKey: string }>('/api/auth/mfa/setup', {
      method: 'POST',
    });
  },
  enableMfa(currentPassword: string, totpCode: string) {
    return request<{ mfaEnabled: boolean }>('/api/auth/mfa/enable', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, totpCode }),
    });
  },
  disableMfa(currentPassword: string, totpCode: string) {
    return request<{ mfaEnabled: boolean }>('/api/auth/mfa/disable', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, totpCode }),
    });
  },
  changePassword(currentPassword: string, newPassword: string, totpCode?: string) {
    return request<{ message: string }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(
        totpCode
          ? { currentPassword, newPassword, totpCode }
          : { currentPassword, newPassword },
      ),
    });
  },
  revokeSessions(revokeCurrent = false) {
    return request<{ revoked: boolean; message: string }>('/api/auth/revoke-sessions', {
      method: 'POST',
      body: JSON.stringify({ revokeCurrent }),
    });
  },
  logout() {
    return request<{ message: string }>('/api/auth/logout', { method: 'POST' });
  },
  me() {
    return request<AuthUser & { mfaEnabled?: boolean; lastLoginAt?: string | null }>(
      '/api/auth/me',
      { method: 'GET' },
    );
  },
  refresh() {
    return request<LoginResponse>('/api/auth/refresh', { method: 'POST' });
  },

  // Analytics
  analyticsDashboard() {
    return request<DashboardKPIs>('/api/analytics/dashboard');
  },
  analyticsPilotReconciliation() {
    return request<import('./types').PilotReconciliationResponse>(
      '/api/analytics/pilot-reconciliation',
    );
  },
  analyticsServices() {
    return request<{ items: Array<{ code: string; name: string; count: number; percentage: number }> }>(
      '/api/analytics/services',
    );
  },
  analyticsCities() {
    return request<{ items: Array<{ city: string; count: number }> }>('/api/analytics/cities');
  },
  analyticsPipeline() {
    return request<{ items: Array<{ status: string; count: number }> }>('/api/analytics/pipeline');
  },
  analyticsScoreDist() {
    return request<{ items: Array<{ category: string; count: number }> }>('/api/analytics/score-dist');
  },
  analyticsTrend() {
    return request<{ items: Array<{ date: string; count: number }> }>('/api/analytics/trend');
  },
  analyticsContactCoverage() {
    return request<{
      totalDMs: number;
      verifiedEmails: number;
      likelyValidEmails: number;
      withPhone: number;
      withWhatsapp: number;
      emailCoveragePct: number;
      phoneCoveragePct: number;
    }>('/api/analytics/contact-coverage');
  },
  analyticsGovernance() {
    return request<{
      sources: { healthy: number; pausedOrKilled: number; openIncidents: number };
      waterfalls: { totalRuns: number; totalCreditsUsed: number; hitRatePct: number };
      signals: { totalSignals: number };
      workbench: {
        openTasks: number;
        overdueTasks: number;
        activeDealsCount: number;
        pipelineValuePkr: number;
        suppressionsCount: number;
      };
    }>('/api/analytics/governance');
  },

  // Leads
  getLeads(params: Record<string, string | number | boolean | undefined | null> = {}) {
    return request<PaginatedResponse<LeadRecord>>(`/api/leads${toQueryString(params)}`);
  },
  getLead(id: string) {
    return request<LeadRecord>(`/api/leads/${id}`);
  },
  startLeadEnrichment(id: string) {
    return request<import('./types').LeadEnrichmentJob>(`/api/leads/${id}/enrich`, { method: 'POST' });
  },
  getLeadEnrichmentStatus(id: string) {
    return request<import('./types').LeadEnrichmentJob>(`/api/leads/${id}/enrich/status`);
  },
  updateLeadStatus(id: string, status: string, nextFollowUpAt?: string, note?: string) {
    return request<LeadRecord>(`/api/leads/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, ...(nextFollowUpAt ? { nextFollowUpAt } : {}), ...(note ? { note } : {}) }),
    });
  },
  approveLead(id: string) {
    return request<LeadRecord>(`/api/leads/${id}/approve`, { method: 'POST' });
  },
  assignLead(id: string, assignedToId: string) {
    return request<LeadRecord>(`/api/leads/${id}/assign`, {
      method: 'POST',
      body: JSON.stringify({ assignedToId }),
    });
  },
  bulkApproveLeads(leadIds: string[]) {
    return request<{ updated: number }>('/api/leads/bulk-approve', {
      method: 'POST',
      body: JSON.stringify({ leadIds }),
    });
  },
  bulkAssignLeads(leadIds: string[], assignedToId: string) {
    return request<{ updated: number }>('/api/leads/bulk-assign', {
      method: 'POST',
      body: JSON.stringify({ leadIds, assignedToId }),
    });
  },
  addLeadNote(id: string, content: string, noteType = 'GENERAL') {
    return request<LeadNoteItem>(`/api/leads/${id}/notes`, {
      method: 'POST',
      body: JSON.stringify({ content, noteType }),
    });
  },
  getLeadStatusCounts(campaignId?: string) {
    return request<{
      total: number;
      byStatus: Record<string, number>;
      verified: number;
      likely: number;
      needsReview: number;
    }>(`/api/leads/status-counts${toQueryString({ campaignId })}`);
  },
  getLeadAudit(id: string) {
    return request<AuditLogItem[]>(`/api/leads/${id}/audit`);
  },
  getLeadsExportUrl(params: Record<string, string | number | boolean | undefined | null> = {}) {
    return `${getApiBase()}/api/leads/export${toQueryString(params)}`;
  },
  getLeadReviewQueue() {
    return request<import('./types').ReviewQueueResponse>('/api/leads/review-queue');
  },
  approveDomainReview(jobId: string, data: {
    companyName: string;
    sourceUrl: string;
    approvedDomain: string;
    websiteUrl: string;
    crossReferenceUrl: string;
    note: string;
  }) {
    return request<{ company: CompanyRecord; existingLeadCount: number; salesReady: boolean; requiresEnrichment: boolean }>(
      `/api/leads/review-queue/domains/${encodeURIComponent(jobId)}/approve`,
      { method: 'POST', body: JSON.stringify(data) },
    );
  },
  getLeadExplanation(id: string) {
    return request<import('./types').LeadExplanationResponse>(`/api/leads/${id}/explanation`);
  },
  resolveLeadReview(id: string, decision: 'APPROVE' | 'DISCARD' | 'KEEP_DISCOVERED', resolutionNote: string) {
    return request<LeadRecord>(`/api/leads/${id}/resolve-review`, {
      method: 'POST',
      body: JSON.stringify({ decision, resolutionNote }),
    });
  },

  // Sales Workbench
  getWorkbench(repId?: string) {
    return request<import('./types').WorkbenchResponse>(
      `/api/workbench${repId ? `?repId=${encodeURIComponent(repId)}` : ''}`,
    );
  },
  createSalesTask(data: {
    leadId: string;
    title: string;
    taskType?: string;
    priority?: string;
    dueAt: string;
    notes?: string;
  }) {
    return request<import('./types').SalesTaskItem>('/api/workbench/tasks', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  updateSalesTask(id: string, data: { status?: string; dueAt?: string; notes?: string }) {
    return request<import('./types').SalesTaskItem>(`/api/workbench/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },
  convertCompletedTaskToDeal(id: string, data: {
    title: string;
    stage?: string;
    valuePkr?: number;
    expectedCloseAt?: string;
    nextStep?: string;
  }) {
    return request<import('./types').DealItem>(`/api/workbench/tasks/${id}/convert-to-deal`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  createDeal(data: {
    leadId: string;
    title: string;
    stage?: string;
    valuePkr?: number;
    nextStep?: string;
  }) {
    return request<import('./types').DealItem>('/api/workbench/deals', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  updateDeal(id: string, data: { stage?: string; valuePkr?: number; nextStep?: string }) {
    return request<import('./types').DealItem>(`/api/workbench/deals/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },
  addSuppression(data: {
    entryType: 'EMAIL' | 'DOMAIN' | 'PHONE' | 'COMPANY';
    value: string;
    reason?: string;
    notes?: string;
  }) {
    return request<import('./types').SuppressionEntryItem>('/api/workbench/suppressions', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  removeSuppression(id: string) {
    return request<{ deleted: boolean }>(`/api/workbench/suppressions/${id}`, {
      method: 'DELETE',
    });
  },

  // Platform Organizations (PLATFORM_ADMIN only)
  getOrganizations() {
    return request<import('./types').OrganizationRecord[]>('/api/organizations');
  },
  getOrganizationServiceCatalog() {
    return request<Array<{ code: string; name: string; description: string | null; isActive: boolean; sortOrder: number }>>(
      '/api/organizations/service-catalog',
    );
  },
  createOrganization(data: {
    name: string;
    slug?: string;
    market?: 'PAKISTAN' | 'INTERNATIONAL';
    customServices?: string;
    enabledModules?: string[];
    enabledServices?: string[];
    adminName?: string;
    adminEmail?: string;
    adminPassword?: string;
  }) {
    return request<{ org: import('./types').OrganizationRecord; orgAdmin: unknown }>(
      '/api/organizations',
      {
        method: 'POST',
        body: JSON.stringify(data),
      },
    );
  },
  updateOrganization(
    id: string,
    data: {
      name?: string;
      isActive?: boolean;
      enabledModules?: string[];
      enabledServiceCodes?: string[];
    },
  ) {
    return request<import('./types').OrganizationRecord>(`/api/organizations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },
  createOrganizationAdmin(
    orgId: string,
    data: { name: string; email: string; password: string },
  ) {
    return request<{ id: string; email: string; name: string; role: string }>(
      `/api/organizations/${orgId}/admins`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      },
    );
  },

  // Companies
  getCompanies(params: Record<string, string | number | boolean | undefined | null> = {}) {
    return request<PaginatedResponse<CompanyRecord>>(`/api/companies${toQueryString(params)}`);
  },
  exportCompanyDirectory() {
    return request<unknown[]>('/api/companies/export');
  },
  getCompany(id: string) {
    return request<CompanyRecord>(`/api/companies/${id}`);
  },
  mergeCompany(id: string, targetCompanyId: string, reason: string) {
    return request<{ merged: boolean }>(`/api/companies/${id}/merge`, {
      method: 'POST',
      body: JSON.stringify({ targetCompanyId, reason }),
    });
  },
  importCompanies(rows: Array<Record<string, unknown>>) {
    return request<{ imported: number; skipped: number; errors: Array<{ row: number; error: string }>; review: Array<{ row: number; name: string; possibleMatches: Array<{ id: string; name: string; city: string | null; similarity: number }> }> }>('/api/companies/import', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    });
  },
  previewCompanyWebsite(url: string, refresh = false) {
    return request<{
      status: string;
      fetched?: boolean;
      refreshAvailable?: boolean;
      lastResearchedAt?: string;
      website?: string;
      companyName: string;
      contacts: Array<{ field: string; value: string; full_name?: string; job_title?: string; business_email?: string; work_phone?: string; source_url: string; excerpt: string; observed_at: string }>;
      sources: string[];
      paidApiCalls: number;
      reason?: string;
    }>('/api/companies/website-preview', { method: 'POST', body: JSON.stringify({ url, refresh }) });
  },
  searchDecisionMakersByRole(role: string) {
    return request<Array<{ id: string; fullName: string; jobTitle: string | null; businessEmail: string | null; emailStatus: string; sourceUrl: string | null; company: { id: string; name: string; domain: string | null; website: string | null; country: string } }>>(`/api/companies/decision-makers/search?role=${encodeURIComponent(role)}`);
  },
  refreshCompany(id: string) {
    return request<CompanyRecord>(`/api/companies/${id}/refresh`, { method: 'POST' });
  },
  getCompanySignals(id: string) {
    return request<import('./types').CompanySignalItem[]>(`/api/companies/${id}/signals`);
  },
  recordCompanySignal(
    id: string,
    data: {
      signalCategory: string;
      title: string;
      summary?: string;
      sourceCode?: string;
      evidenceUrl: string;
      confidence?: number;
    },
  ) {
    return request<import('./types').CompanySignalItem>(`/api/companies/${id}/signals`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Decision Makers & Evidence
  verifyDecisionMaker(id: string, data: Partial<DecisionMakerItem>) {
    return request<DecisionMakerItem>(`/api/decision-makers/${id}/verify`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  deleteEvidence(id: string) {
    return request<{ deleted: boolean }>(`/api/evidence/${id}`, { method: 'DELETE' });
  },

  // Campaigns & ICPs
  getIcps() {
    return request<{
      items: import('./types').SavedIcpItem[];
      sourceReadiness: import('./types').SourceReadinessItem[];
    }>('/api/icps');
  },
  createIcp(data: Partial<import('./types').SavedIcpItem>) {
    return request<import('./types').SavedIcpItem>('/api/icps', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  deleteIcp(id: string) {
    return request<{ deleted: boolean }>(`/api/icps/${id}`, { method: 'DELETE' });
  },
  matchPreviewIcp(id: string) {
    return request<import('./types').IcpMatchPreviewResponse>(`/api/icps/${id}/match-preview`, {
      method: 'POST',
    });
  },
  getCampaigns(params: Record<string, string | number | boolean | undefined | null> = {}) {
    return request<PaginatedResponse<CampaignRecord>>(`/api/campaigns${toQueryString(params)}`);
  },
  getCampaign(id: string) {
    return request<
      CampaignRecord & {
        discoveredCompanies?: Array<{
          id: string;
          name: string;
          domain: string | null;
          website: string | null;
          city: string | null;
          industry: string | null;
          primarySource: string;
          sourceUrls: string[];
          bestScore: number;
          leadCount: number;
        }>;
        sourcesUsed?: Array<{ sourceCode: string; count: number }>;
        leads?: Array<{
          id: string;
          status: string;
          leadScore: number;
          leadCategory: string | null;
          company: {
            id: string;
            name: string;
            domain: string | null;
            website: string | null;
            city: string | null;
            industry: string | null;
          } | null;
        }>;
        runSummary?: {
          outcome: 'COMPLETE' | 'PARTIAL' | 'NO_VERIFIED_RESULTS' | 'FAILED';
          requested: number;
          discovered: number;
          savedLeads: number;
          saveFailures: number;
          providerProblems: Record<string, string>;
          errorLog?: Array<{ stage: string; error: string; status: string; timestamp: string }>;
        } | null;
      }
    >(`/api/campaigns/${id}`);
  },
  createCampaign(data: {
    name: string;
    description?: string;
    mode: string;
    icpId?: string;
    config: Record<string, unknown>;
  }) {
    return request<CampaignRecord & { agentDispatchWarning?: string }>('/api/campaigns', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  pauseCampaign(id: string) {
    return request<CampaignRecord>(`/api/campaigns/${id}/pause`, { method: 'POST' });
  },
  resumeCampaign(id: string) {
    return request<CampaignRecord>(`/api/campaigns/${id}/resume`, { method: 'POST' });
  },
  cancelCampaign(id: string) {
    return request<CampaignRecord>(`/api/campaigns/${id}/cancel`, { method: 'POST' });
  },
  deleteCampaign(id: string) {
    return request<{ deleted: boolean; id: string; deletedAt: string }>(`/api/campaigns/${id}`, { method: 'DELETE' });
  },
  bulkDeleteCampaigns(ids: string[]) {
    return request<{ deleted: number; ids: string[] }>('/api/campaigns/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    });
  },

  // Settings & Users
  getServicesSettings() {
    return request<ServiceConfigItem[]>('/api/settings/services');
  },
  updateServiceSetting(id: string, data: Partial<ServiceConfigItem>) {
    return request<ServiceConfigItem>(`/api/settings/services/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },
  createServiceSetting(data: Partial<ServiceConfigItem>) {
    return request<ServiceConfigItem>('/api/settings/services', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  getSourcesSettings() {
    return request<SourceConfigItem[]>('/api/settings/sources');
  },
  updateSourceSetting(id: string, data: Partial<SourceConfigItem>) {
    return request<SourceConfigItem>(`/api/settings/sources/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },
  toggleSourceKillSwitch(id: string, enabled: boolean, reason?: string) {
    return request<SourceConfigItem>(`/api/settings/sources/${id}/kill-switch`, {
      method: 'POST',
      body: JSON.stringify({ enabled, reason }),
    });
  },
  resumeSourceConnector(id: string, resolutionNote: string) {
    return request<SourceConfigItem>(`/api/settings/sources/${id}/resume`, {
      method: 'POST',
      body: JSON.stringify({ resolutionNote }),
    });
  },
  getSourceIncidents(id: string) {
    return request<import('./types').SourceIncidentItem[]>(`/api/settings/sources/${id}/incidents`);
  },
  getSourceSyncHistory(id: string) {
    return request<import('./types').SourceSyncHistoryItem[]>(`/api/settings/sources/${id}/sync-history`);
  },

  // Governed Waterfalls
  getWaterfallsOverview() {
    return request<{
      definitions: import('./types').WaterfallDefinitionItem[];
      budgets: import('./types').ProviderBudgetItem[];
      runs: import('./types').EnrichmentRunItem[];
      sources: Array<{ code: string; name: string; layer: number; isActive: boolean; healthStatus: string }>;
    }>('/api/waterfalls');
  },
  createWaterfall(data: {
    code: string;
    name: string;
    targetField: string;
    stopCriteria: string;
    maxCreditsPerRun: number;
    isReusable: boolean;
    steps: import('./types').WaterfallStepConfig[];
  }) {
    return request<import('./types').WaterfallDefinitionItem>('/api/waterfalls', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  cloneWaterfallVersion(id: string) {
    return request<import('./types').WaterfallDefinitionItem>(`/api/waterfalls/${id}/clone-version`, {
      method: 'POST',
    });
  },
  updateProviderBudget(
    sourceCode: string,
    data: { monthlyLimitCredits?: number; dailyLimitCalls?: number; resetUsage?: boolean },
  ) {
    return request<import('./types').ProviderBudgetItem>(`/api/waterfalls/budgets/${sourceCode}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },
  previewWaterfall(id: string, sampleSize = 3) {
    return request<import('./types').EnrichmentRunItem>(`/api/waterfalls/${id}/preview`, {
      method: 'POST',
      body: JSON.stringify({ sampleSize }),
    });
  },
  runWaterfallSample(id: string, sampleSize = 3) {
    return request<import('./types').EnrichmentRunItem>(`/api/waterfalls/${id}/run-sample`, {
      method: 'POST',
      body: JSON.stringify({ sampleSize }),
    });
  },
  getScoringSettings() {
    return request<ScoringConfigItem>('/api/settings/scoring');
  },
  updateScoringSettings(data: {
    weights: Record<string, number>;
    thresholds: { hot: number; strong: number; potential: number };
  }) {
    return request<ScoringConfigItem>('/api/settings/scoring', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },
  getCacheStats() {
    return request<{
      available: boolean;
      mode: string;
      totalKeys: number;
      categories: string[];
    }>('/api/settings/cache');
  },
  clearCacheCategory(category: string) {
    return request<{ cleared: boolean; category: string }>(`/api/settings/cache/${category}`, {
      method: 'DELETE',
    });
  },
  async getUsers() {
    type UserRow = AuthUser & {
      mfaEnabled?: boolean;
      lastLoginAt: string | null;
      createdAt: string;
    };
    const res = await request<UserRow[] | PaginatedResponse<UserRow>>('/api/users?limit=100');
    if (Array.isArray(res)) {
      return {
        items: res,
        total: res.length,
        page: 1,
        limit: res.length || 100,
        totalPages: 1,
      };
    }
    return res;
  },
  createUser(data: { name: string; email: string; password: string; role: UserRole }) {
    return request<AuthUser>('/api/users', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  toggleUserActive(id: string, active: boolean) {
    return request<AuthUser>(`/api/users/${id}/${active ? 'activate' : 'deactivate'}`, {
      method: 'POST',
    });
  },
  updateUserRole(id: string, role: UserRole) {
    return request<AuthUser>(`/api/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
  },
  getUserDetails(id: string) {
    return request<
      AuthUser & {
        mfaEnabled: boolean;
        lastLoginAt: string | null;
        createdAt: string;
        updatedAt: string;
        org?: { id: string; name: string; slug: string };
        _count?: {
          assignedLeads: number;
          approvedLeads: number;
          campaigns: number;
          leadNotes: number;
          auditLogs: number;
        };
      }
    >(`/api/users/${id}/details`);
  },
  initiateUserRecovery(id: string) {
    return request<{ initiated: boolean; expiresAt: string }>(
      `/api/users/${id}/initiate-recovery`,
      { method: 'POST' },
    );
  },

  // Super Admin Audit Center
  getAuditOverview() {
    return request<AuditOverviewResponse>('/api/audit/overview');
  },
  getAuditUsers() {
    return request<Array<{
      id: string;
      name: string;
      email: string;
      role: string;
      org: { id: string; name: string; slug: string };
    }>>('/api/audit/users');
  },
  getAuditLogs(params: Record<string, string | number | boolean | undefined | null> = {}) {
    return request<PaginatedResponse<AuditLogItem>>(`/api/audit${toQueryString(params)}`);
  },
  getAuditEvent(id: string) {
    return request<AuditLogItem>(`/api/audit/${id}`);
  },
  getAuditUserTimeline(userId: string, page = 1, limit = 50) {
    return request<PaginatedResponse<AuditLogItem>>(
      `/api/audit/users/${userId}${toQueryString({ page, limit })}`,
    );
  },
  async exportAuditLogs(payload: {
    format: 'csv' | 'json';
    reason: string;
    search?: string;
    userId?: string;
    role?: string;
    category?: string;
    entityType?: string;
    entityId?: string;
    action?: string;
    result?: string;
    fromDate?: string;
    toDate?: string;
    orgId?: string;
  }): Promise<{ blob: Blob; filename: string }> {
    const res = await fetch(`${getApiBase()}/api/audit/export`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new ApiError(
        errData?.message || `Audit export failed (${res.status})`,
        res.status,
        errData,
      );
    }
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/);
    const filename =
      match?.[1] || `infa-audit-export.${payload.format === 'json' ? 'json' : 'csv'}`;
    return { blob: await res.blob(), filename };
  },
  getAuditRetention() {
    return request<AuditRetentionPolicy>('/api/audit/retention');
  },
  updateAuditRetention(retentionDays: number) {
    return request<AuditRetentionPolicy>('/api/audit/retention', {
      method: 'PATCH',
      body: JSON.stringify({ retentionDays }),
    });
  },
  purgeAuditRetention(reason: string) {
    return request<{ deletedCount: number; retentionDays: number }>(
      '/api/audit/retention/purge',
      {
        method: 'POST',
        body: JSON.stringify({ reason, confirm: true }),
      },
    );
  },
};
