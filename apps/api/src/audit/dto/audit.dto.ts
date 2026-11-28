import { UserRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  MinLength,
} from 'class-validator';

export type AuditCategory =
  | 'AUTH'
  | 'USER_SECURITY'
  | 'BUSINESS_RECORD'
  | 'EXPORT'
  | 'ADMIN_CONFIG'
  | 'AUDIT_ACCESS';

export type AuditResult = 'SUCCESS' | 'FAILURE' | 'DENIED';

export class QueryAuditDto {
  @IsOptional()
  @IsUUID()
  orgId?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  entityType?: string;

  @IsOptional()
  @IsString()
  entityId?: string;

  @IsOptional()
  @IsString()
  userId?: string;

  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @IsOptional()
  @IsIn([
    'AUTH',
    'USER_SECURITY',
    'BUSINESS_RECORD',
    'EXPORT',
    'ADMIN_CONFIG',
    'AUDIT_ACCESS',
  ])
  category?: AuditCategory;

  @IsOptional()
  @IsString()
  action?: string;

  @IsOptional()
  @IsIn(['SUCCESS', 'FAILURE', 'DENIED'])
  result?: AuditResult;

  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @IsOptional()
  @IsDateString()
  toDate?: string;

  @IsOptional()
  @Transform(({ value }) => parseInt(value, 10))
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Transform(({ value }) => parseInt(value, 10))
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 25;
}

export class UpdateAuditRetentionDto {
  @IsInt()
  @Min(30)
  @Max(3650)
  retentionDays!: number;
}

export class PurgeAuditLogsDto {
  @IsString()
  @MinLength(5)
  reason!: string;

  @IsBoolean()
  confirm!: boolean;
}

export class ExportAuditDto extends QueryAuditDto {
  @IsIn(['csv', 'json'])
  format!: 'csv' | 'json';

  @IsString()
  @MinLength(5)
  reason!: string;
}
