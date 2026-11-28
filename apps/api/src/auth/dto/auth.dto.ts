import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  orgSlug?: string;

  @IsOptional()
  @IsUUID()
  orgId?: string;
}

export class LoginDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  orgSlug?: string;

  @IsOptional()
  @IsString()
  @Length(6, 10)
  totpCode?: string;
}

export class VerifyMfaLoginDto {
  @IsString()
  challengeToken!: string;

  @IsString()
  @Length(6, 10)
  totpCode!: string;
}

export class EnableMfaDto {
  @IsString()
  @Length(6, 10)
  totpCode!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword!: string;
}

export class DisableMfaDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword!: string;

  @IsString()
  @Length(6, 10)
  totpCode!: string;
}

export class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string;

  @IsOptional()
  @IsString()
  @Length(6, 10)
  totpCode?: string;
}

export class RevokeSessionsDto {
  @IsOptional()
  @IsBoolean()
  revokeCurrent?: boolean;
}

export class RefreshDto {
  @IsOptional()
  @IsString()
  refreshToken?: string;
}

export class ForgotPasswordDto {
  @IsEmail()
  email!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  orgSlug?: string;
}

export class ResetPasswordDto {
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;
}