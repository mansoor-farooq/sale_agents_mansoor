import { LeadStatus, NoteType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  MinLength,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

const toBooleanOptional = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
};

export class QueryLeadsDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  area?: string;

  @IsOptional()
  @IsString()
  province?: string;

  @IsOptional()
  @IsString()
  industry?: string;

  @IsOptional()
  @IsString()
  businessType?: string;

  @IsOptional()
  @IsString()
  service?: string;

  @IsOptional()
  @IsString()
  needStatus?: string;

  @IsOptional()
  @Transform(({ value }) => (value !== undefined ? Number(value) : undefined))
  @IsNumber()
  @Min(0)
  @Max(100)
  minScore?: number;

  @IsOptional()
  @Transform(({ value }) => (value !== undefined ? Number(value) : undefined))
  @IsNumber()
  @Min(0)
  @Max(100)
  maxScore?: number;

  @IsOptional()
  @Transform(toBooleanOptional)
  @IsBoolean()
  hasDm?: boolean;

  @IsOptional()
  @Transform(toBooleanOptional)
  @IsBoolean()
  hasPhone?: boolean;

  @IsOptional()
  @Transform(toBooleanOptional)
  @IsBoolean()
  hasEmail?: boolean;

  @IsOptional()
  @Transform(toBooleanOptional)
  @IsBoolean()
  hasWhatsapp?: boolean;

  @IsOptional()
  @Transform(toBooleanOptional)
  @IsBoolean()
  hasWebsite?: boolean;

  @IsOptional()
  @Transform(toBooleanOptional)
  @IsBoolean()
  hasFacebook?: boolean;

  @IsOptional()
  @Transform(toBooleanOptional)
  @IsBoolean()
  verified?: boolean;

  @IsOptional()
  @IsUUID()
  assignedToId?: string;

  @IsOptional()
  @IsUUID()
  campaignId?: string;

  @IsOptional()
  @IsEnum(LeadStatus)
  status?: LeadStatus;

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
  limit?: number = 20;

  @IsOptional()
  @IsIn(['leadScore', 'createdAt', 'updatedAt', 'lastContactedAt', 'status'])
  sortBy?: string = 'leadScore';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc' = 'desc';
}

export class ExportLeadsQueryDto extends QueryLeadsDto {
  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv' = 'xlsx';
}

export class ExportSelectedLeadsDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  leadIds!: string[];

  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv' = 'xlsx';
}

export class UpdateLeadStatusDto {
  @IsEnum(LeadStatus)
  status!: LeadStatus;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsDateString()
  nextFollowUpAt?: string;
}

export class ApproveDomainReviewDto {
  @IsString()
  companyName!: string;

  @IsString()
  sourceUrl!: string;

  @IsString()
  approvedDomain!: string;

  @IsString()
  websiteUrl!: string;

  @IsString()
  crossReferenceUrl!: string;

  @IsString()
  @MinLength(3)
  note!: string;
}

export class AssignLeadDto {
  @IsUUID()
  assignedToId!: string;
}

export class CreateLeadNoteDto {
  @IsString()
  content!: string;

  @IsOptional()
  @IsEnum(NoteType)
  noteType?: NoteType = NoteType.GENERAL;
}

export class BulkApproveLeadsDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  leadIds!: string[];
}

export class BulkAssignLeadsDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  leadIds!: string[];

  @IsUUID()
  assignedToId!: string;
}

export class ResolveLeadReviewDto {
  @IsIn(['APPROVE', 'DISCARD', 'KEEP_DISCOVERED'])
  decision!: 'APPROVE' | 'DISCARD' | 'KEEP_DISCOVERED';

  @IsString()
  resolutionNote!: string;
}
