import { Injectable } from '@nestjs/common';
import { CampaignStatus, EmailStatus, LeadCategory, LeadStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getPilotReconciliation(orgId: string) {
    const campaigns = await this.prisma.campaign.findMany({
      where: { orgId, deletedAt: null },
      orderBy: { updatedAt: 'desc' },
      take: 10,
      select: {
        id: true,
        name: true,
        status: true,
        totalQualified: true,
      },
    });

    if (campaigns.length === 0) {
      return { items: [] };
    }

    const linkedLeads = await this.prisma.lead.groupBy({
      by: ['campaignId'],
      where: { orgId, campaignId: { in: campaigns.map((campaign) => campaign.id) } },
      _count: { _all: true },
    });
    const linkedLeadCountByCampaign = new Map(
      linkedLeads.map((group) => [group.campaignId, group._count._all]),
    );
    // The agent records "qualified" as HOT/STRONG leads, so reconcile against
    // the same rule. Saved Needs-review leads are linked but not qualified.
    const linkedQualified = await this.prisma.lead.groupBy({
      by: ['campaignId'],
      where: {
        orgId,
        campaignId: { in: campaigns.map((campaign) => campaign.id) },
        leadCategory: { in: [LeadCategory.HOT, LeadCategory.STRONG] },
      },
      _count: { _all: true },
    });
    const linkedQualifiedByCampaign = new Map(
      linkedQualified.map((group) => [group.campaignId, group._count._all]),
    );

    return {
      items: campaigns.map((campaign) => {
        const linkedLeadCount = linkedLeadCountByCampaign.get(campaign.id) ?? 0;
        const linkedQualifiedCount = linkedQualifiedByCampaign.get(campaign.id) ?? 0;
        const variance = linkedQualifiedCount - campaign.totalQualified;
        return {
          campaignId: campaign.id,
          campaignName: campaign.name,
          campaignStatus: campaign.status,
          recordedQualified: campaign.totalQualified,
          linkedLeadCount,
          linkedQualifiedCount,
          variance,
          reconciliationStatus: variance === 0 ? 'MATCH' : 'REVIEW',
        };
      }),
    };
  }

  async getDashboard(orgId: string) {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [
      totalBusinesses,
      salesReadyLeads,
      hotLeads,
      newToday,
      karachiLeads,
      verifiedContacts,
      awaitingReview,
      jobsRunning,
    ] = await Promise.all([
      this.prisma.company.count({ where: { orgId } }),
      this.prisma.lead.count({
        where: {
          orgId,
          status: {
            in: [
              LeadStatus.QUALIFIED,
              LeadStatus.VERIFIED,
              LeadStatus.APPROVED,
              LeadStatus.ASSIGNED,
            ],
          },
        },
      }),
      this.prisma.lead.count({
        where: { orgId, leadCategory: LeadCategory.HOT },
      }),
      this.prisma.lead.count({
        where: { orgId, createdAt: { gte: startOfToday } },
      }),
      this.prisma.lead.count({
        where: {
          orgId,
          company: { city: { equals: 'Karachi', mode: 'insensitive' } },
        },
      }),
      this.prisma.decisionMaker.count({
        where: {
          company: { orgId },
          emailStatus: EmailStatus.VERIFIED,
        },
      }),
      this.prisma.lead.count({
        where: { orgId, status: LeadStatus.NEEDS_REVIEW },
      }),
      this.prisma.campaign.count({
        where: { orgId, status: CampaignStatus.RUNNING, deletedAt: null },
      }),
    ]);

    return {
      totalBusinesses,
      salesReadyLeads,
      hotLeads,
      newToday,
      karachiLeads,
      verifiedContacts,
      awaitingReview,
      jobsRunning,
    };
  }

  async getServices(orgId: string) {
    const [configs, grouped] = await Promise.all([
      this.prisma.serviceConfig.findMany({
        where: { orgId },
        orderBy: { sortOrder: 'asc' },
        select: { code: true, name: true },
      }),
      this.prisma.lead.groupBy({
        by: ['primaryService'],
        where: { orgId, primaryService: { not: null } },
        _count: { _all: true },
      }),
    ]);

    const nameMap = new Map(configs.map((c) => [c.code, c.name]));
    const total = grouped.reduce((sum, g) => sum + g._count._all, 0);

    const items = grouped
      .map((g) => {
        const code = g.primaryService ?? 'UNKNOWN';
        const count = g._count._all;
        return {
          code,
          name: nameMap.get(code) ?? code,
          count,
          percentage: total > 0 ? Number(((count / total) * 100).toFixed(1)) : 0,
        };
      })
      .sort((a, b) => b.count - a.count);

    return { items };
  }

  async getCities(orgId: string) {
    const grouped = await this.prisma.company.groupBy({
      by: ['city'],
      where: { orgId, city: { not: null } },
      _count: { _all: true },
    });

    const items = grouped
      .map((g) => ({
        city: g.city ?? 'Unknown',
        count: g._count._all,
      }))
      .sort((a, b) => b.count - a.count);

    return { items };
  }

  async getPipeline(orgId: string) {
    const grouped = await this.prisma.lead.groupBy({
      by: ['status'],
      where: { orgId },
      _count: { _all: true },
    });

    const items = grouped.map((g) => ({
      status: g.status,
      count: g._count._all,
    }));

    return { items };
  }

  async getScoreDistribution(orgId: string) {
    const grouped = await this.prisma.lead.groupBy({
      by: ['leadCategory'],
      where: { orgId },
      _count: { _all: true },
    });

    const items = grouped.map((g) => ({
      category: g.leadCategory ?? 'UNSCORED',
      count: g._count._all,
    }));

    return { items };
  }

  async getTrend(orgId: string) {
    const since = new Date();
    since.setDate(since.getDate() - 30);
    since.setHours(0, 0, 0, 0);

    const leads = await this.prisma.lead.findMany({
      where: { orgId, createdAt: { gte: since } },
      select: { createdAt: true },
      orderBy: { createdAt: 'asc' },
    });

    const countsByDate = new Map<string, number>();
    for (const l of leads) {
      const dateKey = l.createdAt.toISOString().slice(0, 10);
      countsByDate.set(dateKey, (countsByDate.get(dateKey) ?? 0) + 1);
    }

    const items = Array.from(countsByDate.entries()).map(([date, count]) => ({
      date,
      count,
    }));

    return { items };
  }

  async getContactCoverage(orgId: string) {
    const [totalDMs, verifiedEmails, likelyValidEmails, withPhone, withWhatsapp] =
      await Promise.all([
        this.prisma.decisionMaker.count({
          where: { company: { orgId } },
        }),
        this.prisma.decisionMaker.count({
          where: { company: { orgId }, emailStatus: EmailStatus.VERIFIED },
        }),
        this.prisma.decisionMaker.count({
          where: { company: { orgId }, emailStatus: EmailStatus.LIKELY_VALID },
        }),
        this.prisma.decisionMaker.count({
          where: {
            company: { orgId },
            OR: [
              { workPhone: { not: null } },
              { businessMobile: { not: null } },
            ],
          },
        }),
        this.prisma.decisionMaker.count({
          where: {
            company: { orgId },
            whatsappBusiness: { not: null },
          },
        }),
      ]);

    const emailCoveragePct =
      totalDMs > 0
        ? Number((((verifiedEmails + likelyValidEmails) / totalDMs) * 100).toFixed(1))
        : 0;
    const phoneCoveragePct =
      totalDMs > 0 ? Number(((withPhone / totalDMs) * 100).toFixed(1)) : 0;

    return {
      totalDMs,
      verifiedEmails,
      likelyValidEmails,
      withPhone,
      withWhatsapp,
      emailCoveragePct,
      phoneCoveragePct,
    };
  }

  async getGovernanceMetrics(orgId: string) {
    const now = new Date();
    const [
      healthySources,
      pausedSources,
      openIncidents,
      totalRuns,
      creditsAgg,
      hitLogs,
      totalLogs,
      totalSignals,
      openTasks,
      dealsAgg,
      suppressionsCount,
    ] = await Promise.all([
      this.prisma.sourceConfig.count({ where: { orgId, healthStatus: 'HEALTHY' } }),
      this.prisma.sourceConfig.count({
        where: { orgId, healthStatus: { in: ['PAUSED_INCIDENT', 'KILLED'] } },
      }),
      this.prisma.sourceIncident.count({ where: { orgId, status: 'OPEN' } }),
      this.prisma.enrichmentRun.count({ where: { orgId } }),
      this.prisma.enrichmentRun.aggregate({
        where: { orgId },
        _sum: { totalCreditsUsed: true },
      }),
      this.prisma.enrichmentFieldLog.count({ where: { orgId, status: 'HIT' } }),
      this.prisma.enrichmentFieldLog.count({ where: { orgId } }),
      this.prisma.companySignal.count({ where: { orgId } }),
      this.prisma.salesTask.count({ where: { orgId, status: { in: ['OPEN', 'SNOOZED'] } } }),
      this.prisma.deal.aggregate({
        where: { orgId, stage: { not: 'CLOSED_LOST' } },
        _count: { _all: true },
        _sum: { valuePkr: true },
      }),
      this.prisma.suppressionEntry.count({ where: { orgId } }),
    ]);

    const overdueTasks = await this.prisma.salesTask.count({
      where: { orgId, status: { in: ['OPEN', 'SNOOZED'] }, dueAt: { lt: now } },
    });

    return {
      sources: { healthy: healthySources, pausedOrKilled: pausedSources, openIncidents },
      waterfalls: {
        totalRuns,
        totalCreditsUsed: creditsAgg._sum.totalCreditsUsed ?? 0,
        hitRatePct: totalLogs > 0 ? Number(((hitLogs / totalLogs) * 100).toFixed(1)) : 0,
      },
      signals: { totalSignals },
      workbench: {
        openTasks,
        overdueTasks,
        activeDealsCount: dealsAgg._count._all,
        pipelineValuePkr: dealsAgg._sum.valuePkr ?? 0,
        suppressionsCount,
      },
    };
  }
}
