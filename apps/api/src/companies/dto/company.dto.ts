import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

const toBooleanOptional = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
};

export class QueryCompaniesDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  area?: string;

  @IsOptional()
  @IsString()
  industry?: string;

  @IsOptional()
  @IsString()
  companySize?: string;

  @IsOptional()
  @Transform(toBooleanOptional)
  @IsBoolean()
  hasWebsite?: boolean;

  @IsOptional()
  @Transform(toBooleanOptional)
  @IsBoolean()
  noLeadsOnly?: boolean;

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
  @IsIn(['name', 'createdAt', 'lastResearchedAt', 'estimatedEmployees', 'city'])
  sortBy?: string = 'createdAt';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc' = 'desc';
}

export class UpdateCompanyDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  domain?: string;

  @IsOptional()
  @IsString()
  website?: string;

  @IsOptional()
  @IsBoolean()
  hasWebsite?: boolean;

  @IsOptional()
  @IsString()
  ntn?: string;

  @IsOptional()
  @IsString()
  secp_id?: string;

  @IsOptional()
  @IsString()
  industry?: string;

  @IsOptional()
  @IsString()
  subIndustry?: string;

  @IsOptional()
  @IsString()
  businessType?: string;

  @IsOptional()
  @IsString()
  companySize?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  estimatedEmployees?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  products?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  brands?: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  branchCount?: number;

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
  country?: string;

  @IsOptional()
  @IsString()
  fullAddress?: string;

  @IsOptional()
  @IsString()
  linkedinUrl?: string;

  @IsOptional()
  @IsString()
  facebookUrl?: string;

  @IsOptional()
  @IsString()
  instagramUrl?: string;

  @IsOptional()
  @IsString()
  twitterUrl?: string;

  @IsOptional()
  @IsString()
  youtubeUrl?: string;

  @IsOptional()
  @IsBoolean()
  hasFacebookBusiness?: boolean;

  @IsOptional()
  @IsBoolean()
  hasInstagramBusiness?: boolean;

  @IsOptional()
  @IsBoolean()
  hasWhatsappBusiness?: boolean;

  @IsOptional()
  @IsString()
  whatsappNumber?: string;

  @IsOptional()
  @IsString()
  existingERP?: string;

  @IsOptional()
  @IsString()
  existingPOS?: string;

  @IsOptional()
  @IsString()
  existingEcommerce?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  techStackSignals?: string[];

  @IsOptional()
  @IsBoolean()
  hasWarehouse?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  warehouseCount?: number;

  @IsOptional()
  @IsBoolean()
  hasDistributorNetwork?: boolean;

  @IsOptional()
  @IsBoolean()
  hasFieldSalesTeam?: boolean;

  @IsOptional()
  @IsBoolean()
  hasMultipleBranches?: boolean;

  @IsOptional()
  @IsString()
  mainPhone?: string;

  @IsOptional()
  @IsString()
  mainEmail?: string;

  @IsOptional()
  @IsBoolean()
  isSalesTaxRegistered?: boolean;

  @IsOptional()
  @IsString()
  fbr_status?: string;
}

export class MergeCompanyDto {
  @IsUUID()
  targetCompanyId!: string;

  @IsString()
  reason!: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  confidence?: number;
}

export class ImportCompanyRowDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  area?: string;

  @IsOptional()
  @IsString()
  industry?: string;

  @IsOptional()
  @IsString()
  website?: string;

  @IsOptional()
  @IsString()
  mainPhone?: string;

  @IsOptional()
  @IsString()
  mainEmail?: string;

  @IsOptional()
  @IsString()
  ntn?: string;

  @IsOptional()
  @IsString()
  representativeName?: string;

  @IsOptional()
  @IsString()
  representativeTitle?: string;

  @IsOptional()
  @IsString()
  sourceUrl?: string;
}

export class ImportCompaniesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ImportCompanyRowDto)
  rows!: ImportCompanyRowDto[];
}