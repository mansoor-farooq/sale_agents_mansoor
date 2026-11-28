import { AuthUser } from '@infa/shared-types';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import { Request, Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AllowPasswordChangeRequired } from '../common/decorators/allow-password-change.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthService, RequestMeta } from './auth.service';
import {
  ChangePasswordDto,
  DisableMfaDto,
  EnableMfaDto,
  ForgotPasswordDto,
  LoginDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto,
  RevokeSessionsDto,
  VerifyMfaLoginDto,
} from './dto/auth.dto';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  private extractMeta(req: Request): RequestMeta {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
      req.ip ||
      null;
    const reqId = req.headers['x-request-id'];
    return {
      ipAddress,
      userAgent: req.headers['user-agent'] || null,
      correlationId: typeof reqId === 'string' ? reqId : null,
    };
  }

  private setAuthCookies(res: Response, accessToken: string, refreshToken: string): void {
    const isProd = this.configService.get<string>('nodeEnv') === 'production';

    res.cookie('access_token', accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
      maxAge: 15 * 60 * 1000,
    });

    res.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }

  private clearAuthCookies(res: Response): void {
    const isProd = this.configService.get<string>('nodeEnv') === 'production';
    res.clearCookie('access_token', {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
    });
    res.clearCookie('refresh_token', {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
    });
  }

  @Public()
  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.register(dto, this.extractMeta(req));
    this.setAuthCookies(res, result.accessToken, result.refreshToken);
    return result;
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto, this.extractMeta(req));
    if (!result.mfaRequired) {
      this.setAuthCookies(res, result.accessToken, result.refreshToken);
    }
    return result;
  }

  @Public()
  @Post('mfa/verify-login')
  @HttpCode(HttpStatus.OK)
  async verifyMfaLogin(
    @Body() dto: VerifyMfaLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.verifyMfaLogin(dto, this.extractMeta(req));
    this.setAuthCookies(res, result.accessToken, result.refreshToken);
    return result;
  }

  @Post('mfa/setup')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  setupMfa(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.authService.setupMfa(user, this.extractMeta(req));
  }

  @Post('mfa/enable')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  enableMfa(
    @CurrentUser() user: AuthUser,
    @Body() dto: EnableMfaDto,
    @Req() req: Request,
  ) {
    return this.authService.enableMfa(user, dto, this.extractMeta(req));
  }

  @Post('mfa/disable')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  disableMfa(
    @CurrentUser() user: AuthUser,
    @Body() dto: DisableMfaDto,
    @Req() req: Request,
  ) {
    return this.authService.disableMfa(user, dto, this.extractMeta(req));
  }

  @Post('change-password')
  @AllowPasswordChangeRequired()
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.changePassword(
      user,
      dto,
      this.extractMeta(req),
    );
    this.setAuthCookies(res, result.accessToken, result.refreshToken);
    return result;
  }

  @Post('revoke-sessions')
  @HttpCode(HttpStatus.OK)
  async revokeSessions(
    @CurrentUser() user: AuthUser,
    @Body() dto: RevokeSessionsDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.revokeSessions(
      user,
      dto,
      this.extractMeta(req),
    );
    if (result.revokeCurrent) {
      this.clearAuthCookies(res);
    } else {
      this.setAuthCookies(res, result.accessToken, result.refreshToken);
    }
    return result;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body() dto: RefreshDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token =
      (req.cookies?.refresh_token as string | undefined) || dto.refreshToken;
    const result = await this.authService.refresh(token, this.extractMeta(req));
    this.setAuthCookies(res, result.accessToken, result.refreshToken);
    return result;
  }

  @Post('logout')
  @AllowPasswordChangeRequired()
  @HttpCode(HttpStatus.OK)
  async logout(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.clearAuthCookies(res);
    return this.authService.logout(user, this.extractMeta(req));
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    return this.authService.forgotPassword(dto, this.extractMeta(req));
  }

  @Public()
  @Post('reset-password/:token')
  @HttpCode(HttpStatus.OK)
  async resetPassword(
    @Param('token') token: string,
    @Body() dto: ResetPasswordDto,
    @Req() req: Request,
  ) {
    return this.authService.resetPassword(token, dto, this.extractMeta(req));
  }

  @Get('me')
  @AllowPasswordChangeRequired()
  async getMe(@CurrentUser() user: AuthUser) {
    return this.authService.getMe(user.id);
  }
}
