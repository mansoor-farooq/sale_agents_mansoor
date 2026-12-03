import { AuthUser } from '@infa/shared-types';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateOrgAdminDto,
  CreateOrganizationDto,
  UpdateOrganizationDto,
} from './dto/organization.dto';

function toSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  private assertPlatformAdmin(actor: AuthUser): void {
    if (actor.role !== UserRole.PLATFORM_ADMIN) {
      throw new ForbiddenException(
        'Only Platform Super Admin (PLATFORM_ADMIN) can manage organizations',
      );
    }
  }

  async findAll(actor: AuthUser) {
    this.assertPlatformAdmin(actor);

    return this.prisma.organization.findMany({
      where: { slug: { not: 'platform-hq' } },
      orderBy: { createdAt: 'asc' },
      include: {
        _count: {
          select: {
            users: true,
            campaigns: true,
            companies: true,
            leads: true,
            services: true,
          },
        },
        users: {
          // Platform accounts are global identities, not tenant users.
          where: { role: { not: UserRole.PLATFORM_ADMIN } },
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            isActive: true,
            lastLoginAt: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        services: {
          select: { id: true, code: true, name: true, isActive: true, sortOrder: true },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
  }

  async getServiceCatalog(actor: AuthUser) {
    this.assertPlatformAdmin(actor);
    const homeServices = await this.prisma.serviceConfig.findMany({
      where: { orgId: actor.orgId },
      select: { code: true, name: true, description: true, isActive: true, sortOrder: true },
      orderBy: { sortOrder: 'asc' },
    });
    if (homeServices.length > 0) return homeServices;

    const templateOrg = await this.prisma.organization.findFirst({
      where: { slug: { not: 'platform-hq' } },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!templateOrg) return [];
    return this.prisma.serviceConfig.findMany({
      where: { orgId: templateOrg.id },
      select: { code: true, name: true, description: true, isActive: true, sortOrder: true },
      orderBy: { sortOrder: 'asc' },
    });
  }

  async create(
    actor: AuthUser,
    dto: CreateOrganizationDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.assertPlatformAdmin(actor);

    const name = dto.name.trim();
    const slug = toSlug(dto.slug || name);
    if (!name || !slug) {
      throw new BadRequestException('Valid organization name and slug are required');
    }

    const existing = await this.prisma.organization.findUnique({ where: { slug } });
    if (existing) {
      throw new ConflictException(`Organization slug "${slug}" already exists`);
    }

    const hasAdminPayload = Boolean(dto.adminEmail || dto.adminName || dto.adminPassword);
    if (hasAdminPayload && (!dto.adminEmail || !dto.adminName || !dto.adminPassword)) {
      throw new BadRequestException(
        'adminName, adminEmail, and adminPassword (min 8 chars) are all required when creating an initial Company Admin',
      );
    }

    let [templateServices, templateSources, templateScoring] = await Promise.all([
      this.prisma.serviceConfig.findMany({ where: { orgId: actor.orgId } }),
      this.prisma.sourceConfig.findMany({ where: { orgId: actor.orgId } }),
      this.prisma.scoringConfig.findUnique({ where: { orgId: actor.orgId } }),
    ]);

    if (
      (templateSources.length === 0 || templateServices.length === 0) &&
      typeof this.prisma.organization.findFirst === 'function'
    ) {
      const fallbackOrg = await this.prisma.organization.findFirst({
        where: { slug: { not: 'platform-hq' } },
        orderBy: { createdAt: 'asc' },
      });
      if (fallbackOrg) {
        const [fbServices, fbSources, fbScoring] = await Promise.all([
          templateServices.length === 0
            ? this.prisma.serviceConfig.findMany({ where: { orgId: fallbackOrg.id } })
            : Promise.resolve(templateServices),
          templateSources.length === 0
            ? this.prisma.sourceConfig.findMany({ where: { orgId: fallbackOrg.id } })
            : Promise.resolve(templateSources),
          templateScoring ??
            this.prisma.scoringConfig.findUnique({ where: { orgId: fallbackOrg.id } }),
        ]);
        templateServices = fbServices;
        templateSources = fbSources;
        templateScoring = fbScoring;
      }
    }

    const customServiceList = (dto.customServices || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const selectedServiceCodes = dto.enabledServices;
    if (
      selectedServiceCodes &&
      selectedServiceCodes.some((code) => !templateServices.some((service) => service.code === code))
    ) {
      throw new BadRequestException('One or more selected services are not available in the service catalog');
    }
    const isInternational = dto.market === 'INTERNATIONAL';
    const pkOnlyCodes = new Set(['LAYER_B_FBR', 'LAYER_C_CHAMBERS', 'LAYER_D_SECP']);

    const adminPasswordHash = dto.adminPassword
      ? await bcrypt.hash(dto.adminPassword, 12)
      : null;

    const result = await this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name,
          slug,
          isActive: true,
          ...(dto.enabledModules !== undefined
            ? { enabledModules: dto.enabledModules }
            : {}),
        },
      });

      if (customServiceList.length > 0) {
        await tx.serviceConfig.createMany({
          data: customServiceList.map((svcName, index) => ({
            orgId: org.id,
            code: svcName
              .toUpperCase()
              .replace(/[^A-Z0-9]+/g, '_')
              .replace(/^_+|_+$/g, '')
              .slice(0, 40) || `SERVICE_${index + 1}`,
            name: svcName,
            description: `${svcName} offering for ${name}`,
            signals: ['HIRING', 'TECH_CHANGE', 'EXPANSION'] as Prisma.InputJsonValue,
            dmRoles: ['CEO', 'Head of Sales', 'Procurement Lead', 'Operations Manager'] as Prisma.InputJsonValue,
            qualificationRules: { minConfidence: 0.45 } as Prisma.InputJsonValue,
            isActive: true,
            sortOrder: index + 1,
          })),
          skipDuplicates: true,
        });
      } else if (templateServices.length > 0) {
        await tx.serviceConfig.createMany({
          data: templateServices.map((s) => ({
            orgId: org.id,
            code: s.code,
            name: s.name,
            description: s.description,
            signals: s.signals as Prisma.InputJsonValue,
            dmRoles: s.dmRoles as Prisma.InputJsonValue,
            qualificationRules: s.qualificationRules as Prisma.InputJsonValue,
            isActive: selectedServiceCodes ? selectedServiceCodes.includes(s.code) : s.isActive,
            sortOrder: s.sortOrder,
          })),
        });
      }

      if (templateSources.length > 0) {
        await tx.sourceConfig.createMany({
          data: templateSources.map((s) => ({
            orgId: org.id,
            code: s.code,
            name: s.name,
            layer: s.layer,
            sourceType: s.sourceType,
            permissionStatus: s.permissionStatus,
            healthStatus: 'HEALTHY',
            reliabilityScore: s.reliabilityScore,
            rateLimit: s.rateLimit as Prisma.InputJsonValue,
            concurrencyLimit: s.concurrencyLimit,
            cadenceMinutes: s.cadenceMinutes,
            isActive: isInternational && pkOnlyCodes.has(s.code) ? false : s.isActive,
            apiKeyRef: s.apiKeyRef,
          })),
        });
      }

      await tx.scoringConfig.create({
        data: {
          orgId: org.id,
          weights: (templateScoring?.weights ?? {
            serviceNeedStrength: 0.25,
            companyFit: 0.25,
            decisionMakerReachability: 0.25,
            evidenceQuality: 0.25,
          }) as Prisma.InputJsonValue,
          thresholds: (templateScoring?.thresholds ?? {
            hot: 80,
            strong: 60,
            potential: 40,
          }) as Prisma.InputJsonValue,
        },
      });

      let orgAdmin = null;
      if (dto.adminEmail && dto.adminName && adminPasswordHash) {
        orgAdmin = await tx.user.create({
          data: {
            orgId: org.id,
            email: dto.adminEmail.trim().toLowerCase(),
            name: dto.adminName.trim(),
            passwordHash: adminPasswordHash,
            role: UserRole.SUPER_ADMIN,
            isActive: true,
            mustChangePassword: true,
          },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            isActive: true,
          },
        });
      }

      return { org, orgAdmin };
    });

    await this.auditService.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'ORGANIZATION_CREATED',
      entityType: 'Organization',
      entityId: result.org.id,
      category: 'ADMIN_CONFIG',
      newValue: {
        name: result.org.name,
        slug: result.org.slug,
        initialOrgAdminEmail: result.orgAdmin?.email ?? null,
        initialOrgAdminRole: result.orgAdmin?.role ?? null,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return result;
  }

  async update(
    actor: AuthUser,
    id: string,
    dto: UpdateOrganizationDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.assertPlatformAdmin(actor);

    const existing = await this.prisma.organization.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Organization ${id} not found`);
    }
    if (existing.slug === 'platform-hq') {
      throw new BadRequestException('The Platform HQ organization cannot be edited here');
    }
    if (dto.name !== undefined && !dto.name.trim()) {
      throw new BadRequestException('Company name cannot be empty');
    }
    if (id === actor.orgId && dto.isActive === false) {
      throw new BadRequestException('Cannot deactivate your own home organization');
    }

    let previousEnabledServiceCodes: string[] | undefined;
    if (dto.enabledServiceCodes !== undefined) {
      const services = await this.prisma.serviceConfig.findMany({
        where: { orgId: id },
        select: { code: true, isActive: true },
      });
      const availableCodes = new Set(services.map((service) => service.code));
      if (dto.enabledServiceCodes.some((code) => !availableCodes.has(code))) {
        throw new BadRequestException('One or more selected services are not available for this company');
      }
      previousEnabledServiceCodes = services.filter((service) => service.isActive).map((service) => service.code);
    }

    const updated = await this.prisma.organization.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.enabledModules !== undefined ? { enabledModules: dto.enabledModules } : {}),
      },
    });

    if (dto.enabledServiceCodes !== undefined) {
      await this.prisma.serviceConfig.updateMany({
        where: { orgId: id },
        data: { isActive: false },
      });
      if (dto.enabledServiceCodes.length > 0) {
        await this.prisma.serviceConfig.updateMany({
          where: { orgId: id, code: { in: dto.enabledServiceCodes } },
          data: { isActive: true },
        });
      }
    }

    await this.auditService.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'ORGANIZATION_UPDATED',
      entityType: 'Organization',
      entityId: id,
      category: 'ADMIN_CONFIG',
      previousValue: {
        name: existing.name,
        isActive: existing.isActive,
        enabledModules: existing.enabledModules,
        enabledServiceCodes: previousEnabledServiceCodes,
      },
      newValue: {
        name: updated.name,
        isActive: updated.isActive,
        enabledModules: updated.enabledModules,
        enabledServiceCodes: dto.enabledServiceCodes,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  async createOrgAdmin(
    actor: AuthUser,
    orgId: string,
    dto: CreateOrgAdminDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.assertPlatformAdmin(actor);

    const org = await this.prisma.organization.findUnique({ where: { id: orgId } });
    if (!org) {
      throw new NotFoundException(`Organization ${orgId} not found`);
    }

    const email = dto.email.trim().toLowerCase();
    const duplicate = await this.prisma.user.findUnique({
      where: { email_orgId: { email, orgId } },
    });
    if (duplicate) {
      throw new ConflictException(`User ${email} already exists in ${org.name}`);
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);
    const created = await this.prisma.user.create({
      data: {
        orgId,
        email,
        name: dto.name.trim(),
        passwordHash,
        role: UserRole.SUPER_ADMIN,
        isActive: true,
        mustChangePassword: true,
      },
      select: {
        id: true,
        orgId: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });

    await this.auditService.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'ORG_ADMIN_CREATED',
      entityType: 'User',
      entityId: created.id,
      category: 'USER_SECURITY',
      newValue: {
        targetOrgId: orgId,
        targetOrgName: org.name,
        email: created.email,
        role: created.role,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return created;
  }

  async setOrganizationUserActive(
    actor: AuthUser,
    orgId: string,
    userId: string,
    isActive: boolean,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.assertPlatformAdmin(actor);

    const organization = await this.prisma.organization.findUnique({
      where: { id: orgId },
      select: { id: true, name: true, slug: true },
    });
    if (!organization || organization.slug === 'platform-hq') {
      throw new NotFoundException('Company user not found');
    }

    const existing = await this.prisma.user.findFirst({
      where: { id: userId, orgId, role: { not: UserRole.PLATFORM_ADMIN } },
      select: { id: true, name: true, email: true, role: true, isActive: true },
    });
    if (!existing) {
      throw new NotFoundException('Company user not found');
    }
    if (existing.isActive === isActive) return existing;

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { isActive },
      select: { id: true, name: true, email: true, role: true, isActive: true },
    });

    await this.auditService.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: isActive ? 'COMPANY_USER_ACTIVATED' : 'COMPANY_USER_DEACTIVATED',
      entityType: 'User',
      entityId: userId,
      category: 'USER_SECURITY',
      previousValue: { isActive: existing.isActive, orgId, role: existing.role },
      newValue: { isActive, orgId, role: existing.role, email: existing.email },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }
}
