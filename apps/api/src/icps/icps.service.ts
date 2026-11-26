import { AuthUser } from '@infa/shared-types';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DiscoveryMode, Prisma, UserRole } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateIcpDto, UpdateIcpDto } from './dto/icp.dto';

const STALE_SIGNAL_DAYS = 90;

export function isSignalStale(observedAt: Date, expiresAt?: Date | null, now = new Date()): boolean {
  if (expiresAt) {
    return expiresAt.getTime() < now.getTime();
  }
  const cutoff = now.getTime() - STALE_SIGNAL_DAYS * 24 * 60 * 60 * 1000;
  return observedAt.getTime() < cutoff;
}

@Injectable()
export class IcpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  private ensureNotReadOnly(user: AuthUser): void {
    if (user.role === UserRole.READ_ONLY) {
      throw new ForbiddenException('READ_ONLY users cannot access ICP playbooks');
    }
  }

  private normalizeList(arr?: string[]): string[] {
    if (!Array.isArray(arr)) return [];
    return Array.from(new Set(arr.map((v) => v.trim()).filter(Boolean)));
  }

  async findAll(user: AuthUser) {
    this.ensureNotReadOnly(user);

    const [icps, sources] = await Promise.all([
      this.prisma.savedIcp.findMany({
        where: { orgId: user.orgId },
        orderBy: [{ isTemplate: 'desc' }, { updatedAt: 'desc' }],
        include: {
          createdBy: { select: { id: true, name: true, email: true } },
          _count: { select: { campaigns: true } },
        },
      }),
      this.prisma.sourceConfig.findMany({
        where: { orgId: user.orgId },
        orderBy: [{ layer: 'asc' }],
        select: {
          id: true,
          code: true,
          name: true,
          layer: true,
          sourceType: true,
          isActive: true,
          killSwitch: true,
          permissionStatus: true,
          healthStatus: true,
          lastCheckedAt: true,
          cadenceMinutes: true,
        },
      }),
    ]);

    return {
      items: icps,
      sourceReadiness: sources.map((s) => ({
        ...s,
        ready:
          s.isActive &&
          !s.killSwitch &&
          s.permissionStatus === 'APPROVED' &&
          s.healthStatus !== 'PAUSED_INCIDENT' &&
          s.healthStatus !== 'KILLED',
      })),
    };
  }

  async create(
    user: AuthUser,
    dto: CreateIcpDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    const created = await this.prisma.savedIcp.create({
      data: {
        orgId: user.orgId,
        createdById: user.id,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        isTemplate: dto.isTemplate ?? false,
        industries: this.normalizeList(dto.industries),
        cities: this.normalizeList(dto.cities),
        provinces: this.normalizeList(dto.provinces),
        companySizes: this.normalizeList(dto.companySizes),
        businessTypes: this.normalizeList(dto.businessTypes),
        technologies: this.normalizeList(dto.technologies),
        buyingSignals: this.normalizeList(dto.buyingSignals),
        targetServices: this.normalizeList(dto.targetServices),
        discoveryMode: dto.discoveryMode ?? DiscoveryMode.INDUSTRY_DISCOVERY,
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'ICP_CREATED',
      entityType: 'SavedIcp',
      entityId: created.id,
      newValue: {
        name: created.name,
        isTemplate: created.isTemplate,
        industries: created.industries,
        cities: created.cities,
        buyingSignals: created.buyingSignals,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return created;
  }

  async update(
    user: AuthUser,
    id: string,
    dto: UpdateIcpDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);
    const existing = await this.prisma.savedIcp.findFirst({
      where: { id, orgId: user.orgId },
    });
    if (!existing) {
      throw new NotFoundException(`SavedIcp ${id} not found`);
    }

    const updated = await this.prisma.savedIcp.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.isTemplate !== undefined ? { isTemplate: dto.isTemplate } : {}),
        ...(dto.industries !== undefined ? { industries: this.normalizeList(dto.industries) } : {}),
        ...(dto.cities !== undefined ? { cities: this.normalizeList(dto.cities) } : {}),
        ...(dto.provinces !== undefined ? { provinces: this.normalizeList(dto.provinces) } : {}),
        ...(dto.companySizes !== undefined ? { companySizes: this.normalizeList(dto.companySizes) } : {}),
        ...(dto.businessTypes !== undefined ? { businessTypes: this.normalizeList(dto.businessTypes) } : {}),
        ...(dto.technologies !== undefined ? { technologies: this.normalizeList(dto.technologies) } : {}),
        ...(dto.buyingSignals !== undefined ? { buyingSignals: this.normalizeList(dto.buyingSignals) } : {}),
        ...(dto.targetServices !== undefined ? { targetServices: this.normalizeList(dto.targetServices) } : {}),
        ...(dto.discoveryMode !== undefined ? { discoveryMode: dto.discoveryMode } : {}),
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'ICP_UPDATED',
      entityType: 'SavedIcp',
      entityId: id,
      previousValue: { name: existing.name, industries: existing.industries, cities: existing.cities },
      newValue: dto,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  async remove(
    user: AuthUser,
    id: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);
    const existing = await this.prisma.savedIcp.findFirst({
      where: { id, orgId: user.orgId },
    });
    if (!existing) {
      throw new NotFoundException(`SavedIcp ${id} not found`);
    }
    await this.prisma.savedIcp.delete({ where: { id } });
    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'ICP_DELETED',
      entityType: 'SavedIcp',
      entityId: id,
      previousValue: { name: existing.name },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return { deleted: true, id };
  }

  async matchPreview(user: AuthUser, id: string) {
    this.ensureNotReadOnly(user);
    const icp = await this.prisma.savedIcp.findFirst({
      where: { id, orgId: user.orgId },
    });
    if (!icp) {
      throw new NotFoundException(`SavedIcp ${id} not found`);
    }

    const andConditions: Prisma.CompanyWhereInput[] = [{ orgId: user.orgId }];
    if (icp.industries.length > 0) {
      andConditions.push({
        OR: icp.industries.map((ind) => ({ industry: { contains: ind, mode: 'insensitive' } })),
      });
    }
    if (icp.cities.length > 0) {
      andConditions.push({
        OR: icp.cities.map((c) => ({ city: { equals: c, mode: 'insensitive' } })),
      });
    }
    if (icp.companySizes.length > 0) {
      andConditions.push({ companySize: { in: icp.companySizes } });
    }
    if (icp.businessTypes.length > 0) {
      andConditions.push({
        OR: icp.businessTypes.map((bt) => ({ businessType: { contains: bt, mode: 'insensitive' } })),
      });
    }
    if (icp.technologies.length > 0) {
      andConditions.push({ techStackSignals: { hasSome: icp.technologies } });
    }

    const candidates = await this.prisma.company.findMany({
      where: { AND: andConditions },
      take: 25,
      orderBy: [{ lastResearchedAt: 'desc' }, { updatedAt: 'desc' }],
      include: {
        signals: {
          orderBy: { observedAt: 'desc' },
          take: 10,
        },
        evidences: {
          orderBy: { dateFound: 'desc' },
          take: 5,
        },
      },
    });

    const now = new Date();
    const matches = candidates.map((comp) => {
      const matchedCriteria: string[] = [];
      if (icp.industries.length > 0 && comp.industry) matchedCriteria.push(`Industry: ${comp.industry}`);
      if (icp.cities.length > 0 && comp.city) matchedCriteria.push(`City: ${comp.city}`);
      if (icp.companySizes.length > 0 && comp.companySize) matchedCriteria.push(`Size: ${comp.companySize}`);
      if (icp.businessTypes.length > 0 && comp.businessType) matchedCriteria.push(`Type: ${comp.businessType}`);
      if (icp.technologies.length > 0 && comp.techStackSignals.length > 0) {
        const techHits = comp.techStackSignals.filter((t) =>
          icp.technologies.some((reqT) => reqT.toLowerCase() === t.toLowerCase()),
        );
        if (techHits.length > 0) matchedCriteria.push(`Tech: ${techHits.join(', ')}`);
      }

      const signals = comp.signals.map((sig) => ({
        ...sig,
        isStale: isSignalStale(sig.observedAt, sig.expiresAt, now),
      }));

      const requestedSignalHits = icp.buyingSignals.length > 0
        ? signals.filter((s) => icp.buyingSignals.includes(s.signalCategory))
        : signals;

      if (requestedSignalHits.length > 0) {
        matchedCriteria.push(
          `Signals: ${Array.from(new Set(requestedSignalHits.map((s) => s.signalCategory))).join(', ')}`,
        );
      }

      return {
        companyId: comp.id,
        name: comp.name,
        city: comp.city,
        industry: comp.industry,
        companySize: comp.companySize,
        businessType: comp.businessType,
        techStackSignals: comp.techStackSignals,
        matchedCriteria,
        signals,
        evidences: comp.evidences.map((ev) => ({
          id: ev.id,
          signal: ev.signal,
          signalType: ev.signalType,
          sourceUrl: ev.sourceUrl,
          sourceType: ev.sourceType,
          dateFound: ev.dateFound,
          isStale: isSignalStale(ev.dateFound, ev.expiresAt, now),
        })),
      };
    });

    await this.prisma.savedIcp.update({
      where: { id: icp.id },
      data: { lastMatchedCount: matches.length },
    });

    return {
      icpId: icp.id,
      icpName: icp.name,
      totalMatches: matches.length,
      matches,
    };
  }
}