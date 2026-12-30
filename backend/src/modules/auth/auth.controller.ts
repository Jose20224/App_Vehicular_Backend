import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { AuthService } from './auth.service';
import { RequestOtpDto } from './dto/request-otp.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import {
  ChangeEmailPasswordDto,
  EmailActionTokenDto,
  EmailAddressDto,
  LoginEmailDto,
  PasswordResetConfirmDto,
  RegisterEmailDto,
} from './dto/email-login.dto';
import { CurrentUser, type AuthenticatedUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Autenticación')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('otp/request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Solicitar un código de verificación por SMS o WhatsApp.' })
  requestOtp(@Body() dto: RequestOtpDto) {
    return this.auth.requestOtp(dto);
  }

  @Public()
  @Post('otp/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verificar OTP, registrar consentimiento y crear la sesión.' })
  verifyOtp(@Body() dto: VerifyOtpDto, @Req() request: Request) {
    return this.auth.verifyOtp(dto, request);
  }

  @Public()
  @Post('email/register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Registrar nuevo usuario con correo electrónico y contraseña.' })
  registerEmail(@Body() dto: RegisterEmailDto, @Req() request: Request) {
    return this.auth.registerEmail(dto, request);
  }

  @Public()
  @Post('email/login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Iniciar sesión con correo electrónico y contraseña.' })
  loginEmail(@Body() dto: LoginEmailDto, @Req() request: Request) {
    return this.auth.loginEmail(dto, request);
  }

  @Public()
  @Post('email/verification/request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Solicitar o reenviar un enlace de verificación del correo.' })
  requestEmailVerification(@Body() dto: EmailAddressDto) {
    return this.auth.requestEmailVerification(dto);
  }

  @Public()
  @Post('email/verification/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirmar un enlace de verificación de un solo uso.' })
  verifyEmail(@Body() dto: EmailActionTokenDto) {
    return this.auth.verifyEmail(dto);
  }

  @Public()
  @Post('email/password-reset/request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Solicitar recuperación de contraseña por correo.' })
  requestPasswordReset(@Body() dto: EmailAddressDto) {
    return this.auth.requestPasswordReset(dto);
  }

  @Public()
  @Post('email/password-reset/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restablecer contraseña con token de un solo uso.' })
  confirmPasswordReset(@Body() dto: PasswordResetConfirmDto) {
    return this.auth.confirmPasswordReset(dto);
  }

  @Post('email/password/change')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cambiar contraseña desde una sesión autenticada.' })
  changeEmailPassword(@CurrentUser() user: AuthenticatedUser, @Body() dto: ChangeEmailPasswordDto) {
    return this.auth.changeEmailPassword(user.id, dto);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotar el refresh token y emitir un nuevo par de tokens.' })
  refresh(@Body() dto: RefreshTokenDto) {
    return this.auth.refresh(dto);
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Cerrar la sesión y revocar la familia de refresh tokens del dispositivo.' })
  async logout(@Body() dto: RefreshTokenDto): Promise<void> {
    await this.auth.logout(dto);
  }
}
