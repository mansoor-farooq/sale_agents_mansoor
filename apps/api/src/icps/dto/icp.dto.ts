import { DiscoveryMode } from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateIcpDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  isTemplate?: boolean = false;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  industries?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  cities?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  provinces?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  companySizes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  businessTypes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  technologies?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  buyingSignals?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  targetServices?: string[];

  @IsOptional()
  @IsEnum(DiscoveryMode)
  discoveryMode?: DiscoveryMode = DiscoveryMode.INDUSTRY_DISCOVERY;
}

export class UpdateIcpDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  isTemplate?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  industries?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  cities?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  provinces?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  companySizes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  businessTypes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  technologies?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  buyingSignals?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  targetServices?: string[];

  @IsOptional()
  @IsEnum(DiscoveryMode)
  discoveryMode?: DiscoveryMode;
}