import { EmailStatus, PersonStatus, PhoneSource } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export class QueryDecisionMakersDto {
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsEnum(EmailStatus)
  emailStatus?: EmailStatus;

  @IsOptional()
  @IsEnum(PersonStatus)
  personStatus?: PersonStatus;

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

export class UpdateDecisionMakerDto {
  @IsOptional()
  @IsString()
  fullName?: string;

  @IsOptional()
  @IsString()
  jobTitle?: string;

  @IsOptional()
  @IsString()
  department?: string;

  @IsOptional()
  @IsString()
  seniority?: string;

  @IsOptional()
  @IsString()
  linkedinUrl?: string;

  @IsOptional()
  @IsEmail()
  businessEmail?: string;

  @IsOptional()
  @IsEnum(EmailStatus)
  emailStatus?: EmailStatus;

  @IsOptional()
  @IsString()
  workPhone?: string;

  @IsOptional()
  @IsString()
  businessMobile?: string;

  @IsOptional()
  @IsString()
  whatsappBusiness?: string;

  @IsOptional()
  @IsEnum(PhoneSource)
  phoneSource?: PhoneSource;

  @IsOptional()
  @IsEnum(PersonStatus)
  personStatus?: PersonStatus;

  @IsOptional()
  @IsString()
  sourceUrl?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  confidenceScore?: number;
}

export class VerifyDecisionMakerDto {
  @IsOptional()
  @IsEnum(EmailStatus)
  emailStatus?: EmailStatus;

  @IsOptional()
  @IsEnum(PersonStatus)
  personStatus?: PersonStatus;

  @IsOptional()
  @IsEnum(PhoneSource)
  phoneSource?: PhoneSource;
}