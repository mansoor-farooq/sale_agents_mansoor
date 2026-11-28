import { AuthUser } from '@infa/shared-types';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { AuditMeta, AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto, UpdateUserDto } from './dto/user.dto';

const USER_SAFE_SELECT = {
  id: true,
  orgId: true,
  email: true,
  name: true,
  role: true,
  isActive: true,
  mfaEnabled: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  private assertCompanyAdmin(actor: AuthUser) {
    if (actor.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only Company Admin can manage company users');
    }
  }

  findAll(orgId: string) {
    return this.prisma.user.findMany({
      where: { orgId },
      select: USER_SAFE_SELECT,
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    });
  }

  async getDetails(actor: AuthUser, id: string, meta?: AuditMeta) {
    this.assertCompanyAdmin(actor);

    const user = await this.prisma.user.findFirst({
      where: { id, orgId: actor.orgId },
      select: {
        ...USER_SAFE_SELECT,
        org: { select: { id: true, name: true, slug: true } },
        _count: {
          select: {
            assignedLeads: true,
            approvedLeads: true,
            campaigns: true,
            leadNotes: true,
            auditLogs: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException(`User ${id} not found`);
    }

    await this.auditService.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'USER_DETAILS_VIEWED',
      entityType: 'User',
      entityId: id,
      category: 'USER_SECURITY',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });

    return user;
  }

  async initiateRecovery(actor: AuthUser, id: string, meta?: AuditMeta) {
    this.assertCompanyAdmin(actor);

    const user = await this.prisma.user.findFirst({
      where: { id, orgId: actor.orgId },
      select: { id: true, email: true, isActive: true },
    });

    if (!user) {
      throw new NotFoundException(`User ${id} not found`);
    }

    if (!user.isActive) {
      throw new BadRequestException('Cannot initiate recovery for an inactive user');
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await this.prisma.user.update({
      where: { id },
      data: {
        passwordResetToken: tokenHash,
        passwordResetExpiresAt: expiresAt,
      },
    });

    await this.auditService.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'ADMIN_USER_RECOVERY_INITIATED',
      entityType: 'User',
      entityId: id,
      category: 'USER_SECURITY',
      newValue: {
        email: user.email,
        expiresAt: expiresAt.toISOString(),
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });

    return {
      initiated: true,
      expiresAt,
    };
  }

  async create(actor: AuthUser, dto: CreateUserDto, meta?: AuditMeta) {
    this.assertCompanyAdmin(actor);
    if (dto.role === UserRole.PLATFORM_ADMIN && actor.role !== UserRole.PLATFORM_ADMIN) {
      throw new ForbiddenException('Only PLATFORM_ADMIN can assign PLATFORM_ADMIN role');
    }

    const normalizedEmail = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({
      where: {
        email_orgId: {
          email: normalizedEmail,
          orgId: actor.orgId,
        },
      },
    });

    if (existing) {
      throw new ConflictException('Email is already registered in this organization');
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);
    const created = await this.prisma.user.create({
      data: {
        orgId: actor.orgId,
        email: normalizedEmail,
        passwordHash,
        name: dto.name.trim(),
        role: dto.role ?? UserRole.SALES_REP,
        isActive: dto.isActive ?? true,
        mustChangePassword: true,
      },
      select: USER_SAFE_SELECT,
    });

    await this.auditService.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: created.id,
      category: 'USER_SECURITY',
      newValue: { email: created.email, name: created.name, role: created.role },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });

    return created;
  }

  async update(actor: AuthUser, id: string, dto: UpdateUserDto, meta?: AuditMeta) {
    this.assertCompanyAdmin(actor);
    if (dto.role === UserRole.PLATFORM_ADMIN && actor.role !== UserRole.PLATFORM_ADMIN) {
      throw new ForbiddenException('Only PLATFORM_ADMIN can assign PLATFORM_ADMIN role');
    }

    const existing = await this.prisma.user.findFirst({
      where: { id, orgId: actor.orgId },
      select: USER_SAFE_SELECT,
    });

    if (!existing) {
      throw new NotFoundException(`User ${id} not found`);
    }
    if (existing.role === UserRole.PLATFORM_ADMIN) {
      throw new ForbiddenException('Company Admin cannot modify a Platform Super Admin');
    }

    if (actor.id === id && dto.isActive === false) {
      throw new BadRequestException('You cannot deactivate your own account');
    }
    if (actor.id === id && dto.role && dto.role !== UserRole.SUPER_ADMIN) {
      throw new BadRequestException('You cannot remove your own Company Admin role');
    }

    const passwordHash = dto.password
      ? await bcrypt.hash(dto.password, 12)
      : undefined;

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.role !== undefined ? { role: dto.role } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(passwordHash ? { passwordHash } : {}),
        ...(passwordHash ? { mustChangePassword: true } : {}),
      },
      select: USER_SAFE_SELECT,
    });

    if (dto.role !== undefined && dto.role !== existing.role) {
      await this.auditService.log({
        orgId: actor.orgId,
        userId: actor.id,
        action: 'USER_ROLE_CHANGED',
        entityType: 'User',
        entityId: id,
        category: 'USER_SECURITY',
        previousValue: { role: existing.role },
        newValue: { role: updated.role },
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        correlationId: meta?.correlationId,
      });
    }

    await this.auditService.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'USER_UPDATED',
      entityType: 'User',
      entityId: id,
      category: 'USER_SECURITY',
      previousValue: existing,
      newValue: {
        name: updated.name,
        role: updated.role,
        isActive: updated.isActive,
        passwordChanged: Boolean(passwordHash),
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });

    return updated;
  }

  async remove(actor: AuthUser, id: string, meta?: AuditMeta) {
    this.assertCompanyAdmin(actor);

    if (actor.id === id) {
      throw new BadRequestException('You cannot delete your own account');
    }

    const existing = await this.prisma.user.findFirst({
      where: { id, orgId: actor.orgId },
      select: USER_SAFE_SELECT,
    });

    if (!existing) {
      throw new NotFoundException(`User ${id} not found`);
    }

    await this.prisma.user.delete({ where: { id } });

    await this.auditService.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'USER_DELETED',
      entityType: 'User',
      entityId: id,
      category: 'USER_SECURITY',
      previousValue: existing,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });

    return { deleted: true, id };
  }

  async setActive(actor: AuthUser, id: string, isActive: boolean, meta?: AuditMeta) {
    this.assertCompanyAdmin(actor);

    if (actor.id === id && !isActive) {
      throw new BadRequestException('You cannot deactivate your own account');
    }

    const existing = await this.prisma.user.findFirst({
      where: { id, orgId: actor.orgId },
      select: USER_SAFE_SELECT,
    });

    if (!existing) {
      throw new NotFoundException(`User ${id} not found`);
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: { isActive },
      select: USER_SAFE_SELECT,
    });

    await this.auditService.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      entityType: 'User',
      entityId: id,
      category: 'USER_SECURITY',
      previousValue: { isActive: existing.isActive },
      newValue: { isActive: updated.isActive },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });

    return updated;
  }
}
