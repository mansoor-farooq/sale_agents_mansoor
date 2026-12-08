import { CampaignStatus, DiscoveryMode } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsArray,
  IsInt,
  IsUUID,
  IsObject,
  IsOptional,
  IsString,
  ArrayMinSize,
  Max,
  Min,
} from 'class-validator';

export class QueryCampaignsDto {
  @IsOptional()
  @IsEnum(CampaignStatus)
  status?: CampaignStatus;

  @IsOptional()
  @IsEnum(DiscoveryMode)
  mode?: DiscoveryMode;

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
}

export class CreateCampaignDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsEnum(DiscoveryMode)
  mode?: DiscoveryMode = DiscoveryMode.INDUSTRY_DISCOVERY;

  @IsOptional()
  @IsString()
  icpId?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}

export class BulkDeleteCampaignsDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  ids!: string[];
}
