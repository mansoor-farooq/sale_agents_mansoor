import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class WaterfallStepDto {
  @IsInt()
  @Min(1)
  order!: number;

  @IsString()
  sourceCode!: string;

  @IsOptional()
  @IsIn(['ALWAYS', 'IF_MISSING', 'IF_UNVERIFIED', 'IF_CONFIDENCE_BELOW'])
  condition?: string = 'IF_MISSING';

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  costCredits?: number = 1;

  @IsOptional()
  @IsInt()
  @Min(500)
  @Max(60000)
  timeoutMs?: number = 8000;
}

export class CreateWaterfallDto {
  @IsString()
  code!: string;

  @IsString()
  name!: string;

  @IsIn(['businessEmail', 'workPhone', 'companyProfile', 'techStack'])
  targetField!: string;

  @IsOptional()
  @IsIn(['VERIFIED', 'LIKELY_VALID', 'NON_EMPTY'])
  stopCriteria?: string = 'VERIFIED';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5000)
  maxCreditsPerRun?: number = 50;

  @IsOptional()
  @IsBoolean()
  isReusable?: boolean = true;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean = true;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WaterfallStepDto)
  steps!: WaterfallStepDto[];
}

export class UpdateProviderBudgetDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000000)
  monthlyLimitCredits?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000000)
  dailyLimitCalls?: number;

  @IsOptional()
  @IsBoolean()
  resetUsage?: boolean;
}

export class RunWaterfallSampleDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  sampleSize?: number = 3;
}