import { AuthUser } from '@infa/shared-types';
import { ForbiddenException } from '@nestjs/common';
import { LeadStatus, UserRole } from '@prisma/client';
import { AgentsGateway } from '../agents/agents.gateway';
import { AuditService } from '../audit/audit.service';
import { ExportService } from '../export/export.service';
import { PrismaService } from '../prisma/prisma.service';
import { LeadsService } from './leads.service';

describe('LeadsService RBAC & Workflows', () => {
  let service: LeadsService;
  let prisma: {
    lead: {
      findMany: jest.Mock;
      count: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    leadNote: {
      create: jest.Mock;
      findMany: jest.Mock;
    };
    user: {
      findFirst: jest.Mock;
    };
    auditLog: {
      create: jest.Mock;
      findMany: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let auditService: { log: jest.Mock };
  let exportService: { exportLeads: jest.Mock };
  let agentsGateway: { emitLeadStatusChanged: jest.Mock };
  let suppressionEntry: { findMany: jest.Mock };

  const orgId = '11111111-1111-1111-1111-111111111111';
  const repUser: AuthUser = {
    id: 'rep-1',
    email: 'sales@infotech.com.pk',
    name: 'Hamza Khan',
    role: 'SALES_REP',
    orgId,
    isActive: true,
  };
  const otherRepId = 'rep-2';
  const readOnlyUser: AuthUser = {
    id: 'ro-1',
    email: 'viewer@infotech.com.pk',
    name: 'Viewer',
    role: 'READ_ONLY',
    orgId,
    isActive: true,
  };
  const researcherUser: AuthUser = {
    id: 'res-1',
    email: 'researcher@infotech.com.pk',
    name: 'Bilal',
    role: 'RESEARCHER',
    orgId,
    isActive: true,
  };
  const managerUser: AuthUser = {
    id: 'mgr-1',
    email: 'manager@infotech.com.pk',
    name: 'Ayesha',
    role: 'SALES_MANAGER',
    orgId,
    isActive: true,
  };

  beforeEach(() => {
    prisma = {
      lead: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      leadNote: {
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      user: {
        findFirst: jest.fn(),
      },
      auditLog: {
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn(async (cb) => {
        if (typeof cb === 'function') {
          return cb(prisma);
        }
        return Promise.all(cb);
      }),
    };

    auditService = { log: jest.fn().mockResolvedValue({ id: 'audit-1' }) };
    exportService = { exportLeads: jest.fn() };
    agentsGateway = { emitLeadStatusChanged: jest.fn() };
    suppressionEntry = { findMany: jest.fn().mockResolvedValue([]) };
    (prisma as any).suppressionEntry = suppressionEntry;

    service = new LeadsService(
      prisma as unknown as PrismaService,
      auditService as unknown as AuditService,
      exportService as unknown as ExportService,
      agentsGateway as unknown as AgentsGateway,
    );
  });

  describe('READ_ONLY enforcement', () => {
    it('forbids READ_ONLY from findAll, findOne, updateStatus, and exportFiltered', async () => {
      await expect(service.findAll(readOnlyUser, {})).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.findOne(readOnlyUser, 'lead-1')).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.updateStatus(readOnlyUser, 'lead-1', {
          status: LeadStatus.CONTACTED,
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.exportFiltered(readOnlyUser, { format: 'xlsx' }),
      ).rejects.toThrow(ForbiddenException);

      expect(prisma.lead.findMany).not.toHaveBeenCalled();
      expect(prisma.lead.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('SALES_REP isolation', () => {
    it('forces assignedToId = user.id in findAll', async () => {
      await service.findAll(repUser, { assignedToId: otherRepId });

      const findManyArg = prisma.lead.findMany.mock.calls[0][0];
      expect(findManyArg.where.AND).toEqual(
        expect.arrayContaining([{ orgId }, { assignedToId: repUser.id }]),
      );
    });

    it('throws ForbiddenException when SALES_REP reads a lead not assigned to them', async () => {
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1',
        orgId,
        assignedToId: otherRepId,
        evidences: [],
      });

      await expect(service.findOne(repUser, 'lead-1')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('allows SALES_REP to read a lead assigned to them', async () => {
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1',
        orgId,
        assignedToId: repUser.id,
        evidences: [],
      });

      const res = await service.findOne(repUser, 'lead-1');
      expect(res.id).toBe('lead-1');
    });

    it('publicContacts keeps one entry per value and source page, split by field', async () => {
      const claim = (field: string, value: string, sourceUrl: string, retrievedAt: string) => ({
        orgId, subjectId: 'co-1', subjectType: 'COMPANY', field, value, sourceUrl,
        excerpt: 'x'.repeat(300), retrievedAt: new Date(retrievedAt), observedAt: null,
      });
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1', orgId, assignedToId: repUser.id,
        company: { claims: [
          claim('company.phone', '+92-300', 'https://a.test/', '2026-12-18T08:00:00Z'),
          claim('company.phone', '+92-300', 'https://a.test/', '2026-12-18T09:00:00Z'),
          claim('company.phone', '+92-300', 'https://a.test/contact', '2026-12-18T09:00:00Z'),
          claim('company.email', 'info@a.test', 'https://a.test/', '2026-12-18T09:00:00Z'),
          claim('company.whatsapp', '+92-301', 'https://a.test/', '2026-12-18T09:00:00Z'),
          claim('company.address', '1 Main Road', 'https://a.test/', '2026-12-18T09:00:00Z'),
        ] },
        decisionMakers: [],
      });

      const { publicContacts } = await service.findOne(repUser, 'lead-1');

      expect(publicContacts.phones).toHaveLength(2);
      expect(publicContacts.phones[0].observedAt).toEqual(new Date('2026-12-18T09:00:00Z'));
      expect(publicContacts.emails.map((e) => e.value)).toEqual(['info@a.test']);
      expect(publicContacts.whatsapps.map((e) => e.value)).toEqual(['+92-301']);
      expect(publicContacts.addresses.map((e) => e.value)).toEqual(['1 Main Road']);
      expect(publicContacts.emails[0].excerpt).toHaveLength(200);
    });

    it('returns source excerpts for each person field on the lead', async () => {
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1', orgId, assignedToId: repUser.id,
        company: { claims: [{
          orgId, subjectId: 'dm-1', subjectType: 'PERSON', field: 'person.email', value: 'amina@example.test',
          sourceUrl: 'https://example.test/team', excerpt: 'Amina Shah, Director, amina@example.test', status: 'VERIFIED',
        }] },
        decisionMakers: [{ priority: 1, decisionMaker: { id: 'dm-1', fullName: 'Amina Shah' } }],
      });

      const lead = await service.findOne(repUser, 'lead-1');

      expect(lead.decisionMakers[0].decisionMaker.fieldEvidence['person.email']).toEqual({
        value: 'amina@example.test', sourceUrl: 'https://example.test/team',
        excerpt: 'Amina Shah, Director, amina@example.test', status: 'VERIFIED',
      });
      expect(prisma.lead.findFirst.mock.calls[0][0].include.company.include.claims.where).toEqual({
        orgId, subjectType: { in: ['PERSON', 'COMPANY'] },
      });
    });

    it('throws ForbiddenException when SALES_REP updates status on unassigned lead', async () => {
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1',
        orgId,
        assignedToId: otherRepId,
        status: LeadStatus.ASSIGNED,
      });

      await expect(
        service.updateStatus(repUser, 'lead-1', { status: LeadStatus.CONTACTED }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('allows SALES_REP to update status on own assigned lead and logs audit/note', async () => {
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1',
        orgId,
        assignedToId: repUser.id,
        status: LeadStatus.ASSIGNED,
      });
      prisma.lead.update.mockResolvedValue({
        id: 'lead-1',
        status: LeadStatus.CONTACTED,
      });

      const updated = await service.updateStatus(repUser, 'lead-1', {
        status: LeadStatus.CONTACTED,
        note: 'Spoke with CFO',
      });

      expect(updated.status).toBe(LeadStatus.CONTACTED);
      expect(prisma.leadNote.create).toHaveBeenCalled();
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'LEAD_STATUS_UPDATED' }),
        }),
      );
      expect(agentsGateway.emitLeadStatusChanged).toHaveBeenCalledWith(
        orgId,
        expect.objectContaining({
          leadId: 'lead-1',
          status: LeadStatus.CONTACTED,
          previousStatus: LeadStatus.ASSIGNED,
        }),
      );
    });

    it('forbids SALES_REP from approving or assigning leads', async () => {
      await expect(service.approve(repUser, 'lead-1')).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.assign(repUser, 'lead-1', { assignedToId: repUser.id }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('RESEARCHER read-only enforcement', () => {
    it('allows RESEARCHER to read leads but forbids mutating/approving/exporting', async () => {
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1',
        orgId,
        assignedToId: otherRepId,
        status: LeadStatus.QUALIFIED,
        evidences: [],
      });

      const lead = await service.findOne(researcherUser, 'lead-1');
      expect(lead.id).toBe('lead-1');

      await expect(
        service.updateStatus(researcherUser, 'lead-1', {
          status: LeadStatus.CONTACTED,
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(service.approve(researcherUser, 'lead-1')).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.exportFiltered(researcherUser, { format: 'xlsx' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('SALES_MANAGER approve & assign', () => {
    it('approves lead and writes AuditLog', async () => {
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1',
        orgId,
        status: LeadStatus.VERIFIED,
        approvedById: null,
      });
      prisma.lead.update.mockResolvedValue({
        id: 'lead-1',
        status: LeadStatus.APPROVED,
        approvedById: managerUser.id,
      });

      const res = await service.approve(managerUser, 'lead-1');
      expect(res.status).toBe(LeadStatus.APPROVED);
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          orgId,
          userId: managerUser.id,
          action: 'LEAD_APPROVED',
          entityId: 'lead-1',
        }),
      );
    });

    it('blocks approval when enforcement is enabled without a current accepted decision', async () => {
      const previousMode = process.env.EVIDENCE_GATE_MODE;
      process.env.EVIDENCE_GATE_MODE = 'enforce';
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1',
        orgId,
        status: LeadStatus.VERIFIED,
        approvedById: null,
        company: { id: 'company-1', name: 'Example', domain: null, mainEmail: null, mainPhone: null },
        decisionMakers: [],
        scoringBreakdown: {
          _evidenceShadow: { decision: { outcome: 'NEEDS_EVIDENCE', expires_at: '2099-01-01T00:00:00.000Z' } },
        },
      });

      try {
        await expect(service.approve(managerUser, 'lead-1')).rejects.toThrow(
          'Current accepted evidence decision is required',
        );
        expect(prisma.lead.update).not.toHaveBeenCalled();
      } finally {
        if (previousMode === undefined) delete process.env.EVIDENCE_GATE_MODE;
        else process.env.EVIDENCE_GATE_MODE = previousMode;
      }
    });

    it('allows approval for a current accepted decision when enforcement is enabled', async () => {
      const previousMode = process.env.EVIDENCE_GATE_MODE;
      process.env.EVIDENCE_GATE_MODE = 'enforce';
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1',
        orgId,
        status: LeadStatus.VERIFIED,
        approvedById: null,
        company: { id: 'company-1', name: 'Example', domain: null, mainEmail: null, mainPhone: null },
        decisionMakers: [],
        scoringBreakdown: {
          _evidenceShadow: { decision: { outcome: 'ACCEPTED', expires_at: '2099-01-01T00:00:00.000Z' } },
        },
      });
      prisma.lead.update.mockResolvedValue({
        id: 'lead-1',
        status: LeadStatus.APPROVED,
        approvedById: managerUser.id,
      });

      try {
        await expect(service.approve(managerUser, 'lead-1')).resolves.toEqual(
          expect.objectContaining({ status: LeadStatus.APPROVED }),
        );
      } finally {
        if (previousMode === undefined) delete process.env.EVIDENCE_GATE_MODE;
        else process.env.EVIDENCE_GATE_MODE = previousMode;
      }
    });

    it('blocks approval for a suppressed lead when enforcement is enabled', async () => {
      const previousMode = process.env.EVIDENCE_GATE_MODE;
      process.env.EVIDENCE_GATE_MODE = 'enforce';
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1',
        orgId,
        status: LeadStatus.VERIFIED,
        approvedById: null,
        company: { id: 'company-1', name: 'Example', domain: 'example.test', mainEmail: null, mainPhone: null },
        decisionMakers: [],
        scoringBreakdown: {
          _evidenceShadow: { decision: { outcome: 'ACCEPTED', expires_at: '2099-01-01T00:00:00.000Z' } },
        },
      });
      suppressionEntry.findMany.mockResolvedValue([
        { entryType: 'DOMAIN', value: 'example.test', reason: 'existing customer' },
      ]);

      try {
        await expect(service.approve(managerUser, 'lead-1')).rejects.toThrow(
          'Suppressed leads cannot be approved',
        );
        expect(prisma.lead.update).not.toHaveBeenCalled();
      } finally {
        if (previousMode === undefined) delete process.env.EVIDENCE_GATE_MODE;
        else process.env.EVIDENCE_GATE_MODE = previousMode;
      }
    });

    it('blocks filtered export when the stored accepted decision has expired', async () => {
      const previousMode = process.env.EVIDENCE_GATE_MODE;
      process.env.EVIDENCE_GATE_MODE = 'enforce';
      prisma.lead.findMany.mockResolvedValue([
        {
          id: 'lead-1',
          orgId,
          company: { id: 'company-1', name: 'Example', domain: null, mainEmail: null, mainPhone: null },
          decisionMakers: [],
          evidences: [],
          scoringBreakdown: {
            _evidenceShadow: { decision: { outcome: 'ACCEPTED', expires_at: '2000-01-01T00:00:00.000Z' } },
          },
        },
      ]);

      try {
        await expect(service.exportFiltered(managerUser, { format: 'xlsx' })).rejects.toThrow(
          'Current accepted evidence decision is required',
        );
        expect(exportService.exportLeads).not.toHaveBeenCalled();
      } finally {
        if (previousMode === undefined) delete process.env.EVIDENCE_GATE_MODE;
        else process.env.EVIDENCE_GATE_MODE = previousMode;
      }
    });

    it('assigns approved lead to active org user and transitions status to ASSIGNED', async () => {
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1',
        orgId,
        status: LeadStatus.APPROVED,
        assignedToId: null,
      });
      prisma.user.findFirst.mockResolvedValue({
        id: repUser.id,
        orgId,
        isActive: true,
        role: UserRole.SALES_REP,
      });
      prisma.lead.update.mockResolvedValue({
        id: 'lead-1',
        assignedToId: repUser.id,
        status: LeadStatus.ASSIGNED,
      });

      const res = await service.assign(managerUser, 'lead-1', {
        assignedToId: repUser.id,
      });

      expect(res.status).toBe(LeadStatus.ASSIGNED);
      expect(res.assignedToId).toBe(repUser.id);
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'LEAD_ASSIGNED',
          entityId: 'lead-1',
        }),
      );
    });

    it('limits lead audit trails to PLATFORM_ADMIN and company SUPER_ADMIN, always org-scoped', async () => {
      const companyAdminUser: AuthUser = {
        ...managerUser,
        id: 'company-admin-1',
        role: 'SUPER_ADMIN',
      };
      await expect(service.getAudit(managerUser, 'lead-1')).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.getAudit(researcherUser, 'lead-1')).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.getAudit(repUser, 'lead-1')).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.getAudit(readOnlyUser, 'lead-1')).rejects.toThrow(
        ForbiddenException,
      );

      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1',
        assignedToId: null,
      });
      const platformAdminUser: AuthUser = {
        ...managerUser,
        id: 'platform-1',
        role: 'PLATFORM_ADMIN',
      };
      const logs = await service.getAudit(platformAdminUser, 'lead-1');
      expect(Array.isArray(logs)).toBe(true);
      expect(prisma.auditLog.findMany).toHaveBeenCalled();
      expect(prisma.lead.findFirst).toHaveBeenLastCalledWith({
        where: { id: 'lead-1', orgId: managerUser.orgId },
        select: { id: true, assignedToId: true },
      });

      // Company SUPER_ADMIN is allowed, and the audit query is scoped to their own org.
      prisma.auditLog.findMany.mockClear();
      const adminLogs = await service.getAudit(companyAdminUser, 'lead-1');
      expect(Array.isArray(adminLogs)).toBe(true);
      expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { orgId: companyAdminUser.orgId, entityType: 'Lead', entityId: 'lead-1' },
        }),
      );
    });

    it('returns whole-set tab counts scoped to the caller org', async () => {
      const groupBy = jest.fn().mockResolvedValue([
        { status: LeadStatus.NEEDS_REVIEW, _count: { _all: 9 } },
        { status: LeadStatus.VERIFIED, _count: { _all: 2 } },
        { status: LeadStatus.APPROVED, _count: { _all: 3 } },
      ]);
      (prisma.lead as unknown as { groupBy: jest.Mock }).groupBy = groupBy;
      const counts = await service.getStatusCounts(managerUser);
      expect(counts).toEqual({
        total: 14,
        byStatus: { NEEDS_REVIEW: 9, VERIFIED: 2, APPROVED: 3 },
        verified: 2,
        likely: 3,
        needsReview: 9,
      });
      const arg = groupBy.mock.calls[0][0];
      expect(JSON.stringify(arg.where)).toContain(managerUser.orgId);
    });

    it('blocks bulkApprove when enforcement is enabled and any lead lacks a current accepted decision', async () => {
      const previousMode = process.env.EVIDENCE_GATE_MODE;
      process.env.EVIDENCE_GATE_MODE = 'enforce';
      prisma.lead.findMany.mockResolvedValue([
        {
          id: 'lead-1',
          orgId,
          status: LeadStatus.VERIFIED,
          company: { id: 'company-1', name: 'Example', domain: null, mainEmail: null, mainPhone: null },
          decisionMakers: [],
          scoringBreakdown: {
            _evidenceShadow: { decision: { outcome: 'NEEDS_EVIDENCE', expires_at: '2099-01-01T00:00:00.000Z' } },
          },
        },
      ]);

      try {
        await expect(
          service.bulkApprove(managerUser, { leadIds: ['lead-1'] }),
        ).rejects.toThrow('Current accepted evidence decision is required');
        expect(prisma.lead.updateMany).not.toHaveBeenCalled();
      } finally {
        if (previousMode === undefined) delete process.env.EVIDENCE_GATE_MODE;
        else process.env.EVIDENCE_GATE_MODE = previousMode;
      }
    });
  });

  describe('free single-lead enrichment', () => {
    it('scopes the lead to the rep and starts a server-forced free-only job', async () => {
      prisma.lead.findFirst.mockResolvedValue({ id: 'lead-1', assignedToId: repUser.id });
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        status: 202,
        json: async () => ({ leadId: 'lead-1', orgId, status: 'QUEUED', freeOnly: true, paidApiCalls: 0 }),
      } as Response);

      try {
        const result = await service.enrichLead(repUser, 'lead-1');
        expect(result).toMatchObject({ status: 'QUEUED', freeOnly: true, paidApiCalls: 0 });
        expect(prisma.lead.findFirst).toHaveBeenCalledWith({
          where: { id: 'lead-1', orgId },
          select: { id: true, assignedToId: true },
        });
        expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toMatchObject({
          orgId, userId: repUser.id, userRole: 'SALES_REP', freeOnly: true,
        });
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('checks current rep assignment before status requests too', async () => {
      prisma.lead.findFirst.mockResolvedValue({ id: 'lead-1', assignedToId: otherRepId });
      const fetchSpy = jest.spyOn(global, 'fetch');
      try {
        await expect(service.getLeadEnrichmentStatus(repUser, 'lead-1')).rejects.toThrow(ForbiddenException);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('keeps an agent dispatch failure visible', async () => {
      prisma.lead.findFirst.mockResolvedValue({ id: 'lead-1', assignedToId: repUser.id });
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 503 } as Response);
      try {
        await expect(service.enrichLead(repUser, 'lead-1')).rejects.toThrow('HTTP 503');
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });
});
