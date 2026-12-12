import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';

export class CreateSalesTaskDto {
  @IsUUID()
  leadId!: string;

  @IsOptional()
  @IsUUID()
  assignedToId?: string;

  @IsString()
  title!: string;

  @IsOptional()
  @IsIn(['CALL', 'MEETING', 'EMAIL', 'FOLLOW_UP', 'MANAGER_REVIEW'])
  taskType?: string = 'FOLLOW_UP';

  @IsOptional()
  @IsIn(['HIGH', 'MEDIUM', 'LOW'])
  priority?: string = 'MEDIUM';

  @IsDateString()
  dueAt!: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateSalesTaskDto {
  @IsOptional()
  @IsIn(['OPEN', 'COMPLETED', 'SNOOZED', 'CANCELLED'])
  status?: string;

  @IsOptional()
  @IsDateString()
  dueAt?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateDealDto {
  @IsUUID()
  leadId!: string;

  @IsString()
  title!: string;

  @IsOptional()
  @IsIn(['DISCOVERY', 'QUALIFICATION', 'PROPOSAL', 'NEGOTIATION', 'CLOSED_WON', 'CLOSED_LOST'])
  stage?: string = 'DISCOVERY';

  @IsOptional()
  @IsNumber()
  @Min(0)
  valuePkr?: number = 0;

  @IsOptional()
  @IsDateString()
  expectedCloseAt?: string;

  @IsOptional()
  @IsString()
  nextStep?: string;
}

export class ConvertCompletedTaskToDealDto {
  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsOptional()
  @IsIn(['DISCOVERY', 'QUALIFICATION', 'PROPOSAL', 'NEGOTIATION', 'CLOSED_WON', 'CLOSED_LOST'])
  stage?: string = 'DISCOVERY';

  @IsOptional()
  @IsNumber()
  @Min(0)
  valuePkr?: number;

  @IsOptional()
  @IsDateString()
  expectedCloseAt?: string;

  @IsOptional()
  @IsString()
  nextStep?: string;
}

export class UpdateDealDto {
  @IsOptional()
  @IsIn(['DISCOVERY', 'QUALIFICATION', 'PROPOSAL', 'NEGOTIATION', 'CLOSED_WON', 'CLOSED_LOST'])
  stage?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  valuePkr?: number;

  @IsOptional()
  @IsDateString()
  expectedCloseAt?: string;

  @IsOptional()
  @IsString()
  nextStep?: string;
}

export class CreateSuppressionDto {
  @IsIn(['EMAIL', 'DOMAIN', 'PHONE', 'COMPANY'])
  entryType!: 'EMAIL' | 'DOMAIN' | 'PHONE' | 'COMPANY';

  @IsString()
  value!: string;

  @IsOptional()
  @IsIn(['OPT_OUT', 'DO_NOT_CONTACT', 'BOUNCED', 'COMPLAINT'])
  reason?: string = 'OPT_OUT';

  @IsOptional()
  @IsString()
  notes?: string;
}
