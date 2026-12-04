import { AuthUser } from '@infa/shared-types';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  AuditCategory,
  AuditResult,
  ExportAuditDto,
  PurgeAuditLogsDto,
  QueryAuditDto,
  UpdateAuditRetentionDto,
} from './dto/audit.dto';

export interface AuditMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
  correlationId?: string | null;
}

export interface AuditLogInput {
  orgId: string;
  userId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  previousValue?: unknown;
  newValue?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
  category?: AuditCategory;
  result?: AuditResult;
  correlationId?: string | null;
  affectedFields?: string[];
}

const SENSITIVE_KEYS_LOWER = new Set([
  'password',
  'currentpassword',
  'newpassword',
  'passwordhash',
  'token',
  'accesstoken',
  'refreshtoken',
  'challengetoken',
  'passwordresettoken',
  'mfasecret',
  'totpcode',
  'secret',
  'apikey',
  'apikeyref',
  'authorization',
  'cookie',
  'recoverycode',
  'otpauthurl',
  'manualkey',
]);

export function sanitizeAuditValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[TRUNCATED]';
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditValue(item, depth + 1));
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS_LOWER.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeAuditValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function inferAuditCategory(action: string, entityType: string): AuditCategory {
  const upperAction = action.toUpperCase();
  if (upperAction.includes('EXPORT')) return 'EXPORT';
  if (
    upperAction.startsWith('AUDIT_') ||
    entityType === 'AuditLog'
  ) {
    return 'AUDIT_ACCESS';
  }
  if (
    upperAction.startsWith('USER_LOGIN') ||
    upperAction === 'USER_LOGOUT' ||
    upperAction === 'USER_REGISTERED' ||
    upperAction === 'TOKEN_REFRESHED' ||
    upperAction.startsWith('PASSWORD_') ||
    upperAction === 'SESSIONS_REVOKED' ||
    upperAction.startsWith('USER_MFA_')
  ) {
    return 'AUTH';
  }
  if (
    upperAction === 'ACCESS_DENIED' ||
    upperAction.startsWith('USER_') ||
    upperAction === 'ADMIN_USER_RECOVERY_INITIATED' ||
    entityType === 'SecurityBoundary'
  ) {
    return 'USER_SECURITY';
  }
  if (
    upperAction.startsWith('SERVICE_CONFIG_') ||
    upperAction.startsWith('SOURCE_CONFIG_') ||
    upperAction.startsWith('SCORING_CONFIG_') ||
    upperAction.startsWith('CACHE_')
  ) {
    return 'ADMIN_CONFIG';
  }
  return 'BUSINESS_RECORD';
}

export function inferAuditResult(action: string, newValue: unknown): AuditResult {
  if (newValue && typeof newValue === 'object') {
    const rec = newValue as Record<string, unknown>;
    if (rec.result === 'DENIED' || rec.result === 'FAILURE' || rec.result === 'SUCCESS') {
      return rec.result;
    }
  }
  const upperAction = action.toUpperCase();
  if (upperAction === 'ACCESS_DENIED' || upperAction.includes('DENIED')) {
    return 'DENIED';
  }
  if (upperAction.includes('FAILED') || upperAction.includes('ERROR')) {
    return 'FAILURE';
  }
  return 'SUCCESS';
}

