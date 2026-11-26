import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CreateServiceConfigDto {
  @IsString()
  code!: string;

  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  signals?: unknown[];

  @IsOptional()
  @IsArray()
  dmRoles?: unknown[];

  @IsOptional()
  @IsObject()
  qualificationRules?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean = true;

  @IsOptional()
  @IsInt()
  sortOrder?: number = 0;
}

export class UpdateServiceConfigDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  signals?: unknown[];

  @IsOptional()
  @IsArray()
  dmRoles?: unknown[];

  @IsOptional()
  @IsObject()
  qualificationRules?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateSourceConfigDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  sourceType?: string;

  @IsOptional()
  @IsString()
  permissionStatus?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  reliabilityScore?: number;

  @IsOptional()
  @IsObject()
  rateLimit?: Record<string, unknown>;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  concurrencyLimit?: number;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(10080)
  cadenceMinutes?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  apiKeyRef?: string | null;
}

export class ToggleSourceKillSwitchDto {
  @IsBoolean()
  enabled!: boolean;

  @IsOptional()
  @IsString()
  reason?: string;
}

export class ResumeSourceDto {
  @IsString()
  resolutionNote!: string;
}

export class UpdateScoringConfigDto {
  @IsOptional()
  @IsObject()
  weights?: Record<string, number>;

  @IsOptional()
  @IsObject()
  thresholds?: Record<string, number>;
}