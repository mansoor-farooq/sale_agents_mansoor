import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { TENANT_MODULES } from '@infa/shared-types';

export class CreateOrganizationDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  slug?: string;

  @IsOptional()
  @IsIn(['PAKISTAN', 'INTERNATIONAL'])
  market?: 'PAKISTAN' | 'INTERNATIONAL';

  @IsOptional()
  @IsString()
  customServices?: string;

  @IsOptional()
  @IsArray()
  @IsIn(TENANT_MODULES, { each: true })
  enabledModules?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  enabledServices?: string[];

  @IsOptional()
  @IsString()
  adminName?: string;

  @IsOptional()
  @IsEmail()
  adminEmail?: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  adminPassword?: string;
}

export class UpdateOrganizationDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @IsIn(TENANT_MODULES, { each: true })
  enabledModules?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  enabledServiceCodes?: string[];
}

export class CreateOrgAdminDto {
  @IsString()
  name!: string;

  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  password!: string;
}

export class SetOrganizationUserActiveDto {
  @IsBoolean()
  isActive!: boolean;
}