const DEFAULT_RETENTION_DAYS = 365;
const MIN_RETENTION_DAYS = 30;
const MAX_RETENTION_DAYS = 3650;

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  private assertSuperAdmin(actor: AuthUser): void {
    if (actor.role !== UserRole.PLATFORM_ADMIN) {
      throw new ForbiddenException('Only Platform Super Admin (PLATFORM_ADMIN) can view audit logs');
    }
  }

  private retentionKey(orgId: string): string {
    return `audit:retention:${orgId}`;
  }

  /**
   * Platform-admin actions are still written to the append-only audit log,
   * but are intentionally omitted from the operator-facing Audit Center.
   * Keep unauthenticated/system events visible while excluding only the
   * global platform role (company SUPER_ADMIN activity remains visible).
   */
  private visibleAuditActorCondition(): Prisma.AuditLogWhereInput {
    return {
      OR: [
        { userId: null },
        { user: { role: { not: UserRole.PLATFORM_ADMIN } } },
      ],
    };
  }

  private enrichRecord<
    T extends {
      action: string;
      entityType: string;
      previousValue?: unknown;
      newValue?: unknown;
    },
  >(row: T) {
    const newObj =
      row.newValue && typeof row.newValue === 'object'
        ? (row.newValue as Record<string, unknown>)
        : null;
    const category =
      (typeof newObj?.category === 'string'
        ? (newObj.category as AuditCategory)
        : null) ?? inferAuditCategory(row.action, row.entityType);
    const result = inferAuditResult(row.action, row.newValue);
    const correlationId =
      typeof newObj?.correlationId === 'string' ? newObj.correlationId : null;
    const affectedFields = Array.isArray(newObj?.affectedFields)
      ? (newObj.affectedFields as string[])
      : [];

    return {
      ...row,
      previousValue: sanitizeAuditValue(row.previousValue),
      newValue: sanitizeAuditValue(row.newValue),
      category,
      result,
      correlationId,
      affectedFields,
    };
  }

  async log(params: AuditLogInput) {
    const sanitizedPrev =
      params.previousValue !== undefined
        ? sanitizeAuditValue(params.previousValue)
        : undefined;
    const sanitizedNewRaw =
      params.newValue !== undefined ? sanitizeAuditValue(params.newValue) : undefined;

    const category =
      params.category ?? inferAuditCategory(params.action, params.entityType);
    const result = params.result ?? inferAuditResult(params.action, sanitizedNewRaw);

    const computedAffected =
      params.affectedFields ??
      (sanitizedNewRaw &&
      typeof sanitizedNewRaw === 'object' &&
      !Array.isArray(sanitizedNewRaw)
        ? Object.keys(sanitizedNewRaw as Record<string, unknown>).filter(
            (k) => !['category', 'result', 'correlationId', 'affectedFields'].includes(k),
          )
        : []);

    const enrichedNewValue =
      sanitizedNewRaw && typeof sanitizedNewRaw === 'object' && !Array.isArray(sanitizedNewRaw)
        ? {
            ...(sanitizedNewRaw as Record<string, unknown>),
            category,
            result,
            ...(params.correlationId ? { correlationId: params.correlationId } : {}),
            ...(computedAffected.length > 0 ? { affectedFields: computedAffected } : {}),
          }
        : {
            ...(sanitizedNewRaw !== undefined ? { value: sanitizedNewRaw } : {}),
            category,
            result,
            ...(params.correlationId ? { correlationId: params.correlationId } : {}),
          };

    return this.prisma.auditLog.create({
      data: {
        orgId: params.orgId,
        userId: params.userId ?? null,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        previousValue:
          sanitizedPrev !== undefined
            ? (sanitizedPrev as Prisma.InputJsonValue)
            : undefined,
        newValue: enrichedNewValue as Prisma.InputJsonValue,
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent ?? null,
      },
    });
  }

  private buildWhere(orgId: string | null, query: QueryAuditDto): Prisma.AuditLogWhereInput {
    const andConditions: Prisma.AuditLogWhereInput[] = [
      this.visibleAuditActorCondition(),
      ...(orgId ? [{ orgId }] : []),
    ];
    if (query.orgId) andConditions.push({ orgId: query.orgId });

    if (query.entityType) {
      andConditions.push({ entityType: query.entityType });
    }
    if (query.entityId) {
      andConditions.push({ entityId: query.entityId });
    }
    if (query.userId) {
      andConditions.push({ userId: query.userId });
    }
    if (query.role) {
      andConditions.push({ user: { role: query.role } });
    }
    if (query.action) {
      andConditions.push({
        action: { contains: query.action.trim(), mode: 'insensitive' },
      });
    }
    if (query.search) {
      const s = query.search.trim();
      andConditions.push({
        OR: [
          { action: { contains: s, mode: 'insensitive' } },
          { entityType: { contains: s, mode: 'insensitive' } },
          { entityId: { contains: s, mode: 'insensitive' } },
          { user: { name: { contains: s, mode: 'insensitive' } } },
          { user: { email: { contains: s, mode: 'insensitive' } } },
        ],
      });
    }
    if (query.category) {
      andConditions.push({
        newValue: {
          path: ['category'],
          equals: query.category,
        },
      });
    }
    if (query.result) {
      andConditions.push({
        newValue: {
          path: ['result'],
          equals: query.result,
        },
      });
    }
    if (query.fromDate || query.toDate) {
      andConditions.push({
        createdAt: {
          ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
          ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
        },
      });
    }

    return { AND: andConditions };
  }

  async getOverview(actor: AuthUser, meta?: AuditMeta) {
    this.assertSuperAdmin(actor);

    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [
      totalEvents,
      last24hEvents,
      authEvents24h,
      deniedOrFailed24h,
      auditAccessCount24h,
      recentRows,
    ] = await Promise.all([
      this.prisma.auditLog.count({ where: this.visibleAuditActorCondition() }),
      this.prisma.auditLog.count({
        where: { AND: [this.visibleAuditActorCondition(), { createdAt: { gte: since24h } }] },
      }),
      this.prisma.auditLog.count({
        where: { AND: [this.visibleAuditActorCondition(), {
          createdAt: { gte: since24h },
          OR: [
            { action: { startsWith: 'USER_LOGIN' } },
            { action: 'USER_LOGOUT' },
            { action: 'USER_REGISTERED' },
            { action: 'TOKEN_REFRESHED' },
            { action: { startsWith: 'PASSWORD_' } },
            { action: 'SESSIONS_REVOKED' },
            { action: { startsWith: 'USER_MFA_' } },
          ],
        }] },
      }),
      this.prisma.auditLog.count({
        where: { AND: [this.visibleAuditActorCondition(), {
          createdAt: { gte: since24h },
          OR: [
            { action: 'ACCESS_DENIED' },
            { action: { contains: 'FAILED' } },
            { newValue: { path: ['result'], equals: 'DENIED' } },
            { newValue: { path: ['result'], equals: 'FAILURE' } },
          ],
        }] },
      }),
      this.prisma.auditLog.count({
        where: { AND: [this.visibleAuditActorCondition(), {
          createdAt: { gte: since24h },
          action: { startsWith: 'AUDIT_' },
        }] },
      }),
      this.prisma.auditLog.findMany({
        where: this.visibleAuditActorCondition(),
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: {
          user: {
            select: { id: true, name: true, email: true, role: true },
          },
          org: { select: { id: true, name: true, slug: true } },
        },
      }),
    ]);

    await this.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'AUDIT_OVERVIEW_VIEWED',
      entityType: 'AuditLog',
      entityId: 'global',
      category: 'AUDIT_ACCESS',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });

    return {
      totalEvents,
      last24hEvents,
      authEvents24h,
      deniedOrFailed24h,
      auditAccessCount24h,
      recentEvents: recentRows.map((row) => this.enrichRecord(row)),
    };
  }

  async getAuditUsers(actor: AuthUser) {
    this.assertSuperAdmin(actor);
    return this.prisma.user.findMany({
      where: { role: { not: UserRole.PLATFORM_ADMIN } },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        org: { select: { id: true, name: true, slug: true } },
      },
      orderBy: [{ org: { name: 'asc' } }, { name: 'asc' }],
    });
  }

  async findAll(actor: AuthUser, query: QueryAuditDto, meta?: AuditMeta) {
    this.assertSuperAdmin(actor);

    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const skip = (page - 1) * limit;
    const where = this.buildWhere(null, query);

    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
            },
          },
          org: {
            select: { id: true, name: true, slug: true },
          },
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    await this.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'AUDIT_LOG_VIEWED',
      entityType: 'AuditLog',
      entityId: actor.orgId,
      category: 'AUDIT_ACCESS',
      newValue: {
        filters: sanitizeAuditValue({
          search: query.search,
          orgId: query.orgId,
          entityType: query.entityType,
          entityId: query.entityId,
          userId: query.userId,
          role: query.role,
          category: query.category,
          action: query.action,
          result: query.result,
          fromDate: query.fromDate,
          toDate: query.toDate,
          page,
          limit,
        }),
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });

    return {
      items: rows.map((row) => this.enrichRecord(row)),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async findOne(actor: AuthUser, id: string, meta?: AuditMeta) {
    this.assertSuperAdmin(actor);

    const event = await this.prisma.auditLog.findFirst({
      where: { AND: [{ id }, this.visibleAuditActorCondition()] },
      include: {
        user: {
          select: { id: true, name: true, email: true, role: true },
        },
        org: { select: { id: true, name: true, slug: true } },
      },
    });

    if (!event) {
      throw new NotFoundException(`AuditLog event ${id} not found`);
    }

    await this.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'AUDIT_EVENT_VIEWED',
      entityType: 'AuditLog',
      entityId: id,
      category: 'AUDIT_ACCESS',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });

    return this.enrichRecord(event);
  }

  async getUserTimeline(
    actor: AuthUser,
    userId: string,
    query: QueryAuditDto,
    meta?: AuditMeta,
  ) {
    this.assertSuperAdmin(actor);

    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const skip = (page - 1) * limit;

    const where: Prisma.AuditLogWhereInput = {
      ...this.buildWhere(null, query),
      OR: [{ userId }, { entityType: 'User', entityId: userId }],
    };

    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: { id: true, name: true, email: true, role: true },
          },
          org: { select: { id: true, name: true, slug: true } },
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    await this.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'AUDIT_USER_TIMELINE_VIEWED',
      entityType: 'User',
      entityId: userId,
      category: 'AUDIT_ACCESS',
      newValue: { targetUserId: userId, page, limit },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });

    return {
      items: rows.map((row) => this.enrichRecord(row)),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async getRetention(actor: AuthUser) {
    this.assertSuperAdmin(actor);

    const setting = await this.prisma.systemSetting.findUnique({
      where: { key: this.retentionKey(actor.orgId) },
    });

    const val =
      setting?.value && typeof setting.value === 'object'
        ? (setting.value as { retentionDays?: number })
        : null;

    return {
      retentionDays: val?.retentionDays ?? DEFAULT_RETENTION_DAYS,
      minDays: MIN_RETENTION_DAYS,
      maxDays: MAX_RETENTION_DAYS,
      updatedAt: setting?.updatedAt ?? null,
    };
  }

  async updateRetention(
    actor: AuthUser,
    dto: UpdateAuditRetentionDto,
    meta?: AuditMeta,
  ) {
    this.assertSuperAdmin(actor);

    if (
      dto.retentionDays < MIN_RETENTION_DAYS ||
      dto.retentionDays > MAX_RETENTION_DAYS
    ) {
      throw new BadRequestException(
        `retentionDays must be between ${MIN_RETENTION_DAYS} and ${MAX_RETENTION_DAYS}`,
      );
    }

    const previous = await this.getRetention(actor);
    const key = this.retentionKey(actor.orgId);

    const saved = await this.prisma.systemSetting.upsert({
      where: { key },
      update: { value: { retentionDays: dto.retentionDays } },
      create: { key, value: { retentionDays: dto.retentionDays } },
    });

    await this.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'AUDIT_RETENTION_UPDATED',
      entityType: 'SystemSetting',
      entityId: key,
      category: 'ADMIN_CONFIG',
      previousValue: { retentionDays: previous.retentionDays },
      newValue: { retentionDays: dto.retentionDays },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });

    return {
      retentionDays: dto.retentionDays,
      minDays: MIN_RETENTION_DAYS,
      maxDays: MAX_RETENTION_DAYS,
      updatedAt: saved.updatedAt,
    };
  }

  async purgeExpired(
    actor: AuthUser,
    dto: PurgeAuditLogsDto,
    meta?: AuditMeta,
  ) {
    this.assertSuperAdmin(actor);

    if (!dto.confirm) {
      throw new BadRequestException('Purge confirmation (confirm: true) is required');
    }
    if (!dto.reason || dto.reason.trim().length < 5) {
      throw new BadRequestException('Purge reason must be at least 5 characters');
    }

    const { retentionDays } = await this.getRetention(actor);
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

    const deletedCount = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.audit_retention_purge', 'on', true)`;
      const res = await tx.auditLog.deleteMany({
        where: {
          orgId: actor.orgId,
          createdAt: { lt: cutoff },
        },
      });
      return res.count;
    });

    await this.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'AUDIT_RETENTION_CLEANUP',
      entityType: 'AuditLog',
      entityId: actor.orgId,
      category: 'ADMIN_CONFIG',
      newValue: {
        reason: dto.reason.trim(),
        retentionDays,
        cutoff: cutoff.toISOString(),
        deletedCount,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });

    return {
      deletedCount,
      retentionDays,
      cutoff: cutoff.toISOString(),
    };
  }

  private escapeCsv(value: unknown): string {
    const str =
      value === null || value === undefined
        ? ''
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  async exportEvents(actor: AuthUser, dto: ExportAuditDto, meta?: AuditMeta) {
    this.assertSuperAdmin(actor);

    if (!dto.reason || dto.reason.trim().length < 5) {
      throw new BadRequestException('Export reason (min 5 characters) is required');
    }

    const where = this.buildWhere(null, dto);
    const rows = await this.prisma.auditLog.findMany({
      where,
      take: 5000,
      orderBy: { createdAt: 'desc' },
      include: {
        user: {
          select: { id: true, name: true, email: true, role: true },
        },
        org: { select: { id: true, name: true, slug: true } },
      },
    });

    const enriched = rows.map((row) => this.enrichRecord(row));
    const dateStamp = new Date().toISOString().slice(0, 10);

    await this.log({
      orgId: actor.orgId,
      userId: actor.id,
      action: 'AUDIT_EXPORTED',
      entityType: 'AuditLog',
      entityId: actor.orgId,
      category: 'EXPORT',
      newValue: {
        format: dto.format,
        reason: dto.reason.trim(),
        count: enriched.length,
        filters: sanitizeAuditValue({
          search: dto.search,
          orgId: dto.orgId,
          entityType: dto.entityType,
          userId: dto.userId,
          role: dto.role,
          category: dto.category,
          action: dto.action,
          result: dto.result,
          fromDate: dto.fromDate,
          toDate: dto.toDate,
        }),
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId ?? crypto.randomUUID(),
    });

    if (dto.format === 'json') {
      return {
        buffer: Buffer.from(JSON.stringify(enriched, null, 2), 'utf-8'),
        contentType: 'application/json; charset=utf-8',
        filename: `infa-audit-${dateStamp}.json`,
      };
    }

    const headers = [
      'ID',
      'Timestamp',
      'Organization ID',
      'Organization',
      'Action',
      'Category',
      'Result',
      'Entity Type',
      'Entity ID',
      'Actor ID',
      'Actor Name',
      'Actor Email',
      'Actor Role',
      'IP Address',
      'Correlation ID',
      'Previous Value',
      'New Value',
    ];
    const lines = [headers.map((h) => this.escapeCsv(h)).join(',')];
    for (const item of enriched) {
      lines.push(
        [
          item.id,
          new Date(item.createdAt).toISOString(),
          item.org?.id ?? '',
          item.org?.name ?? '',
          item.action,
          item.category,
          item.result,
          item.entityType,
          item.entityId,
          item.userId ?? '',
          item.user?.name ?? '',
          item.user?.email ?? '',
          item.user?.role ?? '',
          item.ipAddress ?? '',
          item.correlationId ?? '',
          item.previousValue ?? '',
          item.newValue ?? '',
        ]
          .map((c) => this.escapeCsv(c))
          .join(','),
      );
    }

    return {
      buffer: Buffer.from(lines.join('\r\n'), 'utf-8'),
      contentType: 'text/csv; charset=utf-8',
      filename: `infa-audit-${dateStamp}.csv`,
    };
  }
}
